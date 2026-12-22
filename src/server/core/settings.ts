// The subreddit's settings, as declared in devvit.json, cleaned up and with fallbacks. They are read fresh for
// every event, so a change applies right away.
import { settings } from '@devvit/web/server';

export const DEFAULT_TEXTS = {
  addedComment:
    'Your project is now in the [{name}]({url}). The community can vote and comment on it there. When the round ends, the top {count} projects get their own post.',
  queuedComment:
    'Your project will be in the next {name}, which starts when the current round ends. The community can then vote and comment on it, and the top {count} projects get their own post.',
  winnerMessage:
    'Congratulations! Your project **{title}** came #{rank} in the {name} on r/{subreddit}.\n\nYou can now give it its own post: [open the showcase]({url}) and choose "Publish my post". You can edit the text first. The offer is open for {days} days.',
};

export type Settings = {
  name: string;
  autoStart: boolean;
  endDay: number;
  endHour: number;
  lateHours: number;
  winnerCount: number;
  minVotes: number;
  winnerMode: 'offer' | 'auto';
  claimDays: number;
  winnerFlairId: string;
  roundFlairId: string;
  stickyRound: boolean;
  sourceAccounts: string[];
  sourcePhrases: string[];
  intakeFlairs: string[];
  maxPerAuthor: number;
  showVotes: boolean;
  minAccountAgeDays: number;
  minKarma: number;
  texts: typeof DEFAULT_TEXTS;
};

function list(value: unknown, separator: RegExp): string[] {
  return typeof value === 'string'
    ? value.split(separator).map((v) => v.trim().toLowerCase()).filter(Boolean)
    : [];
}

export function parseSettings(raw: Record<string, unknown>): Settings {
  const num = (key: string, fallback: number, min: number, max: number) => {
    const value = raw[key];
    if (value === undefined || value === null || value === '') return fallback;
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const text = (key: string, fallback: string) => {
    const value = raw[key];
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
  };
  const bool = (key: string, fallback: boolean) =>
    typeof raw[key] === 'boolean' ? (raw[key] as boolean) : fallback;
  // Select fields come back as an array
  const select = (key: string, fallback: string) => {
    const value = Array.isArray(raw[key]) ? (raw[key] as unknown[])[0] : raw[key];
    return typeof value === 'string' && value ? value : fallback;
  };
  const endDay = Number(select('endDay', '4'));

  return {
    name: text('name', 'New Project Showcase'),
    autoStart: bool('autoStart', true),
    endDay: Number.isInteger(endDay) && endDay >= 0 && endDay <= 6 ? endDay : 4,
    endHour: num('endHour', 23, 0, 23),
    lateHours: num('lateHours', 24, 0, 96),
    winnerCount: num('winnerCount', 3, 1, 10),
    minVotes: num('minVotes', 3, 1, 1000),
    winnerMode: select('winnerMode', 'offer') === 'auto' ? 'auto' : 'offer',
    claimDays: num('claimDays', 7, 1, 30),
    winnerFlairId: text('winnerFlairId', ''),
    roundFlairId: text('roundFlairId', ''),
    stickyRound: bool('stickyRound', true),
    sourceAccounts: list(raw.sourceAccounts, /[,\n]/).map((n) => n.replace(/^\/?u\//, '')),
    sourcePhrases: list(raw.sourcePhrases, /\n/),
    intakeFlairs: list(raw.intakeFlairs, /[,\n]/),
    maxPerAuthor: num('maxPerAuthor', 1, 1, 20),
    showVotes: bool('showVotes', true),
    minAccountAgeDays: num('minAccountAgeDays', 7, 0, 365),
    minKarma: num('minKarma', 0, 0, 10_000),
    texts: {
      addedComment: text('addedComment', DEFAULT_TEXTS.addedComment),
      queuedComment: text('queuedComment', DEFAULT_TEXTS.queuedComment),
      winnerMessage: text('winnerMessage', DEFAULT_TEXTS.winnerMessage),
    },
  };
}

export async function loadSettings(): Promise<Settings> {
  return parseSettings(await settings.getAll<Record<string, unknown>>());
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match
  );
}
