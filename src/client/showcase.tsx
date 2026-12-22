// The full view: every project, and the form winners use to create their post.
import './styles.css';
import { navigateTo, showToast } from '@devvit/web/client';
import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  MAX_BODY_LENGTH,
  MAX_TITLE_LENGTH,
  type EntryView,
  type InitResponse,
  type PublishResponse,
  type WinView,
} from '../shared/api';
import { Markdown } from './Markdown';
import { byRank, hostOf, loadShowcase, plural, post, report, shuffled, timeLeft } from './server';
import { Byline, Icon, Pill, Vote } from './ui';

type Sort = 'random' | 'new' | 'top';
type View = { page: 'list' } | { page: 'entry'; id: string } | { page: 'publish'; win: WinView };

function App() {
  const [data, setData] = useState<InitResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>({ page: 'list' });
  const [sort, setSort] = useState<Sort | null>(null);
  const [listScroll, setListScroll] = useState(0);

  useEffect(() => {
    loadShowcase().then(setData, () => setFailed(true));
  }, []);
  useEffect(() => {
    window.scrollTo(0, view.page === 'list' ? listScroll : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  if (failed) return <p className="message">The showcase couldn't load. Close it and try again.</p>;
  if (!data) return <p className="message" role="status">Loading projects…</p>;

  const change = (id: string, changes: Partial<EntryView>) =>
    setData((d) => d && { ...d, entries: d.entries.map((e) => (e.id === id ? { ...e, ...changes } : e)) });
  const show = (next: View) => {
    setListScroll(window.scrollY);
    setView(next);
  };
  const back = () => setView({ page: 'list' });

  if (view.page === 'publish') return <Publish data={data} win={view.win} onBack={back} />;
  const entry = view.page === 'entry' ? data.entries.find((e) => e.id === view.id) : undefined;
  if (entry) {
    return (
      <Entry
        data={data}
        entry={entry}
        onBack={back}
        onChange={(changes) => change(entry.id, changes)}
        onRemoved={() => {
          setData({ ...data, entries: data.entries.filter((e) => e.id !== entry.id) });
          back();
          showToast('Your project was removed from the showcase.');
        }}
      />
    );
  }
  return (
    <List
      data={data}
      sort={sort ?? (data.round?.open ? 'random' : 'top')}
      onSort={setSort}
      onOpen={(id) => show({ page: 'entry', id })}
      onPublish={(win) => show({ page: 'publish', win })}
      onChange={change}
    />
  );
}

const Actions = ({ data, entry, onChange }: {
  data: InitResponse;
  entry: EntryView;
  onChange: (changes: Partial<EntryView>) => void;
}) => (
  <div className="pills">
    <Vote entry={entry} open={data.round?.open ?? false} loggedIn={data.username !== null} onChange={onChange} />
    <Pill icon="comment" href={entry.url} label={`${plural(entry.comments, 'comment')} in the megathread`}>
      {entry.comments}
    </Pill>
    {entry.link && (
      <Pill icon="link" href={entry.link} label={`Open ${hostOf(entry.link)}`}>
        {hostOf(entry.link)}
      </Pill>
    )}
  </div>
);

function List(props: {
  data: InitResponse;
  sort: Sort;
  onSort: (sort: Sort) => void;
  onOpen: (id: string) => void;
  onPublish: (win: WinView) => void;
  onChange: (id: string, changes: Partial<EntryView>) => void;
}) {
  const { data, sort } = props;
  const { round, entries } = data;
  const open = round?.open ?? false;

  // Voting changes the counts, but shouldn't make projects jump around under the cursor
  const order = useMemo(() => {
    const sorted =
      sort === 'random'
        ? shuffled(entries, `${data.username}${round?.endsAt}`)
        : [...entries].sort((a, b) =>
            sort === 'new' ? b.addedAt - a.addedAt : (b.votes ?? 0) - (a.votes ?? 0) || b.addedAt - a.addedAt
          );
    return sorted.map((e) => e.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort, entries.length]);

  const winners = byRank(entries);
  const byId = new Map(entries.map((e) => [e.id, e]));
  const others = order.map((id) => byId.get(id)).filter((e): e is EntryView => e !== undefined && e.rank === null);
  const sorts: [Sort, string][] = [
    ['random', 'Random'],
    ['new', 'New'],
    ...(entries.some((e) => e.votes !== null) ? ([['top', 'Top']] as [Sort, string][]) : []),
  ];

  const row = (entry: EntryView) => (
    <li key={entry.id} className="entry">
      <button type="button" className="entry-open" onClick={() => props.onOpen(entry.id)}>
        <Byline entry={entry} />
        <span className="title">{entry.title}</span>
        {entry.summary && <span className="summary">{entry.summary}</span>}
      </button>
      <Actions data={data} entry={entry} onChange={(changes) => props.onChange(entry.id, changes)} />
    </li>
  );

  return (
    <main className="page">
      <header className="head">
        <div>
          <h1>{open && round ? `Voting ends in ${timeLeft(round.endsAt)}` : 'Voting is over'}</h1>
          <p className="weak">
            {!round
              ? 'The projects of this week are no longer stored.'
              : open
                ? `Vote for every project you like. The top ${round.winnerCount} with at least ${plural(round.minVotes, 'vote')} ${data.winnersPublishedByApp ? 'get' : 'can create'} their own post.${data.upvotesCount ? ' Upvotes in the megathread count too.' : ''}`
                : winners.length
                  ? 'These projects got the most votes.'
                  : 'No project got enough votes to win.'}
          </p>
        </div>
        {open && round?.threadUrl && (
          <button type="button" className="button" onClick={() => navigateTo(round.threadUrl!)}>
            <Icon name="plus" />
            Add project
          </button>
        )}
        {!open && data.currentUrl && (
          <button type="button" className="button" onClick={() => navigateTo(data.currentUrl!)}>
            See this week's projects
          </button>
        )}
      </header>

      {data.wins.map((win) => (
        <section className="win" key={win.entryId}>
          <div>
            <h2>Your project came #{win.rank}</h2>
            <p>
              You can create a post for “{win.title}”. The offer ends in {timeLeft(win.claimUntil)}.
            </p>
          </div>
          <button type="button" className="button primary" onClick={() => props.onPublish(win)}>
            Create post
          </button>
        </section>
      ))}

      {winners.length > 0 && <ol className="entries">{winners.map(row)}</ol>}

      {others.length > 0 && (
        <section>
          {winners.length > 0 && <h2 className="section-title">More projects</h2>}
          <div className="tabs" role="group" aria-label="Sort by">
            {sorts.map(([value, label]) => (
              <button type="button" key={value} aria-pressed={sort === value} onClick={() => props.onSort(value)}>
                {label}
              </button>
            ))}
          </div>
          <ol className="entries">{others.map(row)}</ol>
        </section>
      )}
      {entries.length === 0 && open && (
        <p className="empty">No projects yet. Post yours in the megathread to be the first.</p>
      )}
    </main>
  );
}

const Back = ({ onBack }: { onBack: () => void }) => (
  <button type="button" className="icon-button" aria-label="Back to all projects" onClick={onBack}>
    <Icon name="back" />
  </button>
);

function Entry(props: {
  data: InitResponse;
  entry: EntryView;
  onBack: () => void;
  onChange: (changes: Partial<EntryView>) => void;
  onRemoved: () => void;
}) {
  const { data, entry } = props;
  const [asking, setAsking] = useState(false);

  const remove = async () => {
    try {
      await post(`/api/entries/${entry.id}/withdraw`);
      props.onRemoved();
    } catch (error) {
      report(error);
    }
  };

  return (
    <main className="page">
      <article>
        <div className="entry-head">
          <Back onBack={props.onBack} />
          <Byline entry={entry} />
        </div>
        <h1>{entry.title}</h1>
        {entry.body && <Markdown text={entry.body} />}
        <Actions data={data} entry={entry} onChange={props.onChange} />
      </article>
      <div className="buttons">
        <button type="button" className="button" onClick={() => navigateTo(entry.url)}>
          <Icon name="comment" />
          Join the conversation
        </button>
        {entry.winnerPostUrl && (
          <button type="button" className="button" onClick={() => navigateTo(entry.winnerPostUrl!)}>
            Open the winner's post
          </button>
        )}
        {entry.mine && data.round?.open && !asking && (
          <button type="button" className="button plain" onClick={() => setAsking(true)}>
            Remove from showcase
          </button>
        )}
      </div>
      {asking && (
        <section className="win">
          <p>Remove your project from this week's showcase? Its votes are lost.</p>
          <div className="buttons">
            <button type="button" className="button danger" onClick={() => void remove()}>
              Remove
            </button>
            <button type="button" className="button" onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        </section>
      )}
    </main>
  );
}

function Publish({ data, win, onBack }: { data: InitResponse; win: WinView; onBack: () => void }) {
  const [title, setTitle] = useState(win.title);
  const [body, setBody] = useState(win.body);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await post<PublishResponse>(`/api/entries/${win.entryId}/publish`, { title, body });
      setUrl(created.url);
      navigateTo(created.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (url) {
    return (
      <main className="page">
        <h1>Your post is live</h1>
        <p>Everyone in r/{data.subreddit} can see it now.</p>
        <div className="buttons">
          <button type="button" className="button primary" onClick={() => navigateTo(url)}>
            Open post
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="page">
      <div className="entry-head">
        <Back onBack={onBack} />
        <h1>Create post</h1>
      </div>
      <p className="weak">
        Edit the text if you like. It will be posted in r/{data.subreddit} from your account, u/{data.username}.
      </p>
      <form
        className="publish"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          Title
          <input value={title} maxLength={MAX_TITLE_LENGTH} required onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Body text (Markdown)
          <textarea rows={14} value={body} maxLength={MAX_BODY_LENGTH} required onChange={(e) => setBody(e.target.value)} />
        </label>
        {error ? (
          <p className="error" role="alert">{error}</p>
        ) : (
          win.link && <p className="weak">Keep the link to your project in the text: {win.link}</p>
        )}
        <button type="submit" className="button primary" disabled={busy || !title.trim() || !body.trim()}>
          {busy ? 'Posting…' : 'Post'}
        </button>
      </form>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
