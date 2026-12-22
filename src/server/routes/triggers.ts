import { reddit } from '@devvit/web/server';
import type {
  OnCommentCreateRequest,
  OnCommentDeleteRequest,
  OnCommentSubmitRequest,
  OnCommentUpdateRequest,
  OnModActionRequest,
  OnPostDeleteRequest,
  OnPostSubmitRequest,
  TriggerResponse,
} from '@devvit/web/shared';
import { Hono } from 'hono';
import { handleComment, handleCommentGone, offerToAdd, purgeEntry } from '../core/projects';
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

/** The first megathread and showcase appear right after installing */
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

/** Posts with one of the chosen flairs, for subreddits without a bot that removes projects */
triggers.post('/post-submit', async (c) => {
  const { post, author } = await c.req.json<OnPostSubmitRequest>();
  if (!post || isApp(author?.name)) return c.json<TriggerResponse>({ status: 'ok' });
  const config = await loadSettings();
  const flair = post.linkFlair?.text?.trim().toLowerCase();
  if (!config.fromPosts || !flair || !config.postFlairs.includes(flair)) {
    return c.json<TriggerResponse>({ status: 'ok' });
  }
  const full = await getPost(post.id);
  // Only take the post down if the author was told about the megathread
  if (await offerToAdd(full, config)) await attempt('remove post', () => full.remove());
  return c.json<TriggerResponse>({ status: 'ok' });
});

triggers.post('/mod-action', async (c) => {
  const { action, moderator, targetPost, targetComment } = await c.req.json<OnModActionRequest>();
  if (isApp(moderator?.name)) return c.json<TriggerResponse>({ status: 'ok' });

  if ((action === 'removelink' || action === 'spamlink') && targetPost?.id && (await store.isOwnPost(targetPost.id))) {
    await protectPost(await getPost(targetPost.id), await loadSettings());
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
const byModerator = (source: unknown) =>
  [undefined, '0', '3', 'UNKNOWN_EVENT_SOURCE', 'MODERATOR'].includes(source === undefined ? undefined : String(source));

triggers.post('/comment-delete', async (c) => {
  const { commentId, source } = await c.req.json<OnCommentDeleteRequest>();
  if (!byModerator(source)) await handleCommentGone(commentId as T1, true);
  return c.json<TriggerResponse>({ status: 'ok' });
});

/** Authors who delete the post their project came from don't want it in the showcase either */
triggers.post('/post-delete', async (c) => {
  const { postId, source } = await c.req.json<OnPostDeleteRequest>();
  const entry = byModerator(source) ? undefined : await store.getEntryBySource(postId);
  if (entry) await purgeEntry(entry);
  return c.json<TriggerResponse>({ status: 'ok' });
});
