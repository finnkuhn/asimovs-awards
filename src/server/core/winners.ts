// What the winners get: a post of their own.
import { context, reddit } from '@devvit/web/server';
import { postUrl } from './intake';
import { attempt } from './retry';
import { fill, type Settings } from './settings';
import * as store from './store';
import type { Entry, Round, T3 } from './store';
import { escapeMarkdown, mentionsLink } from './text';

/** Text that's safe to show to the user */
export class UserError extends Error {}

/** The text a winner's post starts out with. Posts that were only a link become a text post with that link. */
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
    if (!fresh || fresh.state !== 'active') throw new UserError('This project is no longer in the showcase.');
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

    if (config.winnerFlairId) {
      await attempt('set winner flair', () =>
        reddit.setPostFlair({
          subredditName: context.subredditName,
          postId: created.id,
          flairTemplateId: config.winnerFlairId,
        })
      );
    }
    await attempt('approve winner post', () => created.approve());
    try {
      const note = await reddit.submitComment({
        id: created.id,
        text: `This project came #${entry.rank} in the [${config.name}](${postUrl(round.postId)}), voted for by the community.`,
      });
      await attempt('distinguish note', () => note.distinguish(true));
      await attempt('lock note', () => note.lock());
    } catch (error) {
      console.error(`[ERROR] Couldn't comment on winner post ${created.id}:`, error);
    }
    return created.id;
  });
  if (!postId) throw new UserError('Your post is already being published.');
  return postId;
}

/** Hand a winner their reward. Safe to call again if a round's closing was interrupted. */
export async function rewardWinner(entry: Entry, round: Round, config: Settings): Promise<void> {
  if (entry.claim === 'published' || entry.winnerPostId) return;

  if (config.winnerMode === 'auto') {
    const credit = `*Posted for u/${entry.author}, whose project was voted #${entry.rank} in the ${config.name}.*`;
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
      subject: `Your project came #${entry.rank} in the ${config.name}`.slice(0, 100),
      text: fill(config.texts.winnerMessage, {
        name: config.name,
        url: postUrl(round.postId),
        title: escapeMarkdown(entry.title),
        rank: entry.rank ?? '',
        days: config.claimDays,
        count: config.winnerCount,
        subreddit: context.subredditName,
      }),
    })
  );
}
