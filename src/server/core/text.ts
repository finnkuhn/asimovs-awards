// Pure helpers for text, links and dates.

/** Undo Reddit's markdown escaping, e.g. "foo\_bar" */
function unescape(text: string): string {
  return text.replace(/\\([^a-zA-Z0-9\s])/g, '$1');
}

const REPO = /https?:\/\/(?:www\.)?(?:github\.com|gitlab\.com|codeberg\.org)\/[\w.-]+\/[\w./-]+/i;
const ANY_LINK = /https?:\/\/[^\s<>()[\]"'`]+/gi;
const OWN_HOSTS = /^https?:\/\/(?:[\w-]+\.)*(?:reddit\.com|redd\.it|redditmedia\.com|redditstatic\.com)(?:[/:?#]|$)/i;

const trimLink = (link: string) => link.replace(/[.,;:!?*_]+$/, '').replace(/\/$/, '');

/** The project's link: the post's own link if it has one, else a repository in the text, else the first link. */
export function findProjectLink(url: string | undefined, body: string | undefined): string | null {
  if (url && /^https?:\/\//i.test(url) && !OWN_HOSTS.test(url)) return url;
  const text = unescape(body ?? '');
  const repo = text.match(REPO);
  if (repo) return trimLink(repo[0]);
  for (const match of text.matchAll(ANY_LINK)) {
    if (!OWN_HOSTS.test(match[0])) return trimLink(match[0]);
  }
  return null;
}

export function mentionsLink(text: string, link: string): boolean {
  const bare = (s: string) => unescape(s).toLowerCase().replace(/https?:\/\/(www\.)?/g, '');
  return bare(text).includes(bare(trimLink(link)));
}

/** Plain-text start of a post, for the entry's comment */
export function excerpt(body: string, length = 300): string {
  const plain = unescape(body)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length <= length ? plain : `${plain.slice(0, length).replace(/\s+\S*$/, '')}…`;
}

/** Escape text (such as a title) that goes into a markdown message */
export function escapeMarkdown(text: string): string {
  return text.replace(/([\\`*_[\]()#>~^|])/g, '\\$1');
}

/** The next time it's `day` (0 = Sunday) at `hour` UTC, at least `minHours` from now */
export function nextRoundEnd(now: number, day: number, hour: number, minHours = 48): number {
  const d = new Date(now);
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour));
  end.setUTCDate(end.getUTCDate() + ((day - end.getUTCDay() + 7) % 7));
  while (end.getTime() < now + minHours * 3_600_000) end.setUTCDate(end.getUTCDate() + 7);
  return end.getTime();
}

export type Ranked = { id: string; votes: number; addedAt: number };

/** Most votes first. On a tie the later entry wins: it got the same votes in less time. */
export function rankEntries<T extends Ranked>(entries: T[]): T[] {
  return [...entries].sort(
    (a, b) => b.votes - a.votes || b.addedAt - a.addedAt || a.id.localeCompare(b.id)
  );
}
