import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseSettings } from '../src/server/core/settings';
import { escapeMarkdown, excerpt, findProjectLink, mentionsLink, nextRoundEnd, rankEntries } from '../src/server/core/text';

const at = (s: string) => Date.parse(s);
const HOUR = 3_600_000;

describe('nextRoundEnd', () => {
  it('finds the next chosen weekday', () => {
    // Tuesday -> Sunday
    expect(nextRoundEnd(at('2026-12-22T12:00Z'), 0, 18)).toBe(at('2026-12-27T18:00Z'));
  });
  it('gives a full week right after a round ended', () => {
    expect(nextRoundEnd(at('2026-12-27T18:03Z'), 0, 18)).toBe(at('2027-01-03T18:00Z'));
  });
  it('skips an end that is too close', () => {
    expect(nextRoundEnd(at('2026-12-26T12:00Z'), 0, 18)).toBe(at('2027-01-03T18:00Z'));
  });
  it('always leaves time before late projects start to queue', () => {
    for (let h = 0; h < 200; h++) {
      const now = at('2026-12-21T00:30Z') + h * HOUR;
      const left = nextRoundEnd(now, 3, 5, 120) - now;
      expect(left).toBeGreaterThanOrEqual(120 * HOUR);
      expect(left).toBeLessThan((120 + 168) * HOUR);
    }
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
    winnerCount: 99, minVotes: 'abc', endDay: ['3'], endHour: 0, name: '  ',
    sourceAccounts: 'u/Asimovs-Auditor, someone', sourcePhrases: 'New Project Megathread\n\n',
  });
  expect(s).toMatchObject({
    winnerCount: 10, minVotes: 3, endDay: 3, endHour: 0, name: 'New Project Showcase', winnerMode: 'offer',
    sourceAccounts: ['asimovs-auditor', 'someone'], sourcePhrases: ['new project megathread'],
  });
});

it('every page in devvit.json exists where Reddit looks for it', () => {
  // The build puts src/client/<name>.html at the top of post.dir, and Reddit uses the entry as is
  const { post } = JSON.parse(readFileSync('devvit.json', 'utf8'));
  for (const { entry } of Object.values<{ entry: string }>(post.entrypoints)) {
    expect(existsSync(`src/client/${entry}`), entry).toBe(true);
  }
});
