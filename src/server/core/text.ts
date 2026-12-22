// Pure helpers for text, links and dates.

/** Undo Reddit's markdown escaping, e.g. "foo\_bar" */
export function unescape(text: string): string {
  return text.replace(/\\([^a-zA-Z0-9\s])/g, '$1');
}

const REPO = /https?:\/\/(?:www\.)?(?:github\.com|gitlab\.com|codeberg\.org)\/[\w.-]+\/[\w./-]+/i;
const ANY_LINK = /https?:\/\/[^\s<>()[\]"'`]+/gi;
const BARE_LINK = /(?<![\w@/.-])(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>()[\]"'`]*)?/i;
const OWN_HOSTS = /^https?:\/\/(?:[\w-]+\.)*(?:reddit\.com|redd\.it|redditmedia\.com|redditstatic\.com)(?:[/:?#]|$)/i;

const trimLink = (link: string) => link.replace(/[.,;:!?*_]+$/, '').replace(/\/$/, '');

/**
 * The project's link: a post's own link if it has one, else a repository in the text, else the first link.
 * `bare` also accepts links without https://, for text that is supposed to be a link.
 */
export function findProjectLink(url: string | undefined, body: string | undefined, bare = false): string | null {
  if (url && /^https?:\/\//i.test(url) && !OWN_HOSTS.test(url)) return url;
  const text = unescape(body ?? '');
  const repo = text.match(REPO);
  if (repo) return trimLink(repo[0]);
  for (const match of text.matchAll(ANY_LINK)) {
    if (!OWN_HOSTS.test(match[0])) return trimLink(match[0]);
  }
  const plain = bare ? text.replace(ANY_LINK, ' ').match(BARE_LINK) : null;
  return plain && !OWN_HOSTS.test(`https://${plain[0]}`) ? trimLink(`https://${plain[0]}`) : null;
}

const bareLink = (s: string) => unescape(s).toLowerCase().replace(/https?:\/\/(www\.)?/g, '');
/** Something to recognize a project by */
export const projectKey = (project: { link: string | null; title: string }) =>
  project.link ? bareLink(trimLink(project.link)) : project.title.toLowerCase();
export const sameLink = (a: string | null, b: string | null) =>
  a !== null && b !== null && bareLink(trimLink(a)) === bareLink(trimLink(b));
export const mentionsLink = (text: string, link: string) => bareLink(text).includes(bareLink(trimLink(link)));

/** The start of a text, without markdown */
export function excerpt(body: string, length = 300): string {
  const plain = unescape(body)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+/gm, '')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/(^|\W)[*_](\S[^*_]*)[*_](?=\W|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length <= length ? plain : `${plain.slice(0, length).replace(/\s+\S*$/, '')}…`;
}

/** Escape text (such as a title) that goes into a markdown message */
export function escapeMarkdown(text: string): string {
  return text.replace(/([\\`*_[\]()#>~^|])/g, '\\$1');
}

export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The next time it's `day` (0 = Sunday) at `hour` in the time zone, at least `minHours` from now */
export function nextWeekly(now: number, day: number, hour: number, timeZone: string, minHours = 48): number {
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const quarter = 15 * 60_000; // some time zones are off by 30 or 45 minutes
  let time = Math.ceil((now + minHours * 3_600_000) / quarter) * quarter;
  for (let i = 0; i < 3 * 7 * 96; i++, time += quarter) {
    const parts = Object.fromEntries(format.formatToParts(time).map((p) => [p.type, p.value]));
    if (parts.weekday === DAYS[day] && Number(parts.hour) === hour && parts.minute === '00') break;
  }
  return time;
}

export const formatDate = (time: number, timeZone: string) =>
  new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone });

export type Ranked = { id: string; votes: number; addedAt: number };

/** Most votes first. On a tie the later project wins: it got the same votes in less time. */
export function rankEntries<T extends Ranked>(entries: T[]): T[] {
  return [...entries].sort((a, b) => b.votes - a.votes || b.addedAt - a.addedAt || a.id.localeCompare(b.id));
}
