// A small Reddit in memory, for the parts @devvit/test doesn't cover (comments, moderation, messages).
import { reddit } from '@devvit/web/server';
import { vi } from 'vitest';

export type FakePost = ReturnType<typeof makePost>;
export type FakeComment = ReturnType<typeof makeComment>;

function makePost(fields: Record<string, unknown>) {
  const post = {
    id: 't3_x',
    title: 'My project',
    body: 'Try it: https://github.com/someone/project',
    url: 'https://www.reddit.com/r/testsub/comments/x/',
    authorId: 't2_author',
    authorName: 'author',
    spam: false,
    nsfw: false,
    removed: true,
    removedByCategory: 'moderator' as string | undefined,
    stickied: false,
    runAs: 'APP',
    ...fields,
    approve: vi.fn(async () => void (post.removed = false)),
    remove: vi.fn(async () => void (post.removed = true)),
    sticky: vi.fn(async () => void (post.stickied = true)),
    unsticky: vi.fn(async () => void (post.stickied = false)),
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
    authorName: 'app',
    createdAt: new Date(),
    score: 1,
    removed: false,
    spam: false,
    deleted: false,
    runAs: 'APP',
    ...fields,
    approve: vi.fn(async () => {}),
    lock: vi.fn(async () => {}),
    distinguish: vi.fn(async () => {}),
    delete: vi.fn(async () => void (comment.deleted = true)),
    replies: { get: async () => [] as unknown[] },
  };
  return comment;
}

export function fakeReddit() {
  const posts = new Map<string, FakePost>();
  const comments: FakeComment[] = [];
  const messages: { to: string; subject: string; text: string }[] = [];
  let next = 1;

  const addPost = (fields: Record<string, unknown>) => {
    const post = makePost({ id: `t3_p${next++}`, ...fields });
    posts.set(post.id, post);
    return post;
  };
  const addComment = (fields: Record<string, unknown>) => {
    const comment = makeComment({ id: `t1_c${next++}`, ...fields });
    comment.replies.get = async () => comments.filter((c) => c.parentId === comment.id);
    comments.push(comment);
    return comment;
  };
  const mock = (name: string, fn: (...args: never[]) => unknown) =>
    vi.spyOn(reddit as never, name as never).mockImplementation(fn as never);

  mock('submitCustomPost', async (o: { title: string }) =>
    addPost({ title: o.title, authorName: 'asimovs-awards', removed: false })
  );
  const submitPost = mock('submitPost', async (o: { title: string; text: string; runAs: string }) =>
    addPost({ title: o.title, body: o.text, runAs: o.runAs, removed: false })
  );
  mock('submitComment', async (o: { id: string; text: string; runAs?: string }) =>
    addComment({
      parentId: o.id,
      postId: o.id.startsWith('t3_') ? o.id : comments.find((c) => c.id === o.id)!.postId,
      body: o.text,
      runAs: o.runAs ?? 'APP',
    })
  );
  mock('getPostById', async (id: string) => posts.get(id));
  mock('getCommentById', async (id: string) => comments.find((c) => c.id === id));
  const approve = mock('approve', async (id: string) => void (posts.get(id)!.removed = false));
  const remove = mock('remove', async () => {});
  const setPostFlair = mock('setPostFlair', async () => {});
  mock('sendPrivateMessage', async (m: (typeof messages)[number]) => void messages.push(m));
  const user = { createdAt: new Date('2020-01-01'), linkKarma: 100, commentKarma: 100 };
  mock('getCurrentUser', async () => user);

  return { posts, comments, messages, user, addPost, addComment, submitPost, approve, remove, setPostFlair };
}
