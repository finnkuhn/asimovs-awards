// The full view: every project, and the form winners use to create their post.
import './styles.css';
import { navigateTo, showLoginPrompt, showToast } from '@devvit/web/client';
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  MAX_BODY_LENGTH,
  MAX_COMMENT_LENGTH,
  MAX_NAME_LENGTH,
  MAX_TITLE_LENGTH,
  type AddResponse,
  type EntryView,
  type InitResponse,
  type PublishResponse,
  type WinView,
} from '../shared/api';
import { Markdown } from './Markdown';
import { byRank, hostOf, nominationsLeft, plural, post, report, short, shuffled, timeLeft, useShowcase } from './server';
import { takeStart } from './start';
import { Byline, Icon, Pill, Nominate } from './ui';

const start = takeStart();

type Sort = 'random' | 'new' | 'top';
type View = { page: 'list' } | { page: 'add' } | { page: 'entry'; id: string } | { page: 'publish'; win?: WinView };

function App() {
  const { data, setData, change, reload, failed } = useShowcase();
  const [view, setView] = useState<View>(
    document.body.dataset.page === 'add' ? { page: 'add' } : (start ?? { page: 'list' })
  );
  const [sort, setSort] = useState<Sort | null>(null);
  const [listScroll, setListScroll] = useState(0);

  const firstView = useRef(view);
  useEffect(() => {
    window.scrollTo(0, view.page === 'list' ? listScroll : 0);
    // Tell screen readers and keyboards that this is a new page
    if (view !== firstView.current) document.querySelector('h1')?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  if (failed) return <p className="message">The projects couldn't load. Close it and try again.</p>;
  if (!data) return <p className="message" role="status">Loading projects…</p>;

  const show = (next: View) => {
    setListScroll(window.scrollY);
    setView(next);
  };
  const back = () => setView({ page: 'list' });

  if (view.page === 'add') {
    return (
      <Add
        data={data}
        onBack={back}
        onAdded={async ({ id, waiting }) => {
          await reload();
          setView(waiting ? { page: 'list' } : { page: 'entry', id });
          showToast(waiting ? "Your project was added. It shows up once it's approved." : 'Your project was added.');
        }}
      />
    );
  }
  const win = view.page === 'publish' ? (view.win ?? data.wins[0]) : undefined;
  // The win is kept in the view, because it's gone from the data once the post was created
  if (win) return <Publish data={data} win={win} onBack={back} onSubmit={() => setView({ page: 'publish', win })} />;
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
          showToast('Your project was removed.');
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
      onChange={change}
      onAdd={() => (data.username ? show({ page: 'add' }) : showLoginPrompt())}
      onPublish={(win) => show({ page: 'publish', win })}
    />
  );
}

const Actions = ({ data, entry, onChange }: {
  data: InitResponse;
  entry: EntryView;
  onChange: (changes: Partial<EntryView>) => void;
}) => (
  <div className="pills">
    <Nominate entry={entry} open={data.round?.open ?? false} loggedIn={data.username !== null} onChange={onChange} />
    <Pill
      icon="up"
      href={entry.url}
      label={`${plural(entry.upvotes, 'upvote')} on the comment. Open it to upvote. Upvotes don't count as nominations.`}
    >
      {short(entry.upvotes)}
    </Pill>
    <Pill icon="comment" href={entry.url} label={`${plural(entry.comments, 'comment')} about this project`}>
      {short(entry.comments)}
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
  onChange: (id: string, changes: Partial<EntryView>) => void;
  onAdd: () => void;
  onPublish: (win: WinView) => void;
}) {
  const { data, sort } = props;
  const { round, entries } = data;
  const open = round?.open ?? false;

  // Nominating shouldn't make projects jump around under the cursor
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
          <h1 tabIndex={-1}>{open && round ? `Nominations close in ${timeLeft(round.endsAt)}` : 'Nominations are closed'}</h1>
          <p className="weak">
            {!round
              ? 'The projects of this week are no longer stored.'
              : open
                ? `${round.maxNominations ? `You have ${nominationsLeft(data)} left.` : 'Nominate every project you like.'} The top ${round.winnerCount} with at least ${plural(round.minVotes, 'nomination')} ${data.winnersPublishedByApp ? 'get' : 'can create'} their own post.`
                : winners.length
                  ? 'These projects got the most nominations.'
                  : 'No project got enough nominations to win.'}
          </p>
        </div>
        {open && (
          <button type="button" className="button" onClick={props.onAdd}>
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
        <p className="empty">No projects yet. Add yours to be the first.</p>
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
        <h1 tabIndex={-1}>{entry.title}</h1>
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
            Remove project
          </button>
        )}
      </div>
      {asking && (
        <section className="win">
          <p>Remove your project and its comment?</p>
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

function Add({ data, onBack, onAdded }: {
  data: InitResponse;
  onBack: () => void;
  onAdded: (result: AddResponse) => Promise<void>;
}) {
  const { fields, round } = data;
  const [answers, setAnswers] = useState(() => fields.map(() => ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!round?.open) {
    return (
      <main className="page">
        <div className="entry-head">
          <Back onBack={onBack} />
          <h1 tabIndex={-1}>Add project</h1>
        </div>
        <p>You can't add a project here right now.</p>
      </main>
    );
  }

  // Asked first, since logging in reloads the page and would lose the answers
  if (!data.username) {
    return (
      <main className="page">
        <div className="entry-head">
          <Back onBack={onBack} />
          <h1 tabIndex={-1}>Add project</h1>
        </div>
        <p>You need a Reddit account to add a project.</p>
        <div className="buttons">
          <button type="button" className="button primary" onClick={() => showLoginPrompt()}>
            Log in
          </button>
        </div>
      </main>
    );
  }

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onAdded(await post<AddResponse>('/api/entries', { answers }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
      setBusy(false);
    }
  };
  const set = (i: number, value: string) => setAnswers((all) => all.map((a, j) => (i === j ? value : a)));
  const complete = fields.every((field, i) => !field.required || answers[i]?.trim());

  return (
    <main className="page">
      <div className="entry-head">
        <Back onBack={onBack} />
        <h1 tabIndex={-1}>Add project</h1>
      </div>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {fields.map((field, i) => {
          const shared = {
            value: answers[i] ?? '',
            required: field.required,
            'aria-describedby': field.hint ? `hint-${i}` : undefined,
            onChange: (e: { target: { value: string } }) => set(i, e.target.value),
          };
          return (
            <label key={field.label}>
              <span>
                {field.label}
                {field.required ? (
                  <span className="required" aria-hidden="true">*</span>
                ) : (
                  <span className="weak optional"> (optional)</span>
                )}
              </span>
              {field.hint && (
                <span className="weak hint" id={`hint-${i}`}>
                  {field.hint.replace(/^\((.*)\)$/s, '$1')}
                </span>
              )}
              {field.kind === 'text' ? (
                <textarea rows={3} maxLength={MAX_COMMENT_LENGTH} {...shared} />
              ) : (
                <input
                  type="text"
                  inputMode={field.kind === 'link' ? 'url' : 'text'}
                  autoCapitalize={field.kind === 'link' ? 'none' : undefined}
                  maxLength={field.kind === 'link' ? 2000 : MAX_NAME_LENGTH}
                  {...shared}
                />
              )}
            </label>
          );
        })}
        {error && <p className="error" role="alert">{error}</p>}
        <p className="weak">
          This also posts your project as a comment below as u/{data.username}. People can
          reply to it there and nominate it here.
          {data.winnersPublishedByApp && ' If it wins, the app posts it for you and names you as the author.'}
        </p>
        <button type="submit" className="button primary" disabled={busy || !complete}>
          {busy ? 'Posting…' : 'Post project'}
        </button>
      </form>
    </main>
  );
}

function Publish({ data, win, onBack, onSubmit }: {
  data: InitResponse;
  win: WinView;
  onBack: () => void;
  onSubmit: () => void;
}) {
  const [title, setTitle] = useState(win.title);
  const [body, setBody] = useState(win.body);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    onSubmit();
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
        <h1 tabIndex={-1}>Your post was created</h1>
        <p>It's in r/{data.subreddit} now. If you can't find it there, a moderator has to approve it first.</p>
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
        <h1 tabIndex={-1}>Create post</h1>
      </div>
      <p className="weak">
        Edit the text if you like. It will be posted in r/{data.subreddit} from your account, u/{data.username}.
      </p>
      <form
        className="form"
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
