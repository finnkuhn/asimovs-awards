// Up to 0.0.6 every round had two posts, a showcase and a separate megathread. This takes both down, so a round with
// a single post can start. Can be deleted once every subreddit runs a newer version.
import { redis } from '@devvit/web/server';
import { findPost, isApp } from './reddit';
import { attempt } from './retry';
import * as store from './store';
import type { T3 } from './store';

export async function retireTwoPostRound(): Promise<void> {
  const id = await store.getCurrentRoundId();
  const key = `v2:round:${id}`;
  const threadId = id ? await redis.hGet(key, 'threadId') : undefined;
  if (!threadId) return;
  const postId = await redis.hGet(key, 'postId');
  for (const old of [threadId, postId]) {
    const post = old ? await findPost(old as T3) : null;
    if (post === undefined) return; // Reddit didn't answer, try again later
    if (post && isApp(post.authorName)) await attempt('delete old post', () => post.delete());
  }
  for (const entry of await store.getEntries(id)) await store.deleteEntry(entry);
  await store.once(`results:${id}`); // nothing to announce
  await redis.hSet(key, { status: 'closed', postId: '' });
  await redis.hDel(key, ['threadId']);
  console.log(`[CLEANUP] Took down the separate showcase and megathread of round ${id}`);
}
