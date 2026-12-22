// The discussion of an entry: the replies to its comment in the round's post. They are normal Reddit comments, so
// reports, AutoModerator, notifications and deletions all work as usual. The app doesn't store them.
import { reddit, type Comment } from '@devvit/web/server';
import { MAX_COMMENT_LENGTH, type CommentView } from '../../shared/api';
import { withRetry } from './retry';
import * as store from './store';
import type { Entry, Round, T1 } from './store';
import { UserError } from './winners';

const MAX_DEPTH = 4;

function toView(comment: Comment, entry: Entry, replies: CommentView[] = []): CommentView {
  return {
    id: comment.id,
    parentId: comment.parentId,
    author: comment.authorName,
    body: comment.body,
    createdAt: comment.createdAt.getTime(),
    score: comment.score,
    isAuthor: comment.authorId !== undefined && comment.authorId === entry.authorId,
    replies,
  };
}

async function readReplies(comment: Comment, entry: Entry, depth: number): Promise<CommentView[]> {
  if (depth > MAX_DEPTH) return [];
  const replies = await comment.replies.get(depth === 1 ? 100 : 20);
  const views = await Promise.all(
    replies
      .filter((reply) => !reply.removed && !reply.spam && reply.authorName !== '[deleted]')
      .map(async (reply) => toView(reply, entry, await readReplies(reply, entry, depth + 1)))
  );
  return views.sort((a, b) => b.score - a.score || a.createdAt - b.createdAt);
}

const count = (views: CommentView[]): number => views.reduce((n, view) => n + 1 + count(view.replies), 0);

export async function getComments(entry: Entry): Promise<CommentView[]> {
  if (!entry.commentId) return [];
  const cached = await store.getCachedComments(entry.id);
  if (cached) return JSON.parse(cached) as CommentView[];

  const root = await withRetry('get entry comment', () => reddit.getCommentById(entry.commentId!));
  const comments = await readReplies(root, entry, 1);
  await store.cacheComments(entry.id, JSON.stringify(comments));
  const total = count(comments);
  if (total !== entry.comments) await store.updateEntry(entry.id, { comments: total });
  return comments;
}

/** Post a comment from the user's own account. Only call this when the user asked for exactly that. */
export async function addComment(
  entry: Entry,
  round: Round,
  text: unknown,
  parentId: unknown
): Promise<CommentView> {
  if (!entry.commentId) throw new UserError('Comments for this project open in a few minutes.');
  const body = typeof text === 'string' ? text.trim() : '';
  if (!body) throw new UserError('Write something first.');
  if (body.length > MAX_COMMENT_LENGTH) throw new UserError('This comment is too long.');

  let target: T1 = entry.commentId;
  if (typeof parentId === 'string' && parentId !== entry.commentId) {
    if (!/^t1_[a-z0-9]+$/.test(parentId)) throw new UserError('That comment no longer exists.');
    const parent = await reddit.getCommentById(parentId as T1);
    if (parent.postId !== round.postId) throw new UserError('That comment no longer exists.');
    target = parent.id;
  }
  const comment = await reddit.submitComment({ id: target, text: body, runAs: 'USER' });
  await store.dropCachedComments(entry.id);
  return toView(comment, entry);
}
