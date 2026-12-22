// The post as it appears in the feed. It must fit without scrolling.
import './styles.css';
import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { EntryView, InitResponse } from '../shared/api';
import { byRank, loadShowcase, plural, shuffled, timeLeft } from './server';
import { VoteBox } from './VoteBox';

function Preview() {
  const [data, setData] = useState<InitResponse | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    loadShowcase().then(setData, () => setFailed(true));
  }, []);

  if (failed) return <p className="message">The showcase couldn't load. Refresh the page to try again.</p>;
  if (!data) return <p className="message" role="status">Loading projects…</p>;

  const { round, entries, wins } = data;
  const open = round?.status === 'open';
  const winners = byRank(entries);
  const rows = open ? shuffled(entries, `${data.username}${round.id}`) : winners;
  const win = wins[0];
  const change = (id: string, changes: Partial<EntryView>) =>
    setData((d) => d && { ...d, entries: d.entries.map((e) => (e.id === id ? { ...e, ...changes } : e)) });

  return (
    <main className="preview-card">
      <header>
        <h1>{data.name}</h1>
        <p className="lead">
          {!round
            ? 'This round is over.'
            : open
              ? `Tick the projects you like. In ${timeLeft(round.endsAt)}, the top ${round.winnerCount} get their own post.`
              : winners.length
                ? 'Voting is over. These projects won:'
                : 'Voting is over. No project got enough votes this time.'}
        </p>
      </header>

      {rows.length > 0 ? (
        <ol className="preview-rows">
          {rows.slice(0, 3).map((entry) => (
            <li key={entry.id}>
              {open ? (
                <VoteBox
                  entry={entry}
                  open
                  loggedIn={data.username !== null}
                  onChange={(changes) => change(entry.id, changes)}
                />
              ) : (
                <span className="place">{entry.rank}</span>
              )}
              <div>
                <p className="preview-title">{entry.title}</p>
                <p className="muted">u/{entry.author}</p>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        open && <p className="empty">No projects yet. New ones show up here during the week.</p>
      )}

      <footer>
        {win && <p className="win-note">Your project came #{win.rank}. You can now publish it as a post.</p>}
        <button type="button" className="primary" onClick={(e) => requestExpandedMode(e.nativeEvent, 'showcase')}>
          {win
            ? 'Publish my post'
            : open && entries.length > 0
              ? `See ${entries.length > 3 ? 'all ' : ''}${plural(entries.length, 'project')}`
              : 'See all projects'}
        </button>
      </footer>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Preview />
  </StrictMode>
);
