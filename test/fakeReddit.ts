// A small Reddit in memory, for the parts @devvit/test doesn't cover (comments, moderation, messages).
import { context, reddit } from '@devvit/web/server';
import { vi } from 'vitest';

/** The app's own account. The test harness has a fixed name for it. */
export let APP = '';

export type FakePost = ReturnType<typeof makePost>;
export type FakeComment = ReturnType<typeof makeComment>;

function makePost(fields: Record<string, unknown>) {
  const post = {
    id: 't3_x',
    subredditName: 'testsub',
    createdAt: new Date(),
    title: 'My project',
    body: 'Try it: https://github.com/someone/project',
    bodyHtml: '',
    url: 'https://www.reddit.com/r/testsub/comments/x/',
    authorId: 't2_author',
    authorName: 'author',
    spam: false,
    nsfw: false,
    removed: true,
    removedBy: undefined as string | undefined,
    removedByCategory: 'moderator' as string | undefined,
    stickied: false,
    runAs: 'APP',
    ...fields,
    approve: vi.fn(async () => void (post.removed = false)),
    remove: vi.fn(async () => void (post.removed = true)),
    sticky: vi.fn(async () => void (post.stickied = true)),
    unsticky: vi.fn(async () => void (post.stickied = false)),
    edit: vi.fn(async (o: { text: string }) => void (post.body = o.text)),
    delete: vi.fn(async () => void (post.authorName = '[deleted]')),
    setSuggestedCommentSort: vi.fn(async () => {}),
    addRemovalNote: vi.fn(async () => {}),
  };
  return post;
}

function makeComment(fields: Record<string, unknown>) {
  const comment = {
    id: 't1_x',
    postId: 't3_x',
    parentId: 't3_x',
    body: '',
    authorId: 't2_app' as string | undefined,
    authorName: APP,
    createdAt: new Date(),
    score: 1,
    removed: false,
    spam: false,
    approved: false,
    runAs: 'APP',
    ...fields,
    approve: vi.fn(async () => void (comment.approved = true)),
    edit: vi.fn(async (o: { text: string }) => void (comment.body = o.text)),
    lock: vi.fn(async () => {}),
    distinguish: vi.fn(async () => {}),
    remove: vi.fn(async () => void (comment.removed = true)),
    delete: vi.fn(async () => void (comment.authorName = '[deleted]')),
  };
  return comment;
}

export function fakeReddit() {
  APP = context.appSlug;
  if (!APP) throw new Error('The test harness has no app name');
  const posts = new Map<string, FakePost>();
  const comments: FakeComment[] = [];
  const banned: string[] = [];
  const moderators: string[] = [];
  /** Fields for the next comment that's submitted */
  const nextComment: Record<string, unknown> = {};
  /** Fields for the next post that's submitted */
  const nextPost: Record<string, unknown> = {};
  const messages: { to: string; subject: string; text: string }[] = [];
  let next = 1;

  const addPost = (fields: Record<string, unknown>) => {
    const post = makePost({ id: `t3_p${next++}`, ...fields });
    posts.set(post.id, post);
    return post;
  };
  const addComment = (fields: Record<string, unknown>) => {
    const comment = makeComment({ id: `t1_c${next++}`, ...fields });
    comments.push(comment);
    return comment;
  };
  const mock = (name: string, fn: (...args: never[]) => unknown) =>
    vi.spyOn(reddit as never, name as never).mockImplementation(fn as never);

  const submitCustomPost = mock('submitCustomPost', async (o: { title: string }) =>
    addPost({ title: o.title, authorId: 't2_app', authorName: APP, removed: false, removedByCategory: undefined })
  );
  const submitPost = mock('submitPost', async (o: { title: string; text: string; runAs?: string }) =>
    addPost({
      title: o.title, body: o.text, runAs: o.runAs ?? 'APP', removed: false, removedByCategory: undefined,
      authorId: 't2_app',
      authorName: APP,
      ...Object.fromEntries(Object.entries(nextPost).map(([k, v]) => (delete nextPost[k], [k, v]))),
    })
  );
  mock('submitComment', async (o: { id: string; text: string; runAs?: string }) =>
    addComment({
      parentId: o.id,
      postId: o.id.startsWith('t3_') ? o.id : comments.find((c) => c.id === o.id)!.postId,
      body: o.text,
      runAs: o.runAs ?? 'APP',
      ...Object.fromEntries(Object.entries(nextComment).map(([k, v]) => (delete nextComment[k], [k, v]))),
    })
  );
  mock('getBannedUsers', (o: { username: string }) => ({
    all: async () => banned.filter((name) => name === o.username),
  }));
  mock('getUserByUsername', async (name: string) => ({
    getModPermissionsForSubreddit: async () => (moderators.includes(name) ? ['all'] : []),
  }));
  mock('getPostById', async (id: string) => posts.get(id));
  mock('getCommentById', async (id: string) => comments.find((c) => c.id === id));
  mock('getComments', (o: { postId: string }) => ({
    // Reddit leaves deleted comments without replies out of the list
    all: async () => comments.filter((c) => c.parentId === o.postId && c.authorName !== '[deleted]'),
  }));
  mock('getPostsByUser', () => ({ all: async () => [...posts.values()].filter((p) => p.authorName === APP) }));
  const addModNote = mock('addModNote', async () => {});
  mock('getSubredditRemovalReasons', async () => [{ id: 'reason-1', title: 'New project', message: '' }]);
  mock('getSnoovatarUrl', async () => undefined);
  mock('getPostFlairTemplates', async () => [{ id: 'flair-1', text: 'Asimov’s Apps' }]);
  const remove = mock('remove', async () => {});
  const setPostFlair = mock('setPostFlair', async () => {});
  const sendPrivateMessage = mock('sendPrivateMessage', async (m: (typeof messages)[number]) => void messages.push(m));
  const user = {
    createdAt: new Date('2020-01-01'),
    linkKarma: 100,
    commentKarma: 100,
    getModPermissionsForSubreddit: async (): Promise<string[]> => [],
  };
  mock('getCurrentUser', async () => user);

  return { addModNote, sendPrivateMessage, nextPost, submitCustomPost, banned, moderators, nextComment, posts, comments, messages, user, addPost, addComment, submitPost, remove, setPostFlair };
}
