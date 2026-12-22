// Everything the app keeps in Redis. Storage is per subreddit, so keys don't need a subreddit in them.
// All keys start with "v2:", because the first test version used the same names for something else.
//
//   current                 number of the newest round (unset: there has never been one)
//   round:<n>               hash: Round
//   round:<n>:entries       zset: entry ID -> time added
//   round:<n>:votes         zset: entry ID -> votes
//   myvotes:<n>:<userId>    hash: entry ID -> "1"
//   thread:<postId>         number of the round a megathread belongs to
//   entry:<commentId>       hash: Entry. An entry's ID is the ID of its comment in the megathread
//   source:<postId>         entry ID, for entries made from a post
//   offer:<commentId>       Offer to move a removed post, made in this comment
//   moved:<postId>          "1" for posts the app took down to have them moved, "0" once a person approved it
//   waiting                 zset: accepted offers that came in while no round was open
//   reply:<commentId>       entry ID, for comments in an entry's discussion
//   notice:<commentId>      the app's reply to a comment that's missing something
//   waiting-posts           zset: posts whose repositories have to be checked again -> when
//   wins:<userId>           zset: entry ID -> time the offer ends
//   own                     zset: the app's own posts and the winners' posts -> time added
import { redis } from '@devvit/web/server';
import type { ClaimState, EntryState } from '../../shared/api';

export type T1 = `t1_${string}`;
export type T3 = `t3_${string}`;

/** opening: its posts are being created. closing: voting is over and the results are being handed out */
export type RoundStatus = 'opening' | 'open' | 'closing' | 'closed';

export type Round = {
  id: number;
  status: RoundStatus;
  /** The megathread: the post with the app, and the projects as its comments */
  postId: T3 | null;
  startedAt: number;
  endsAt: number;
};

export type Entry = {
  id: T1;
  round: number;
  state: EntryState;
  authorId: string;
  author: string;
  avatar: string | null;
  title: string;
  link: string | null;
  summary: string;
  body: string;
  addedAt: number;
  comments: number;
  rank: number | null;
  claim: ClaimState | null;
  winnerPostId: T3 | null;
  /** The removed post this entry was made from, if it didn't come from a comment */
  sourcePostId: T3 | null;
};

const KEEP_SECONDS = 70 * 24 * 60 * 60;

const roundKey = (n: number) => `v2:round:${n}`;
const entriesKey = (n: number) => `v2:round:${n}:entries`;
const votesKey = (n: number) => `v2:round:${n}:votes`;
const myVotesKey = (n: number, userId: string) => `v2:myvotes:${n}:${userId}`;
const entryKey = (id: string) => `v2:entry:${id}`;
const sourceKey = (postId: string) => `v2:source:${postId}`;
const replyKey = (id: string) => `v2:reply:${id}`;
const noticeKey = (id: string) => `v2:notice:${id}`;
const threadKey = (postId: string) => `v2:thread:${postId}`;
const winsKey = (userId: string) => `v2:wins:${userId}`;
const offerKey = (id: string) => `v2:offer:${id}`;
const movedKey = (postId: string) => `v2:moved:${postId}`;
const WAITING = 'v2:waiting';
const WAITING_POSTS = 'v2:waiting-posts';
const OWN = 'v2:own';

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);

// --- Locks -------------------------------------------------------------------------------------

/** Run `fn` unless someone else holds the lock. Returns undefined if it didn't run. */
export async function withLock<T>(name: string, seconds: number, fn: () => Promise<T>): Promise<T | undefined> {
  const key = `v2:lock:${name}`;
  const token = Math.random().toString(36).slice(2);
  await redis.set(key, token, { nx: true, expiration: new Date(Date.now() + seconds * 1000) });
  if ((await redis.get(key)) !== token) return undefined;
  try {
    return await fn();
  } finally {
    if ((await redis.get(key)) === token) await redis.del(key);
  }
}

/** True the first time it's called for `name` */
export async function once(name: string): Promise<boolean> {
  const token = Math.random().toString(36).slice(2);
  await redis.set(`v2:once:${name}`, token, { nx: true, expiration: inDays(70) });
  return (await redis.get(`v2:once:${name}`)) === token;
}

export async function countUp(name: string, hours: number): Promise<number> {
  const count = await redis.incrBy(`v2:count:${name}`, 1);
  if (count === 1) await redis.expire(`v2:count:${name}`, hours * 3600);
  return count;
}

// --- Rounds ------------------------------------------------------------------------------------

export async function getCurrentRoundId(): Promise<number> {
  return Number((await redis.get('v2:current')) ?? 0);
}

export async function setCurrentRoundId(id: number): Promise<void> {
  await redis.set('v2:current', String(id));
}

export async function getRound(id: number): Promise<Round | undefined> {
  if (!id) return undefined;
  const h = await redis.hGetAll(roundKey(id));
  if (!h?.status) return undefined;
  return {
    id,
    status: h.status as RoundStatus,
    postId: (h.postId as T3) || null,
    startedAt: Number(h.startedAt),
    endsAt: Number(h.endsAt),
  };
}

export async function getCurrentRound(): Promise<Round | undefined> {
  return getRound(await getCurrentRoundId());
}

export async function saveRound(round: Round): Promise<void> {
  await redis.hSet(roundKey(round.id), {
    status: round.status,
    postId: round.postId ?? '',
    startedAt: String(round.startedAt),
    endsAt: String(round.endsAt),
  });
  if (round.postId) await redis.set(threadKey(round.postId), String(round.id), { expiration: inDays(70) });
}

export async function getRoundByPost(postId: string): Promise<Round | undefined> {
  return getRound(Number((await redis.get(threadKey(postId))) ?? 0));
}

/** The app's pinned comment in the megathread */
export type Intro = { id: T1; text: string };

export async function getIntro(round: number): Promise<Intro | undefined> {
  const json = await redis.get(`v2:round:${round}:intro`);
  return json ? (JSON.parse(json) as Intro) : undefined;
}

export async function setIntro(round: number, intro: Intro): Promise<void> {
  await redis.set(`v2:round:${round}:intro`, JSON.stringify(intro), { expiration: inDays(30) });
}

/** A closed round's data goes away by itself after ten weeks */
export async function expireRound(id: number): Promise<void> {
  const keys = [roundKey(id), entriesKey(id), votesKey(id)];
  await Promise.all(keys.map((key) => redis.expire(key, KEEP_SECONDS)));
}

// --- Entries -----------------------------------------------------------------------------------

function serialize(entry: Partial<Entry>): Record<string, string> {
  const h: Record<string, string> = {};
  for (const [key, value] of Object.entries(entry)) {
    if (key !== 'id' && value !== undefined) h[key] = value === null ? '' : String(value);
  }
  return h;
}

export async function getEntry(id: string): Promise<Entry | undefined> {
  const h = await redis.hGetAll(entryKey(id));
  if (!h?.state) return undefined;
  return {
    id: id as T1,
    round: Number(h.round),
    state: h.state as EntryState,
    authorId: h.authorId ?? '',
    author: h.author ?? '',
    avatar: h.avatar || null,
    title: h.title ?? '',
    link: h.link || null,
    summary: h.summary ?? '',
    body: h.body ?? '',
    addedAt: Number(h.addedAt),
    comments: Math.max(0, Number(h.comments ?? 0)),
    rank: h.rank ? Number(h.rank) : null,
    claim: (h.claim as ClaimState) || null,
    winnerPostId: (h.winnerPostId as T3) || null,
    sourcePostId: (h.sourcePostId as T3) || null,
  };
}

export async function createEntry(entry: Entry): Promise<void> {
  await redis.hSet(entryKey(entry.id), serialize(entry));
  await redis.expire(entryKey(entry.id), KEEP_SECONDS);
  await redis.zAdd(entriesKey(entry.round), { member: entry.id, score: entry.addedAt });
  if (entry.sourcePostId) await redis.set(sourceKey(entry.sourcePostId), entry.id, { expiration: inDays(70) });
}

export async function getEntryBySource(postId: string): Promise<Entry | undefined> {
  const id = await redis.get(sourceKey(postId));
  return id ? getEntry(id) : undefined;
}

export async function updateEntry(id: string, changes: Partial<Entry>): Promise<void> {
  await redis.hSet(entryKey(id), serialize(changes));
}

/** Count a comment in an entry's discussion. Replies to replies count as well. */
export async function addReply(commentId: string, parentId: string): Promise<void> {
  const entryId = (await getEntry(parentId)) ? parentId : await redis.get(replyKey(parentId));
  if (!entryId || !(await getEntry(entryId)) || (await redis.get(replyKey(commentId)))) return;
  await redis.set(replyKey(commentId), entryId, { expiration: inDays(70) });
  await redis.hIncrBy(entryKey(entryId), 'comments', 1);
}

export async function removeReply(commentId: string): Promise<void> {
  const entryId = await redis.get(replyKey(commentId));
  if (!entryId) return;
  await redis.del(replyKey(commentId));
  if (await getEntry(entryId)) await redis.hIncrBy(entryKey(entryId), 'comments', -1);
}

export async function getEntries(round: number): Promise<Entry[]> {
  const ids = await redis.zRange(entriesKey(round), 0, -1, { by: 'rank' });
  const entries = await Promise.all(ids.map(({ member }) => getEntry(member)));
  return entries.filter((e): e is Entry => e !== undefined);
}

/** Remember a project that was removed, so deleting its comment doesn't clear the way to add it again */
const refusedKey = (round: number, authorId: string, project: string) => `refused:${round}:${authorId}:${project}`;
export const refuse = (round: number, authorId: string, project: string) =>
  setFlag(refusedKey(round, authorId, project), '1', 14 * 24 * 60);
export const isRefused = async (round: number, authorId: string, project: string) =>
  (await getFlag(refusedKey(round, authorId, project))) !== undefined;

/** Forget an entry completely, e.g. because its author deleted the comment */
export async function deleteEntry(entry: Entry): Promise<void> {
  await redis.zRem(entriesKey(entry.round), [entry.id]);
  await redis.zRem(votesKey(entry.round), [entry.id]);
  if (entry.authorId) await redis.zRem(winsKey(entry.authorId), [entry.id]);
  await redis.del(entryKey(entry.id));
  if (entry.sourcePostId) await redis.del(sourceKey(entry.sourcePostId));
}

export async function getNotice(commentId: string): Promise<{ id: T1; text: string } | undefined> {
  const json = await redis.get(noticeKey(commentId));
  return json ? (JSON.parse(json) as { id: T1; text: string }) : undefined;
}

export async function setNotice(commentId: string, notice: { id: T1; text: string } | null): Promise<void> {
  if (notice) await redis.set(noticeKey(commentId), JSON.stringify(notice), { expiration: inDays(70) });
  else await redis.del(noticeKey(commentId));
}

/** Remember that the app asked a post's author whether it may add their project */
export type Offer = {
  postId: T3;
  /** What the author already answered, if something was still missing */
  answers: string;
};

/** Set while a user's project is being posted, so its comment isn't mistaken for one that skipped the form */
export const markPosting = (userId: string) => setFlag(`posting:${userId}`, '1', 2);
/** The same for a winner's post */
export const markPublishing = (userId: string) => setFlag(`publishing:${userId}`, '1', 2);
export const isPublishing = async (userId: string) => (await getFlag(`publishing:${userId}`)) !== undefined;
export const isPosting = async (userId: string) => (await getFlag(`posting:${userId}`)) !== undefined;

export async function saveOffer(commentId: string, offer: Offer): Promise<void> {
  await redis.set(offerKey(commentId), JSON.stringify(offer), { expiration: inDays(30) });
}

export async function getOffer(commentId: string): Promise<Offer | undefined> {
  const json = await redis.get(offerKey(commentId));
  return json ? (JSON.parse(json) as Offer) : undefined;
}

export async function closeOffer(commentId: string): Promise<void> {
  await redis.del(offerKey(commentId));
}

/** Posts whose repositories couldn't be checked, to try again later */
export async function addWaitingPost(postId: string, minutes: number): Promise<void> {
  await redis.zAdd(WAITING_POSTS, { member: postId, score: Date.now() + minutes * 60_000 });
}

export async function takeWaitingPosts(): Promise<T3[]> {
  const rows = await redis.zRange(WAITING_POSTS, 0, Date.now(), { by: 'score' });
  if (rows.length) await redis.zRem(WAITING_POSTS, rows.map((row) => row.member));
  return rows.map((row) => row.member as T3);
}

/** Posts the app took down to have them moved. They stay removed, whatever other bots do. */
export async function markMoved(postId: string): Promise<void> {
  await redis.set(movedKey(postId), '1', { expiration: inDays(30) });
}

export async function isMoved(postId: string): Promise<boolean> {
  const moved = await redis.get(movedKey(postId));
  return moved === '1' || (moved === undefined && (await getEntryBySource(postId)) !== undefined);
}

export const mayStay = async (postId: string) => (await redis.get(movedKey(postId))) === '0';

/** A person approved the post, so from now on it's left alone */
export async function letStay(postId: string): Promise<void> {
  await redis.set(movedKey(postId), '0', { expiration: inDays(30) });
}

export async function addWaitingReply(commentId: string): Promise<void> {
  await redis.zAdd(WAITING, { member: commentId, score: Date.now() });
}

export async function takeWaitingReplies(): Promise<T1[]> {
  const rows = await redis.zRange(WAITING, 0, -1, { by: 'rank' });
  if (rows.length) await redis.zRem(WAITING, rows.map((row) => row.member));
  return rows.map((row) => row.member as T1);
}

// --- Votes -------------------------------------------------------------------------------------

export async function setVote(round: number, entryId: string, userId: string, on: boolean): Promise<void> {
  const key = myVotesKey(round, userId);
  // The hash decides whether anything changed, so double clicks and retries can't count twice
  if (on) {
    if (await redis.hSetNX(key, entryId, '1')) {
      await redis.zIncrBy(votesKey(round), entryId, 1);
      await redis.expire(key, KEEP_SECONDS);
    }
  } else if (await redis.hDel(key, [entryId])) {
    await redis.zIncrBy(votesKey(round), entryId, -1);
  }
}

export async function getVotes(round: number): Promise<Map<string, number>> {
  const rows = await redis.zRange(votesKey(round), 0, -1, { by: 'rank' });
  return new Map(rows.map((row) => [row.member, row.score]));
}

export async function getMyVotes(round: number, userId: string): Promise<Set<string>> {
  return new Set(Object.keys((await redis.hGetAll(myVotesKey(round, userId))) ?? {}));
}

// --- Wins --------------------------------------------------------------------------------------

export async function addWin(userId: string, entryId: string, until: number): Promise<void> {
  await redis.zAdd(winsKey(userId), { member: entryId, score: until });
  await redis.expire(winsKey(userId), KEEP_SECONDS);
}

export async function removeWin(userId: string, entryId: string): Promise<void> {
  await redis.zRem(winsKey(userId), [entryId]);
}

export async function getWins(userId: string): Promise<{ entryId: string; until: number }[]> {
  const rows = await redis.zRange(winsKey(userId), Date.now(), Number.MAX_SAFE_INTEGER, { by: 'score' });
  return rows.map((row) => ({ entryId: row.member, until: row.score }));
}

// --- Posts other bots must leave alone -------------------------------------------------------------

export async function markOwnPost(postId: string): Promise<void> {
  await redis.zAdd(OWN, { member: postId, score: Date.now() });
  await redis.zRemRangeByScore(OWN, 0, Date.now() - KEEP_SECONDS * 1000);
}

/** A winner's post whose text isn't the one people nominated */
export const markEdited = (postId: string) => setFlag(`edited:${postId}`, '1', 70 * 24 * 60);
export const isEdited = async (postId: string) => (await getFlag(`edited:${postId}`)) !== undefined;

export async function isOwnPost(postId: string): Promise<boolean> {
  return (await redis.zScore(OWN, postId)) !== undefined;
}

export async function getOwnPostsSince(time: number): Promise<T3[]> {
  const rows = await redis.zRange(OWN, time, Number.MAX_SAFE_INTEGER, { by: 'score' });
  return rows.map((row) => row.member as T3);
}

// --- Flags -----------------------------------------------------------------------------------------

export async function getFlag(name: string): Promise<string | undefined> {
  return redis.get(`v2:flag:${name}`);
}

export async function setFlag(name: string, value: string, minutes: number): Promise<void> {
  await redis.set(`v2:flag:${name}`, value, { expiration: new Date(Date.now() + minutes * 60_000) });
}
