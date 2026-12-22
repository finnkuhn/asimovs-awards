// The first test version (0.0.1 and 0.0.2) made showcase posts without a megathread. This removes what it left
// behind: its posts, if they still exist, and its data. Can be deleted once every subreddit runs a newer version.
import { redis } from '@devvit/web/server';
import { findPost, isApp } from './reddit';
import { attempt } from './retry';
import type { T3 } from './store';

export async function cleanUpFirstVersion(): Promise<void> {
  const last = Number((await redis.get('round:current')) ?? 0);
  if (!last) return;
  for (let n = 1; n <= last + 1; n++) {
    const postId = await redis.hGet(`round:${n}`, 'postId');
    const post = postId ? await findPost(postId as T3) : null;
    if (post === undefined) return; // Reddit didn't answer, try again later
    if (post && isApp(post.authorName)) await attempt('delete old showcase', () => post.delete());

    for (const { member } of await redis.zRange(`round:${n}:entries`, 0, -1, { by: 'rank' })) {
      const commentId = await redis.hGet(`entry:${member}`, 'commentId');
      await redis.del(`entry:${member}`, `cache:comments:${member}`, `own:${member}`);
      if (commentId) await redis.del(`comment:${commentId}`);
    }
    await redis.del(`round:${n}`, `round:${n}:entries`, `round:${n}:votes`, `once:results:${n}`);
    if (postId) await redis.del(`own:${postId}`);
  }
  await redis.del('round:current', 'flag:stopped');
  console.log(`[CLEANUP] Removed ${last} showcase(s) of the first version`);
}
