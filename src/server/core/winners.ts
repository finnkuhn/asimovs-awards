// What the winners get: a post of their own.
import { context, reddit } from '@devvit/web/server';
import { MAX_BODY_LENGTH } from '../../shared/api';
import { isApp, postUrl, say, setFlair } from './reddit';
import { attempt, tryOnce } from './retry';
import { fill, type Settings } from './settings';
import * as store from './store';
import type { Entry, Round, T3 } from './store';
import { escapeMarkdown, mentionsLink } from './text';

/** Text that's safe to show to the user */
export class UserError extends Error {}

/** The text a winner's post starts out with */
export function draftBody(entry: Entry): string {
  if (!entry.link || mentionsLink(entry.body, entry.link)) return entry.body.trim();
  return `${entry.link}\n\n${entry.body}`.trim();
}

const credit = (entry: Entry) =>
  `*Posted for u/${entry.author}, whose project came #${entry.rank} in this week's megathread.*`;

/**
 * Create the winner's post, from their account ("USER", only when they ask for it) or from the app's. The app then
 * gives it the winner flair. It also approves it, since the author may be new enough to get caught by filters, but
 * only with the text that people nominated: an edited text has to pass the filters like any other post.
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

    const edited = post.runAs === 'USER' && (post.title !== entry.title || post.body !== draftBody(entry));
    const text = post.runAs === 'APP' ? `${credit(entry)}\n\n${post.body}`.slice(0, MAX_BODY_LENGTH) : post.body;
    if (post.runAs === 'USER') await store.markPublishing(entry.authorId);
    const created = await reddit.submitPost({
      subredditName: context.subredditName,
      title: post.title,
      text,
      runAs: post.runAs,
    });
    await store.markOwnPost(created.id);
    if (edited) await store.markEdited(created.id);
    await store.updateEntry(entry.id, { winnerPostId: created.id, claim: 'published' });
    await store.removeWin(entry.authorId, entry.id);
    console.log(`[PUBLISHED] #${entry.rank} ${entry.id} as ${created.id} (${post.runAs}${edited ? ', edited' : ''})`);

    await setFlair(created.id, config.winnerFlair);
    // Until Reddit has approved the app, posts "from the user" come from the app's account. Say whose it is.
    if (post.runAs === 'USER' && isApp(created.authorName)) {
      await attempt('name the author', () =>
        created.edit({ text: `${credit(entry)}\n\n${post.body}`.slice(0, MAX_BODY_LENGTH) })
      );
    }
    if (!edited) await attempt('approve winner post', () => created.approve());
    const thread = round.postId ? `[weekly megathread](${postUrl(round.postId)})` : 'weekly megathread';
    await tryOnce('comment on winner post', () =>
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
    try {
      await publishWinner(entry, round, config, {
        title: entry.title,
        body: draftBody(entry),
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
  await tryOnce(`message u/${entry.author}`, () =>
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
