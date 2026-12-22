// Finds links to code repositories in a post and checks how old they are, on GitHub, GitLab and Codeberg.
import * as store from './store';
import { unescape } from './text';

export type RepoHost = 'GitHub' | 'GitLab' | 'Codeberg';
/** `path` is "owner/repo". GitLab projects can also be in subgroups: "group/subgroup/repo". */
export type Repo = { host: RepoHost; path: string };

/** First parts of a path that are pages of the site, not users or groups */
const RESERVED = new Set(
  ('orgs users user explore topics marketplace settings sponsors features apps collections search dashboard groups ' +
    'help api - login about notifications').split(' ')
);

// https:// is optional. The lookbehind keeps subdomains like gist.github.com from matching.
const PATTERNS: [RepoHost, RegExp][] = [
  ['GitHub', /(?<![a-z0-9.-])(?:https?:\/\/)?(?:www\.)?github\.com\/([a-z0-9_-]+\/[a-z0-9_.-]+)/gi],
  // Projects can be nested. Whatever comes after "/-/" (files, issues, ...) is cut off below.
  ['GitLab', /(?<![a-z0-9.-])(?:https?:\/\/)?(?:www\.)?gitlab\.com\/([a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+)/gi],
  ['Codeberg', /(?<![a-z0-9.-])(?:https?:\/\/)?(?:www\.)?codeberg\.org\/([a-z0-9_.-]+\/[a-z0-9_.-]+)/gi],
];
const GITLAB_PAGES = ['-', 'tree', 'blob', 'issues', 'merge_requests', 'wikis', 'commits', 'releases', 'raw'];

export const repoKey = ({ host, path }: Repo) => `${host}:${path}`.toLowerCase();

export function findRepos(...texts: (string | undefined)[]): Repo[] {
  const found = new Map<string, Repo>();
  for (const text of texts) {
    for (const [host, pattern] of PATTERNS) {
      for (const match of unescape(text ?? '').matchAll(pattern)) {
        let parts = match[1]!.split('/');
        const cut = host === 'GitLab' ? parts.findIndex((p, i) => i >= 2 && GITLAB_PAGES.includes(p)) : -1;
        if (cut !== -1) parts = parts.slice(0, cut);
        // A dot at the end belongs to the sentence
        parts[parts.length - 1] = parts.at(-1)!.replace(/\.+$/, '').replace(/\.git$/i, '');
        parts = parts.filter(Boolean);
        if (parts.length < 2 || RESERVED.has(parts[0]!.toLowerCase()) || parts.some((p) => /^\.+$/.test(p))) continue;
        const repo: Repo = { host, path: parts.join('/') };
        if (!found.has(repoKey(repo))) found.set(repoKey(repo), repo);
      }
    }
  }
  return [...found.values()];
}

const API: Record<RepoHost, (path: string) => string> = {
  GitHub: (path) => `https://api.github.com/repos/${path}`,
  GitLab: (path) => `https://gitlab.com/api/v4/projects/${encodeURIComponent(path)}`,
  Codeberg: (path) => `https://codeberg.org/api/v1/repos/${path}`,
};

/** When the repository was created. null: there is no such public repository. undefined: can't tell right now. */
async function getCreationTime(repo: Repo): Promise<number | null | undefined> {
  const flag = `repo:${repoKey(repo)}`;
  const known = await store.getFlag(flag);
  if (known) return Number(known);
  try {
    const response = await fetch(API[repo.host](repo.path), {
      headers: { 'User-Agent': 'asimovs-awards', Accept: 'application/json' },
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      console.warn(`[REPO] ${repo.host} answered ${response.status} for ${repo.path}`);
      return undefined;
    }
    const { created_at } = (await response.json()) as { created_at?: unknown };
    const time = typeof created_at === 'string' ? Date.parse(created_at) : NaN;
    if (Number.isNaN(time)) return null;
    await store.setFlag(flag, String(time), 30 * 24 * 60);
    return time;
  } catch (error) {
    console.error(`[ERROR] Couldn't look up ${repo.host} ${repo.path}:`, error);
    return undefined;
  }
}

export function isYoungerThan(created: number, months: number, now = Date.now()): boolean {
  const limit = new Date(now);
  limit.setUTCMonth(limit.getUTCMonth() - months);
  return created > limit.getTime();
}

export type AgeCheck = { young?: Repo; /** Some repositories couldn't be checked */ incomplete: boolean };

/** Look for a repository that's younger than `months` */
export async function checkAges(repos: Repo[], months: number): Promise<AgeCheck> {
  let incomplete = false;
  const down = new Set<RepoHost>();
  for (const repo of repos.slice(0, 10)) {
    // A host that doesn't answer is probably limiting requests, so don't make it worse
    const created = down.has(repo.host) ? undefined : await getCreationTime(repo);
    if (created === undefined) {
      incomplete = true;
      down.add(repo.host);
    } else if (created !== null && isYoungerThan(created, months)) {
      return { young: repo, incomplete };
    }
  }
  return { incomplete };
}
