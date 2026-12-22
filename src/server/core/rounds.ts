// The weekly cycle: open a round, close it, reward the winners, open the next one.
import { context, reddit } from '@devvit/web/server';
import { activateEntry, postUrl } from './intake';
import { attempt, withRetry } from './retry';
import { loadSettings, type Settings } from './settings';
import * as store from './store';
import type { Round, T3 } from './store';
import { escapeMarkdown, nextRoundEnd, rankEntries } from './text';
import { rewardWinner } from './winners';

const LOCK_SECONDS = 120;

const endOf = (config: Settings, from: number) =>
  nextRoundEnd(from, config.endDay, config.endHour, Math.max(48, config.lateHours + 24));

async function openRound(id: number, config: Settings): Promise<Round> {
  const now = Date.now();
  const date = new Date(now).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const post = await reddit.submitCustomPost({
    subredditName: context.subredditName,
    title: `${config.name} - Week of ${date}`,
    entry: 'default',
    postData: { round: id },
    textFallback: {
      text: `Vote for the new projects you like best. At the end of the week, the top ${config.winnerCount} get their own post. Open this post in the Reddit app or on reddit.com to vote. You can discuss each project in the comments.`,
    },
    ...(config.roundFlairId ? { flairId: config.roundFlairId } : {}),
  });
  await store.markOwnPost(post.id);
  const round: Round = {
    id,
    status: 'open',
    postId: post.id as T3,
    startedAt: now,
    endsAt: endOf(config, now),
  };
  await store.saveRound(round);
  await store.setCurrentRoundId(id);
  await attempt('approve round post', () => post.approve());
  if (config.stickyRound) await attempt('sticky round post', () => post.sticky());
  await activateWaiting(round);
  console.log(`[ROUND ${id}] Opened as ${post.id}, ends ${new Date(round.endsAt).toISOString()}`);
  return round;
}

/** Entries that still need to join the round, or whose comment couldn't be created earlier */
async function activateWaiting(round: Round): Promise<void> {
  for (const entry of await store.getEntries(round.id)) {
    if (entry.state === 'queued' || (entry.state === 'active' && !entry.commentId)) {
      await activateEntry(entry, round);
    }
  }
}

/** Every step can be repeated, so a round whose closing was interrupted is finished by the next tick */
async function closeRound(round: Round, config: Settings): Promise<void> {
  // From here on no more votes count
  round.status = 'closing';
  await store.saveRound(round);

  const votes = await store.getVotes(round.id);
  const entries = (await store.getEntries(round.id)).filter((e) => e.state === 'active');
  const winners = entries.filter((e) => e.rank !== null).sort((a, b) => a.rank! - b.rank!);
  const others = rankEntries(
    entries
      .filter((e) => e.rank === null)
      .map((entry) => ({ id: entry.id, votes: votes.get(entry.id) ?? 0, addedAt: entry.addedAt, entry }))
      .filter((e) => e.votes >= config.minVotes)
  );
  for (const { entry } of others.slice(0, Math.max(0, config.winnerCount - winners.length))) {
    entry.rank = (winners.at(-1)?.rank ?? 0) + 1;
    await store.updateEntry(entry.id, { rank: entry.rank });
    winners.push(entry);
  }

  for (const winner of winners) await rewardWinner(winner, round, config);

  if (entries.length > 0 && (await store.once(`results:${round.id}`))) {
    const lines = winners.map(
      (w) => `${w.rank}. **${escapeMarkdown(w.title)}** by u/${w.author} (${votes.get(w.id) ?? 0} votes)`
    );
    const text = lines.length
      ? `**This round is over. The winners are:**\n\n${lines.join('\n')}\n\nThanks to everyone who took part and voted!`
      : `**This round is over.** No project reached the ${config.minVotes} votes needed to win this time.`;
    try {
      const comment = await reddit.submitComment({ id: round.postId, text });
      await attempt('pin results', () => comment.distinguish(true));
    } catch (error) {
      console.error(`[ERROR] Couldn't post the results of round ${round.id}:`, error);
    }
  }
  await attempt('unsticky round post', async () => {
    const post = await reddit.getPostById(round.postId);
    if (post.stickied) await post.unsticky();
  });

  round.status = 'closed';
  await store.saveRound(round);
  await store.expireRound(round.id);
  console.log(`[ROUND ${round.id}] Closed with ${entries.length} entries and ${winners.length} winners`);
}

/** After installing, the first round waits for the next scheduled time, so moderators can set things up first */
async function isFirstStartDue(config: Settings, now: number): Promise<boolean> {
  const flag = `first-start:${config.endDay}:${config.endHour}`; // changing the schedule plans it anew
  const planned = Number(await store.getFlag(flag));
  if (planned) return now >= planned;
  const next = nextRoundEnd(now, config.endDay, config.endHour, 0);
  await store.setFlag(flag, String(next));
  console.log(`[ROUND 1] Will be posted at ${new Date(next).toISOString()}`);
  return false;
}

/** Runs every few minutes */
export async function tick(): Promise<void> {
  await store.withLock('rounds', LOCK_SECONDS, async () => {
    const round = await store.getCurrentRound();
    const config = await loadSettings();
    const now = Date.now();
    if (!round) {
      if (config.autoStart && (await isFirstStartDue(config, now))) await openRound(1, config);
      return;
    }

    if (round.status === 'open' && now < round.endsAt) {
      await activateWaiting(round);
      return;
    }
    if (round.status !== 'closed') await closeRound(round, config);
    if (!(await store.getFlag('stopped'))) await openRound(round.id + 1, config);
  });
}

/** Menu: start the showcase, or go to the round that's already open */
export async function start(): Promise<Round | undefined> {
  return store.withLock('rounds', LOCK_SECONDS, async () => {
    const round = await store.getCurrentRound();
    if (round && round.status !== 'closed') return round;
    await store.clearFlag('stopped');
    return openRound((await store.getCurrentRoundId()) + 1, await loadSettings());
  });
}

/** Menu: end the round now, and either go on with the next one or stop */
export async function endNow(goOn: boolean): Promise<Round | 'stopped' | undefined> {
  return store.withLock('rounds', LOCK_SECONDS, async () => {
    const round = await store.getCurrentRound();
    if (!round) return undefined;
    const config = await loadSettings();
    if (goOn) await store.clearFlag('stopped');
    else await store.setFlag('stopped', '1');
    if (round.status !== 'closed') {
      round.endsAt = Math.min(round.endsAt, Date.now());
      await closeRound(round, config);
    }
    return goOn ? openRound(round.id + 1, config) : 'stopped';
  });
}

/**
 * Other moderation bots treat the showcase's own posts like any new post. Undo that for the accounts named in the
 * settings, but never for a human moderator, and give up after a few times so two bots can't fight forever.
 */
export async function protectOwnPost(postId: T3): Promise<void> {
  if (!(await store.isOwnPost(postId))) return;
  if ((await store.countUp(`reapprove:${postId}`, 24)) > 3) {
    console.warn(`[PROTECT] ${postId} keeps getting removed, leaving it alone: ${postUrl(postId)}`);
    return;
  }
  await withRetry('re-approve', () => reddit.approve(postId));
  console.log(`[PROTECT] Approved ${postId} again after a source account removed it`);
}
