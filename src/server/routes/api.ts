// Called by the web view. Everything here can be called by any user, so every request is checked.
import { context, reddit } from '@devvit/web/server';
import { Hono, type Context } from 'hono';
import {
  MAX_BODY_LENGTH,
  MAX_TITLE_LENGTH,
  type AddRequest,
  type AddResponse,
  type EntryView,
  type ErrorResponse,
  type InitResponse,
  type PublishRequest,
  type PublishResponse,
  type VoteRequest,
  type VoteResponse,
  type WinView,
} from '../../shared/api';
import { addFromForm, purgeEntry, refreshUpvotes } from '../core/projects';
import { commentUrl, isBanned, postUrl } from '../core/reddit';
import { loadSettings, type Settings } from '../core/settings';
import * as store from '../core/store';
import type { Entry, Round } from '../core/store';
import { fieldKind } from '../core/template';
import { mentionsLink } from '../core/text';
import { draftBody, publishWinner, UserError } from '../core/winners';

export const api = new Hono();

api.onError((error, c) => {
  if (error instanceof UserError) return c.json<ErrorResponse>({ error: error.message }, 400);
  console.error(`[ERROR] ${c.req.method} ${c.req.path}:`, error);
  return c.json<ErrorResponse>({ error: 'Something went wrong. Please try again.' }, 500);
});

function requireUser(): string {
  if (!context.userId) throw new UserError('Log in to Reddit to do that.');
  return context.userId;
}

/** For everything that shows up in the community */
async function requireMember(): Promise<{ id: string; name: string }> {
  const id = requireUser();
  const name = context.username ?? (await reddit.getCurrentUsername());
  if (!name) throw new UserError('Log in to Reddit to do that.');
  if (await isBanned(name)) throw new UserError("You can't take part because you're banned from this community.");
  return { id, name };
}

async function requireEntry(c: Context): Promise<{ entry: Entry; round: Round }> {
  const entry = await store.getEntry(c.req.param('id') ?? '');
  const round = entry && (await store.getRound(entry.round));
  if (!entry || !round || entry.state !== 'active') {
    throw new UserError('This project is no longer in the megathread.');
  }
  return { entry, round };
}

const isOpen = (round: Round) => round.status === 'open' && Date.now() < round.endsAt;

async function requireVoter(userId: string, config: Settings): Promise<void> {
  if (!config.minAccountAgeDays && !config.minKarma) return;
  const flag = `voter:${userId}:${config.minAccountAgeDays}:${config.minKarma}`;
  if (await store.getFlag(flag)) return;
  const user = await reddit.getCurrentUser();
  if (!user) throw new UserError('Log in to Reddit to do that.');
  if (Date.now() - user.createdAt.getTime() < config.minAccountAgeDays * 86_400_000) {
    throw new UserError(`Your account must be at least ${config.minAccountAgeDays} days old to nominate projects here.`);
  }
  if (user.linkKarma + user.commentKarma < config.minKarma) {
    throw new UserError(`You need at least ${config.minKarma} karma to nominate projects here.`);
  }
  await store.setFlag(flag, '1', 24 * 60);
}

/**
 * Nominate, then count: checking first would let several requests at once slip past the limit. Projects that were
 * taken out of the megathread don't use up a nomination.
 */
async function nominate(userId: string, entry: Entry, round: Round, config: Settings): Promise<void> {
  const before = await store.getMyVotes(round.id, userId);
  await store.setVote(round.id, entry.id, userId, true);
  if (!config.maxNominations || before.has(entry.id)) return;
  const mine = await store.getMyVotes(round.id, userId);
  const used = (await store.getEntries(round.id)).filter((e) => e.state === 'active' && mine.has(e.id)).length;
  if (used <= config.maxNominations) return;
  await store.setVote(round.id, entry.id, userId, false);
  throw new UserError(
    config.maxNominations === 1
      ? 'You can only nominate one project a week. Take your nomination back first.'
      : `You can only nominate ${config.maxNominations} projects a week. Take one back first.`
  );
}

async function getWinViews(userId: string): Promise<WinView[]> {
  const wins = await Promise.all(
    (await store.getWins(userId)).map(async ({ entryId, until }): Promise<WinView | undefined> => {
      const entry = await store.getEntry(entryId);
      if (!entry || entry.state !== 'active' || entry.claim !== 'offered') return undefined;
      return {
        entryId,
        title: entry.title,
        body: draftBody(entry),
        link: entry.link,
        rank: entry.rank ?? 1,
        claimUntil: until,
      };
    })
  );
  return wins.filter((win): win is WinView => win !== undefined);
}

api.get('/init', async (c) => {
  const { userId, postId } = context;
  // The preview in the feed is loaded by everyone who scrolls past, so it doesn't get the long texts
  const brief = c.req.query('brief') !== undefined;
  const [config, current] = await Promise.all([loadSettings(), store.getCurrentRound()]);
  // A post always shows its own round, so old posts turn into result pages
  const shown = Number((context.postData as { round?: number } | undefined)?.round ?? current?.id ?? 0);
  const round = shown === current?.id ? current : await store.getRound(shown);

  let entries: EntryView[] = [];
  if (round) {
    if (isOpen(round) && !brief) {
      // The app still opens if Reddit is slow or fails, just with the last known numbers
      const refresh = refreshUpvotes(round).catch((e) => console.error('[ERROR] Reading upvotes:', e));
      await Promise.race([refresh, new Promise((resolve) => setTimeout(resolve, 2000))]);
    }
    const [all, votes, mine] = await Promise.all([
      store.getEntries(round.id),
      store.getVotes(round.id),
      userId ? store.getMyVotes(round.id, userId) : new Set<string>(),
    ]);
    const countsVisible = config.showVotes || !isOpen(round);
    entries = all
      .filter((entry) => entry.state === 'active')
      .map((entry) => ({
        id: entry.id,
        title: entry.title,
        author: entry.author,
        avatar: entry.avatar,
        link: entry.link,
        summary: brief ? entry.summary.slice(0, 120) : entry.summary,
        body: brief ? '' : entry.body,
        addedAt: entry.addedAt,
        votes: countsVisible ? (votes.get(entry.id) ?? 0) : null,
        upvotes: entry.upvotes,
        comments: entry.comments,
        url: commentUrl(round.postId ?? '', entry.id),
        voted: mine.has(entry.id),
        mine: userId !== undefined && entry.authorId === userId,
        rank: entry.rank,
        winnerPostUrl: entry.winnerPostId && postUrl(entry.winnerPostId),
      }));
  }

  return c.json<InitResponse>({
    subreddit: context.subredditName,
    username: context.username ?? null,
    round: round
      ? {
          open: isOpen(round),
          endsAt: round.endsAt,
          winnerCount: config.winnerCount,
          minVotes: config.minVotes,
          maxNominations: config.maxNominations,
        }
      : null,
    entries,
    fields: config.fields.map((field) => ({ ...field, kind: fieldKind(field, config.fields) })),
    wins: userId ? await getWinViews(userId) : [],
    currentUrl: current?.postId && current.postId !== postId ? postUrl(current.postId) : null,
    winnersPublishedByApp: config.winnerMode === 'auto',
  });
});

api.post('/entries', async (c) => {
  const user = await requireMember();
  const round = await store.getCurrentRound();
  if (!round?.postId || !isOpen(round)) throw new UserError('This week is over. Open the current megathread instead.');
  const config = await loadSettings();
  const { answers } = await c.req.json<AddRequest>();
  const entry = await addFromForm(user, answers, round, config);
  return c.json<AddResponse>({ id: entry.id, waiting: entry.state !== 'active' });
});

api.post('/entries/:id/vote', async (c) => {
  const { id: userId } = await requireMember();
  const { entry, round } = await requireEntry(c);
  const { on } = await c.req.json<VoteRequest>();
  if (typeof on !== 'boolean') throw new UserError('Please try again.');
  if (!isOpen(round)) throw new UserError('Nominations for this week are closed.');
  if (entry.authorId === userId) throw new UserError("You can't nominate your own project.");
  const config = await loadSettings();
  if (on) {
    await requireVoter(userId, config);
    await nominate(userId, entry, round, config);
  } else {
    await store.setVote(round.id, entry.id, userId, false);
  }
  const votes = config.showVotes ? ((await store.getVotes(round.id)).get(entry.id) ?? 0) : null;
  return c.json<VoteResponse>({ voted: on, votes });
});

api.post('/entries/:id/withdraw', async (c) => {
  const userId = requireUser();
  const { entry, round } = await requireEntry(c);
  if (entry.authorId !== userId) throw new UserError('This is not your project.');
  if (!isOpen(round)) throw new UserError('This week is already over.');
  await purgeEntry(entry);
  return c.json({ ok: true });
});

api.post('/entries/:id/publish', async (c) => {
  const { id: userId } = await requireMember();
  const { entry, round } = await requireEntry(c);
  if (entry.authorId !== userId) throw new UserError('This is not your project.');
  const win = (await store.getWins(userId)).find((w) => w.entryId === entry.id);
  if (!win || entry.claim !== 'offered') throw new UserError('This offer is no longer open.');

  const input = await c.req.json<PublishRequest>();
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (!title || title.length > MAX_TITLE_LENGTH) {
    throw new UserError(`The title must have 1 to ${MAX_TITLE_LENGTH} characters.`);
  }
  if (!body || body.length > MAX_BODY_LENGTH) {
    throw new UserError(`The text must have 1 to ${MAX_BODY_LENGTH} characters.`);
  }
  // People nominated this project, so the post has to be about it
  if (entry.link && !mentionsLink(body, entry.link)) {
    throw new UserError(`Keep the link to your project in the text: ${entry.link}`);
  }
  const postId = await publishWinner(entry, round, await loadSettings(), { title, body, runAs: 'USER' });
  return c.json<PublishResponse>({ url: postUrl(postId) });
});
