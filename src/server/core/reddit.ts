import { context, reddit, type Comment, type Post } from '@devvit/web/server';
import { attempt, withRetry } from './retry';
import { getFlag, setFlag, type T1, type T3 } from './store';

export const isApp = (name: string | undefined) => name?.toLowerCase() === context.appSlug.toLowerCase();

const short = (id: string) => id.replace(/^t\d_/, '');
export const postUrl = (postId: string) =>
  `https://www.reddit.com/r/${context.subredditName}/comments/${short(postId)}/`;
export const commentUrl = (postId: string, commentId: string) => `${postUrl(postId)}comment/${short(commentId)}/`;

/** Comment as the app, marked as a moderator's and approved, so it stays out of the mod queue */
export async function say(id: T1 | T3, text: string, how: { pin?: boolean; lock?: boolean } = {}): Promise<Comment> {
  const comment = await reddit.submitComment({ id, text });
  await attempt('distinguish comment', () => comment.distinguish(how.pin ?? false));
  if (how.lock) await attempt('lock comment', () => comment.lock());
  await attempt('approve comment', () => comment.approve());
  return comment;
}

export async function deleteComment(id: T1): Promise<void> {
  await attempt('delete comment', async () => (await reddit.getCommentById(id)).delete());
}

/** A ban has to count in the app as well, even where the app acts instead of the user */
export async function isBanned(username: string): Promise<boolean> {
  const known = await getFlag(`banned:${username}`);
  if (known) return known === 'yes';
  const bans = await withRetry('check ban', () =>
    reddit.getBannedUsers({ subredditName: context.subredditName, username }).all()
  );
  await setFlag(`banned:${username}`, bans.length ? 'yes' : 'no', 10);
  return bans.length > 0;
}

/** A post the app made but doesn't know about, because Reddit reported an error after creating it */
export async function findLostPost(title: string, since: number): Promise<Post | undefined> {
  try {
    const posts = await reddit.getPostsByUser({ username: context.appSlug, sort: 'new', limit: 25 }).all();
    return posts.find(
      (p) =>
        p.title === title &&
        p.subredditName.toLowerCase() === context.subredditName.toLowerCase() &&
        p.createdAt.getTime() >= since - 60_000 &&
        !isGone(p)
    );
  } catch (error) {
    console.error('[ERROR] Could not look for a lost post:', error);
    return undefined;
  }
}

export const isGone = (item: Post | Comment) =>
  item.authorName === '[deleted]' ||
  ('removedByCategory' in item && ['deleted', 'author'].includes(item.removedByCategory ?? ''));

export const isHidden = (item: Post | Comment) => item.removed || item.spam;

/** The post, null if it doesn't exist anymore, undefined if Reddit can't tell right now */
export async function findPost(id: T3): Promise<Post | null | undefined> {
  try {
    const post = await withRetry('get post', () => reddit.getPostById(id));
    return !post || isGone(post) ? null : post;
  } catch (error) {
    if (/not found|404/i.test(String(error))) return null;
    console.error(`[ERROR] Couldn't read ${id}:`, error);
    return undefined;
  }
}

/** Settings take a flair's name or its template ID. An unknown name means no flair. */
export async function findFlairId(flair: string): Promise<string | undefined> {
  if (!flair || /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(flair)) return flair || undefined;
  try {
    const templates = await withRetry('get flairs', () => reddit.getPostFlairTemplates(context.subredditName));
    // Phones and Macs like to turn ' into ’
    const plain = (text: string) => text.trim().toLowerCase().replace(/[‘’]/g, "'");
    const found = templates.find((t) => plain(t.text) === plain(flair));
    if (!found) console.warn(`[FLAIR] There is no post flair called "${flair}"`);
    return found?.id;
  } catch (error) {
    console.error('[ERROR] Could not read the post flairs:', error);
    return undefined;
  }
}

export async function setFlair(postId: T3, flair: string): Promise<void> {
  const flairTemplateId = await findFlairId(flair);
  if (!flairTemplateId) return;
  await attempt('set flair', () =>
    reddit.setPostFlair({ subredditName: context.subredditName, postId, flairTemplateId })
  );
}
