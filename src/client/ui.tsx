// Small building blocks that look like Reddit's own.
import { navigateTo, showLoginPrompt } from '@devvit/web/client';
import { useState, type ReactNode } from 'react';
import type { EntryView, VoteResponse } from '../shared/api';
import { plural, post, report, short, timeAgo } from './server';

const PATHS = {
  up: 'M10 2.6 3 10.2h3.6v6.2c0 .5.4 1 1 1h4.8c.6 0 1-.5 1-1v-6.2H17L10 2.6Z',
  comment: 'M10 2.5a7.5 7.5 0 0 0-6.6 11L2.6 17.4l3.9-.8A7.5 7.5 0 1 0 10 2.5Z',
  link: 'M8.3 11.7a3.2 3.2 0 0 0 4.6 0l3-3a3.2 3.2 0 1 0-4.6-4.6l-1 1M11.7 8.3a3.2 3.2 0 0 0-4.6 0l-3 3a3.2 3.2 0 1 0 4.6 4.6l1-1',
  back: 'M16.5 10h-13M9 4.5 3.5 10 9 15.5',
  plus: 'M10 3.5v13M3.5 10h13',
  trophy: 'M6 3h8v4.5a4 4 0 0 1-8 0V3ZM6 4.5H3.2c0 2.6 1 4 3 4.3M14 4.5h2.8c0 2.6-1 4-3 4.3M10 11.5V15M6.8 17h6.4',
};

export const Icon = ({ name, filled }: { name: keyof typeof PATHS; filled?: boolean }) => (
  <svg className="icon" viewBox="0 0 20 20" aria-hidden="true" data-filled={filled}>
    <path d={PATHS[name]} />
  </svg>
);

/** The vote pill. It says "votes" so nobody takes it for the comment's score on Reddit. */
export function Vote(props: {
  entry: EntryView;
  open: boolean;
  loggedIn: boolean;
  onChange: (changes: Partial<EntryView>) => void;
}) {
  const { entry, open, loggedIn, onChange } = props;
  const [busy, setBusy] = useState(false);
  const label = entry.votes === null ? 'Vote' : `${short(entry.votes)} ${entry.votes === 1 ? 'vote' : 'votes'}`;

  if (!open || entry.mine) {
    return (
      <span className="pill still" data-voted={entry.voted} title={open ? "You can't vote for your own project" : undefined}>
        <Icon name="up" filled={entry.voted} />
        {entry.votes === null ? 'Yours' : <span aria-label={plural(entry.votes, 'vote')}>{label}</span>}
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
      className="pill vote"
      data-voted={entry.voted}
      aria-pressed={entry.voted}
      aria-label={`Vote for ${entry.title}${entry.votes === null ? '' : `, ${plural(entry.votes, 'vote')}`}`}
      onClick={() => void toggle()}
    >
      <Icon name="up" filled={entry.voted} />
      {label}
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
