// The preview in the feed and the full view are separate pages. Reddit only lets the preview choose which page to
// open, so what to show there is passed on in the browser's storage. Without it, the full view shows the list.
export type Start = { page: 'entry'; id: string } | { page: 'publish' };

const KEY = 'start';

export function setStart(start: Start | null): void {
  try {
    if (start) localStorage.setItem(KEY, JSON.stringify({ ...start, at: Date.now() }));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage can be blocked
  }
}

/** Only works once, and only right after the click, so a later visit starts with the list again */
export function takeStart(): Start | null {
  try {
    const start = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (Start & { at: number }) | null;
    localStorage.removeItem(KEY);
    return start && Date.now() - start.at < 30_000 ? start : null;
  } catch {
    return null;
  }
}
