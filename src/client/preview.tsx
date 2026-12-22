// The post as it appears in the feed. It must fit without scrolling. Reddit shows the title above it.
import './styles.css';
import { requestExpandedMode, showLoginPrompt } from '@devvit/web/client';
import { StrictMode, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { setStart, type Start } from './start';
import { byRank, nominationsLeft, plural, shuffled, timeLeft, useShowcase } from './server';
import { Activity, Icon, Nominate } from './ui';

function openShowcase(event: MouseEvent, start: Start | null) {
  setStart(start);
  requestExpandedMode(event.nativeEvent, 'showcase');
}

function Preview() {
  const { data, change, failed } = useShowcase(true);

  if (failed) return <p className="message">The projects couldn't load. Refresh the page to try again.</p>;
  if (!data) return <p className="message" role="status">Loading projects…</p>;

  const { round, entries, wins } = data;
  const open = round?.open ?? false;
  const rows = open && round ? shuffled(entries, `${data.username}${round.endsAt}`) : byRank(entries);
  const win = wins[0];
  return (
    <main className="preview-card">
      <p className="status">
        <strong>
          {open && round ? `Nominations close in ${timeLeft(round.endsAt)}` : rows.length ? 'Winners' : 'Nominations are closed'}
        </strong>
        {open && round && (
          <span>
            {round.maxNominations > 0 && `${nominationsLeft(data)} left. `}Top {round.winnerCount} {data.winnersPublishedByApp ? 'get' : 'can create'} their own post
          </span>
        )}
      </p>

      {rows.length > 0 ? (
        <ol className="preview-rows">
          {rows.slice(0, win || window.innerWidth < 360 ? 3 : 4).map((entry) => (
            <li key={entry.id}>
              <button type="button" className="preview-text" onClick={(e) => openShowcase(e, { page: 'entry', id: entry.id })}>
                <span className="preview-title">{entry.title}</span>
                {entry.summary && <span className="preview-summary">{entry.summary}</span>}
                <span className="weak preview-meta">
                  <span className="clip">
                    {entry.rank && `#${entry.rank} • `}u/{entry.author}
                  </span>
                  <Activity entry={entry} />
                </span>
              </button>
              <Nominate entry={entry} open={open} loggedIn={data.username !== null} onChange={(c) => change(entry.id, c)} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="empty">
          {open ? 'No projects yet. Add yours to be the first.' : 'No project got enough nominations this week.'}
        </p>
      )}

      <footer>
        {win && <p className="win-note">Your project came #{win.rank}. You can now create your own post.</p>}
        <div className="buttons">
          <button type="button" className="button primary" onClick={(e) => openShowcase(e, win ? { page: 'publish' } : null)}>
            {win ? 'Create post' : entries.length > 0 ? `View ${plural(entries.length, 'project')}` : 'Open'}
          </button>
          {open && !win && (
            <button type="button" className="button" onClick={(e) => (data.username ? requestExpandedMode(e.nativeEvent, 'add') : showLoginPrompt())}>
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
