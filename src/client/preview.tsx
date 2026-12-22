// The post as it appears in the feed. It must fit without scrolling. Reddit shows the title above it.
import './styles.css';
import { navigateTo, requestExpandedMode } from '@devvit/web/client';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { EntryView, InitResponse } from '../shared/api';
import { byRank, loadShowcase, plural, shuffled, timeLeft } from './server';
import { Icon, Vote } from './ui';

function Preview() {
  const [data, setData] = useState<InitResponse | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    loadShowcase().then(setData, () => setFailed(true));
  }, []);

  if (failed) return <p className="message">The showcase couldn't load. Refresh the page to try again.</p>;
  if (!data) return <p className="message" role="status">Loading projects…</p>;

  const { round, entries, wins } = data;
  const open = round?.open ?? false;
  const rows = open && round ? shuffled(entries, `${data.username}${round.endsAt}`) : byRank(entries);
  const win = wins[0];
  const change = (id: string, changes: Partial<EntryView>) =>
    setData((d) => d && { ...d, entries: d.entries.map((e) => (e.id === id ? { ...e, ...changes } : e)) });

  return (
    <main className="preview-card">
      <p className="status">
        <strong>
          {open && round ? `Voting ends in ${timeLeft(round.endsAt)}` : rows.length ? 'Winners' : 'Voting is over'}
        </strong>
        {open && round && (
          <span>
            Top {round.winnerCount} {data.winnersPublishedByApp ? 'get' : 'can create'} their own post
          </span>
        )}
      </p>

      {rows.length > 0 ? (
        <ol className="preview-rows">
          {rows.slice(0, win ? 3 : 4).map((entry) => (
            <li key={entry.id}>
              <span className="preview-text">
                <span className="preview-title">{entry.title}</span>
                <span className="weak">
                  {entry.rank && `#${entry.rank} • `}u/{entry.author}
                </span>
              </span>
              <Vote entry={entry} open={open} loggedIn={data.username !== null} onChange={(c) => change(entry.id, c)} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="empty">
          {open ? 'No projects yet. Post yours in the megathread to be the first.' : 'No project got enough votes this week.'}
        </p>
      )}

      <footer>
        {win && <p className="win-note">Your project came #{win.rank}. You can now create your own post.</p>}
        <div className="buttons">
          <button type="button" className="button primary" onClick={(e) => requestExpandedMode(e.nativeEvent, 'showcase')}>
            {win ? 'Create post' : entries.length > 0 ? `View ${plural(entries.length, 'project')}` : 'Open showcase'}
          </button>
          {open && round?.threadUrl && !win && (
            <button type="button" className="button" onClick={() => navigateTo(round.threadUrl!)}>
              <Icon name="plus" />
              Add project
            </button>
          )}
        </div>
      </footer>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Preview />
  </StrictMode>
);
