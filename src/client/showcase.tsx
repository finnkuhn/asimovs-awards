// The full view: every project, its discussion, and the form winners use to publish their post.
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
import { Discussion } from './Discussion';
import { Markdown } from './Markdown';
import { byRank, hostOf, loadShowcase, plural, post, postUrl, report, shuffled, timeLeft } from './server';
import { VoteBox } from './VoteBox';

type Sort = 'shuffled' | 'new' | 'top';
type View = { page: 'list' } | { page: 'entry'; id: string } | { page: 'publish'; win: WinView };

function App() {
  const [data, setData] = useState<InitResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>({ page: 'list' });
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
    if (view.page === 'list') setListScroll(window.scrollY);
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
        onWithdrawn={() => {
          setData({ ...data, entries: data.entries.filter((e) => e.id !== entry.id) });
          back();
          showToast('Your project is no longer in the showcase.');
        }}
      />
    );
  }
  return (
    <List
      data={data}
      onOpen={(id) => show({ page: 'entry', id })}
      onPublish={(win) => show({ page: 'publish', win })}
      onChange={change}
    />
  );
}

function List(props: {
  data: InitResponse;
  onOpen: (id: string) => void;
  onPublish: (win: WinView) => void;
  onChange: (id: string, changes: Partial<EntryView>) => void;
}) {
  const { data } = props;
  const { round, entries } = data;
  const open = round?.status === 'open';
  const votesVisible = entries.some((e) => e.votes !== null);
  const [sort, setSort] = useState<Sort>(open ? 'shuffled' : 'top');

  // Voting changes the counts, but shouldn't make projects jump around under the cursor
  const order = useMemo(() => {
    const sorted =
      sort === 'shuffled'
        ? shuffled(entries, `${data.username}${round?.id}`)
        : [...entries].sort((a, b) =>
            sort === 'new' ? b.addedAt - a.addedAt : (b.votes ?? 0) - (a.votes ?? 0) || b.addedAt - a.addedAt
          );
    return sorted.map((e) => e.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort, entries.length]);

  const winners = byRank(entries);
  const byId = new Map(entries.map((e) => [e.id, e]));
  const listed = order.map((id) => byId.get(id)).filter((e): e is EntryView => e !== undefined && e.rank === null);
  const sorts: [Sort, string][] = [
    ['shuffled', 'Shuffled'],
    ['new', 'Newest'],
    ...(votesVisible ? ([['top', 'Most votes']] as [Sort, string][]) : []),
  ];

  const row = (entry: EntryView) => (
    <li key={entry.id} className={`entry ${entry.rank ? 'winner' : ''}`}>
      <VoteBox
        entry={entry}
        open={open}
        loggedIn={data.username !== null}
        onChange={(changes) => props.onChange(entry.id, changes)}
      />
      <button type="button" className="entry-main" onClick={() => props.onOpen(entry.id)}>
        <span className="entry-title">
          {entry.rank && <span className="place">{entry.rank}</span>}
          {entry.title}
        </span>
        <span className="meta">
          <span>u/{entry.author}</span>
          {entry.link && <span className="host">{hostOf(entry.link)}</span>}
          <span>{plural(entry.comments, 'comment')}</span>
        </span>
      </button>
    </li>
  );

  return (
    <main className="page">
      <header className="page-head">
        <h1>{data.name}</h1>
        <p className="lead">
          {!round
            ? 'The projects of this round are no longer stored.'
            : open
              ? `Tick every project you like. The top ${round.winnerCount} with at least ${plural(round.minVotes, 'vote')} ${data.winnersPublishedByApp ? 'get their own post' : 'can publish their own post'} in r/${data.subreddit}.`
              : 'Voting for this round is over.'}
        </p>
        {round && open && <p className="deadline">Voting ends in {timeLeft(round.endsAt)}</p>}
        {!open && data.currentPostId && (
          <button
            type="button"
            className="secondary"
            onClick={() => navigateTo(postUrl(data.subreddit, data.currentPostId!))}
          >
            Go to the current round
          </button>
        )}
      </header>

      {data.wins.map((win) => (
        <section className="win" key={win.entryId}>
          <div>
            <h2>Your project came #{win.rank}</h2>
            <p>
              You can give “{win.title}” its own post. The offer ends in {timeLeft(win.claimUntil)}.
            </p>
          </div>
          <button type="button" className="primary" onClick={() => props.onPublish(win)}>
            Publish my post
          </button>
        </section>
      ))}

      {winners.length > 0 && (
        <section>
          <h2>Winners</h2>
          <ol className="entries">{winners.map(row)}</ol>
        </section>
      )}

      {listed.length > 0 ? (
        <section>
          <div className="list-head">
            <h2>{winners.length ? 'Other projects' : plural(listed.length, 'project')}</h2>
            <div className="sorts" role="group" aria-label="Order">
              {sorts.map(([value, label]) => (
                <button type="button" key={value} aria-pressed={sort === value} onClick={() => setSort(value)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <ol className="entries">{listed.map(row)}</ol>
        </section>
      ) : (
        open && (
          <p className="empty">
            No projects yet. When a new project is posted in r/{data.subreddit}, it shows up here for everyone to vote on.
          </p>
        )
      )}
    </main>
  );
}

function Back({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="quiet back" onClick={onBack}>
      <span aria-hidden="true">←</span> All projects
    </button>
  );
}

function Entry(props: {
  data: InitResponse;
  entry: EntryView;
  onBack: () => void;
  onChange: (changes: Partial<EntryView>) => void;
  onWithdrawn: () => void;
}) {
  const { data, entry } = props;
  const open = data.round?.status === 'open';
  const [asking, setAsking] = useState(false);

  const withdraw = async () => {
    try {
      await post(`/api/entries/${entry.id}/withdraw`);
      props.onWithdrawn();
    } catch (error) {
      report(error);
    }
  };

  return (
    <main className="page">
      <Back onBack={props.onBack} />
      <article>
        <div className="entry-head">
          <VoteBox entry={entry} open={open} loggedIn={data.username !== null} onChange={props.onChange} />
          <div>
            <h1>{entry.title}</h1>
            <p className="meta">
              {entry.rank && <span className="place">{entry.rank}</span>}
              <span>u/{entry.author}</span>
            </p>
          </div>
        </div>
        <div className="actions">
          {entry.link && (
            <button type="button" className="secondary link-button" onClick={() => navigateTo(entry.link!)}>
              <span>{hostOf(entry.link)}</span> <span aria-hidden="true">↗</span>
            </button>
          )}
          {entry.winnerPostId && (
            <button
              type="button"
              className="secondary"
              onClick={() => navigateTo(postUrl(data.subreddit, entry.winnerPostId!))}
            >
              Open the winner's post
            </button>
          )}
        </div>
        {entry.body ? <Markdown text={entry.body} /> : <p className="muted">The author only shared a link.</p>}
        {entry.mine && open && (
          <div className="withdraw">
            {asking ? (
              <>
                <span>Take your project out of this round? Its votes won't count anymore.</span>
                <button type="button" className="secondary danger" onClick={() => void withdraw()}>
                  Withdraw
                </button>
                <button type="button" className="quiet" onClick={() => setAsking(false)}>
                  Keep it
                </button>
              </>
            ) : (
              <button type="button" className="quiet" onClick={() => setAsking(true)}>
                Withdraw my project
              </button>
            )}
          </div>
        )}
      </article>
      <Discussion
        entryId={entry.id}
        username={data.username}
        onCount={(comments) => props.onChange({ comments })}
      />
    </main>
  );
}

function Publish({ data, win, onBack }: { data: InitResponse; win: WinView; onBack: () => void }) {
  const [title, setTitle] = useState(win.title);
  const [body, setBody] = useState(win.body);
  const [busy, setBusy] = useState(false);
  const [published, setPublished] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const { postId } = await post<PublishResponse>(`/api/entries/${win.entryId}/publish`, { title, body });
      setPublished(postId);
      navigateTo(postUrl(data.subreddit, postId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (published) {
    return (
      <main className="page">
        <h1>Your post is live</h1>
        <p>It's now in r/{data.subreddit} for everyone to see.</p>
        <button type="button" className="primary" onClick={() => navigateTo(postUrl(data.subreddit, published))}>
          Open my post
        </button>
      </main>
    );
  }

  return (
    <main className="page">
      <Back onBack={onBack} />
      <h1>Publish your post</h1>
      <p className="lead">
        Your project came #{win.rank}. Edit the text if you like. It will be posted in r/{data.subreddit} from your
        account, u/{data.username}.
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
          Text (Markdown)
          <textarea rows={14} value={body} maxLength={MAX_BODY_LENGTH} required onChange={(e) => setBody(e.target.value)} />
        </label>
        {win.link && <p className="muted">Keep the link to your project in the text: {win.link}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="primary" disabled={busy || !title.trim() || !body.trim()}>
          {busy ? 'Publishing…' : `Publish as u/${data.username}`}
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
