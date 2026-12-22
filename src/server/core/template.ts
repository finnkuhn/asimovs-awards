// The template authors fill in: what moderators write in the settings, how it's shown in the megathread, and how
// a filled-in comment is read. People edit templates in all kinds of ways, so reading is forgiving.
import { excerpt, findProjectLink, unescape } from './text';

export type Field = { label: string; hint: string; required: boolean };

export type Submission = {
  title: string;
  link: string | null;
  summary: string;
  body: string;
  /** Labels of required fields without an answer */
  missing: string[];
  /** Whether the comment uses the template at all */
  usesTemplate: boolean;
};

/** One field per line, as "Label: hint". A * after the label makes it required. */
export function parseFields(text: string): Field[] {
  const fields: Field[] = [];
  for (const line of text.split('\n')) {
    const [head = '', ...rest] = line.replace(/^\s*[-+•]\s+/, '').split(':');
    const label = head.replace(/\*/g, '').trim();
    if (!normalize(label) || fields.some((f) => normalize(f.label) === normalize(label))) continue;
    fields.push({ label, hint: rest.join(':').trim(), required: head.includes('*') });
  }
  return fields;
}

export const renderTemplate = (fields: Field[]): string =>
  fields.map(({ label, hint }) => `* **${label}:**${hint ? ` ${hint}` : ''}`).join('\n');

const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const isLinkField = (field: Field) => /\b(link|url|repo|repository|website)\b/.test(normalize(field.label));

/** Which field a line starts, if any. Shortened labels count too, as long as they can only mean one field. */
function fieldOf(head: string, fields: Field[]): Field | undefined {
  const name = normalize(head);
  if (!name) return undefined;
  const exact = fields.find((f) => normalize(f.label) === name);
  if (exact) return exact;
  const words = name.split(' ');
  const close = fields.filter((f) => {
    const label = normalize(f.label).split(' ');
    return words.every((word) => label.includes(word));
  });
  return close.length === 1 ? close[0] : undefined;
}

/** The hint may still be there, in front of the answer or instead of it */
function withoutHint(value: string, hint: string): string {
  let text = value.trim();
  if (hint) {
    const plain = (s: string) => unescape(s).replace(/\s+/g, ' ').trim();
    if (plain(text) === plain(hint)) return '';
    if (unescape(text).startsWith(hint)) text = unescape(text).slice(hint.length).trim();
  }
  return /[\p{L}\p{N}]/u.test(text) ? text : '';
}

export function readSubmission(text: string, fields: Field[]): Submission {
  const answers = new Map<Field, string[]>();
  let current: Field | undefined;

  for (const line of text.replace(/\r/g, '').replace(/&#x200B;|\u200b/g, '').split('\n')) {
    const bare = line.replace(/^\s*(?:(?:[-*+•>]|#{1,6}|\d+[.)])\s+)*/, '');
    const colon = bare.search(/[:：]/);
    const field = colon > 0 && colon < 80 ? fieldOf(bare.slice(0, colon), fields) : undefined;
    if (field && !answers.has(field)) {
      // "**Label:** answer" leaves the closing ** in front of the answer
      const opened = /(\*\*|__|\*|_)/.exec(bare.slice(0, colon))?.[1] ?? '';
      const closed = opened !== '' && bare.slice(0, colon).split(opened).length > 2;
      let rest = bare.slice(colon + 1);
      if (opened && !closed && rest.trimStart().startsWith(opened)) rest = rest.trimStart().slice(opened.length);
      answers.set(field, [rest]);
      current = field;
    } else if (current) {
      answers.get(current)!.push(line);
    }
  }

  const value = (field: Field | undefined) =>
    field ? withoutHint((answers.get(field) ?? []).join('\n'), field.hint) : '';
  const [titleField] = fields;
  const linkField = fields.find((f) => f !== titleField && isLinkField(f));
  const answer = value(linkField);
  const link = findProjectLink(undefined, answer, true) ?? (linkField ? null : findProjectLink(undefined, text));
  const others = fields.filter((f) => f !== titleField && f !== linkField && value(f));

  return {
    title: excerpt(value(titleField), 200),
    link,
    summary: excerpt(others[0] ? value(others[0]) : '', 300),
    body: others.map((f) => `**${f.label}**\n\n${value(f)}`).join('\n\n'),
    missing: fields.filter((f) => f.required && (f === linkField ? !link : !value(f))).map((f) => f.label),
    usesTemplate: answers.size > 0,
  };
}
