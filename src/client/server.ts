import { showToast } from '@devvit/web/client';
import type { EntryView, ErrorResponse, InitResponse } from '../shared/api';

export async function get<T>(path: string): Promise<T> {
  return read<T>(await fetch(path));
}

export async function post<T>(path: string, body: unknown = {}): Promise<T> {
  return read<T>(
    await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  );
}

async function read<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & Partial<ErrorResponse>;
  if (!res.ok) throw new Error(data.error ?? 'Something went wrong. Please try again.');
  return data;
}

export const loadShowcase = () => get<InitResponse>('/api/init');

export const report = (error: unknown) =>
  showToast(error instanceof Error ? error.message : 'Something went wrong. Please try again.');

export const postUrl = (subreddit: string, postId: string) =>
  `https://www.reddit.com/r/${subreddit}/comments/${postId.replace(/^t3_/, '')}`;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return (h ^ (h >>> 13)) >>> 0;
}

/** A different order for everyone, so no project gains from being first. It stays the same between visits. */
export function shuffled(entries: EntryView[], seed: string): EntryView[] {
  return [...entries].sort((a, b) => hash(seed + a.id) - hash(seed + b.id));
}

export const byRank = (entries: EntryView[]) =>
  entries.filter((e) => e.rank !== null).sort((a, b) => a.rank! - b.rank!);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export { plural };

export function timeLeft(until: number, now = Date.now()): string {
  const minutes = Math.max(1, Math.ceil((until - now) / 60_000));
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  return hours < 48 ? plural(hours, 'hour') : plural(Math.round(hours / 24), 'day');
}

export function timeAgo(then: number): string {
  const minutes = Math.floor((Date.now() - then) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

export const hostOf = (link: string) => {
  try {
    const url = new URL(link);
    const path = /^(www\.)?(github\.com|gitlab\.com|codeberg\.org)$/.test(url.hostname) ? url.pathname : '';
    return (url.hostname.replace(/^www\./, '') + path).replace(/\/$/, '');
  } catch {
    return link;
  }
};
