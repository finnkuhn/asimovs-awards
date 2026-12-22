// The weekly cycle. Each round is one post, the megathread: the app at the top, where people add and nominate projects,
// and one comment per project below, where people discuss it. Every step can be repeated, so whatever gets
// interrupted is finished by the next tick.
import { context, reddit, type Post } from '@devvit/web/server';
import { HOW_TO_COMMENT, HOW_TO_FORM, HOW_TO_POST } from './defaults';
import { checkWaitingPosts } from './detection';
import { addWaitingReplies, syncThread } from './projects';
import { findFlairId, findLostPost, findPost, postUrl, say } from './reddit';
import { attempt, tryOnce } from './retry';
import { fill, loadSettings, type Settings } from './settings';
import * as store from './store';
import type { Round } from './store';
import { renderTemplate } from './template';
import { DAYS, escapeMarkdown, formatDate, nextWeekly, rankEntries } from './text';
import { rewardWinner } from './winners';

const LOCK_SECONDS = 120;

// --- Opening ---------------------------------------------------------------------------------------

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const placeholders = (round: Round, config: Settings) => ({
  date: formatDate(round.startedAt, config.timeZone),
  day: DAYS[config.day]!,
  what: config.minRepoMonths ? `projects younger than ${plural(config.minRepoMonths, 'month')}` : 'new projects',
  count: config.winnerCount,
  subreddit: context.subredditName,
  template: renderTemplate(config.fields),
  projects: config.maxNominations ? `up to ${plural(config.maxNominations, 'project')}` : 'the projects you like',
  questions: config.fields.map((field) => field.label).join(', '),
});

function introText(round: Round, config: Settings): string {
  const values = placeholders(round, config);
  const howto = !config.fromComments ? HOW_TO_POST : config.onlyForm ? HOW_TO_FORM : HOW_TO_COMMENT;
  return fill(config.threadText, { ...values, howto: fill(howto, values) }).slice(0, 10_000);
}

/** The pinned comment that explains the megathread. It follows changes to the settings. */
async function updateIntro(round: Round, config: Settings): Promise<void> {
  if (!round.postId) return;
  const postId = round.postId;
  const text = introText(round, config);
  const intro = await store.getIntro(round.id);
  if (intro?.text === text) return;
  if (!intro && (await store.countUp(`intro:${round.id}`, 24)) > 5) return; // it may exist despite the errors
  await tryOnce('update pinned comment', async () => {
    if (intro) await (await reddit.getCommentById(intro.id)).edit({ text });
    const id = intro?.id ?? (await say(postId, text, { pin: true, lock: true })).id;
    await store.setIntro(round.id, { id, text });
    console.log(`[ROUND ${round.id}] ${intro ? 'Updated' : 'Posted'} the pinned comment (${text.length} characters)`);
  });
}

async function finishPost(post: Post, config: Settings): Promise<void> {
  await store.markOwnPost(post.id);
  await attempt('approve post', () => post.approve());
  if (config.pinThread) await attempt('pin post', () => post.sticky());
}

async function openRound(round: Round, config: Settings): Promise<Round> {
  await store.saveRound(round);
  await store.setCurrentRoundId(round.id);
  if (!round.postId) {
    const title = fill(config.threadTitle, placeholders(round, config)).slice(0, 300);
    const tries = await store.countUp(`open:${round.id}`, 24);
    const lost = tries > 1 ? await findLostPost(title, round.startedAt) : undefined;
    if (!lost && tries > 10) {
      console.warn(`[ROUND ${round.id}] The megathread can't be posted. Trying again tomorrow.`);
      return round;
    }
    const flairId = await findFlairId(config.threadFlair);
    const post = lost ?? (await reddit.submitCustomPost({
      subredditName: context.subredditName,
      title,
      entry: 'default',
      postData: { round: round.id },
      textFallback: {
        text: `All new projects of this week. Open this post in the Reddit app or on reddit.com to add yours and to nominate others. The top ${config.winnerCount} get their own post.`,
      },
      ...(flairId ? { flairId } : {}),
    }));
    round.postId = post.id;
    await store.saveRound(round);
    await finishPost(post, config);
    await attempt('sort comments', () => post.setSuggestedCommentSort('NEW'));
  }
  await updateIntro(round, config);
  round.status = 'open';
  await store.saveRound(round);
  console.log(`[ROUND ${round.id}] Open until ${new Date(round.endsAt).toISOString()}`);
  return round;
}

function newRound(id: number, config: Settings): Round {
  const now = Date.now();
  const endsAt = nextWeekly(now, config.day, config.hour, config.timeZone);
  return { id, status: 'opening', postId: null, startedAt: now, endsAt };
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
  const post = round.postId ? await findPost(round.postId) : null;
  if (post?.stickied) await attempt('unpin post', () => post.unsticky());
  round.status = 'closed';
  await store.saveRound(round);
  await store.expireRound(round.id);
  console.log(`[ROUND ${round.id}] Closed with ${entries.length} projects and ${winners.length} winners`);
}

/** Announce the results in the old megathread, together with a link to the new one */
async function announce(round: Round, config: Settings, next?: Round): Promise<void> {
  if (!round.postId || !(await store.once(`results:${round.id}`))) return;
  const postId = round.postId;
  const winners = (await store.getEntries(round.id))
    .filter((e) => e.rank !== null && e.state === 'active')
    .sort((a, b) => a.rank! - b.rank!);
  const votes = await store.getVotes(round.id);
  const list = winners.map(
    (w) => `${w.rank}. **${escapeMarkdown(w.title)}** by u/${w.author} (${plural(votes.get(w.id) ?? 0, 'nomination')})`
  );
  const text = [
    list.length ? "**This week's winners:**" : '**This week is over.**',
    ...(list.length ? [list.join('\n')] : [`No project reached the ${plural(config.minVotes, 'nomination')} needed to win.`]),
    ...(next?.postId ? [`Have a new project? Add it to the [current megathread](${postUrl(next.postId)}).`] : []),
  ].join('\n\n');
  await tryOnce('announce results', () => say(postId, text, { pin: true, lock: true }));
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
  const byFilter = by === 'automoderator' || ['reddit', 'automod_filtered'].includes(post.removedByCategory ?? '');
  const automatic = byFilter
    ? !(await store.isEdited(post.id)) // what the author wrote themself has to pass the filters
    : [...config.botAccounts, context.appSlug.toLowerCase()].includes(by);
  if (!automatic) return;
  if ((await store.countUp(`protect:${post.id}`, 24)) > 10) {
    console.warn(`[PROTECT] ${post.id} keeps getting removed (${by || post.removedByCategory}), leaving it alone`);
    return;
  }
  await attempt('approve own post', () => post.approve());
  console.log(`[PROTECT] Approved ${post.id} again (removed by ${by || post.removedByCategory})`);
}

/** Without its post a round can't go on, so if a moderator removes or deletes it, a new round starts */
async function replaceMissingPost(round: Round, config: Settings): Promise<Round | undefined> {
  const post = round.postId ? await findPost(round.postId) : null;
  if (post) await protectPost(post, config);
  if (post === undefined || (post && !post.removed)) return undefined;
  if ((await store.countUp('replace', 24)) > 3) {
    console.warn('[ROUND] The megathread keeps getting removed. Turn off "Active" in the settings to stop the app.');
    return undefined;
  }
  round.status = 'closed';
  await store.saveRound(round);
  await store.once(`results:${round.id}`); // nothing to announce
  console.log(`[ROUND ${round.id}] Its megathread is gone, starting a new round`);
  return openRound(newRound(round.id + 1, config), config);
}

/** Runs every minute, and right after installing or updating. `full` also reads the whole megathread. */
export async function tick(full: boolean): Promise<void> {
  await store.withLock('rounds', LOCK_SECONDS, async () => {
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
      round = (await replaceMissingPost(round, config)) ?? round;
      await updateIntro(round, config);
      await attempt('read megathread', () => syncThread(round!, config));
    }
    await addWaitingReplies(config);
    await checkWaitingPosts(config);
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
