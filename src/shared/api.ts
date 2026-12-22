// Types shared by the server and the web view.

/** queued: waits for the next round. withdrawn: by its author. removed: by a moderator. */
export type EntryState = 'active' | 'queued' | 'withdrawn' | 'removed';

/** Where a winner is with their reward. */
export type ClaimState = 'offered' | 'published';

export type EntryView = {
  id: string;
  title: string;
  author: string;
  body: string;
  link: string | null;
  addedAt: number;
  /** null while the subreddit hides vote counts */
  votes: number | null;
  comments: number;
  voted: boolean;
  mine: boolean;
  /** 1-based place among the winners, set once the round has closed */
  rank: number | null;
  winnerPostId: string | null;
};

export type WinView = {
  entryId: string;
  title: string;
  body: string;
  link: string | null;
  rank: number;
  claimUntil: number;
};

export type RoundView = {
  id: number;
  status: 'open' | 'closed';
  endsAt: number;
  winnerCount: number;
  minVotes: number;
};

export type InitResponse = {
  name: string;
  subreddit: string;
  username: string | null;
  round: RoundView | null;
  entries: EntryView[];
  /** The user's wins that can still be published */
  wins: WinView[];
  /** The newest round's post, when this post shows an older round */
  currentPostId: string | null;
  winnersPublishedByApp: boolean;
};

export type CommentView = {
  id: string;
  parentId: string;
  author: string;
  body: string;
  createdAt: number;
  score: number;
  isAuthor: boolean;
  replies: CommentView[];
};

export type CommentsResponse = { comments: CommentView[]; canComment: boolean };
export type VoteRequest = { on: boolean };
export type VoteResponse = { voted: boolean; votes: number | null };
export type AddCommentRequest = { text: string; parentId?: string };
export type AddCommentResponse = { comment: CommentView };
export type PublishRequest = { title: string; body: string };
export type PublishResponse = { postId: string };
export type ErrorResponse = { error: string };

export const MAX_COMMENT_LENGTH = 10_000;
export const MAX_TITLE_LENGTH = 300;
export const MAX_BODY_LENGTH = 40_000;
