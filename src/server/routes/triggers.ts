import { reddit } from '@devvit/web/server';
import type {
  OnCommentCreateRequest,
  OnCommentDeleteRequest,
  OnCommentSubmitRequest,
  OnCommentUpdateRequest,
  OnModActionRequest,
  OnPostDeleteRequest,
  OnPostSubmitRequest,
  OnPostUpdateRequest,
  TriggerResponse,
} from '@devvit/web/shared';
import { Hono } from 'hono';
import { checkPost } from '../core/detection';
import { handleComment, handleCommentGone, keepDown, offerToAdd, purgeEntry, takeDown } from '../core/projects';
import { isApp } from '../core/reddit';
import { attempt, withRetry } from '../core/retry';
import { protectPost, tick } from '../core/rounds';
import { loadSettings } from '../core/settings';
import * as store from '../core/store';
import type { T1, T3 } from '../core/store';

export const triggers = new Hono();

triggers.onError((error, c) => {
  console.error(`[ERROR] ${c.req.path}:`, error);
  return c.json<TriggerResponse>({ status: 'error' }, 500);
});

const getPost = (id: string) => withRetry('get post', () => reddit.getPostById(id as T3));
const getComment = (id: string) => withRetry('get comment', () => reddit.getCommentById(id as T1));

/** The first megathread appears right after installing */
for (const path of ['/app-install', '/app-upgrade']) {
  triggers.post(path, async (c) => {
    await tick(true);
    return c.json<TriggerResponse>({ status: 'ok' });
  });
}

/** Projects and replies. This event waits for Reddit's spam check, so spam doesn't get in. */
triggers.post('/comment-create', async (c) => {
  const { comment, author } = await c.req.json<OnCommentCreateRequest>();
  if (comment && !isApp(author?.name)) await handleComment(await getComment(comment.id));
  return c.json<TriggerResponse>({ status: 'ok' });
});

triggers.post('/comment-update', async (c) => {
  const { comment, author } = await c.req.json<OnCommentUpdateRequest>();
  if (comment && !isApp(author?.name)) await handleComment(await getComment(comment.id));
  return c.json<TriggerResponse>({ status: 'ok' });
});

/** What other bots say. This event comes right away, even for comments on removed posts. */
triggers.post('/comment-submit', async (c) => {
  const { comment, author } = await c.req.json<OnCommentSubmitRequest>();
  const name = author?.name?.toLowerCase() ?? '';
  if (!comment?.parentId.startsWith('t3_') || isApp(name)) return c.json<TriggerResponse>({ status: 'ok' });
  const config = await loadSettings();
  if (!config.botAccounts.includes(name)) return c.json<TriggerResponse>({ status: 'ok' });

  if (await store.isOwnPost(comment.postId)) {
    // E.g. another bot's standard question to every new post
    await attempt('remove bot comment', () => reddit.remove(comment.id as T1, false));
    await protectPost(await getPost(comment.postId), config);
  } else if (config.fromPosts) {
    const text = comment.body.toLowerCase();
    if (config.removalPhrases.some((phrase) => text.includes(phrase))) {
      await offerToAdd(await getPost(comment.postId), config);
    }
  }
  return c.json<TriggerResponse>({ status: 'ok' });
});

/** Posts by other apps are none of this app's business */
const isAppAccount = (type: unknown) => type === 3 || type === 'ACCOUNT_TYPE_APP';

/** New projects, recognized by a flair or by the age of their repository */
triggers.post('/post-submit', async (c) => {
  const { post, author } = await c.req.json<OnPostSubmitRequest>();
  if (!post || isApp(author?.name)) return c.json<TriggerResponse>({ status: 'ok' });
  if (isAppAccount(author?.accountType)) return c.json<TriggerResponse>({ status: 'ok' });
  const config = await loadSettings();
  const full = await getPost(post.id);
  const flair = post.linkFlair?.text?.trim().toLowerCase();
  if (flair && config.postFlairs.includes(flair)) {
    // Only take the post down if the author was told about the megathread
    if (await offerToAdd(full, config)) await takeDown(full);
  } else {
    await checkPost(full, config);
  }
  return c.json<TriggerResponse>({ status: 'ok' });
});

/** A link to a new project can also be added later */
triggers.post('/post-update', async (c) => {
  const { post, author, previousBody } = await c.req.json<OnPostUpdateRequest>();
  if (!post || isApp(author?.name) || isAppAccount(author?.accountType)) return c.json<TriggerResponse>({ status: 'ok' });
  if ((post.selftext ?? '') !== (previousBody ?? '')) {
    await checkPost(await getPost(post.id), await loadSettings(), previousBody ?? '');
  }
  return c.json<TriggerResponse>({ status: 'ok' });
});

triggers.post('/mod-action', async (c) => {
  const { action, moderator, targetPost, targetComment } = await c.req.json<OnModActionRequest>();
  if (isApp(moderator?.name)) return c.json<TriggerResponse>({ status: 'ok' });

  if ((action === 'removelink' || action === 'spamlink') && targetPost?.id && (await store.isOwnPost(targetPost.id))) {
    await protectPost(await getPost(targetPost.id), await loadSettings());
  }
  if (action === 'approvelink' && targetPost?.id) {
    const config = await loadSettings();
    const byBot = config.botAccounts.includes(moderator?.name?.toLowerCase() ?? '');
    if (await store.isMoved(targetPost.id)) await keepDown(targetPost.id as T3, byBot);
    // The other bot may have removed the post before this app could check it, e.g. until its author answered a question
    else if (byBot) await checkPost(await getPost(targetPost.id), config);
    else await store.letStay(targetPost.id);
  }
  if (targetComment?.id && action === 'approvecomment') {
    await handleComment(await getComment(targetComment.id), undefined, true);
  }
  if (targetComment?.id && (action === 'removecomment' || action === 'spamcomment')) {
    await handleCommentGone(targetComment.id as T1, false);
  }
  return c.json<TriggerResponse>({ status: 'ok' });
});

// Removals by moderators also cause delete events. Those are handled above and can be undone.
const MODERATOR_OR_UNKNOWN: unknown[] = [undefined, 0, 3, 'UNKNOWN_EVENT_SOURCE', 'MODERATOR'];
const byModerator = (source: unknown) => MODERATOR_OR_UNKNOWN.includes(source);

triggers.post('/comment-delete', async (c) => {
  const { commentId, source } = await c.req.json<OnCommentDeleteRequest>();
  if (!byModerator(source)) await handleCommentGone(commentId as T1, true);
  return c.json<TriggerResponse>({ status: 'ok' });
});

/** Authors who delete the post their project came from don't want it in the megathread either */
triggers.post('/post-delete', async (c) => {
  const { postId, source } = await c.req.json<OnPostDeleteRequest>();
  const entry = byModerator(source) ? undefined : await store.getEntryBySource(postId);
  if (entry) await purgeEntry(entry);
  return c.json<TriggerResponse>({ status: 'ok' });
});
