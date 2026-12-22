import { context, reddit } from '@devvit/web/server';
import type {
  OnCommentSubmitRequest,
  OnModActionRequest,
  OnPostDeleteRequest,
  OnPostSubmitRequest,
  TriggerResponse,
} from '@devvit/web/shared';
import { Hono } from 'hono';
import { addEntry, purgeEntry, setEntryState } from '../core/intake';
import { attempt, withRetry } from '../core/retry';
import { protectOwnPost } from '../core/rounds';
import { loadSettings } from '../core/settings';
import * as store from '../core/store';
import type { T1, T3 } from '../core/store';

export const triggers = new Hono();

triggers.onError((error, c) => {
  console.error(`[ERROR] ${c.req.path}:`, error);
  return c.json<TriggerResponse>({ status: 'error' }, 500);
});

const isApp = (name: string | undefined) => name?.toLowerCase() === context.appSlug.toLowerCase();

/** A source account explaining a removal is what brings most projects into the showcase */
triggers.post('/comment-submit', async (c) => {
  const { comment, author } = await c.req.json<OnCommentSubmitRequest>();
  const name = author?.name?.toLowerCase() ?? '';
  if (!comment || !name || isApp(name)) return c.json<TriggerResponse>({ status: 'ok' });

  if (comment.parentId.startsWith('t1_')) {
    const entryId = await store.getEntryIdByComment(comment.parentId);
    if (entryId && (await store.getEntry(entryId))) {
      await store.countComment(entryId);
      await store.dropCachedComments(entryId);
    }
    return c.json<TriggerResponse>({ status: 'ok' });
  }

  const config = await loadSettings();
  if (!config.sourceAccounts.includes(name)) return c.json<TriggerResponse>({ status: 'ok' });

  if (await store.isOwnPost(comment.postId)) {
    // E.g. another bot's standard question to every new post
    await attempt('remove bot comment', () => reddit.remove(comment.id as T1, false));
  } else if (config.sourcePhrases.some((phrase) => comment.body.toLowerCase().includes(phrase))) {
    await addEntry(await withRetry('getPostById', () => reddit.getPostById(comment.postId as T3)), config);
  }
  return c.json<TriggerResponse>({ status: 'ok' });
});

/** Posts with one of the chosen flairs go straight to the showcase, for subreddits without a removal bot */
triggers.post('/post-submit', async (c) => {
  const { post, author } = await c.req.json<OnPostSubmitRequest>();
  if (!post || isApp(author?.name)) return c.json<TriggerResponse>({ status: 'ok' });
  const config = await loadSettings();
  const flair = post.linkFlair?.text?.trim().toLowerCase();
  if (!flair || !config.intakeFlairs.includes(flair)) return c.json<TriggerResponse>({ status: 'ok' });

  const full = await withRetry('getPostById', () => reddit.getPostById(post.id as T3));
  const result = await addEntry(full, config);
  // Only take the post down if the showcase really has it
  if (result === 'added' || result === 'queued') await attempt('remove post', () => full.remove());
  return c.json<TriggerResponse>({ status: 'ok' });
});

triggers.post('/mod-action', async (c) => {
  const { action, moderator, targetPost, targetComment } = await c.req.json<OnModActionRequest>();
  if (isApp(moderator?.name)) return c.json<TriggerResponse>({ status: 'ok' });

  if ((action === 'removelink' || action === 'spamlink') && targetPost?.id) {
    const config = await loadSettings();
    if (config.sourceAccounts.includes(moderator?.name?.toLowerCase() ?? '')) {
      await protectOwnPost(targetPost.id as T3);
    }
  }

  // Moderators manage entries by removing or approving their comments
  if (targetComment?.id && ['removecomment', 'spamcomment', 'approvecomment'].includes(action ?? '')) {
    const entryId = await store.getEntryIdByComment(targetComment.id);
    const entry = entryId ? await store.getEntry(entryId) : undefined;
    if (entry && action === 'approvecomment' && entry.state === 'removed') await setEntryState(entry, 'active');
    if (entry && action !== 'approvecomment' && entry.state === 'active') await setEntryState(entry, 'removed');
  }
  return c.json<TriggerResponse>({ status: 'ok' });
});

/** Authors who delete their post are taken out of the showcase. Removals by moderators also end up here. */
triggers.post('/post-delete', async (c) => {
  const { postId, source } = await c.req.json<OnPostDeleteRequest>();
  const byModerator = String(source) === '3' || String(source) === 'MODERATOR';
  const unknown = !source || String(source) === 'UNKNOWN_EVENT_SOURCE';
  const entry = byModerator || unknown ? undefined : await store.getEntry(postId);
  if (entry) await purgeEntry(entry);
  return c.json<TriggerResponse>({ status: 'ok' });
});
