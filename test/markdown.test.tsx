import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { Markdown } from '../src/client/Markdown';

vi.mock('@devvit/web/client', () => ({ navigateTo: vi.fn() }));
const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

it('shows what people write on Reddit', () => {
  expect(html('# Title\n**Bold** and `code`\n\n* One\n* Two')).toMatch(
    /<h3>Title<\/h3>.*<strong>Bold<\/strong> and <code>code<\/code>.*<li>One<\/li><li>Two<\/li>/s
  );
  expect(html('```\n# not a title\n```')).toContain('<pre># not a title\n</pre>');
});

it('never creates HTML or dangerous links', () => {
  const out = html('<img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](https://a.b/"onmouseover="x) <script>1</script>');
  expect(out).not.toMatch(/<img|<script|href="javascript|" ?onmouseover/i);
});

it.each(['[', '**', '*a', '`', '# a\n', '> ', '* a\n', '[a](', '```\n', '\\*', '~~', 'https://a'])(
  'copes with a lot of %j',
  (part) => {
    const start = performance.now();
    html(part.repeat(Math.floor(40_000 / part.length)));
    expect(performance.now() - start).toBeLessThan(1500);
  }
);
