// Small building blocks that look like Reddit's own.
import { navigateTo, showLoginPrompt } from '@devvit/web/client';
import { useState, type ReactNode } from 'react';
import type { EntryView, VoteResponse } from '../shared/api';
import { plural, post, report, short, timeAgo } from './server';

const PATHS = {
  comment: 'M10 2.5a7.5 7.5 0 0 0-6.6 11L2.6 17.4l3.9-.8A7.5 7.5 0 1 0 10 2.5Z',
  link: 'M8.3 11.7a3.2 3.2 0 0 0 4.6 0l3-3a3.2 3.2 0 1 0-4.6-4.6l-1 1M11.7 8.3a3.2 3.2 0 0 0-4.6 0l-3 3a3.2 3.2 0 1 0 4.6 4.6l1-1',
  back: 'M16.5 10h-13M9 4.5 3.5 10 9 15.5',
  plus: 'M10 3.5v13M3.5 10h13',
  trophy: 'M6 3h8v4.5a4 4 0 0 1-8 0V3ZM6 4.5H3.2c0 2.6 1 4 3 4.3M14 4.5h2.8c0 2.6-1 4-3 4.3M10 11.5V15M6.8 17h6.4',
};

export const Icon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);

/** Votes are not upvotes, so they look different on purpose: a ballot box instead of an arrow, and no orange. */
export function Vote(props: {
  entry: EntryView;
  open: boolean;
  loggedIn: boolean;
  onChange: (changes: Partial<EntryView>) => void;
}) {
  const { entry, open, loggedIn, onChange } = props;
  const [busy, setBusy] = useState(false);

  if (!open || entry.mine) {
    return (
      <span className="votes" title={open ? "You can't vote for your own project" : undefined}>
        {entry.votes === null ? 'Your project' : `${short(entry.votes)} ${entry.votes === 1 ? 'vote' : 'votes'}`}
        {entry.voted && ' (you voted)'}
      </span>
    );
  }

  const toggle = async () => {
    if (!loggedIn) return showLoginPrompt();
    if (busy) return;
    const before = { voted: entry.voted, votes: entry.votes };
    const on = !entry.voted;
    setBusy(true);
    onChange({ voted: on, votes: entry.votes === null ? null : entry.votes + (on ? 1 : -1) });
    try {
      onChange(await post<VoteResponse>(`/api/entries/${entry.id}/vote`, { on }));
    } catch (error) {
      onChange(before);
      report(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className="vote"
      aria-pressed={entry.voted}
      aria-label={`Vote for ${entry.title}${entry.votes === null ? '' : `, ${plural(entry.votes, 'vote')}`}`}
      onClick={() => void toggle()}
    >
      <svg className="ballot" viewBox="0 0 20 20" aria-hidden="true">
        <rect x="2.5" y="2.5" width="15" height="15" rx="3.5" />
        {entry.voted && <path d="m6 10.3 2.8 2.8 5.4-5.9" />}
      </svg>
      {entry.voted ? 'Voted' : 'Vote'}
      {entry.votes !== null && <span className="vote-count">{short(entry.votes)}</span>}
    </button>
  );
}

export const Pill = ({ icon, href, label, children }: {
  icon: keyof typeof PATHS;
  href: string;
  label: string;
  children: ReactNode;
}) => (
  <button type="button" className="pill" aria-label={label} onClick={() => navigateTo(href)}>
    <Icon name={icon} />
    <span className="clip">{children}</span>
  </button>
);

function Avatar({ src }: { src: string | null }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="avatar" aria-hidden="true">
      {src && !broken ? (
        <img src={src} alt="" onError={() => setBroken(true)} />
      ) : (
        <svg viewBox="0 0 24 24">
          <circle cx="12" cy="9.5" r="4" />
          <path d="M4 22c.8-4.6 4-7 8-7s7.200 2.400 8 7Z" />
        </svg>
      )}
    </span>
  );
}

export const Byline = ({ entry }: { entry: EntryView }) => (
  <span className="byline">
    <Avatar src={entry.avatar} />
    <span className="author">u/{entry.author}</span>
    <span aria-hidden="true">•</span>
    <span>{timeAgo(entry.addedAt)}</span>
    {entry.rank && (
      <span className="rank">
        <Icon name="trophy" />#{entry.rank}
      </span>
    )}
  </span>
);
