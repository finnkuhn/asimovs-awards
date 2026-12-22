// Types shared by the server and the web view.

/** incomplete: an edit left something out. removed: by a moderator or a filter. */
export type EntryState = 'active' | 'incomplete' | 'removed';

/** Where a winner is with their reward. */
export type ClaimState = 'offered' | 'published';

export type EntryView = {
  id: string;
  title: string;
  author: string;
  avatar: string | null;
  link: string | null;
  summary: string;
  body: string;
  addedAt: number;
  /** Nominations, called votes in the code. null while the subreddit hides the numbers. */
  votes: number | null;
  /** Upvotes of its comment on Reddit. They don't count as nominations. */
  upvotes: number;
  comments: number;
  /** The project's comment in the megathread */
  url: string;
  voted: boolean;
  mine: boolean;
  /** 1-based place among the winners, set once the round has closed */
  rank: number | null;
  winnerPostUrl: string | null;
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
  open: boolean;
  endsAt: number;
  winnerCount: number;
  minVotes: number;
  /** 0: no limit */
  maxNominations: number;
};

export type FieldView = { label: string; hint: string; required: boolean; kind: 'title' | 'link' | 'text' };

export type InitResponse = {
  subreddit: string;
  username: string | null;
  round: RoundView | null;
  entries: EntryView[];
  /** What the form for a new project asks for. */
  fields: FieldView[];
  /** The user's wins that can still be published */
  wins: WinView[];
  /** The newest megathread, when this post shows an older one */
  currentUrl: string | null;
  winnersPublishedByApp: boolean;
};

export type VoteRequest = { on: boolean };
export type VoteResponse = { voted: boolean; votes: number | null };
/** The answers, in the order of the fields */
export type AddRequest = { answers: string[] };
export type AddResponse = { id: string; waiting: boolean };
export type PublishRequest = { title: string; body: string };
export type PublishResponse = { url: string };
export type ErrorResponse = { error: string };

export const MAX_TITLE_LENGTH = 300;
export const MAX_NAME_LENGTH = 200;
export const MAX_COMMENT_LENGTH = 9_500;
export const MAX_BODY_LENGTH = 40_000;
