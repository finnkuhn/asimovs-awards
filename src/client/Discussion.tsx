import { showLoginPrompt } from '@devvit/web/client';
import { useEffect, useState } from 'react';
import { MAX_COMMENT_LENGTH, type AddCommentResponse, type CommentsResponse, type CommentView } from '../shared/api';
import { Markdown } from './Markdown';
import { get, post, report, timeAgo } from './server';

type Props = { entryId: string; username: string | null; onCount: (count: number) => void };

const count = (list: CommentView[]): number => list.reduce((n, c) => n + 1 + count(c.replies), 0);

function insert(list: CommentView[], comment: CommentView): CommentView[] {
  if (!list.some((c) => contains(c, comment.parentId))) return [comment, ...list];
  return list.map((c) =>
    c.id === comment.parentId
      ? { ...c, replies: [...c.replies, comment] }
      : contains(c, comment.parentId)
        ? { ...c, replies: insert(c.replies, comment) }
        : c
  );
}
const contains = (c: CommentView, id: string): boolean => c.id === id || c.replies.some((r) => contains(r, id));

export function Discussion({ entryId, username, onCount }: Props) {
  const [data, setData] = useState<CommentsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [replyTo, setReplyTo] = useState<string | null>(null);

  const load = () => {
    setFailed(false);
    get<CommentsResponse>(`/api/entries/${entryId}/comments`).then(
      (res) => {
        setData(res);
        onCount(count(res.comments));
      },
      () => setFailed(true)
    );
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [entryId]);

  const add = (comment: CommentView) => {
    if (!data) return;
    const comments = insert(data.comments, comment);
    setData({ ...data, comments });
    onCount(count(comments));
    setReplyTo(null);
  };

  const form = (parentId?: string) => (
    <CommentForm entryId={entryId} parentId={parentId} username={username} onAdded={add} onCancel={() => setReplyTo(null)} />
  );

  const thread = (list: CommentView[]) => (
    <ul className="thread">
      {list.map((c) => (
        <li key={c.id}>
          <p className="byline">
            <strong>u/{c.author}</strong>
            {c.isAuthor && <span className="tag">author</span>}
            <span className="muted">{timeAgo(c.createdAt)}</span>
          </p>
          <Markdown text={c.body} />
          {data?.canComment && (
            <button type="button" className="quiet" onClick={() => setReplyTo(replyTo === c.id ? null : c.id)}>
              Reply
            </button>
          )}
          {replyTo === c.id && form(c.id)}
          {c.replies.length > 0 && thread(c.replies)}
        </li>
      ))}
    </ul>
  );

  return (
    <section className="discussion">
      <h2>Comments</h2>
      {!username ? (
        <button type="button" className="secondary" onClick={() => showLoginPrompt()}>
          Log in to comment
        </button>
      ) : (
        data && (data.canComment ? form() : <p className="muted">Comments open in a few minutes.</p>)
      )}
      {failed ? (
        <p>
          The comments couldn't load. <button type="button" className="quiet" onClick={load}>Try again</button>
        </p>
      ) : !data ? (
        <p className="muted" role="status">Loading comments…</p>
      ) : data.comments.length ? (
        thread(data.comments)
      ) : (
        <p className="muted">No comments yet.</p>
      )}
    </section>
  );
}

function CommentForm(props: {
  entryId: string;
  parentId: string | undefined;
  username: string | null;
  onAdded: (comment: CommentView) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const body = { text, ...(props.parentId ? { parentId: props.parentId } : {}) };
      const { comment } = await post<AddCommentResponse>(`/api/entries/${props.entryId}/comments`, body);
      setText('');
      props.onAdded(comment);
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="comment-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <textarea
        aria-label={props.parentId ? 'Your reply' : 'Your comment'}
        placeholder={props.parentId ? 'Write a reply' : 'What do you think of this project?'}
        rows={3}
        maxLength={MAX_COMMENT_LENGTH}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="actions">
        <button type="submit" className="primary small" disabled={busy || !text.trim()}>
          {busy ? 'Posting…' : `Comment as u/${props.username}`}
        </button>
        {props.parentId && (
          <button type="button" className="quiet" onClick={props.onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
