// Everything the app keeps in Redis. Storage is per subreddit, so keys don't need a subreddit in them.
//
//   round:current           number of the newest round (unset: the showcase was never started)
//   round:<n>               hash: Round
//   round:<n>:entries       zset: entry ID -> time added
//   round:<n>:votes         zset: entry ID -> votes
//   myvotes:<n>:<userId>    hash: entry ID -> "1"
//   entry:<postId>          hash: Entry. An entry's ID is the ID of the post it was made from
//   comment:<commentId>     entry ID, for the comment that stands for an entry in the round's post
//   wins:<userId>           zset: entry ID -> time the offer ends
//   own:<postId>            set for posts the source accounts must leave alone (rounds and winners)
import { redis } from '@devvit/web/server';
import type { ClaimState, EntryState } from '../../shared/api';

export type T1 = `t1_${string}`;
export type T3 = `t3_${string}`;

/** closing: the round is over and its results are being handed out */
export type RoundStatus = 'open' | 'closing' | 'closed';

export type Round = {
  id: number;
  status: RoundStatus;
  postId: T3;
  startedAt: number;
  endsAt: number;
};

export type Entry = {
  id: T3;
  round: number;
  state: EntryState;
  authorId: string;
  author: string;
  title: string;
  body: string;
  link: string | null;
  addedAt: number;
  commentId: T1 | null;
  comments: number;
  rank: number | null;
  claim: ClaimState | null;
  winnerPostId: T3 | null;
};

const KEEP_SECONDS = 70 * 24 * 60 * 60;

const roundKey = (n: number) => `round:${n}`;
const entriesKey = (n: number) => `round:${n}:entries`;
const votesKey = (n: number) => `round:${n}:votes`;
const myVotesKey = (n: number, userId: string) => `myvotes:${n}:${userId}`;
const entryKey = (id: string) => `entry:${id}`;
const commentKey = (id: string) => `comment:${id}`;
const winsKey = (userId: string) => `wins:${userId}`;
const ownKey = (id: string) => `own:${id}`;

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);

// --- Locks -------------------------------------------------------------------------------------

/** Run `fn` unless someone else holds the lock. Returns undefined if it didn't run. */
export async function withLock<T>(name: string, seconds: number, fn: () => Promise<T>): Promise<T | undefined> {
  const key = `lock:${name}`;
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
  await redis.set(`once:${name}`, token, { nx: true, expiration: inDays(70) });
  return (await redis.get(`once:${name}`)) === token;
}

export async function countUp(name: string, hours: number): Promise<number> {
  const count = await redis.incrBy(`count:${name}`, 1);
  if (count === 1) await redis.expire(`count:${name}`, hours * 3600);
  return count;
}

// --- Rounds ------------------------------------------------------------------------------------

export async function getCurrentRoundId(): Promise<number> {
  return Number((await redis.get('round:current')) ?? 0);
}

export async function setCurrentRoundId(id: number): Promise<void> {
  await redis.set('round:current', String(id));
}

export async function getRound(id: number): Promise<Round | undefined> {
  if (!id) return undefined;
  const h = await redis.hGetAll(roundKey(id));
  if (!h?.postId) return undefined;
  return {
    id,
    status: h.status as RoundStatus,
    postId: h.postId as T3,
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
    postId: round.postId,
    startedAt: String(round.startedAt),
    endsAt: String(round.endsAt),
  });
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
    id: id as T3,
    round: Number(h.round),
    state: h.state as EntryState,
    authorId: h.authorId ?? '',
    author: h.author ?? '',
    title: h.title ?? '',
    body: h.body ?? '',
    link: h.link || null,
    addedAt: Number(h.addedAt),
    commentId: (h.commentId as T1) || null,
    comments: Math.max(0, Number(h.comments ?? 0)),
    rank: h.rank ? Number(h.rank) : null,
    claim: (h.claim as ClaimState) || null,
    winnerPostId: (h.winnerPostId as T3) || null,
  };
}

export async function createEntry(entry: Entry): Promise<void> {
  await redis.hSet(entryKey(entry.id), serialize(entry));
  await redis.expire(entryKey(entry.id), KEEP_SECONDS);
  await redis.zAdd(entriesKey(entry.round), { member: entry.id, score: entry.addedAt });
}

export async function updateEntry(id: string, changes: Partial<Entry>): Promise<void> {
  await redis.hSet(entryKey(id), serialize(changes));
}

export async function countComment(id: string): Promise<void> {
  await redis.hIncrBy(entryKey(id), 'comments', 1);
}

export async function getEntries(round: number): Promise<Entry[]> {
  const ids = await redis.zRange(entriesKey(round), 0, -1, { by: 'rank' });
  const entries = await Promise.all(ids.map(({ member }) => getEntry(member)));
  return entries.filter((e): e is Entry => e !== undefined);
}

/** Forget an entry completely, e.g. because its author deleted the post */
export async function deleteEntry(entry: Entry): Promise<void> {
  await redis.zRem(entriesKey(entry.round), [entry.id]);
  await redis.zRem(votesKey(entry.round), [entry.id]);
  if (entry.authorId) await redis.zRem(winsKey(entry.authorId), [entry.id]);
  const keys = [entryKey(entry.id), commentsCacheKey(entry.id)];
  if (entry.commentId) keys.push(commentKey(entry.commentId));
  await redis.del(...keys);
}

export async function linkComment(commentId: string, entryId: string): Promise<void> {
  await redis.set(commentKey(commentId), entryId, { expiration: inDays(70) });
}

export async function getEntryIdByComment(commentId: string): Promise<string | undefined> {
  return redis.get(commentKey(commentId));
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

// --- Posts the source accounts must leave alone --------------------------------------------------

export async function markOwnPost(postId: string): Promise<void> {
  await redis.set(ownKey(postId), '1', { expiration: inDays(70) });
}

export async function isOwnPost(postId: string): Promise<boolean> {
  return (await redis.get(ownKey(postId))) !== undefined;
}

// --- Small caches --------------------------------------------------------------------------------

const commentsCacheKey = (entryId: string) => `cache:comments:${entryId}`;

export async function getCachedComments(entryId: string): Promise<string | undefined> {
  return redis.get(commentsCacheKey(entryId));
}

export async function cacheComments(entryId: string, json: string): Promise<void> {
  await redis.set(commentsCacheKey(entryId), json, { expiration: new Date(Date.now() + 20_000) });
}

export async function dropCachedComments(entryId: string): Promise<void> {
  await redis.del(commentsCacheKey(entryId));
}

export async function getFlag(name: string): Promise<string | undefined> {
  return redis.get(`flag:${name}`);
}

export async function cacheFlag(name: string, value: string, minutes: number): Promise<void> {
  await redis.set(`flag:${name}`, value, { expiration: new Date(Date.now() + minutes * 60_000) });
}

/** Flags without an end time */
export async function setFlag(name: string, value: string): Promise<void> {
  await redis.set(`flag:${name}`, value);
}

export async function clearFlag(name: string): Promise<void> {
  await redis.del(`flag:${name}`);
}
