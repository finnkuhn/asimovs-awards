// Recognizes new projects among new posts, by the age of the repositories they link to.
import { context, reddit, type Post } from '@devvit/web/server';
import { sendToMegathread, takeDown } from './projects';
import { findPost } from './reddit';
import { checkAges, findRepos, repoKey, type Repo } from './repos';
import { attempt, tryOnce } from './retry';
import { fill, type Settings } from './settings';
import * as store from './store';

const RETRY_MINUTES = 5;
const MAX_TRIES = 12;

/**
 * Take a post down if it's about a new project, and send its author to the megathread. After an edit only new links
 * count, so a moderator's decision about the post isn't undone.
 */
export async function checkPost(post: Post, config: Settings, previousBody?: string): Promise<void> {
  if (!config.minRepoMonths || post.removed || post.spam) return;
  if (await store.isOwnPost(post.id)) return;
  if (post.authorId && (await store.isPublishing(post.authorId))) return; // a winner's post
  if (previousBody === undefined && (await store.mayStay(post.id))) return;

  const old = new Set(findRepos(previousBody).map(repoKey));
  // The HTML has the targets of links behind text
  const repos = findRepos(post.url, post.body, post.bodyHtml).filter((repo) => !old.has(repoKey(repo)));
  if (repos.length === 0) return;

  const { young, incomplete } = await checkAges(repos, config.minRepoMonths);
  if (young) {
    await moveNewProject(post, young, config);
  } else if (incomplete && previousBody === undefined) {
    if ((await store.countUp(`repo-tries:${post.id}`, 24)) <= MAX_TRIES) await store.addWaitingPost(post.id, RETRY_MINUTES);
  }
}

async function moveNewProject(post: Post, repo: Repo, config: Settings): Promise<void> {
  const reason = fill(config.newProjectText, { months: config.minRepoMonths, subreddit: context.subredditName });
  // The post only goes once its author was told why
  if (!(await sendToMegathread(post, config, { reason }))) return;
  await takeDown(post);
  console.log(`[DETECTED] ${post.id} is a new project: ${repo.host} ${repo.path}`);
  await noteRemoval(post, `${repo.host} project younger than ${config.minRepoMonths} months`, config);
}

/** Leave the reason in the moderation log and the author's mod notes */
async function noteRemoval(post: Post, note: string, config: Settings): Promise<void> {
  const subreddit = context.subredditName;
  const reasonId = config.removalReason ? await findRemovalReason(config.removalReason) : undefined;
  if (reasonId && (await attempt('add removal reason', () => post.addRemovalNote({ reasonId, modNote: note })))) return;
  await tryOnce('add mod note', () =>
    reddit.addModNote({ subreddit, user: post.authorName, redditId: post.id, note: `${note} (Asimov's Awards)` })
  );
}

/** The setting takes a removal reason's title or its ID */
async function findRemovalReason(wanted: string): Promise<string | undefined> {
  try {
    const reasons = await reddit.getSubredditRemovalReasons(context.subredditName);
    const found = reasons.find((r) => r.id === wanted || r.title.trim().toLowerCase() === wanted.toLowerCase());
    if (!found) console.warn(`[DETECTED] There is no removal reason "${wanted}"`);
    return found?.id;
  } catch (error) {
    console.error('[ERROR] Could not read the removal reasons:', error);
    return undefined;
  }
}

export async function checkWaitingPosts(config: Settings): Promise<void> {
  for (const id of await store.takeWaitingPosts()) {
    await tryOnce('check post again', async () => {
      const post = await findPost(id);
      if (post) await checkPost(post, config);
    });
  }
}
