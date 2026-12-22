import { showToast } from '@devvit/web/client';
import { useCallback, useEffect, useState } from 'react';
import type { EntryView, ErrorResponse, InitResponse } from '../shared/api';

const loadShowcase = async (brief: boolean) => read<InitResponse>(await fetch(`/api/init${brief ? '?brief' : ''}`));

/** The megathread's data. It's read again when people come back, usually from the comments. */
export function useShowcase(brief = false) {
  const [data, setData] = useState<InitResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => loadShowcase(brief).then(setData, () => setFailed(true)), [brief]);
  useEffect(() => {
    let last = Date.now();
    const onReturn = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 5000) return;
      last = Date.now();
      void load();
    };
    void load();
    document.addEventListener('visibilitychange', onReturn);
    return () => document.removeEventListener('visibilitychange', onReturn);
  }, [load]);
  const change = (id: string, changes: Partial<EntryView>) =>
    setData((d) => d && { ...d, entries: d.entries.map((e) => (e.id === id ? { ...e, ...changes } : e)) });
  return { data, setData, change, reload: load, failed: failed && !data };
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

export const report = (error: unknown) =>
  showToast(error instanceof Error ? error.message : 'Something went wrong. Please try again.');

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return (h ^ (h >>> 13)) >>> 0;
}

/** A different order for everyone, so no project gains from being first. It stays the same between visits. */
export const shuffled = (entries: EntryView[], seed: string): EntryView[] =>
  [...entries].sort((a, b) => hash(seed + a.id) - hash(seed + b.id));

/** "7 of 10 nominations", for subreddits with a limit */
export function nominationsLeft({ round, entries }: InitResponse): string {
  const max = round?.maxNominations ?? 0;
  return `${Math.max(0, max - entries.filter((e) => e.voted).length)} of ${plural(max, 'nomination')}`;
}

export const byRank = (entries: EntryView[]) =>
  entries.filter((e) => e.rank !== null).sort((a, b) => a.rank! - b.rank!);

/** As on Reddit: 1204 is "1.2K" */
export const short = (n: number) => (n < 1000 ? String(n) : `${Math.floor(n / 100) / 10}K`);

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function timeLeft(until: number, now = Date.now()): string {
  const minutes = Math.max(1, Math.ceil((until - now) / 60_000));
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  return hours < 48 ? plural(hours, 'hour') : plural(Math.round(hours / 24), 'day');
}

/** As on Reddit: "5m ago", "3h ago", "2d ago" */
export function timeAgo(then: number): string {
  const minutes = Math.floor((Date.now() - then) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

export const hostOf = (link: string) => {
  try {
    const url = new URL(link);
    const repo = /^(www\.)?(github\.com|gitlab\.com|codeberg\.org)$/.test(url.hostname) ? url.pathname : '';
    return (url.hostname.replace(/^www\./, '') + repo).replace(/\/$/, '');
  } catch {
    return link;
  }
};
