import { createDevvitTest } from '@devvit/test/server/vitest';
import { afterEach, expect, vi } from 'vitest';
import type { InitResponse, PublishResponse, VoteResponse } from '../src/shared/api';
import { app } from '../src/server/app';
import { sweepDeleted } from '../src/server/core/intake';
import { endNow, start, tick } from '../src/server/core/rounds';
import * as store from '../src/server/core/store';
import { fakeReddit } from './fakeReddit';

const settings = {
  sourceAccounts: 'asimovs-auditor',
  sourcePhrases: 'New Project Megathread',
  intakeFlairs: 'New Project',
  minVotes: 2,
  winnerFlairId: 'flair-1',
};
// The current user is "t2_author", the author of the fake posts, or "t2_voter"
const asAuthor = createDevvitTest({ userId: 't2_author', username: 'author', settings });
const asVoter = createDevvitTest({ userId: 't2_voter', username: 'voter', settings });
const manual = createDevvitTest({ settings: { ...settings, autoStart: false } });
const auto = createDevvitTest({ settings: { ...settings, winnerMode: ['auto'] } });

afterEach(() => void vi.useRealTimers());

async function call<T>(path: string, body?: unknown): Promise<{ status: number; data: T & { error?: string } }> {
  const res = await app.request(
    path,
    body === undefined ? {} : { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }
  );
  return { status: res.status, data: (await res.json()) as T & { error?: string } };
}

const auditorComment = (postId: string, body = 'Please use the [current New Project Megathread](x) instead') =>
  call('/internal/triggers/comment-submit', {
    comment: { id: 't1_auditor', postId, parentId: postId, body },
    author: { name: 'Asimovs-Auditor' },
  });

const vote = async (entryId: string, voters: number) => {
  const { round } = (await store.getEntry(entryId))!;
  for (let i = 0; i < voters; i++) await store.setVote(round, entryId, `t2_v${i}`, true);
};

/** Move past the end of the current round */
async function toRoundEnd() {
  const round = (await store.getCurrentRound())!;
  vi.useFakeTimers({ now: round.endsAt + 60_000, toFake: ['Date'] });
  return round;
}

asAuthor('a removal by the source account becomes an entry with its own comment', async () => {
  const world = fakeReddit();
  const post = world.addPost({ title: 'Cool [thing]' });
  await auditorComment(post.id);
  expect(await store.getEntry(post.id)).toBeUndefined(); // not started yet

  const round = (await start())!;
  expect(world.posts.get(round.postId)!.stickied).toBe(true);
  await auditorComment(post.id);
  await auditorComment(post.id); // events can arrive twice

  const entry = (await store.getEntry(post.id))!;
  expect(entry).toMatchObject({ state: 'active', round: 1, link: 'https://github.com/someone/project' });
  const inRound = world.comments.filter((c) => c.parentId === round.postId);
  expect(inRound).toHaveLength(1);
  expect(inRound[0]!.body).toContain('Cool \\[thing\\]');
  expect(world.comments.filter((c) => c.parentId === post.id)).toHaveLength(1);
});

asAuthor('other comments, other accounts and filtered posts are ignored', async () => {
  const world = fakeReddit();
  await start();
  const post = world.addPost({});
  await auditorComment(post.id, 'If AI was used, please reply');
  await call('/internal/triggers/comment-submit', {
    comment: { id: 't1_z', postId: post.id, parentId: post.id, body: 'New Project Megathread' },
    author: { name: 'random' },
  });
  expect(await store.getEntry(post.id)).toBeUndefined();

  const spam = world.addPost({ removedByCategory: 'reddit' });
  await auditorComment(spam.id);
  expect(await store.getEntry(spam.id)).toBeUndefined();
});

asAuthor('one project per author and round, and late projects wait', async () => {
  const world = fakeReddit();
  const round = (await start())!;
  const [a, b, late] = [world.addPost({}), world.addPost({}), world.addPost({ authorId: 't2_late' })];
  await auditorComment(a.id);
  await auditorComment(b.id);
  expect(await store.getEntry(b.id)).toBeUndefined();

  vi.useFakeTimers({ now: round.endsAt - 3_600_000, toFake: ['Date'] });
  await auditorComment(late.id);
  expect(await store.getEntry(late.id)).toMatchObject({ state: 'queued', round: 2, commentId: null });

  vi.setSystemTime(round.endsAt + 60_000);
  await tick();
  const entry = (await store.getEntry(late.id))!;
  expect(entry.state).toBe('active');
  expect(world.comments.find((c) => c.id === entry.commentId)!.postId).toBe((await store.getRound(2))!.postId);
});

asAuthor('flaired posts are removed and added', async () => {
  const world = fakeReddit();
  await start();
  const post = world.addPost({ removed: false, removedByCategory: undefined });
  await call('/internal/triggers/post-submit', {
    post: { id: post.id, linkFlair: { text: 'New Project' } },
    author: { name: 'author' },
  });
  expect(post.removed).toBe(true);
  expect((await store.getEntry(post.id))!.state).toBe('active');
});

asVoter('votes count once, can be taken back, and stop when the round ends', async () => {
  const world = fakeReddit();
  await start();
  const post = world.addPost({});
  await auditorComment(post.id);
  const url = `/api/entries/${post.id}/vote`;

  expect((await call<VoteResponse>(url, { on: true })).data).toEqual({ voted: true, votes: 1 });
  expect((await call<VoteResponse>(url, { on: true })).data.votes).toBe(1);
  expect((await call<VoteResponse>(url, { on: false })).data.votes).toBe(0);
  expect((await call<VoteResponse>(url, { on: false })).data.votes).toBe(0);
  await toRoundEnd();
  expect((await call(url, { on: true })).status).toBe(400);
});

asVoter('new accounts cannot vote', async () => {
  const world = fakeReddit();
  world.user.createdAt = new Date();
  await start();
  const post = world.addPost({});
  await auditorComment(post.id);
  const res = await call(`/api/entries/${post.id}/vote`, { on: true });
  expect(res.data.error).toContain('7 days old');
  expect((await store.getVotes(1)).get(post.id)).toBeUndefined();
});

asVoter("others can't withdraw or publish a project", async () => {
  const world = fakeReddit();
  await start();
  const post = world.addPost({});
  await auditorComment(post.id);
  expect((await call(`/api/entries/${post.id}/withdraw`, {})).status).toBe(400);
  await vote(post.id, 3);
  await toRoundEnd();
  await tick();
  expect((await call(`/api/entries/${post.id}/publish`, { title: 'x', body: post.body })).status).toBe(400);
  expect(world.submitPost).not.toHaveBeenCalled();
});

asAuthor("authors can't vote for themselves but can withdraw", async () => {
  const world = fakeReddit();
  await start();
  const post = world.addPost({});
  await auditorComment(post.id);
  expect((await call(`/api/entries/${post.id}/vote`, { on: true })).data.error).toContain('own project');
  expect((await call(`/api/entries/${post.id}/withdraw`, {})).status).toBe(200);
  expect((await call<InitResponse>('/api/init')).data.entries).toEqual([]);
});

asAuthor('the top 3 win, get a message, and the author can publish once', async () => {
  const world = fakeReddit();
  const round = (await start())!;
  const posts = [4, 5, 2, 1, 3].map((votes, i) => ({
    votes,
    post: world.addPost({ authorId: i === 1 ? 't2_author' : `t2_a${i}`, authorName: i === 1 ? 'author' : `a${i}` }),
  }));
  for (const { post, votes } of posts) {
    await auditorComment(post.id);
    await vote(post.id, votes);
  }
  await toRoundEnd();
  await tick();
  await tick(); // running again changes nothing

  const ranks = await Promise.all(posts.map(async ({ post }) => (await store.getEntry(post.id))!.rank));
  expect(ranks).toEqual([2, 1, null, null, 3]);
  expect(world.messages.map((m) => m.to)).toEqual(['author', 'a0', 'a4']);
  expect((await store.getRound(1))!.status).toBe('closed');
  expect((await store.getCurrentRound())!.id).toBe(2);
  expect(world.posts.get(round.postId)!.stickied).toBe(false);
  expect(world.comments.filter((c) => c.body.includes('The winners are'))).toHaveLength(1);

  const winner = posts[1]!.post;
  const init = (await call<InitResponse>('/api/init')).data;
  expect(init.wins).toMatchObject([{ entryId: winner.id, rank: 1 }]);

  const url = `/api/entries/${winner.id}/publish`;
  expect((await call(url, { title: 'Buy this', body: 'https://spam.example' })).data.error).toContain('Keep the link');
  const done = await call<PublishResponse>(url, { title: 'Better title', body: winner.body });
  const published = world.posts.get(done.data.postId)!;
  expect(published).toMatchObject({ title: 'Better title', runAs: 'USER' });
  expect(world.setPostFlair).toHaveBeenCalledWith(expect.objectContaining({ flairTemplateId: 'flair-1' }));
  expect((await call(url, { title: 'Again', body: winner.body })).status).toBe(400);
  expect(world.submitPost).toHaveBeenCalledTimes(1);
});

asAuthor('offers run out', async () => {
  const world = fakeReddit();
  const round = (await start())!;
  const post = world.addPost({});
  await auditorComment(post.id);
  await vote(post.id, 2);
  await toRoundEnd();
  await tick();
  vi.setSystemTime(round.endsAt + 7 * 86_400_000 + 60_000);
  expect((await call<InitResponse>('/api/init')).data.wins).toEqual([]);
  expect((await call(`/api/entries/${post.id}/publish`, { title: 'x', body: post.body })).status).toBe(400);
});

auto('in automatic mode the app publishes winners with credit', async () => {
  const world = fakeReddit();
  await start();
  const post = world.addPost({ body: '', url: 'https://example.com/app' });
  await auditorComment(post.id);
  await vote(post.id, 2);
  await toRoundEnd();
  await tick();
  const entry = (await store.getEntry(post.id))!;
  const published = world.posts.get(entry.winnerPostId!)!;
  expect(published.runAs).toBe('APP');
  expect(published.body).toContain('u/author');
  expect(published.body).toContain('https://example.com/app');
  expect(world.messages).toEqual([]);
});

asAuthor('a new post appears every week, even if nothing was submitted', async () => {
  const world = fakeReddit();
  await start();
  await toRoundEnd();
  await tick();
  expect((await store.getCurrentRound())!.id).toBe(2);
  expect(world.posts.size).toBe(2);
  expect(world.comments).toHaveLength(0);
});

asAuthor('the first round starts by itself at the scheduled time, then weekly', async () => {
  const world = fakeReddit();
  const titles = () => [...world.posts.values()].map((p) => p.title);
  const tickAt = async (date: string) => {
    vi.useFakeTimers({ now: Date.parse(date), toFake: ['Date'] });
    await tick();
  };
  await tickAt('2026-12-15T12:00Z');
  await tickAt('2026-12-17T22:55Z');
  expect(titles()).toEqual([]);
  await tickAt('2026-12-17T23:00Z');
  await tickAt('2026-12-24T22:55Z');
  expect(titles()).toEqual(['New Project Showcase - Week of 17 Dec 2026']);
  await tickAt('2026-12-24T23:00Z');
  expect(titles()).toHaveLength(2);
  expect(titles()[1]).toBe('New Project Showcase - Week of 24 Dec 2026');
});

manual('it stays off when automatic start is turned off', async () => {
  const world = fakeReddit();
  await tick();
  vi.useFakeTimers({ now: Date.now() + 8 * 86_400_000, toFake: ['Date'] });
  await tick();
  expect(world.posts.size).toBe(0);
});

asAuthor('an interrupted closing is finished by the next tick', async () => {
  const world = fakeReddit();
  await start();
  const post = world.addPost({});
  await auditorComment(post.id);
  await vote(post.id, 2);
  const round = await toRoundEnd();
  await store.saveRound({ ...round, status: 'closing' });
  await store.updateEntry(post.id, { rank: 1 });
  await tick();
  expect(world.messages).toHaveLength(1);
  expect((await store.getCurrentRound())!.id).toBe(2);
});

asAuthor('stopping ends the round and ignores new projects until it is started again', async () => {
  const world = fakeReddit();
  await start();
  expect(await endNow(false)).toBe('stopped');
  await tick();
  const post = world.addPost({});
  await auditorComment(post.id);
  expect(await store.getEntry(post.id)).toBeUndefined();
  expect((await start())!.id).toBe(2);
});

asAuthor('posts of the showcase are protected from source accounts, but not from people', async () => {
  const world = fakeReddit();
  const round = (await start())!;
  const removedBy = (name: string) =>
    call('/internal/triggers/mod-action', {
      action: 'removelink', moderator: { name }, targetPost: { id: round.postId },
    });
  await removedBy('a-human');
  expect(world.approve).not.toHaveBeenCalled();
  for (let i = 0; i < 5; i++) await removedBy('asimovs-auditor');
  expect(world.approve).toHaveBeenCalledTimes(3);
  await auditorComment(round.postId, 'Your post has been temporarily removed');
  expect(world.remove).toHaveBeenCalledWith('t1_auditor', false);
});

asAuthor('moderators remove and restore an entry through its comment', async () => {
  const world = fakeReddit();
  await start();
  const post = world.addPost({});
  await auditorComment(post.id);
  const { commentId } = (await store.getEntry(post.id))!;
  const act = (action: string) =>
    call('/internal/triggers/mod-action', { action, moderator: { name: 'mod' }, targetComment: { id: commentId } });
  await act('removecomment');
  expect((await store.getEntry(post.id))!.state).toBe('removed');
  await act('approvecomment');
  expect((await store.getEntry(post.id))!.state).toBe('active');
});

asAuthor('deleted posts and accounts are forgotten, moderator removals are not', async () => {
  const world = fakeReddit();
  await start();
  const [a, b] = [world.addPost({}), world.addPost({ authorId: 't2_b', authorName: 'b' })];
  await auditorComment(a.id);
  await auditorComment(b.id);
  await call('/internal/triggers/post-delete', { postId: a.id, source: 3 });
  expect(await store.getEntry(a.id)).toBeDefined();
  const { commentId } = (await store.getEntry(a.id))!;
  await call('/internal/triggers/post-delete', { postId: a.id, source: 1 });
  expect(await store.getEntry(a.id)).toBeUndefined();
  expect(world.comments.find((c) => c.id === commentId)!.deleted).toBe(true);

  b.authorName = '[deleted]';
  vi.useFakeTimers({ now: (Math.floor(Date.now() / 43_200_000) + 1) * 43_200_000 + 3_600_000, toFake: ['Date'] });
  await sweepDeleted();
  expect(await store.getEntry(b.id)).toBeUndefined();
});

asVoter('comments are read from Reddit and posted as the user', async () => {
  const world = fakeReddit();
  const round = (await start())!;
  const post = world.addPost({});
  await auditorComment(post.id);
  const { commentId } = (await store.getEntry(post.id))!;
  const url = `/api/entries/${post.id}/comments`;

  const added = await call<{ comment: { id: string } }>(url, { text: ' Nice! ' });
  expect(world.comments.at(-1)).toMatchObject({ body: 'Nice!', runAs: 'USER', parentId: commentId, postId: round.postId });
  await call(url, { text: 'Agreed', parentId: added.data.comment.id });
  world.addComment({ parentId: commentId, postId: round.postId, body: 'bad', removed: true });

  const { data } = await call<{ comments: { body: string; replies: { body: string }[] }[] }>(url);
  expect(data.comments).toHaveLength(1);
  expect(data.comments[0]!.replies[0]!.body).toBe('Agreed');

  const elsewhere = world.addComment({ postId: 't3_other', parentId: 't3_other' });
  expect((await call(url, { text: 'x', parentId: elsewhere.id })).status).toBe(400);
  expect((await call(url, { text: '   ' })).status).toBe(400);
});
