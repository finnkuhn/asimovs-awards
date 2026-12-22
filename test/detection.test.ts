import { createDevvitTest } from '@devvit/test/server/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/server/app';
import { findRepos, isYoungerThan } from '../src/server/core/repos';
import { tick } from '../src/server/core/rounds';
import * as store from '../src/server/core/store';
import { APP, fakeReddit, type FakePost } from './fakeReddit';

const paths = (...texts: string[]) => findRepos(...texts).map((r) => `${r.host}:${r.path}`);

describe('findRepos', () => {
  it('finds repositories in every form people write them', () => {
    expect(paths('See github.com/a/my.app.', '[x](https://www.github.com/a/b\\_c.git)', 'https://codeberg.org/a/b/issues')).toEqual([
      'GitHub:a/my.app', 'GitHub:a/b_c', 'Codeberg:a/b',
    ]);
    expect(paths('https://gitlab.com/group/sub/repo/-/tree/main and https://gitlab.com/a/b/issues/1')).toEqual([
      'GitLab:group/sub/repo', 'GitLab:a/b',
    ]);
  });
  it('ignores other pages and counts each repository once', () => {
    expect(paths('https://gist.github.com/a/b https://github.com/orgs/a https://github.com/topics/x https://notgithub.com/a/b')).toEqual([]);
    expect(paths('https://github.com/A/B https://github.com/a/b')).toEqual(['GitHub:A/B']);
  });
});

it('isYoungerThan counts calendar months', () => {
  const now = Date.parse('2026-12-22T12:00Z');
  expect(isYoungerThan(Date.parse('2026-09-22T12:01Z'), 3, now)).toBe(true);
  expect(isYoungerThan(Date.parse('2026-09-22T11:59Z'), 3, now)).toBe(false);
});

const test = createDevvitTest({ settings: { minVotes: 1 } });
const off = createDevvitTest({ settings: { checkRepos: false } });
const onlyApp = createDevvitTest({ settings: { source: ['comments'] } });
const withReason = createDevvitTest({ settings: { removalReason: 'new project' } });

const NOW = Date.parse('2026-12-28T12:00Z');
let ages: Record<string, string | number> = {};
let requests: string[] = [];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  ages = { new: '2026-12-01T00:00:00Z', old: '2020-01-01T00:00:00Z' };
  requests = [];
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url);
    const age = ages[url.split(/\/|%2F/).at(-1)!] ?? 404;
    return typeof age === 'number' ? new Response('{}', { status: age }) : Response.json({ created_at: age });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setUp() {
  const world = fakeReddit();
  await tick(true);
  const trigger = async (name: string, body: unknown) => {
    const res = await app.request(`/internal/triggers/${name}`, {
      method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(200);
  };
  const post = (fields: Record<string, unknown>) =>
    world.addPost({ removed: false, removedByCategory: undefined, authorId: 't2_x', authorName: 'x', ...fields });
  const submit = async (p: FakePost, accountType = 1) => {
    await trigger('post-submit', { post: { id: p.id }, author: { name: p.authorName, accountType } });
    return p;
  };
  const replies = (p: FakePost) => world.comments.filter((c) => c.parentId === p.id && c.authorName === APP);
  return { world, trigger, post, submit, replies };
}

test('a post about a new project is removed, explained and offered a place in the megathread', async () => {
  const { world, post, submit, replies } = await setUp();
  const p = await submit(post({ body: 'Look: https://github.com/a/old and https://github.com/a/new' }));
  expect(p.removed).toBe(true);
  expect(replies(p)).toHaveLength(1);
  expect(replies(p)[0]!.body).toContain('younger than 3 months');
  expect(replies(p)[0]!.body).toContain('To agree, reply');
  expect(world.addModNote).toHaveBeenCalledWith(expect.objectContaining({ user: 'x', redditId: p.id }));
});

test('established projects, missing repositories and posts without links stay', async () => {
  const { post, submit, replies } = await setUp();
  for (const body of ['https://github.com/a/old', 'https://github.com/a/private', 'Just a question']) {
    const p = await submit(post({ body }));
    expect(p.removed).toBe(false);
    expect(replies(p)).toHaveLength(0);
  }
});

test('links behind text and link posts are checked as well', async () => {
  const { post, submit } = await setUp();
  expect((await submit(post({ body: 'here', bodyHtml: '<a href="https://codeberg.org/a/new">here</a>' }))).removed).toBe(true);
  expect((await submit(post({ body: '', url: 'https://gitlab.com/g/s/new' }))).removed).toBe(true);
});

test('posts by apps and posts held by filters are left alone', async () => {
  const { post, submit } = await setUp();
  const body = 'https://github.com/a/new';
  expect((await submit(post({ body }), 3)).removed).toBe(false);
  expect((await submit(post({ body, authorName: 'AutoModerator' }))).removed).toBe(false);
  const held = await submit(post({ body, removed: true, removedByCategory: 'reddit' }));
  expect(held.remove).not.toHaveBeenCalled();
});

test("a winner's post is never taken for a new project", async () => {
  const { post, submit } = await setUp();
  await store.markPublishing('t2_x');
  expect((await submit(post({ body: 'https://github.com/a/new' }))).removed).toBe(false);
});

test('a link to a new project can be added later, but old links are not judged again', async () => {
  const { trigger, post, submit } = await setUp();
  const p = await submit(post({ body: 'https://github.com/a/old' }));
  const edit = async (body: string) => {
    const previousBody = p.body;
    p.body = body;
    await trigger('post-update', { post: { id: p.id, selftext: body }, author: { name: 'x' }, previousBody });
  };
  ages.old = ages.new!;
  await edit('https://github.com/a/old, edited');
  expect(p.removed).toBe(false);
  await edit('https://github.com/a/old https://github.com/a/new');
  expect(p.removed).toBe(true);
});

test('a host that does not answer is asked again later, and not forever', async () => {
  const { post, submit } = await setUp();
  ages.new = 403;
  const p = await submit(post({ body: 'https://github.com/a/new' }));
  expect(p.removed).toBe(false);
  await tick(false);
  expect(requests).toHaveLength(1); // not right away
  for (let i = 0; i < 20; i++) {
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await tick(false);
  }
  expect(requests.length).toBeLessThanOrEqual(13);

  ages.new = 403;
  const q = await submit(post({ body: 'https://github.com/b/new' }));
  ages.new = '2026-12-01T00:00:00Z';
  vi.setSystemTime(Date.now() + 6 * 60_000);
  await tick(false);
  expect(q.removed).toBe(true);
});

test('a post that a moderator approved stays up', async () => {
  const { trigger, post, submit } = await setUp();
  const p = await submit(post({ body: 'https://github.com/a/new' }));
  p.removed = false;
  await trigger('mod-action', { action: 'approvelink', moderator: { name: 'mod' }, targetPost: { id: p.id } });
  await submit(p);
  expect(p.removed).toBe(false);
});

test("a post is checked once another bot lets it through", async () => {
  const { trigger, post, submit } = await setUp();
  // The Auditor was faster and waits for the answer to its AI question
  const p = await submit(post({ body: 'https://github.com/a/new', removed: true, removedBy: 'asimovs-auditor', removedByCategory: 'moderator' }));
  expect(p.remove).not.toHaveBeenCalled();
  p.removed = false;
  await trigger('mod-action', { action: 'approvelink', moderator: { name: 'asimovs-auditor' }, targetPost: { id: p.id } });
  expect(p.removed).toBe(true);
});

test('a post that a moderator approved before it was checked stays up', async () => {
  const { trigger, post, submit } = await setUp();
  const p = post({ body: 'https://github.com/a/new' });
  await trigger('mod-action', { action: 'approvelink', moderator: { name: 'mod' }, targetPost: { id: p.id } });
  expect((await submit(p)).removed).toBe(false);
});

off('nothing is checked when the setting is off', async () => {
  const { post, submit } = await setUp();
  expect((await submit(post({ body: 'https://github.com/a/new' }))).removed).toBe(false);
  expect(requests).toEqual([]);
});

onlyApp('without moving posts, the author is sent to the form', async () => {
  const { post, submit, replies } = await setUp();
  const p = await submit(post({ body: 'https://github.com/a/new' }));
  expect(p.removed).toBe(true);
  expect(replies(p)[0]!.body).toContain('choose **Add project**');
});

withReason("a removal reason can be given by its title", async () => {
  const { world, post, submit } = await setUp();
  const p = await submit(post({ body: 'https://github.com/a/new' }));
  expect(p.addRemovalNote).toHaveBeenCalledWith(expect.objectContaining({ reasonId: 'reason-1' }));
  expect(world.addModNote).not.toHaveBeenCalled();
});
