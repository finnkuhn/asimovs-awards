// The subreddit's settings, as declared in devvit.json, cleaned up and with fallbacks. They are read fresh for
// every event, so a change applies right away.
import { settings } from '@devvit/web/server';
import { FIELDS, NEW_PROJECT_TEXT, REMOVAL_PHRASES, THREAD_TEXT, THREAD_TITLE, WINNER_MESSAGE } from './defaults';
import { parseFields, type Field } from './template';
import { isTimeZone } from './text';

export type Settings = {
  active: boolean;
  day: number;
  hour: number;
  timeZone: string;
  fromComments: boolean;
  fromPosts: boolean;
  /** Projects are added with the form, other top-level comments in the megathread are removed */
  onlyForm: boolean;
  threadTitle: string;
  threadText: string;
  threadFlair: string;
  fields: Field[];
  maxPerAuthor: number;
  approveComments: boolean;
  /** Posts linking to a repository younger than this are new projects. 0: don't check */
  minRepoMonths: number;
  removalReason: string;
  newProjectText: string;
  postFlairs: string[];
  removalPhrases: string[];
  botAccounts: string[];
  pinThread: boolean;
  /** How many projects a person can nominate per week. 0: no limit */
  maxNominations: number;
  showVotes: boolean;
  minAccountAgeDays: number;
  minKarma: number;
  winnerCount: number;
  minVotes: number;
  winnerMode: 'offer' | 'auto';
  claimDays: number;
  winnerFlair: string;
  winnerMessage: string;
};

export function parseSettings(raw: Record<string, unknown>): Settings {
  const num = (key: string, fallback: number, min: number, max: number) => {
    const value = raw[key];
    if (value === undefined || value === null || value === '') return fallback;
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const text = (key: string, fallback = '') => {
    const value = raw[key];
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
  };
  const bool = (key: string, fallback: boolean) =>
    typeof raw[key] === 'boolean' ? (raw[key]) : fallback;
  // Select fields come back as an array
  const select = (key: string, fallback: string) => {
    const value = Array.isArray(raw[key]) ? (raw[key] as unknown[])[0] : raw[key];
    return typeof value === 'string' && value ? value : fallback;
  };
  // Unlike a message, a list may be emptied on purpose, so only a missing value gets the default
  const list = (key: string, separator: RegExp, fallback = '') =>
    (typeof raw[key] === 'string' ? (raw[key]) : fallback)
      .split(separator)
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean);

  const day = Number(select('day', '5'));
  const timeZone = text('timeZone', 'Europe/Berlin');
  const source = select('source', 'both');
  const fields = parseFields(text('fields', FIELDS));

  return {
    active: bool('active', true),
    day: Number.isInteger(day) && day >= 0 && day <= 6 ? day : 5,
    hour: num('hour', 0, 0, 23),
    timeZone: isTimeZone(timeZone) ? timeZone : 'UTC',
    fromComments: source !== 'posts',
    fromPosts: source !== 'comments',
    onlyForm: bool('onlyForm', true),
    threadTitle: text('threadTitle', THREAD_TITLE),
    threadText: text('threadText', THREAD_TEXT),
    threadFlair: text('threadFlair', 'New Project Megathread'),
    fields: fields.length ? fields : parseFields(FIELDS),
    maxPerAuthor: num('maxPerAuthor', 3, 1, 50),
    approveComments: bool('approveComments', true),
    minRepoMonths: bool('checkRepos', true) ? num('minRepoMonths', 3, 0, 60) : 0,
    removalReason: text('removalReason'),
    newProjectText: text('newProjectText', NEW_PROJECT_TEXT),
    postFlairs: list('postFlairs', /[,\n]/),
    removalPhrases: list('removalPhrases', /\n/, REMOVAL_PHRASES),
    botAccounts: list('botAccounts', /[,\n]/, 'asimovs-auditor').map((n) => n.replace(/^\/?u\//, '')),
    pinThread: bool('pinThread', true),
    maxNominations: num('maxNominations', 0, 0, 1000),
    showVotes: bool('showVotes', true),
    minAccountAgeDays: num('minAccountAgeDays', 7, 0, 365),
    minKarma: num('minKarma', 0, 0, 10_000),
    winnerCount: num('winnerCount', 3, 1, 10),
    minVotes: num('minVotes', 3, 1, 1000),
    winnerMode: select('winnerMode', 'offer') === 'auto' ? 'auto' : 'offer',
    claimDays: num('claimDays', 7, 1, 30),
    winnerFlair: text('winnerFlair', "Asimov's Apps"),
    winnerMessage: text('winnerMessage', WINNER_MESSAGE),
  };
}

export async function loadSettings(): Promise<Settings> {
  return parseSettings(await settings.getAll<Record<string, unknown>>());
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}
