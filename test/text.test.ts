import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseSettings } from '../src/server/core/settings';
import * as defaults from '../src/server/core/defaults';
import { parseFields, readSubmission, renderTemplate } from '../src/server/core/template';
import { escapeMarkdown, excerpt, findProjectLink, formatDate, mentionsLink, nextWeekly, rankEntries } from '../src/server/core/text';

const at = (s: string) => Date.parse(s);
const HOUR = 3_600_000;

describe('nextWeekly', () => {
  const next = (from: string, hours?: number) => nextWeekly(at(from), 5, 0, 'Europe/Berlin', hours);
  it('is Friday at midnight in Berlin, in winter and in summer', () => {
    expect(next('2026-12-22T12:00Z')).toBe(at('2026-12-24T23:00Z'));
    expect(next('2026-07-06T12:00Z')).toBe(at('2026-07-09T22:00Z'));
    expect(formatDate(at('2026-12-24T23:00Z'), 'Europe/Berlin')).toBe('25 Dec 2026');
  });
  it('gives a full week right after the last one', () => {
    expect(next('2026-12-24T23:00:20Z')).toBe(at('2026-12-31T23:00Z'));
  });
  it('skips an end that is too close', () => {
    expect(next('2026-12-24T12:00Z')).toBe(at('2026-12-31T23:00Z'));
  });
  it('handles the clock change and odd time zones', () => {
    expect(next('2027-03-25T23:00:20Z')).toBe(at('2027-04-01T22:00Z'));
    expect(nextWeekly(at('2026-12-22T12:00Z'), 5, 9, 'Asia/Kolkata')).toBe(at('2026-12-25T03:30Z'));
  });
});

describe('the template', () => {
  const fields = parseFields(defaults.FIELDS);
  const full = `* **Project Name:** Stash_box
* **Repo/Website Link:** [GitHub](https://github.com/a/stash)
* **Description:** Backs things up.

It also restores: everything.
* **Deployment:** Docker
* **AI Involvement:** None`;

  it('is shown the way r/selfhosted writes it', () => {
    expect(fields.map((f) => f.label)).toEqual(['Project Name', 'Repo/Website Link', 'Description', 'Deployment', 'AI Involvement']);
    expect(renderTemplate(fields)).toContain('* **Project Name:**\n* **Repo/Website Link:** (GitHub, GitLab, Codeberg, etc.)');
  });
  it('is read when filled in', () => {
    const s = readSubmission(full, fields);
    expect(s).toMatchObject({ title: 'Stash_box', link: 'https://github.com/a/stash', missing: [], usesTemplate: true });
    expect(s.body).toContain('It also restores: everything.');
    expect(s.summary).toBe('Backs things up. It also restores: everything.');
  });
  it.each([
    ['no formatting', full.replace(/[*]/g, '')],
    ['bold only', full.replace(/^\* /gm, '').replace(/\n/g, '\n\n')],
    ['colon outside the bold', full.replace(/:\*\*/g, '**:')],
    ['headings', full.replace(/^\* \*\*(.*?):\*\*/gm, '## $1:\n')],
    ['escaped markdown', full.replace('Stash_box', 'Stash\\_box')],
    ['short labels', full.replace('Project Name', 'Name').replace('Repo/Website Link', 'Repo').replace('AI Involvement', 'AI')],
    ['hints left in', full.replace('Link:** ', 'Link:** (GitHub, GitLab, Codeberg, etc.) ').replace('Involvement:** ', 'Involvement:** (Please be transparent.) ')],
  ])('is read with %s', (_, text) => {
    const s = readSubmission(text, fields);
    expect(s.missing).toEqual([]);
    expect(s).toMatchObject({ title: 'Stash_box', link: 'https://github.com/a/stash' });
    expect(s.body).toMatch(/AI Involvement\*\*\n\nNone$/);
  });
  it('keeps bold text in an answer', () => {
    expect(readSubmission('Description: **Very** good', fields).body).toContain('**Very** good');
  });
  it('accepts a link without https://', () => {
    expect(readSubmission('Repo/Website Link: codeberg.org/a/b', fields).link).toBe('https://codeberg.org/a/b');
  });
  it('names what is missing, also if the hints were left as they are', () => {
    expect(readSubmission(renderTemplate(fields), fields).missing).toEqual(fields.map((f) => f.label));
    expect(readSubmission('Project Name: X\nRepo/Website Link: soon', fields).missing).toEqual([
      'Repo/Website Link', 'Description', 'Deployment', 'AI Involvement',
    ]);
    expect(readSubmission('What a great thread!', fields).usesTemplate).toBe(false);
  });
  it('only requires fields with a *', () => {
    expect(readSubmission('Name: X', parseFields('Name*\nLicense: (MIT?)')).missing).toEqual([]);
  });
});

describe('findProjectLink', () => {
  const own = 'https://www.reddit.com/r/x/comments/1/';
  it('prefers the link of a link post', () => {
    expect(findProjectLink('https://example.com/app', 'see https://github.com/a/b')).toBe('https://example.com/app');
  });
  it('prefers a repository over other links', () => {
    expect(findProjectLink(own, 'Demo https://demo.example.com, code [here](https://github.com/a/my\\_app).')).toBe(
      'https://github.com/a/my_app'
    );
  });
  it('ignores Reddit links and handles no link', () => {
    expect(findProjectLink(own, 'my last post https://www.reddit.com/r/a/ and https://i.redd.it/x.png')).toBeNull();
    expect(findProjectLink(own, undefined)).toBeNull();
  });
  it("isn't fooled by a host that only starts like Reddit", () => {
    expect(findProjectLink(own, 'https://reddit.com.example.org/x')).toBe('https://reddit.com.example.org/x');
  });
});

it('mentionsLink ignores case, protocol, www and escaping', () => {
  expect(mentionsLink('Code: http://www.GitHub.com/a/my\\_app!', 'https://github.com/a/my_app/')).toBe(true);
  expect(mentionsLink('Code: https://github.com/a/other', 'https://github.com/a/my_app')).toBe(false);
});

it('excerpt removes markdown and cuts at a word', () => {
  expect(excerpt('# Hi\n\n**Bold** [link](https://x.y) and `code`')).toBe('Hi Bold link and code');
  expect(excerpt('one two three', 9)).toBe('one two…');
});

it('escapeMarkdown keeps a title from adding links', () => {
  expect(escapeMarkdown('[x](http://y)')).toBe('\\[x\\]\\(http://y\\)');
});

it('rankEntries puts the later entry first on a tie', () => {
  const ranked = rankEntries([
    { id: 'a', votes: 2, addedAt: 1 },
    { id: 'b', votes: 5, addedAt: 2 },
    { id: 'c', votes: 5, addedAt: 3 },
  ]);
  expect(ranked.map((e) => e.id)).toEqual(['c', 'b', 'a']);
});

it('parseSettings cleans up values and falls back to defaults', () => {
  const s = parseSettings({
    winnerCount: 99, minVotes: 'abc', day: ['3'], timeZone: 'Mars/Base', threadTitle: '  ', source: ['posts'],
    botAccounts: 'u/Asimovs-Auditor, someone', removalPhrases: '',
  });
  expect(s).toMatchObject({
    winnerCount: 10, minVotes: 3, day: 3, timeZone: 'UTC', threadTitle: defaults.THREAD_TITLE,
    fromComments: false, fromPosts: true, winnerMode: 'offer',
    botAccounts: ['asimovs-auditor', 'someone'], removalPhrases: [],
  });
});

it('the defaults in devvit.json are the ones the app falls back to', () => {
  const groups = JSON.parse(readFileSync('devvit.json', 'utf8')).settings.subreddit as Record<
    string, { fields: Record<string, { defaultValue: unknown }> }
  >;
  const shown = Object.values(groups).flatMap((g) => Object.entries(g.fields)).map(([k, f]) => [k, f.defaultValue]);
  expect(parseSettings(Object.fromEntries(shown))).toEqual(parseSettings({}));
});

it('every page in devvit.json exists where Reddit looks for it', () => {
  // The build puts src/client/<name>.html at the top of post.dir, and Reddit uses the entry as is
  const { post } = JSON.parse(readFileSync('devvit.json', 'utf8'));
  for (const { entry } of Object.values<{ entry: string }>(post.entrypoints)) {
    expect(existsSync(`src/client/${entry}`), entry).toBe(true);
  }
});
