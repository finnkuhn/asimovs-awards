// How posts become entries of the showcase.
import { context, reddit, type Post } from '@devvit/web/server';
import { attempt, withRetry } from './retry';
import { fill, type Settings } from './settings';
import * as store from './store';
import type { Entry, Round, T1, T3 } from './store';
import { escapeMarkdown, excerpt, findProjectLink } from './text';

export type IntakeResult =
  | 'added'
  | 'queued'
  | 'not started'
  | 'already added'
  | 'author limit'
  | 'not eligible';

export const postUrl = (postId: string) =>
  `https://www.reddit.com/r/${context.subredditName}/comments/${postId.replace(/^t3_/, '')}`;

/** Is the post held back by Reddit's or AutoModerator's filters, or gone? A person should look at those first. */
function needsReview(post: Post): boolean {
  return (
    post.spam ||
    post.nsfw ||
    !post.authorId ||
    ['reddit', 'automod_filtered', 'deleted', 'author', 'content_takedown', 'anti_evil_ops', 'community_ops', 'copyright_takedown']
      .includes(post.removedByCategory ?? '')
  );
}

/**
 * Add a removed post to the showcase. Late posts are queued for the next round, so every project gets time to
 * collect votes. `byModerator` skips the filter check, because a moderator picked the post by hand.
 */
export async function addEntry(post: Post, config: Settings, byModerator = false): Promise<IntakeResult> {
  const result = await store.withLock(`intake:${post.id}`, 30, async (): Promise<IntakeResult> => {
    const round = await store.getCurrentRound();
    if (!round || (await store.getFlag('stopped'))) return 'not started';
    if (await store.getEntry(post.id)) return 'already added';
    if (await store.isOwnPost(post.id)) return 'not eligible';
    if (!post.authorId || post.authorName === '[deleted]' || (!byModerator && needsReview(post))) {
      return 'not eligible';
    }

    const now = Date.now();
    const inTime = round.status === 'open' && now < round.endsAt - config.lateHours * 3_600_000;
    const roundId = inTime ? round.id : round.id + 1;

    const sameAuthor = (await store.getEntries(roundId)).filter(
      (e) => e.authorId === post.authorId && e.state !== 'withdrawn'
    );
    if (!byModerator && sameAuthor.length >= config.maxPerAuthor) return 'author limit';

    const body = post.body ?? '';
    const entry: Entry = {
      id: post.id,
      round: roundId,
      state: inTime ? 'active' : 'queued',
      authorId: post.authorId,
      author: post.authorName,
      title: post.title,
      body,
      link: findProjectLink(post.url, body),
      addedAt: now,
      commentId: null,
      comments: 0,
      rank: null,
      claim: null,
      winnerPostId: null,
    };
    await store.createEntry(entry);
    if (inTime) await activateEntry(entry, round);
    await tellAuthor(entry, round, config);
    return inTime ? 'added' : 'queued';
  });
  console.log(`[INTAKE] ${post.id} by u/${post.authorName}: ${result ?? 'already in progress'}`);
  return result ?? 'already added';
}

/** Put an entry into the round and give it its comment. Discussion happens in the replies to that comment. */
export async function activateEntry(entry: Entry, round: Round): Promise<void> {
  if (entry.state === 'queued') await store.updateEntry(entry.id, { state: 'active' });
  if (entry.commentId || (await store.countUp(`entry-comment:${entry.id}`, 24)) > 3) return;
  try {
    const lines = [
      `**${escapeMarkdown(entry.title)}** by u/${entry.author}`,
      escapeMarkdown(excerpt(entry.body)),
      entry.link ?? '',
      '*Reply here to discuss this project. Vote for it in the post above.*',
    ];
    const comment = await reddit.submitComment({ id: round.postId, text: lines.filter(Boolean).join('\n\n') });
    await store.linkComment(comment.id, entry.id);
    await store.updateEntry(entry.id, { commentId: comment.id as T1 });
    await attempt('approve entry comment', () => comment.approve());
  } catch (error) {
    // The next tick tries again
    console.error(`[ERROR] Couldn't create the comment for entry ${entry.id}:`, error);
  }
}

async function tellAuthor(entry: Entry, round: Round, config: Settings): Promise<void> {
  const template = entry.state === 'queued' ? config.texts.queuedComment : config.texts.addedComment;
  try {
    const comment = await reddit.submitComment({
      id: entry.id,
      text: fill(template, {
        name: config.name,
        url: postUrl(round.postId),
        count: config.winnerCount,
        title: escapeMarkdown(entry.title),
        subreddit: context.subredditName,
      }),
    });
    await attempt('distinguish notice', () => comment.distinguish(false));
    await attempt('lock notice', () => comment.lock());
    await attempt('approve notice', () => comment.approve());
  } catch (error) {
    console.error(`[ERROR] Couldn't tell u/${entry.author} about entry ${entry.id}:`, error);
  }
}

/** Take an entry out of the showcase, or bring it back */
export async function setEntryState(entry: Entry, state: 'active' | 'removed' | 'withdrawn'): Promise<void> {
  await store.updateEntry(entry.id, { state });
  if (state !== 'active' && entry.claim === 'offered') await store.removeWin(entry.authorId, entry.id);
  console.log(`[ENTRY] ${entry.id} is now ${state}`);
}

/** Forget an entry whose author deleted the post or their account, including its comment */
export async function purgeEntry(entry: Entry): Promise<void> {
  if (entry.commentId) {
    const id = entry.commentId;
    await attempt('delete entry comment', async () => (await reddit.getCommentById(id)).delete());
  }
  await store.deleteEntry(entry);
  console.log(`[PURGED] Entry ${entry.id}: its post or author was deleted`);
}

/** Post deletions arrive as events, account deletions don't, so check one round's authors at a time */
export async function sweepDeleted(): Promise<void> {
  const current = await store.getCurrentRoundId();
  if (!current) return;
  const step = Math.floor(Date.now() / 3_600_000) % 12; // next round, current one, and the ten before
  const entries = await store.getEntries(current + 1 - step);
  for (let i = 0; i < entries.length; i += 10) {
    await Promise.all(
      entries.slice(i, i + 10).map(async (entry) => {
        try {
          const post = await withRetry('getPostById', () => reddit.getPostById(entry.id as T3));
          const gone = post.authorName === '[deleted]' || ['deleted', 'author'].includes(post.removedByCategory ?? '');
          if (gone) await purgeEntry(entry);
        } catch (error) {
          console.error(`[ERROR] Couldn't check entry ${entry.id}:`, error);
        }
      })
    );
  }
}
