// Shows the markdown people write on Reddit. It only ever creates React elements, never HTML, so a post can't
// inject anything into the page. Images and tables stay plain text.
import { navigateTo } from '@devvit/web/client';
import type { ReactNode } from 'react';

const INLINE =
  /`([^`\n]+)`|!?\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)[^)\n]*\)|(https?:\/\/[^\s<>)\]]*[^\s<>)\].,;:!?'"*_])|\*\*(.+?)\*\*|~~(.+?)~~|\*([^*\n]+)\*|\\([^a-zA-Z0-9\s])/;

function Link({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        navigateTo(href);
      }}
    >
      {children}
    </a>
  );
}

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  for (let key = 0; rest; key++) {
    const m = INLINE.exec(rest);
    if (!m) break;
    if (m.index) out.push(rest.slice(0, m.index));
    const [all, code, label, href, url, bold, strike, italic, escaped] = m;
    if (code) out.push(<code key={key}>{code}</code>);
    else if (label && href) out.push(<Link key={key} href={href}>{label}</Link>);
    else if (url) out.push(<Link key={key} href={url.replace(/\\/g, '')}>{url.replace(/\\/g, '')}</Link>);
    else if (bold) out.push(<strong key={key}>{inline(bold)}</strong>);
    else if (strike) out.push(<s key={key}>{inline(strike)}</s>);
    else if (italic) out.push(<em key={key}>{inline(italic)}</em>);
    else if (escaped) out.push(escaped);
    rest = rest.slice(m.index + all.length);
  }
  if (rest) out.push(rest);
  return out;
}

const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;

function block(text: string, key: number): ReactNode {
  const lines = text.split('\n');
  const heading = /^#{1,6}\s+(.*)/.exec(text);
  if (heading) {
    const rest = lines.slice(1).join('\n').trim();
    return (
      <div key={key}>
        <h3>{inline(heading[1]!.split('\n')[0]!)}</h3>
        {rest && block(rest, 0)}
      </div>
    );
  }
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(text.trim())) return <hr key={key} />;
  if (lines.every((l) => l.startsWith('>'))) {
    return <blockquote key={key}>{inline(lines.map((l) => l.replace(/^>\s?/, '')).join('\n'))}</blockquote>;
  }
  if (lines.every((l) => /^( {4}|\t)/.test(l))) {
    return <pre key={key}>{lines.map((l) => l.replace(/^( {4}|\t)/, '')).join('\n')}</pre>;
  }
  const first = lines.findIndex((l) => ITEM.test(l));
  if (first !== -1) {
    const items: string[] = [];
    for (const line of lines.slice(first)) {
      if (ITEM.test(line)) items.push(line.replace(ITEM, ''));
      else items[items.length - 1] += `\n${line}`;
    }
    const List = /^\s*\d/.test(lines[first]!) ? 'ol' : 'ul';
    return (
      <div key={key}>
        {first > 0 && <p>{inline(lines.slice(0, first).join('\n'))}</p>}
        <List>{items.map((item, i) => <li key={i}>{inline(item)}</li>)}</List>
      </div>
    );
  }
  return <p key={key}>{inline(text)}</p>;
}

export function Markdown({ text }: { text: string }) {
  const clean = text.replace(/\r/g, '').replace(/&#x200B;|\u200b/g, '');
  // Split off fenced code first, since it may contain empty lines
  const parts = clean.split(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$/m);
  return (
    <div className="markdown">
      {parts.map((part, i) =>
        i % 2 ? (
          <pre key={i}>{part}</pre>
        ) : (
          <div key={i}>
            {part.split(/\n\s*\n/).filter((p) => p.trim()).map((p, j) => block(p.replace(/^\n+|\s+$/g, ''), j))}
          </div>
        )
      )}
    </div>
  );
}
