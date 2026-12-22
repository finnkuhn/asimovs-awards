import { createDevvitTest } from '@devvit/test/server/vitest';
import { redis } from '@devvit/web/server';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import type { AddResponse, InitResponse, PublishResponse, VoteResponse } from '../src/shared/api';
import { app } from '../src/server/app';
import { sweepOldRounds } from '../src/server/core/projects';
import { endNow, tick } from '../src/server/core/rounds';
import * as store from '../src/server/core/store';
import { APP, fakeReddit, type FakeComment, type FakePost } from './fakeReddit';

const settings = { onlyForm: false, minVotes: 2, postFlairs: 'New Project' };
// The current user is "author", who posts the projects, or "voter"
const asAuthor = createDevvitTest({ userId: 't2_author', username: 'author', settings });
const asVoter = createDevvitTest({ userId: 't2_voter', username: 'voter', settings });
const auto = createDevvitTest({ settings: { ...settings, winnerMode: ['auto'] } });
const off = createDevvitTest({ settings: { ...settings, active: false } });
const onlyComments = createDevvitTest({ settings: { ...settings, source: ['comments'] } });
const limited = createDevvitTest({ userId: 't2_voter', username: 'voter', settings: { ...settings, maxNominations: 2 } });
const withForm = createDevvitTest({ userId: 't2_author', username: 'author', settings: { ...settings, onlyForm: true } });
const onlyPosts = createDevvitTest({ settings: { ...settings, source: ['posts'] } });

const NOW = Date.parse('2026-12-28T12:00Z'); // a Monday
const setTime = (time: number) => vi.useFakeTimers({ now: time, toFake: ['Date'] });
beforeEach(() => void setTime(NOW));
afterEach(() => void vi.useRealTimers());

const template = (name = 'Stash', link = 'https://github.com/a/stash') =>
  `* **Project Name:** ${name}\n* **Repo/Website Link:** ${link}\n* **Description:** Backs up\n* **Deployment:** Docker\n* **AI Involvement:** None`;

async function call<T>(path: string, body?: unknown): Promise<{ status: number; data: T & { error?: string } }> {
  const res = await app.request(
    path,
    body === undefined ? {} : { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }
  );
  return { status: res.status, data: (await res.json()) as T & { error?: string } };
}
const trigger = (name: string, body: unknown) => call(`/internal/triggers/${name}`, body);
const init = async () => (await call<InitResponse>('/api/init')).data;

async function setUp() {
  const world = fakeReddit();
  await tick(true);
  const round = (await store.getCurrentRound())!;
  const threadId = round.postId!;

  const comment = async (fields: Record<string, unknown> = {}) => {
    const c = world.addComment({
      postId: threadId, parentId: threadId, body: template(), authorId: 't2_author', authorName: 'author', ...fields,
    });
    await trigger('comment-create', { comment: { id: c.id }, author: { name: c.authorName } });
    return c;
  };
  const act = (action: string, target: FakeComment, name = 'mod') =>
    trigger('mod-action', { action, moderator: { name }, targetComment: { id: target.id } });
  const auditor = (post: FakePost, body = 'Please use the [current New Project Megathread](x) instead') =>
    trigger('comment-submit', {
      comment: { id: 't1_auditor', postId: post.id, parentId: post.id, body },
      author: { name: 'Asimovs-Auditor' },
    });
  const repliesTo = (id: string) => world.comments.filter((c) => c.parentId === id && c.authorName === APP);
  return { world, round, threadId, comment, act, auditor, repliesTo };
}

const state = async (id: string) => (await store.getEntry(id))?.state;
const vote = async (id: string, voters: number) => {
  const { round } = (await store.getEntry(id))!;
  for (let i = 0; i < voters; i++) await store.setVote(round, id, `t2_v${i}`, true);
};
const toEnd = async () => void setTime((await store.getCurrentRound())!.endsAt + 20_000);

// --- The weekly posts ---

asAuthor('the megathread appears right after installing, pinned and explained, and then every Friday', async () => {
  const world = fakeReddit();
  await trigger('app-install', {});
  await tick(false); // no second one
  const [thread] = [...world.posts.values()];
  expect(world.posts.size).toBe(1);
  expect(thread!.title).toBe('New Project Megathread - Week of 28 Dec 2026');
  expect(thread!.stickied).toBe(true);
  const [intro] = world.comments;
  expect(intro).toMatchObject({ parentId: thread!.id, authorName: APP });
  expect(intro!.distinguish).toHaveBeenCalledWith(true);
  expect(intro!.lock).toHaveBeenCalled();
  expect(intro!.body).toContain('**Nominate** the projects you like in the post above. Every Friday, the top 3 get their own post.');
  expect(intro!.body.length).toBeLessThan(700);
  expect(intro!.body).not.toMatch(/\{\w+\}/);

  setTime(Date.parse('2026-12-31T22:59Z'));
  await tick(true);
  expect(world.posts.size).toBe(1);
  setTime(Date.parse('2026-12-31T23:00Z'));
  await tick(true);
  await tick(true);
  expect(world.posts.size).toBe(2);
  expect([...world.posts.values()].at(-1)!.title).toBe('New Project Megathread - Week of 1 Jan 2027');
  expect(thread!.stickied).toBe(false);
});

off('nothing is posted while the app is turned off', async () => {
  const world = fakeReddit();
  await tick(true);
  expect(world.posts.size).toBe(0);
});

asAuthor('an interrupted start is finished without posting twice', async () => {
  const world = fakeReddit();
  world.submitCustomPost.mockRejectedValueOnce(new Error('Reddit is down') as never);
  await tick(true).catch(() => {});
  expect((await store.getCurrentRound())!.status).toBe('opening');
  await tick(true);
  await tick(true);
  expect((await store.getCurrentRound())!.status).toBe('open');
  expect(world.posts.size).toBe(1);
  expect(world.comments).toHaveLength(1);
});

asAuthor('a post that Reddit made despite an error is used instead of posting again', async () => {
  const world = fakeReddit();
  world.submitCustomPost.mockImplementationOnce((async (o: { title: string }) => {
    world.addPost({ title: o.title, authorName: APP, removed: false, createdAt: new Date() });
    throw new Error('500 Internal Server Error');
  }) as never);
  await tick(true).catch(() => {});
  await tick(true);
  expect(world.posts.size).toBe(1);
  expect((await store.getCurrentRound())!.status).toBe('open');
});

asAuthor('it stops trying when nothing can be posted', async () => {
  const world = fakeReddit();
  world.submitCustomPost.mockRejectedValue(new Error('Posting is restricted') as never);
  for (let i = 0; i < 30; i++) await tick(true).catch(() => {});
  expect(world.submitCustomPost.mock.calls.length).toBeLessThanOrEqual(10);
});

asAuthor('a comment is never posted twice because of an error', async () => {
  const { world } = await setUp();
  world.sendPrivateMessage.mockRejectedValue(new Error('500 Internal Server Error') as never);
  const { comment } = { comment: world.comments };
  const c = world.addComment({ postId: comment[0]!.postId, parentId: comment[0]!.postId, body: template(), authorId: 't2_author', authorName: 'author' });
  await trigger('comment-create', { comment: { id: c.id }, author: { name: 'author' } });
  await vote(c.id, 2);
  await toEnd();
  await tick(false);
  expect(world.sendPrivateMessage).toHaveBeenCalledTimes(1);
});

asAuthor('its posts are approved again after a bot or filter removes them, but not after a person does', async () => {
  const { world, threadId, auditor } = await setUp();
  const thread = world.posts.get(threadId)!;
  Object.assign(thread, { removed: true, removedBy: 'asimovs-auditor', removedByCategory: 'moderator' });
  await trigger('mod-action', { action: 'removelink', moderator: { name: 'asimovs-auditor' }, targetPost: { id: threadId } });
  expect(thread.removed).toBe(false);

  await auditor(thread, 'Your post has been temporarily removed');
  expect(world.remove).toHaveBeenCalledWith('t1_auditor', false);

  Object.assign(thread, { removed: true, removedBy: undefined, removedByCategory: 'automod_filtered' });
  await tick(false);
  expect(thread.removed).toBe(false);

  Object.assign(thread, { removed: true, removedBy: 'a-human', removedByCategory: 'moderator' });
  await tick(false);
  expect(thread.removed).toBe(true);
});

asAuthor('a deleted megathread is replaced by a new one, without winners', async () => {
  const { world, threadId, comment } = await setUp();
  await vote((await comment()).id, 5);
  await world.posts.get(threadId)!.delete();
  await tick(true);
  const round = (await store.getCurrentRound())!;
  expect(round).toMatchObject({ id: 2, status: 'open' });
  expect(round.postId).not.toBe(threadId);
  expect(world.messages).toEqual([]);
});

// --- Projects from the megathread ---

asAuthor('a filled-in template becomes an approved project that links to its comment', async () => {
  const { comment, threadId, repliesTo } = await setUp();
  const c = await comment();
  await trigger('comment-create', { comment: { id: c.id }, author: { name: 'author' } }); // events can arrive twice
  const { entries } = await init();
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ title: 'Stash', link: 'https://github.com/a/stash', author: 'author', mine: true });
  expect(entries[0]!.url).toContain(`/comments/${threadId.slice(3)}/comment/${c.id.slice(3)}/`);
  expect(c.approve).toHaveBeenCalledTimes(1);
  expect(repliesTo(c.id)).toHaveLength(0);
});

asAuthor('an incomplete one gets a single reply, which goes once it is fixed', async () => {
  const { comment, repliesTo } = await setUp();
  const c = await comment({ body: template().replace('None', '') });
  expect(await state(c.id)).toBeUndefined();
  expect(repliesTo(c.id)[0]!.body).toContain('**AI Involvement**');
  setTime(NOW + 10 * 60_000);
  await tick(true);
  expect(repliesTo(c.id)).toHaveLength(1);

  c.body = template();
  await trigger('comment-update', { comment: { id: c.id }, author: { name: 'author' } });
  expect(await state(c.id)).toBe('active');
  expect(repliesTo(c.id)).toHaveLength(0);

  c.body = 'never mind';
  await trigger('comment-update', { comment: { id: c.id }, author: { name: 'author' } });
  expect(await state(c.id)).toBe('incomplete');
});

asAuthor('people chatting in the thread are left alone', async () => {
  const { comment, repliesTo } = await setUp();
  const c = await comment({ body: 'Great idea, thanks mods!' });
  expect(repliesTo(c.id)).toHaveLength(0);
  expect(c.approve).not.toHaveBeenCalled();
});

asAuthor('removed comments are never used until a moderator approves them', async () => {
  const { comment, act } = await setUp();
  const held = await comment({ removed: true });
  setTime(NOW + 10 * 60_000);
  await tick(true);
  expect(await state(held.id)).toBeUndefined();
  expect(held.approve).not.toHaveBeenCalled();
  await act('approvecomment', held); // Reddit may still say it's removed
  expect(await state(held.id)).toBe('active');
  held.removed = false;

  await vote(held.id, 2);
  await act('removecomment', held);
  held.removed = true;
  expect((await init()).entries).toEqual([]);
  held.removed = false;
  await act('approvecomment', held);
  expect((await init()).entries[0]!.votes).toBe(2);
});

asAuthor('the regular check catches everything that events missed', async () => {
  const { world, comment, threadId } = await setUp();
  const [a, b] = [await comment(), await comment({ body: template('Other', 'https://github.com/a/other') })];
  const missed = world.addComment({
    postId: threadId, parentId: threadId, body: template('Third', 'https://github.com/a/third'), authorId: 't2_x', authorName: 'x',
  });
  a.removed = true;
  await b.delete();
  await tick(true);
  expect(await state(missed.id)).toBeUndefined(); // too new, Reddit may still be checking it
  setTime(NOW + 10 * 60_000);
  await tick(true);
  expect(await state(a.id)).toBe('removed');
  expect(await state(b.id)).toBeUndefined();
  expect(await state(missed.id)).toBe('active');
});

asAuthor('the same project counts once, and there is a limit per person', async () => {
  const { comment, repliesTo } = await setUp();
  await comment();
  const again = await comment({ body: template('Again', 'http://www.github.com/a/stash/') });
  expect(repliesTo(again.id)[0]!.body).toContain('already in');
  for (const n of [2, 3]) await comment({ body: template(`P${n}`, `https://github.com/a/p${n}`) });
  const fourth = await comment({ body: template('P4', 'https://github.com/a/p4') });
  expect(repliesTo(fourth.id)[0]!.body).toContain('up to 3 projects');
  expect((await init()).entries).toHaveLength(3);
});

asAuthor('replies are counted at any depth', async () => {
  const { comment, act } = await setUp();
  const c = await comment();
  const reply = await comment({ parentId: c.id, body: 'Nice', authorName: 'x', authorId: 't2_x' });
  await comment({ parentId: reply.id, body: 'Thanks' });
  expect((await init()).entries[0]!.comments).toBe(2);
  await act('removecomment', reply);
  await trigger('comment-delete', { commentId: reply.id, source: 3 });
  expect((await init()).entries[0]!.comments).toBe(1);
});

onlyPosts('comments are not used when only posts are allowed', async () => {
  const { comment } = await setUp();
  expect(await state((await comment()).id)).toBeUndefined();
});

// --- Projects from removed posts ---

asAuthor('a removed post is only added after its author agrees and answers what is missing', async () => {
  const { world, auditor, comment, threadId, repliesTo } = await setUp();
  const post = world.addPost({ title: 'My tool', body: 'It does things. https://github.com/a/tool' });
  await auditor(post);
  await auditor(post);
  const offers = repliesTo(post.id);
  expect(offers).toHaveLength(1);
  expect(offers[0]!.body).toContain('* **AI Involvement:**');
  expect(offers[0]!.body).not.toContain('**Description:**');
  expect((await init()).entries).toEqual([]);

  const reply = (fields: object) => comment({ postId: post.id, parentId: offers[0]!.id, ...fields });
  await reply({ body: 'Deployment: x\nAI Involvement: y', authorId: 't2_other', authorName: 'other' });
  await reply({ body: 'What is this?' });
  expect((await init()).entries).toEqual([]);

  const first = await reply({ body: 'yes\n\nDeployment: Docker' });
  const question = repliesTo(first.id)[0]!;
  expect(question.body).toContain('AI Involvement');
  expect(question.body).not.toContain('Deployment');
  await comment({ postId: post.id, parentId: question.id, body: '**AI Involvement:** None' });

  const [entry] = (await init()).entries;
  expect(entry).toMatchObject({ title: 'My tool', link: 'https://github.com/a/tool', mine: true });
  expect(entry!.body).toMatch(/It does things[\s\S]*Docker[\s\S]*None/);
  const inThread = world.comments.find((c) => c.id === entry!.id)!;
  expect(inThread).toMatchObject({ parentId: threadId, authorName: APP });
  expect(inThread.body).toContain('u/author');
  expect(post.removed).toBe(true);

  await comment({ parentId: entry!.id, body: 'Remove' });
  expect((await init()).entries).toEqual([]);
  expect(inThread.authorName).toBe('[deleted]');
});

asAuthor('an author can decline, and nothing happens without an answer', async () => {
  const { world, auditor, comment, repliesTo } = await setUp();
  const post = world.addPost({ body: `${template()}` });
  await auditor(post);
  const offer = repliesTo(post.id)[0]!;
  expect(offer.body).toContain('reply **yes**');
  const reply = (body: string) => comment({ postId: post.id, parentId: offer.id, body });
  await reply('No thanks');
  await reply('yes');
  expect((await init()).entries).toEqual([]);
});

asAuthor('other removals, spam and strangers do not lead to an offer', async () => {
  const { world, auditor, repliesTo } = await setUp();
  const [a, b, c] = [world.addPost({}), world.addPost({ removedByCategory: 'reddit' }), world.addPost({})];
  await auditor(a, 'If AI was used, please reply');
  await auditor(b);
  await trigger('comment-submit', {
    comment: { id: 't1_z', postId: c.id, parentId: c.id, body: 'New Project Megathread' }, author: { name: 'random' },
  });
  expect([a, b, c].flatMap((p) => repliesTo(p.id))).toEqual([]);
});

asAuthor('flaired posts are removed and their author is asked', async () => {
  const { world, repliesTo } = await setUp();
  const post = world.addPost({ removed: false, removedByCategory: undefined });
  await trigger('post-submit', { post: { id: post.id, linkFlair: { text: 'New Project' } }, author: { name: 'author' } });
  expect(post.removed).toBe(true);
  expect(repliesTo(post.id)).toHaveLength(1);
});

asAuthor('a moved post stays removed when the Auditor approves it, but not when a person does', async () => {
  const { world, comment, repliesTo } = await setUp();
  world.user.getModPermissionsForSubreddit = async () => ['all'];
  // Removed by the Auditor until its author answers the AI question
  const post = world.addPost({ body: template(), removed: true, removedBy: 'asimovs-auditor' });
  await call('/internal/menu/offer', { targetId: post.id });
  expect(post.remove).toHaveBeenCalledTimes(1);

  const approve = (name: string, id: string = post.id) =>
    trigger('mod-action', { action: 'approvelink', moderator: { name }, targetPost: { id } });
  await approve('asimovs-auditor');
  expect(world.remove).toHaveBeenCalledWith(post.id, false);

  // Also once the project is in the megathread
  await comment({ postId: post.id, parentId: repliesTo(post.id)[0]!.id, body: 'yes' });
  expect((await init()).entries).toHaveLength(1);

  world.remove.mockClear();
  await approve('asimovs-auditor', world.addPost({}).id); // any other post
  await approve('a-human');
  await approve('asimovs-auditor'); // the person's decision stands
  expect(world.remove).not.toHaveBeenCalled();
});

asAuthor("the Auditor's short removal message leads to an offer as well", async () => {
  const { world, auditor, repliesTo } = await setUp();
  const post = world.addPost({});
  await auditor(post, 'Your post was removed because the project is too new to be posted on its own (see rule 6).');
  expect(repliesTo(post.id)).toHaveLength(1);
});

asAuthor('posts by other bots are left alone', async () => {
  const { world, auditor, repliesTo } = await setUp();
  world.user.getModPermissionsForSubreddit = async () => ['all'];
  const post = world.addPost({ authorName: 'Asimovs-Auditor', authorId: 't2_bot', removed: false });
  await auditor(post);
  await call('/internal/menu/offer', { targetId: post.id });
  expect(repliesTo(post.id)).toEqual([]);
  expect(post.remove).not.toHaveBeenCalled();
});

onlyComments('posts are ignored when only comments are allowed', async () => {
  const { world, auditor, repliesTo } = await setUp();
  const post = world.addPost({});
  await auditor(post);
  expect(repliesTo(post.id)).toEqual([]);
});

asAuthor('deleting the original post takes the project out', async () => {
  const { world, auditor, comment, repliesTo } = await setUp();
  const post = world.addPost({ body: template() });
  await auditor(post);
  await comment({ postId: post.id, parentId: repliesTo(post.id)[0]!.id, body: 'Yes please' });
  expect((await init()).entries).toHaveLength(1);
  await trigger('post-delete', { postId: post.id, source: 3 }); // a moderator's removal
  expect((await init()).entries).toHaveLength(1);
  await trigger('post-delete', { postId: post.id, source: 1 });
  expect((await init()).entries).toEqual([]);
});

// --- Voting ---

asVoter('votes count once, can be taken back, and stop at the end of the week', async () => {
  const { comment } = await setUp();
  const url = `/api/entries/${(await comment()).id}/vote`;
  expect((await call<VoteResponse>(url, { on: true })).data).toEqual({ voted: true, votes: 1 });
  expect((await call<VoteResponse>(url, { on: true })).data.votes).toBe(1);
  expect((await call<VoteResponse>(url, { on: false })).data.votes).toBe(0);
  expect((await call<VoteResponse>(url, { on: false })).data.votes).toBe(0);
  await toEnd();
  expect((await call(url, { on: true })).status).toBe(400);
});

limited('people can nominate up to the limit, and get one back when a project is gone', async () => {
  const { comment, act } = await setUp();
  const [a, b, c] = [
    await comment(),
    await comment({ body: template('B', 'https://github.com/a/b') }),
    await comment({ body: template('C', 'https://github.com/a/c') }),
  ];
  const nominate = (x: FakeComment, on = true) => call<VoteResponse>(`/api/entries/${x.id}/vote`, { on });
  await nominate(a);
  await nominate(b);
  expect((await nominate(b)).status).toBe(200); // the same one again
  expect((await nominate(c)).data.error).toContain('only nominate 2 projects');
  expect((await init()).entries.map((e) => e.votes).sort()).toEqual([0, 1, 1]);
  expect((await init()).round!.maxNominations).toBe(2);

  await nominate(a, false);
  expect((await nominate(c)).status).toBe(200);
  await act('removecomment', b);
  expect((await nominate(a)).status).toBe(200);
});

limited('several nominations at once cannot slip past the limit', async () => {
  const { comment } = await setUp();
  const all = await Promise.all([1, 2, 3, 4, 5].map((n) => comment({
    body: template(`P${n}`, `https://github.com/a/p${n}`), authorId: `t2_p${n}`, authorName: `p${n}`,
  })));
  await Promise.all(all.map((c) => call(`/api/entries/${c.id}/vote`, { on: true })));
  const total = (await init()).entries.reduce((n, e) => n + e.votes!, 0);
  expect(total).toBeLessThanOrEqual(2);
});

asVoter('new accounts cannot vote, and strangers cannot touch a project', async () => {
  const { world, comment } = await setUp();
  const c = await comment();
  world.user.createdAt = new Date();
  expect((await call(`/api/entries/${c.id}/vote`, { on: true })).data.error).toContain('7 days old');
  expect((await call(`/api/entries/${c.id}/withdraw`, {})).status).toBe(400);
  await vote(c.id, 3);
  await toEnd();
  await tick(false);
  expect((await call(`/api/entries/${c.id}/publish`, { title: 'x', body: template() })).status).toBe(400);
});

asAuthor("authors can't vote for themselves", async () => {
  const { comment } = await setUp();
  const c = await comment();
  expect((await call(`/api/entries/${c.id}/vote`, { on: true })).data.error).toContain('own project');
});

// --- The form ---

const ANSWERS = ['Stash', 'github.com/a/stash', 'Backs up.\n\nAI Involvement: tricky', 'Docker', 'None'];
const add = (answers: unknown) => call<AddResponse>('/api/entries', { answers });

withForm("the form posts a comment from the user's account and adds the project", async () => {
  const { world, threadId, repliesTo } = await setUp();
  expect((await init()).fields.map((f) => f.kind)).toEqual(['title', 'link', 'text', 'text', 'text']);
  const { data } = await add(ANSWERS);
  const [entry] = (await init()).entries;
  expect(entry).toMatchObject({ id: data.id, title: 'Stash', link: 'https://github.com/a/stash', author: 'author', mine: true });
  const c = world.comments.find((x) => x.id === data.id)!;
  expect(c).toMatchObject({ runAs: 'USER', parentId: threadId });
  expect(c.body).toContain('**AI Involvement:** None');

  // Its event arrives like any other comment's
  await trigger('comment-create', { comment: { id: c.id }, author: { name: 'author' } });
  setTime(NOW + 10 * 60_000);
  await tick(true);
  expect(c.removed).toBe(false);
  expect(repliesTo(c.id)).toHaveLength(0);
  expect((await init()).entries).toHaveLength(1);

  expect((await call(`/api/entries/${c.id}/withdraw`, {})).status).toBe(200);
  expect((await init()).entries).toEqual([]);
  expect(c.removed || c.authorName === '[deleted]').toBe(true);
});

withForm('before approval by Reddit the app posts it and names the author', async () => {
  const { world } = await setUp();
  const { data } = await add(ANSWERS); // the fake Reddit posts as the app
  const c = world.comments.find((x) => x.id === data.id)!;
  expect(c.authorName).toBe(APP);
  expect(c.body).toMatch(/^Project by u\/author\n/);
  await tick(true);
  expect((await init()).entries).toHaveLength(1);
});

withForm('the form checks what it gets', async () => {
  await setUp();
  expect((await add(['Stash', 'soon', 'x', 'y', 'z'])).data.error).toContain('Repo/Website Link');
  expect((await add('nonsense')).data.error).toContain('Project Name');
  expect((await add(['A', 'https://a.b/c', 'x'.repeat(9_600), 'y', 'z'])).data.error).toContain('too long');
  expect((await add(ANSWERS)).status).toBe(200);
  expect((await add(ANSWERS)).data.error).toContain('already in');
  await toEnd();
  expect((await add(['B', 'https://a.b/c', 'x', 'y', 'z'])).data.error).toContain('week is over');
  expect((await init()).entries).toHaveLength(1);
});

withForm('banned users cannot add, nominate or publish', async () => {
  const { world, comment } = await setUp();
  const other = await comment({ parentId: 't1_none', authorId: 't2_x', authorName: 'x' });
  world.banned.push('author');
  for (const [path, body] of [
    ['/api/entries', { answers: ANSWERS }],
    [`/api/entries/${other.id}/vote`, { on: true }],
    [`/api/entries/${other.id}/publish`, { title: 'x', body: 'y' }],
  ] as const) {
    expect((await call(path, body)).data.error).toContain('banned');
  }
});

withForm('deleting a removed comment does not clear the way to add the project again', async () => {
  const { world, act } = await setUp();
  const { data } = await add(ANSWERS);
  const c = world.comments.find((x) => x.id === data.id)!;
  await act('removecomment', c);
  await c.delete();
  await trigger('comment-delete', { commentId: c.id, source: 1 });
  expect((await add(ANSWERS)).data.error).toContain('was removed');
  expect((await add(['Other', 'https://a.b/c', 'x', 'y', 'z'])).status).toBe(200);
});

withForm('a project held by a filter waits for a moderator', async () => {
  const { world, act } = await setUp();
  world.nextComment.removed = true;
  world.nextComment.authorName = 'author';
  world.nextComment.authorId = 't2_author';
  const { data } = await add(ANSWERS);
  expect(data.waiting).toBe(true);
  expect((await init()).entries).toEqual([]);
  const c = world.comments.find((x) => x.id === data.id)!;
  c.removed = false;
  await act('approvecomment', c);
  expect((await init()).entries).toHaveLength(1);
});

withForm('other top-level comments are removed and explained, except from moderators', async () => {
  const { world, comment, act, repliesTo } = await setUp();
  const c = await comment();
  expect(c.removed).toBe(true);
  expect(repliesTo(c.id)[0]!.body).toContain('**Add project**');
  expect((await init()).entries).toEqual([]);

  world.moderators.push('mod');
  expect((await comment({ body: 'Rules reminder', authorName: 'mod', authorId: 't2_mod' })).removed).toBe(false);

  const { data } = await add(ANSWERS);
  const reply = await comment({ parentId: data.id, body: 'Nice one', authorName: 'x', authorId: 't2_x' });
  expect(reply.removed).toBe(false);

  // A moderator can overrule it
  const other = await comment({ body: template('Other', 'https://github.com/a/other') });
  other.removed = false;
  other.approved = true;
  await act('approvecomment', other);
  setTime(NOW + 10 * 60_000);
  await tick(true);
  expect(other.removed).toBe(false);
  expect((await init()).entries.map((e) => e.title).sort()).toEqual(['Other', 'Stash']);
  expect(repliesTo(other.id)).toHaveLength(0);
});

for (const byApp of [true, false]) {
  const whose = byApp ? "the app's" : "the author's own";
  withForm(`authors can delete a project that is ${whose} comment, in every way there is`, async () => {
    const { world, comment } = await setUp();
    const addOne = async () => {
      if (!byApp) Object.assign(world.nextComment, { authorName: 'author', authorId: 't2_author' });
      const { data } = await add(ANSWERS);
      expect((await init()).entries).toHaveLength(1);
      return world.comments.find((c) => c.id === data.id)!;
    };
    const expectGone = async (c: FakeComment) => {
      setTime(Date.now() + 10 * 60_000);
      await tick(true); // the regular check must not bring it back
      expect((await init()).entries).toEqual([]);
      expect(c.removed || c.authorName === '[deleted]').toBe(true);
    };

    const first = await addOne(); // the button in the app
    expect((await call(`/api/entries/${first.id}/withdraw`, {})).status).toBe(200);
    await expectGone(first);

    const second = await addOne(); // replying "remove", which only works for the author
    await comment({ parentId: second.id, body: 'remove', authorName: 'x', authorId: 't2_x' });
    expect((await init()).entries).toHaveLength(1);
    await comment({ parentId: second.id, body: 'Remove.' });
    await expectGone(second);

    const third = await addOne(); // deleting the comment on Reddit
    await third.delete();
    await trigger('comment-delete', { commentId: third.id, source: 1 });
    await expectGone(third);

    await addOne(); // and the same project can be added again
  });
}

withForm('the pinned comment explains the form and follows the settings', async () => {
  const { world, round } = await setUp();
  const intro = world.comments[0]!;
  expect(intro.body).toContain('Choose **Add project** in the post above. Other');
  await tick(true);
  expect(intro.edit).not.toHaveBeenCalled();
  await store.setIntro(round.id, { id: intro.id as store.T1, text: 'an older text' });
  await tick(true);
  expect(intro.edit).toHaveBeenCalledTimes(1);
});

// --- The end of the week ---

asAuthor('the top 3 win, get a message, and the author can publish once', async () => {
  const { world, threadId, comment, act } = await setUp();
  const counts = [4, 5, 2, 1, 3, 9];
  const all: FakeComment[] = [];
  for (const [i, votes] of counts.entries()) {
    const who = i === 1 ? {} : { authorId: `t2_a${i}`, authorName: `a${i}` };
    const c = await comment({ body: template(`P${i}`, `https://github.com/a/p${i}`), ...who });
    await vote(c.id, votes);
    all.push(c);
  }
  await act('removecomment', all[5]!); // the one with the most votes
  all[5]!.removed = true;
  await toEnd();
  await tick(true);
  await tick(true); // running again changes nothing

  const ranks = await Promise.all(all.map(async (c) => (await store.getEntry(c.id))!.rank));
  expect(ranks).toEqual([2, 1, null, null, 3, null]);
  expect(world.messages.map((m) => m.to)).toEqual(['author', 'a0', 'a4']);
  const next = (await store.getCurrentRound())!;
  expect(next.id).toBe(2);
  const results = world.comments.filter((c) => c.parentId === threadId && c.body.includes("week's winners"));
  expect(results).toHaveLength(1);
  expect(results[0]!.body).toContain(`/comments/${next.postId!.slice(3)}/`);

  const { wins } = await init();
  expect(wins).toMatchObject([{ entryId: all[1]!.id, rank: 1 }]);
  expect(wins[0]!.body).toContain('**AI Involvement**');
  const url = `/api/entries/${all[1]!.id}/publish`;
  expect((await call(url, { title: 'Buy this', body: 'https://spam.example' })).data.error).toContain('Keep the link');
  const done = await call<PublishResponse>(url, { title: 'Better title', body: wins[0]!.body });
  const published = [...world.posts.values()].at(-1)!;
  expect(done.data.url).toContain(published.id.slice(3));
  expect(published).toMatchObject({ title: 'Better title', runAs: 'USER' });
  expect(world.setPostFlair).toHaveBeenCalledWith(expect.objectContaining({ flairTemplateId: 'flair-1' }));
  expect((await call(url, { title: 'Again', body: wins[0]!.body })).status).toBe(400);

  const late = await comment({ body: template('Late', 'https://github.com/a/late') });
  expect(await state(late.id)).toBeUndefined();
  expect(world.comments.find((c) => c.parentId === late.id)!.body).toContain('current megathread');
});

for (const [edited, byUser] of [[false, false], [false, true], [true, true], [true, false]] as const) {
  asAuthor(`a winner's post works ${edited ? 'with an edited text' : 'as nominated'}, from ${byUser ? "the author's" : "the app's"} account`, async () => {
    const { world, comment } = await setUp();
    const c = await comment({ body: template(`W${edited}`, `https://github.com/a/w${edited}`) });
    await vote(c.id, 3);
    await toEnd();
    await tick(false);
    const win = (await init()).wins.find((w) => w.entryId === c.id)!;
    if (byUser) world.nextPost.authorName = 'author';
    const body = edited ? `${win.body}\n\nMore text` : win.body;
    expect((await call<PublishResponse>(`/api/entries/${c.id}/publish`, { title: win.title, body })).status).toBe(200);
    const post = [...world.posts.values()].at(-1)!;

    expect(post.runAs).toBe('USER');
    expect(world.setPostFlair).toHaveBeenLastCalledWith(expect.objectContaining({ postId: post.id, flairTemplateId: 'flair-1' }));
    expect(post.body.startsWith('*Posted for u/author')).toBe(!byUser);
    expect(post.body).toContain(`https://github.com/a/w${edited}`);
    expect(world.comments.at(-1)).toMatchObject({ parentId: post.id });
    expect(post.approve).toHaveBeenCalledTimes(edited ? 0 : 1);

    // AutoModerator catches it, and later the Auditor
    Object.assign(post, { removed: true, removedBy: 'AutoModerator', removedByCategory: 'automod_filtered' });
    await tick(false);
    expect(post.removed).toBe(edited);
    Object.assign(post, { removed: true, removedBy: 'asimovs-auditor', removedByCategory: 'moderator' });
    await tick(false);
    expect(post.removed).toBe(false);
  });
}

asAuthor('offers to publish run out', async () => {
  const { round, comment } = await setUp();
  const c = await comment();
  await vote(c.id, 2);
  await toEnd();
  await tick(false);
  expect((await init()).wins).toHaveLength(1);
  setTime(round.endsAt + 7 * 86_400_000 + 60_000);
  expect((await init()).wins).toEqual([]);
  expect((await call(`/api/entries/${c.id}/publish`, { title: 'x', body: template() })).status).toBe(400);
});

auto('in automatic mode the app publishes winners with credit', async () => {
  const { world, comment } = await setUp();
  const c = await comment();
  await vote(c.id, 2);
  await toEnd();
  await tick(false);
  const published = world.posts.get((await store.getEntry(c.id))!.winnerPostId!)!;
  expect(published.runAs).toBe('APP');
  expect(published.body).toContain('u/author');
  expect(published.body).toContain('https://github.com/a/stash');
  expect(world.messages).toEqual([]);
});

asAuthor('an interrupted closing is finished by the next tick', async () => {
  const { world, round, comment } = await setUp();
  const c = await comment();
  await vote(c.id, 2);
  await store.saveRound({ ...round, status: 'closing' });
  await store.updateEntry(c.id, { rank: 1 });
  await tick(false);
  expect(world.messages).toHaveLength(1);
  expect((await store.getCurrentRound())!.id).toBe(2);
});

asAuthor('a moderator can start the next week early', async () => {
  const { world } = await setUp();
  expect(await endNow()).toMatchObject({ id: 2, status: 'open' });
  expect(world.posts.size).toBe(2);
});

asAuthor('projects of deleted accounts are forgotten, also in old rounds', async () => {
  const { comment } = await setUp();
  const c = await comment();
  await toEnd();
  await tick(false);
  c.authorName = '[deleted]';
  for (let h = 0; h < 10; h++) {
    await sweepOldRounds();
    setTime(Date.now() + 3_600_000);
  }
  expect(await state(c.id)).toBeUndefined();
});
