// What the winners get: a post of their own.
import { context, reddit } from '@devvit/web/server';
import { postUrl, say, setFlair } from './reddit';
import { attempt } from './retry';
import { fill, type Settings } from './settings';
import * as store from './store';
import type { Entry, Round, T3 } from './store';
import { escapeMarkdown, mentionsLink } from './text';

/** Text that's safe to show to the user */
export class UserError extends Error {}

/** The text a winner's post starts out with */
export function draftBody(entry: Entry): string {
  if (!entry.link || mentionsLink(entry.body, entry.link)) return entry.body;
  return `${entry.link}\n\n${entry.body}`.trim();
}

/**
 * Create the winner's post, from their account ("USER", only when they ask for it) or from the app's. The app then
 * gives it the winner flair and approves it, since the author may be new enough to get caught by filters.
 */
export async function publishWinner(
  entry: Entry,
  round: Round,
  config: Settings,
  post: { title: string; body: string; runAs: 'USER' | 'APP' }
): Promise<T3> {
  const postId = await store.withLock(`publish:${entry.id}`, 60, async () => {
    const fresh = await store.getEntry(entry.id);
    if (!fresh || fresh.state !== 'active') throw new UserError('This project is no longer in the megathread.');
    if (fresh.winnerPostId) return fresh.winnerPostId;

    const created = await reddit.submitPost({
      subredditName: context.subredditName,
      title: post.title,
      text: post.body,
      runAs: post.runAs,
    });
    await store.markOwnPost(created.id);
    await store.updateEntry(entry.id, { winnerPostId: created.id, claim: 'published' });
    await store.removeWin(entry.authorId, entry.id);
    console.log(`[PUBLISHED] #${entry.rank} ${entry.id} as ${created.id} (${post.runAs})`);

    await setFlair(created.id, config.winnerFlair);
    await attempt('approve winner post', () => created.approve());
    const thread = round.postId ? `[weekly megathread](${postUrl(round.postId)})` : 'weekly megathread';
    await attempt('comment on winner post', () =>
      say(created.id, `This project came #${entry.rank} in the ${thread}, nominated by the community.`, { pin: true, lock: true })
    );
    return created.id;
  });
  if (!postId) throw new UserError('Your post is already being created.');
  return postId;
}

/** Hand a winner their reward. Safe to call again if a round's closing was interrupted. */
export async function rewardWinner(entry: Entry, round: Round, config: Settings): Promise<void> {
  if (entry.claim === 'published' || entry.winnerPostId) return;

  if (config.winnerMode === 'auto') {
    const credit = `*Posted for u/${entry.author}, whose project came #${entry.rank} in this week's megathread.*`;
    try {
      await publishWinner(entry, round, config, {
        title: entry.title,
        body: `${credit}\n\n${draftBody(entry)}`.slice(0, 40_000),
        runAs: 'APP',
      });
      return;
    } catch (error) {
      console.error(`[ERROR] Couldn't publish ${entry.id}, offering it to the author instead:`, error);
    }
  }

  await store.addWin(entry.authorId, entry.id, round.endsAt + config.claimDays * 86_400_000);
  await store.updateEntry(entry.id, { claim: 'offered' });
  if (!(await store.once(`winner-message:${entry.id}`))) return;
  await attempt(`message u/${entry.author}`, () =>
    reddit.sendPrivateMessage({
      to: entry.author,
      subject: `Your project came #${entry.rank} on r/${context.subredditName}`.slice(0, 100),
      text: fill(config.winnerMessage, {
        url: round.postId ? postUrl(round.postId) : '',
        title: escapeMarkdown(entry.title),
        rank: entry.rank ?? '',
        days: config.claimDays,
        count: config.winnerCount,
        subreddit: context.subredditName,
      }),
    })
  );
}
