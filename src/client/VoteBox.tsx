import { showLoginPrompt } from '@devvit/web/client';
import { useState } from 'react';
import type { EntryView, VoteResponse } from '../shared/api';
import { plural, post, report } from './server';

type Props = {
  entry: EntryView;
  open: boolean;
  loggedIn: boolean;
  onChange: (changes: Partial<EntryView>) => void;
};

/** The ballot box next to each project: tick it to vote */
export function VoteBox({ entry, open, loggedIn, onChange }: Props) {
  const [busy, setBusy] = useState(false);
  const count = entry.votes === null ? '' : String(entry.votes);

  if (!open || entry.mine) {
    return (
      <div className={`vote fixed ${entry.voted ? 'voted' : ''}`}>
        <span className="count">{count || '–'}</span>
        <span className="unit">{entry.mine && open ? 'yours' : entry.votes === 1 ? 'vote' : 'votes'}</span>
      </div>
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
      className={`vote ${entry.voted ? 'voted' : ''}`}
      aria-pressed={entry.voted}
      aria-label={`Vote for ${entry.title}${entry.votes === null ? '' : `, ${plural(entry.votes, 'vote')}`}`}
      onClick={() => void toggle()}
    >
      <span className="box" aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <path d="M4 13l5.5 5.5L20.5 5" />
        </svg>
      </span>
      <span className="count">{count || (entry.voted ? 'Voted' : 'Vote')}</span>
    </button>
  );
}
