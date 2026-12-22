// Types shared by the server and the web view.

/** incomplete: an edit left something out. withdrawn: by its author. removed: by a moderator or a filter. */
export type EntryState = 'active' | 'incomplete' | 'withdrawn' | 'removed';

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
  /** null while the subreddit hides vote counts */
  votes: number | null;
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
  threadUrl: string | null;
};

export type InitResponse = {
  subreddit: string;
  username: string | null;
  round: RoundView | null;
  entries: EntryView[];
  /** The user's wins that can still be published */
  wins: WinView[];
  /** The newest showcase, when this post shows an older one */
  currentUrl: string | null;
  /** Upvotes in the megathread count as votes */
  upvotesCount: boolean;
  winnersPublishedByApp: boolean;
};

export type VoteRequest = { on: boolean };
export type VoteResponse = { voted: boolean; votes: number | null };
export type PublishRequest = { title: string; body: string };
export type PublishResponse = { url: string };
export type ErrorResponse = { error: string };

export const MAX_TITLE_LENGTH = 300;
export const MAX_BODY_LENGTH = 40_000;
