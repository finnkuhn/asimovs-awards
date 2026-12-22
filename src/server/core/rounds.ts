// The weekly cycle. Each round has two posts: the megathread, where projects are posted and discussed, and the
// showcase with the app, where people add projects and vote. Every step can be repeated, so whatever gets interrupted is finished
// by the next tick.
import { context, reddit, type Post } from '@devvit/web/server';
import { HOW_TO_COMMENT, HOW_TO_FORM, HOW_TO_POST } from './defaults';
import { cleanUpFirstVersion } from './legacy';
import { addWaitingReplies, syncThread } from './projects';
import { findFlairId, findPost, postUrl, say } from './reddit';
import { attempt } from './retry';
import { fill, loadSettings, type Settings } from './settings';
import * as store from './store';
import type { Round, T3 } from './store';
import { renderTemplate } from './template';
import { DAYS, escapeMarkdown, formatDate, nextWeekly, rankEntries } from './text';
import { rewardWinner } from './winners';

const LOCK_SECONDS = 120;

// --- Opening ---------------------------------------------------------------------------------------

const placeholders = (round: Round, config: Settings) => ({
  date: formatDate(round.startedAt, config.timeZone),
  day: DAYS[config.day]!,
  count: config.winnerCount,
  subreddit: context.subredditName,
  showcase: round.postId ? postUrl(round.postId) : '',
  template: renderTemplate(config.fields),
});

function threadText(round: Round, config: Settings): string {
  const values = placeholders(round, config);
  const howto = !config.fromComments ? HOW_TO_POST : config.onlyForm ? HOW_TO_FORM : HOW_TO_COMMENT;
  return fill(config.threadBody, { ...values, howto: fill(howto, values) });
}

/** Changes to the settings, or a new showcase, also show up in this week's megathread */
async function updateThreadText(round: Round, config: Settings): Promise<void> {
  const text = threadText(round, config);
  if (!round.threadId || text === (await store.getThreadText(round.id))) return;
  const post = await findPost(round.threadId);
  if (post && (await attempt('update megathread text', () => post.edit({ text })))) await store.setThreadText(round.id, text);
}

async function finishPost(post: Post, config: Settings): Promise<void> {
  await store.markOwnPost(post.id);
  await attempt('approve post', () => post.approve());
  if (config.pinPosts) await attempt('pin post', () => post.sticky());
}

/** Create whichever of the round's two posts is missing */
async function openRound(round: Round, config: Settings): Promise<Round> {
  await store.saveRound(round);
  await store.setCurrentRoundId(round.id);
  const flair = async (name: string) => {
    const flairId = await findFlairId(name);
    return flairId ? { flairId } : {};
  };

  if (!round.postId) {
    const post = await reddit.submitCustomPost({
      subredditName: context.subredditName,
      title: fill(config.showcaseTitle, placeholders(round, config)).slice(0, 300),
      entry: 'default',
      postData: { round: round.id },
      textFallback: {
        text: `All new projects of this week. Vote for the ones you like best, and the top ${config.winnerCount} get their own post. Open this post in the Reddit app or on reddit.com to vote.`,
      },
      ...(await flair(config.showcaseFlair)),
    });
    round.postId = post.id;
    await store.saveRound(round);
    await finishPost(post, config);
  }
  if (!round.threadId) {
    const post = await reddit.submitPost({
      subredditName: context.subredditName,
      title: fill(config.threadTitle, placeholders(round, config)).slice(0, 300),
      text: threadText(round, config),
      sendreplies: false,
      ...(await flair(config.threadFlair)),
    });
    round.threadId = post.id;
    await store.saveRound(round);
    await finishPost(post, config);
    await store.setThreadText(round.id, threadText(round, config));
    await attempt('sort megathread', () => post.setSuggestedCommentSort('NEW'));
  }
  round.status = 'open';
  await store.saveRound(round);
  console.log(`[ROUND ${round.id}] Open until ${new Date(round.endsAt).toISOString()}`);
  return round;
}

function newRound(id: number, config: Settings): Round {
  const now = Date.now();
  const endsAt = nextWeekly(now, config.day, config.hour, config.timeZone);
  return { id, status: 'opening', postId: null, threadId: null, startedAt: now, endsAt };
}

// --- Closing ---------------------------------------------------------------------------------------

async function closeRound(round: Round, config: Settings): Promise<void> {
  if (round.status === 'open') {
    // Catch the last changes, such as comments that were just approved
    await attempt('read megathread before closing', () => syncThread(round, config));
  }
  // From here on no more votes count
  round.status = 'closing';
  await store.saveRound(round);

  const votes = await store.getVotes(round.id);
  const entries = (await store.getEntries(round.id))
    .filter((e) => e.state === 'active')
    .map((e) => ({ ...e, votes: votes.get(e.id) ?? 0 }));
  const winners = entries.filter((e) => e.rank !== null).sort((a, b) => a.rank! - b.rank!);
  const others = rankEntries(entries.filter((e) => e.rank === null && e.votes >= config.minVotes));
  for (const entry of others.slice(0, Math.max(0, config.winnerCount - winners.length))) {
    entry.rank = (winners.at(-1)?.rank ?? 0) + 1;
    await store.updateEntry(entry.id, { rank: entry.rank });
    winners.push(entry);
  }
  for (const winner of winners) await rewardWinner(winner, round, config);
  for (const id of [round.postId, round.threadId]) {
    const post = id ? await findPost(id) : null;
    if (post?.stickied) await attempt('unpin post', () => post.unsticky());
  }
  round.status = 'closed';
  await store.saveRound(round);
  await store.expireRound(round.id);
  console.log(`[ROUND ${round.id}] Closed with ${entries.length} projects and ${winners.length} winners`);
}

/** Announce the results in the old megathread, together with a link to the new one */
async function announce(round: Round, config: Settings, next?: Round): Promise<void> {
  if (!round.threadId || !(await store.once(`results:${round.id}`))) return;
  const threadId = round.threadId;
  const winners = (await store.getEntries(round.id))
    .filter((e) => e.rank !== null && e.state === 'active')
    .sort((a, b) => a.rank! - b.rank!);
  const votes = await store.getVotes(round.id);
  const plural = (n: number) => `${n} ${n === 1 ? 'vote' : 'votes'}`;
  const list = winners.map(
    (w) => `${w.rank}. **${escapeMarkdown(w.title)}** by u/${w.author} (${plural(votes.get(w.id) ?? 0)})`
  );
  const text = [
    list.length ? "**This week's winners:**" : '**This week is over.**',
    ...(list.length ? [list.join('\n')] : [`No project reached the ${config.minVotes} votes needed to win.`]),
    ...(next?.threadId ? [`Have a new project? Post it in the [current megathread](${postUrl(next.threadId)}).`] : []),
  ].join('\n\n');
  await attempt('announce results', () => say(threadId, text, { pin: true, lock: true }));
}

// --- Keeping things in order -----------------------------------------------------------------------

/**
 * Other bots and filters treat the app's posts and the winners' posts like any new post. Undo that, but only for
 * the bots named in the settings, AutoModerator and Reddit's filters, never for a person. It gives up after a
 * while, so two bots can't fight forever.
 */
export async function protectPost(post: Post, config: Settings): Promise<void> {
  if (!post.removed && !post.spam) return;
  const by = post.removedBy?.toLowerCase() ?? '';
  const automatic =
    [...config.botAccounts, 'automoderator', context.appSlug.toLowerCase()].includes(by) ||
    ['reddit', 'automod_filtered'].includes(post.removedByCategory ?? '');
  if (!automatic) return;
  if ((await store.countUp(`protect:${post.id}`, 24)) > 10) {
    console.warn(`[PROTECT] ${post.id} keeps getting removed (${by || post.removedByCategory}), leaving it alone`);
    return;
  }
  await attempt('approve own post', () => post.approve());
  console.log(`[PROTECT] Approved ${post.id} again (removed by ${by || post.removedByCategory})`);
}

/**
 * A moderator removed or deleted one of the round's posts. Without its megathread the round can't go on, so a new
 * one starts. A missing showcase is just made again, with all projects and votes.
 */
async function replaceMissingPosts(round: Round, config: Settings): Promise<Round | undefined> {
  const missing = async (id: T3 | null) => {
    const post = id ? await findPost(id) : null;
    if (post) await protectPost(post, config);
    return post === null || (post !== undefined && post.removed);
  };
  const [thread, showcase] = [await missing(round.threadId), await missing(round.postId)];
  if (!thread && !showcase) return undefined;
  if ((await store.countUp('replace', 24)) > 3) {
    console.warn('[ROUND] The posts keep getting removed. Turn off "Active" in the settings to stop the app.');
    return undefined;
  }
  if (!thread) {
    round.postId = null;
    return openRound(round, config);
  }
  const old = round.postId ? await findPost(round.postId) : null;
  if (old) await attempt('delete showcase', () => old.delete());
  round.status = 'closed';
  await store.saveRound(round);
  await store.once(`results:${round.id}`); // nothing to announce
  console.log(`[ROUND ${round.id}] Its megathread is gone, starting a new round`);
  return openRound(newRound(round.id + 1, config), config);
}

/** Runs every minute, and right after installing or updating. `full` also reads the whole megathread. */
export async function tick(full: boolean): Promise<void> {
  await store.withLock('rounds', LOCK_SECONDS, async () => {
    await attempt('clean up', cleanUpFirstVersion);
    const config = await loadSettings();
    let round = await store.getCurrentRound();

    if (round?.status === 'opening' && config.active) round = await openRound(round, config);
    if (round?.status === 'closing' || (round?.status === 'open' && Date.now() >= round.endsAt)) {
      await closeRound(round, config);
    }
    if ((!round || round.status === 'closed') && config.active) {
      round = await openRound(newRound((await store.getCurrentRoundId()) + 1, config), config);
    }
    if (!round) return;

    const last = round.status === 'open' ? await store.getRound(round.id - 1) : round;
    if (last?.status === 'closed') await announce(last, config, round.status === 'open' ? round : undefined);

    // Other bots act within seconds, sometimes after the app's own approval went through
    for (const id of await store.getOwnPostsSince(Date.now() - 60 * 60_000)) {
      const post = await findPost(id);
      if (post) await protectPost(post, config);
    }
    if (round.status !== 'open') return;
    if (full) {
      round = (await replaceMissingPosts(round, config)) ?? round;
      await updateThreadText(round, config);
      await attempt('read megathread', () => syncThread(round!, config));
    }
    await addWaitingReplies(config);
  });
}

/** Menu: end this week now. The next one starts right away, unless the app is turned off. */
export async function endNow(): Promise<Round | undefined> {
  const ended = await store.withLock('rounds', LOCK_SECONDS, async () => {
    const round = await store.getCurrentRound();
    if (!round || round.status === 'opening') return false;
    if (round.status === 'open') {
      round.endsAt = Math.min(round.endsAt, Date.now());
      await store.saveRound(round);
    }
    return true;
  });
  if (!ended) return undefined;
  await tick(false);
  return store.getCurrentRound();
}
