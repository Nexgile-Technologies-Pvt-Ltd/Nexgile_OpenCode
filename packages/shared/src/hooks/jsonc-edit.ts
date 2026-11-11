/**
 * Edit a `hooks.json` (JSONC) file as text, so that what the user wrote stays
 * as written (MSH-20): comments, blank lines, key order and the other hooks are
 * kept; only the hook added, replaced or removed changes.
 *
 * The scanner understands JSONC: `//` and `/* *\/` comments, strings with
 * escapes, and trailing commas. It finds the top-level object, its `hooks`
 * array and the text span of each element; edits splice text at those spans.
 */

import { stripJsonComments } from '../keybindings/format.ts';

interface Token {
  kind: 'punct' | 'string' | 'literal';
  value: string;
  start: number;
  end: number;
}

/** Tokens of a JSONC text (comments and whitespace skipped). Throws on an unterminated string or comment. */
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close === -1) throw new Error('Unterminated comment');
      i = close + 2;
      continue;
    }
    if (/\s/.test(ch) || ch === '﻿') {
      i++;
      continue;
    }
    if ('{}[]:,'.includes(ch)) {
      tokens.push({ kind: 'punct', value: ch, start: i, end: i + 1 });
      i++;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      if (j >= text.length) throw new Error('Unterminated string');
      tokens.push({ kind: 'string', value: text.slice(i, j + 1), start: i, end: j + 1 });
      i = j + 1;
      continue;
    }
    let j = i;
    while (j < text.length && !/[\s{}[\]:,/"]/.test(text[j]!)) j++;
    if (j === i) throw new Error(`Unexpected character "${ch}"`);
    tokens.push({ kind: 'literal', value: text.slice(i, j), start: i, end: j });
    i = j;
  }
  return tokens;
}

/** Index of the token after the value starting at `index` (objects and arrays skipped whole). */
function skipValue(tokens: Token[], index: number): number {
  const first = tokens[index];
  if (!first) throw new Error('Unexpected end of file');
  if (first.kind !== 'punct') return index + 1;
  if (first.value !== '{' && first.value !== '[') throw new Error(`Unexpected "${first.value}"`);
  let depth = 0;
  for (let i = index; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.kind !== 'punct') continue;
    if (t.value === '{' || t.value === '[') depth++;
    else if (t.value === '}' || t.value === ']') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  throw new Error('Unexpected end of file');
}

export interface HooksArrayLayout {
  /** Position just after the top-level `{`, and of its closing `}`. */
  objectOpen: number;
  objectClose: number;
  /** End of the last top-level member's value (null: an empty object). */
  lastMemberEnd: number | null;
  /** The `hooks` array, when the file has one. */
  hooks: {
    open: number;
    close: number;
    /** Each element's text span. */
    elements: Array<{ start: number; end: number }>;
  } | null;
}

/** Where the top-level object, its members and the `hooks` elements are. Throws when the text is not a JSONC object. */
export function scanHooksJson(text: string): HooksArrayLayout {
  const tokens = tokenize(text);
  if (tokens[0]?.value !== '{' || tokens[0].kind !== 'punct') throw new Error('hooks.json must contain a JSON object');
  const layout: HooksArrayLayout = { objectOpen: tokens[0].end, objectClose: -1, lastMemberEnd: null, hooks: null };
  let i = 1;
  while (i < tokens.length) {
    const t = tokens[i]!;
    if (t.kind === 'punct' && t.value === '}') {
      layout.objectClose = t.start;
      if (i !== tokens.length - 1) throw new Error('Unexpected text after the top-level object');
      return layout;
    }
    if (t.kind === 'punct' && t.value === ',') {
      i++;
      continue;
    }
    if (t.kind !== 'string') throw new Error(`Unexpected "${t.value}"`);
    const key = JSON.parse(t.value) as string;
    if (tokens[i + 1]?.value !== ':') throw new Error(`Expected ":" after ${t.value}`);
    const valueIndex = i + 2;
    const after = skipValue(tokens, valueIndex);
    const valueEnd = tokens[after - 1]!.end;
    if (key === 'hooks' && tokens[valueIndex]?.value === '[') {
      const elements: Array<{ start: number; end: number }> = [];
      let j = valueIndex + 1;
      while (j < after - 1) {
        const e = tokens[j]!;
        if (e.kind === 'punct' && e.value === ',') {
          j++;
          continue;
        }
        const next = skipValue(tokens, j);
        elements.push({ start: e.start, end: tokens[next - 1]!.end });
        j = next;
      }
      layout.hooks = { open: tokens[valueIndex]!.end, close: tokens[after - 1]!.start, elements };
    }
    layout.lastMemberEnd = valueEnd;
    i = after;
  }
  throw new Error('Unexpected end of file');
}

/** The leading whitespace of the line `position` is on. */
function lineIndent(text: string, position: number): string {
  const lineStart = text.lastIndexOf('\n', position - 1) + 1;
  const match = /^[ \t]*/.exec(text.slice(lineStart));
  return match ? match[0] : '';
}

/** A hook as JSON text, its lines after the first indented by `indent`. */
function formatEntry(entry: Record<string, unknown>, indent: string): string {
  return JSON.stringify(entry, null, 2).split('\n').join(`\n${indent}`);
}

/** The `id` of an element (null when it has none or is not an object). */
function elementId(text: string, span: { start: number; end: number }): string | null {
  try {
    const value = JSON.parse(stripJsonComments(text.slice(span.start, span.end))) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) && typeof (value as { id?: unknown }).id === 'string'
      ? (value as { id: string }).id
      : null;
  } catch {
    return null;
  }
}

/** A new hooks.json holding these hooks. */
export function newHooksJsonText(entries: readonly Record<string, unknown>[]): string {
  const body = entries.map(entry => `    ${formatEntry(entry, '    ')}`).join(',\n');
  return `{\n  "version": 1,\n  "hooks": [${entries.length ? `\n${body}\n  ` : ''}]\n}\n`;
}

/** Add hooks at the end of the `hooks` list, keeping everything else as written. */
export function appendHooksJsonEntries(text: string, entries: readonly Record<string, unknown>[]): string {
  if (!text.trim()) return newHooksJsonText(entries);
  if (entries.length === 0) return text;
  const layout = scanHooksJson(text);
  if (layout.hooks) {
    const { elements, open, close } = layout.hooks;
    const last = elements[elements.length - 1];
    if (last) {
      const indent = lineIndent(text, last.start);
      const insert = entries.map(entry => `,\n${indent}${formatEntry(entry, indent)}`).join('');
      return text.slice(0, last.end) + insert + text.slice(last.end);
    }
    const outer = lineIndent(text, open);
    const indent = `${outer}  `;
    const body = entries.map(entry => `${indent}${formatEntry(entry, indent)}`).join(',\n');
    return `${text.slice(0, open)}\n${body}\n${outer}${text.slice(close)}`;
  }
  const member = `"hooks": [\n${entries.map(entry => `    ${formatEntry(entry, '    ')}`).join(',\n')}\n  ]`;
  if (layout.lastMemberEnd === null) {
    return `${text.slice(0, layout.objectOpen)}\n  ${member}\n${text.slice(layout.objectClose)}`;
  }
  return `${text.slice(0, layout.lastMemberEnd)},\n  ${member}${text.slice(layout.lastMemberEnd)}`;
}

/** Replace the hook with this id (false when the file has none). */
export function replaceHooksJsonEntry(text: string, id: string, entry: Record<string, unknown>): string | null {
  const layout = scanHooksJson(text);
  const span = layout.hooks?.elements.find(element => elementId(text, element) === id);
  if (!span) return null;
  const indent = lineIndent(text, span.start);
  return text.slice(0, span.start) + formatEntry(entry, indent) + text.slice(span.end);
}

/** Remove the hook with this id and its comma (null when the file has none). */
export function removeHooksJsonEntry(text: string, id: string): string | null {
  const layout = scanHooksJson(text);
  const elements = layout.hooks?.elements ?? [];
  const index = elements.findIndex(element => elementId(text, element) === id);
  if (index === -1) return null;
  const span = elements[index]!;
  const next = elements[index + 1];
  const prev = elements[index - 1];
  if (next) {
    // From this element to the next one: its comma and the line break go with it
    return text.slice(0, span.start) + text.slice(next.start);
  }
  if (prev) {
    // The last one: from the end of the one before it, so its comma goes
    const tail = text.slice(span.end).replace(/^\s*,/, '');
    return text.slice(0, prev.end) + tail;
  }
  // The only one: an empty list
  const tail = text.slice(span.end).replace(/^\s*,/, '');
  return text.slice(0, span.start).replace(/\s*$/, '') + tail.replace(/^\s*/, '');
}

/** The raw JSON object of each hook in the file, in order (comments dropped). */
export function readHooksJsonEntries(text: string): Array<Record<string, unknown>> {
  if (!text.trim()) return [];
  const layout = scanHooksJson(text);
  const out: Array<Record<string, unknown>> = [];
  for (const span of layout.hooks?.elements ?? []) {
    try {
      const value = JSON.parse(stripJsonComments(text.slice(span.start, span.end))) as unknown;
      if (value && typeof value === 'object' && !Array.isArray(value)) out.push(value as Record<string, unknown>);
    } catch {
      // A broken element: left alone, the loader reports it
    }
  }
  return out;
}
