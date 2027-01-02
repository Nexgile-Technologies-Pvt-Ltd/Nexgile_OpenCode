/**
 * Texts of documents are written by people whom nobody knows, and the server reads them for everybody. An expression such as
 * `/\s+$/` or `/\[([^\]]*)\]/` looks from every sign of a run to its end again: a line of 60,000 spaces or brackets took seconds,
 * and nobody else was served meanwhile (#1865). `__tests__/slow-texts.test.ts` tries such lines on every reader of this package.
 *
 * What to write instead: `trimEnd()` or `withoutEnd` in place of `/x+$/`, `[^[\]]` in place of `[^\]]` between two brackets, and
 * an end that is looked for once (`indexOf`) in place of `[\s\S]*?` up to a mark that may not come.
 */

/** Every sign that `\s` finds, for {@link withoutEnd}. */
export const SPACES = '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';

/** A text without the signs of `signs` at its end, as `/[…]+$/` takes them away, in one look from behind. */
export function withoutEnd(text: string, signs: string): string {
  let end = text.length;
  while (end > 0 && signs.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
}

export interface FencedBlock {
  /** What stands behind the opening fence: `json`; empty without one. */
  language: string;
  /** Up to the closing fence, with the line break before it. */
  body: string;
}

/**
 * The fenced blocks of an answer (``` or ~~~, three or more), in their order. A block ends at the next fence like its own, wherever that
 * stands: models forget the line break before it. One that never ends is none.
 */
export function fencedBlocks(text: string): FencedBlock[] {
  const out: FencedBlock[] = [];
  /** The place from which a fence was looked for and not found: it is in no later part either. */
  const missing = new Set<string>();
  const next = (fence: string, from: number): number => {
    if (missing.has(fence)) return -1;
    const at = text.indexOf(fence, from);
    if (at === -1) missing.add(fence);
    return at;
  };
  let at = 0;
  let lineEnd = -1;
  while (at < text.length) {
    const opens = [next('```', at), next('~~~', at)].filter((i) => i !== -1);
    if (opens.length === 0) break;
    const open = Math.min(...opens);
    const sign = text[open]!;
    let run = open;
    while (text[run] === sign) run++;
    if (lineEnd < run) lineEnd = text.indexOf('\n', run);
    if (lineEnd === -1) break;
    const start = lineEnd + 1;
    let fence = text.slice(open, run);
    let close = next(fence, start);
    if (close === -1 && fence.length > 3) close = next((fence = sign.repeat(3)), start);
    if (close === -1) {
      at = run;
      continue;
    }
    out.push({ language: /^[ \t]{0,100}([\w-]*)/.exec(text.slice(run, lineEnd))![1]!, body: text.slice(start, close) });
    at = close + fence.length;
  }
  return out;
}

/**
 * The fenced blocks whose fences stand on lines of their own, at least one line between them. The closing line holds the fence as it was
 * opened, and nothing else.
 */
export function ownLineBlocks(text: string): FencedBlock[] {
  const lines = text.split('\n');
  /** The lines that hold nothing but a fence, by the fence. */
  const closing = new Map<string, { at: number[]; next: number }>();
  for (let i = 0; i < lines.length; i++) {
    const fence = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(lines[i]!)?.[1];
    if (!fence) continue;
    const same = closing.get(fence);
    if (same) same.at.push(i);
    else closing.set(fence, { at: [i], next: 0 });
  }
  const out: FencedBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^[ \t]*(`{3,}|~{3,})[ \t]*([\w-]*)/.exec(lines[i]!);
    if (!open) continue;
    let close: number | undefined;
    // one opened with four marks and closed with three is a block too
    for (const fence of new Set([open[1]!, open[1]!.slice(0, 3)])) {
      const same = closing.get(fence);
      while (same && same.next < same.at.length && same.at[same.next]! < i + 2) same.next++;
      if ((close = same?.at[same.next]) !== undefined) break;
    }
    if (close === undefined) continue;
    out.push({ language: open[2]!, body: lines.slice(i + 1, close).join('\n') });
    i = close;
  }
  return out;
}

/**
 * A text without its fenced blocks: a space stands where each was. A line with the same sign ends one, with as many marks or more; where
 * there is none, the longest fence behind it does. One that nothing closes stays.
 */
export function withoutFences(text: string): string {
  const lines = text.split('\n');
  /** For each sign, the lines that could close a block, and the most marks that one of them or of those behind it has. */
  const closing = { '`': [] as { at: number; size: number; most: number }[], '~': [] as { at: number; size: number; most: number }[] };
  lines.forEach((line, at) => {
    if (!/^ {0,3}[`~]{3,}[ \t]*$/.test(line)) return;
    const marks = /(`|~)\1*/.exec(line)!;
    if (marks[0].length > 2) closing[marks[1] as '`' | '~'].push({ at, size: marks[0].length, most: 0 });
  });
  for (const same of Object.values(closing)) for (let i = same.length - 1; i >= 0; i--) same[i]!.most = Math.max(same[i]!.size, same[i + 1]?.most ?? 0);
  const next = { '`': 0, '~': 0 };
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}((`|~)\2{2,})/.exec(lines[i]!);
    const sign = open?.[2] as '`' | '~' | undefined;
    if (sign) {
      const same = closing[sign];
      while (next[sign] < same.length && same[next[sign]]!.at <= i) next[sign]++;
      const first = same[next[sign]];
      if (first) {
        const size = Math.min(open![1]!.length, first.most);
        let close = next[sign];
        while (same[close]!.size < size) close++;
        i = same[close]!.at;
        out.push(' ');
        continue;
      }
    }
    out.push(lines[i]!);
  }
  return out.join('\n');
}

/**
 * Replaces each part from an opening mark to the first closing one behind it, as `/<!--[\s\S]*?-->/g` finds them. What nothing closes
 * stays.
 */
export function replaceBetween(text: string, marks: readonly (readonly [open: string, close: string])[], by: (part: string) => string): string {
  /** Where each opening mark stands next; -1: nowhere, or nothing closes it. */
  const next = marks.map(([open]) => text.indexOf(open));
  let out = '';
  let done = 0;
  for (;;) {
    let first = -1;
    for (let i = 0; i < marks.length; i++) {
      if (next[i] !== -1 && next[i]! < done) next[i] = text.indexOf(marks[i]![0], done);
      if (next[i] !== -1 && (first === -1 || next[i]! < next[first]!)) first = i;
    }
    if (first === -1) break;
    const [open, close] = marks[first]!;
    const end = text.indexOf(close, next[first]! + open.length);
    if (end === -1) {
      next[first] = -1;
      continue;
    }
    out += text.slice(done, next[first]) + by(text.slice(next[first], end + close.length));
    done = end + close.length;
  }
  return out + text.slice(done);
}

/** So much of a text is looked through for the end of one address, so that no text makes it slow. */
const ADDRESS_CHARS = 2_000;
const ADDRESS_BRACKETS = 64;

/**
 * The `)` behind the address of a link that begins at `from`, or -1. Brackets in pairs belong to the address (`/wiki/Bike_(part)`), and so
 * does everything between `<` and `>`. Where its brackets are no pairs it is the first one.
 */
function addressEnd(text: string, from: number): number {
  const first = text.indexOf(')', from);
  if (first === -1) return -1;
  if (text[from] === '<') {
    const end = /^<[^<>\n]*>(?=\))/.exec(text.slice(from, from + ADDRESS_CHARS));
    if (end) return from + end[0].length;
  }
  let open = 0;
  for (let at = from, seen = 0; at < text.length && seen < ADDRESS_BRACKETS; at++) {
    const sign = text[at]!;
    if (/\s/.test(sign)) {
      // behind a blank stands the title of the link
      const end = open === 0 ? text.indexOf(')', at) : -1;
      return end === -1 ? first : end;
    }
    if (sign === '(') open++;
    else if (sign !== ')') continue;
    else if (open-- === 0) return at;
    seen++;
  }
  return first;
}

/**
 * Links and images as their words: `[words](address)` is `words`. The words begin at the first bracket behind the last `]`, the address
 * ends as `addressEnd` says. `images: 'only'` takes images alone, `'too'` both, `'no'` leaves the `!` before the words; links without words
 * stay where `empty` is not set.
 */
export function linksAsWords(text: string, images: 'only' | 'too' | 'no', empty = images !== 'no'): string {
  const opens = images === 'only' ? '![' : '[';
  let out = '';
  let done = 0;
  let from = 0;
  for (;;) {
    const end = text.indexOf(']', from);
    if (end === -1) break;
    if (text[end + 1] === '(') {
      const at = text.slice(from, end).indexOf(opens);
      const words = from + at + opens.length;
      if (at !== -1 && (empty || words < end)) {
        const close = addressEnd(text, end + 2);
        if (close === -1) break;
        const start = from + at - (images === 'too' && from + at > done && text[from + at - 1] === '!' ? 1 : 0);
        out += text.slice(done, start) + text.slice(words, end);
        done = from = close + 1;
        continue;
      }
    }
    from = end + 1;
  }
  return out + text.slice(done);
}

export interface CodeSpan {
  start: number;
  end: number;
  code: string;
}

/**
 * The code in a text: `` `code` `` and ``` ``a ` b`` ```. As many marks close it as open it. Of a run that nothing closes, `opens` says what
 * still may open: `first` its first marks (``` ``a` ``` holds `` `a ``), `last` its last ones, `whole` none. `escaped`: a mark behind a
 * backslash opens nothing. `next` is asked from left to right.
 */
export function codeSpans(text: string, opens: 'first' | 'last' | 'whole', escaped = false): { next: (from: number) => CodeSpan | null } {
  const runs: { at: number; size: number }[] = [];
  /** Of each size, the places of its runs, and how many of them lie behind. */
  const places = new Map<number, { at: number[]; next: number }>();
  for (let at = text.indexOf('`'); at !== -1; ) {
    let end = at;
    while (text[end] === '`') end++;
    const size = end - at;
    runs.push({ at, size });
    const same = places.get(size);
    if (same) same.at.push(at);
    else places.set(size, { at: [at], next: 0 });
    at = text.indexOf('`', end);
  }
  let run = 0;
  let found: CodeSpan | null = null;
  return {
    next(from) {
      if (found && found.start >= from) return found;
      for (; run < runs.length; run++) {
        const { at, size: marks } = runs[run]!;
        const end = at + marks;
        if (end <= from) continue;
        // a part of the run may lie behind already
        const first = Math.max(at, from) + (escaped && at >= from && text[at - 1] === '\\' ? 1 : 0);
        if (first > at && opens === 'whole') continue;
        for (let size = end - first; size > 0; size--) {
          const same = places.get(size);
          while (same && same.next < same.at.length && same.at[same.next]! < end) same.next++;
          const close = same?.at[same.next];
          if (close !== undefined) {
            const start = opens === 'last' ? end - size : first;
            run++;
            found = { start, end: close + size, code: text.slice(start + size, close) };
            return found;
          }
          if (opens === 'whole') break;
        }
      }
      found = null;
      return null;
    },
  };
}

/** Replaces the code of a text (`codeSpans`), its marks included. */
export function replaceCodeSpans(text: string, by: (code: string) => string, opens: 'first' | 'last' | 'whole' = 'first', escaped = false): string {
  const spans = codeSpans(text, opens, escaped);
  let out = '';
  let done = 0;
  for (let span = spans.next(0); span; span = spans.next(done)) {
    out += text.slice(done, span.start) + by(span.code);
    done = span.end;
  }
  return out + text.slice(done);
}

/**
 * What an expression (with the flag `g`) finds in a text beside its code, and the code itself, in their order: what begins first is read
 * first, so a link whose words hold code is a link, and a link inside code is code.
 */
export function* besideCode(text: string, expression: RegExp, opens: 'first' | 'last'): Generator<{ start: number; end: number; code: string | null; match: RegExpExecArray | null }> {
  const spans = codeSpans(text, opens);
  const find = new RegExp(expression.source, expression.flags);
  let at = 0;
  let match = find.exec(text);
  for (;;) {
    if (match && match.index < at) {
      find.lastIndex = at;
      match = find.exec(text);
    }
    const span = spans.next(at);
    if (span && (!match || span.start <= match.index)) {
      yield { start: span.start, end: span.end, code: span.code, match: null };
      at = span.end;
    } else if (match) {
      at = match.index + match[0].length;
      yield { start: match.index, end: at, code: null, match };
    } else return;
  }
}

/** Words between two marks (`**`, `__`, `~~`) without the marks. No space stands behind the first or before the last mark. */
export function withoutMarks(text: string, marks: readonly string[]): string {
  // most lines have none, and every line of a large project is read here
  if (!marks.some((mark) => text.includes(mark))) return text;
  const open = new Set(marks);
  let out = '';
  let done = 0;
  for (let at = 0; at < text.length && open.size > 0; ) {
    const mark = marks.find((m) => open.has(m) && text.startsWith(m, at));
    if (mark === undefined || !/\S/.test(text[at + mark.length] ?? ' ')) {
      at++;
      continue;
    }
    let close = text.indexOf(mark, at + mark.length + 1);
    while (close !== -1 && !/\S/.test(text[close - 1]!)) close = text.indexOf(mark, close + 1);
    if (close === -1) {
      // what does not close here closes nowhere behind it
      open.delete(mark);
      at++;
      continue;
    }
    out += text.slice(done, at) + text.slice(at + mark.length, close);
    at = done = close + mark.length;
  }
  return out + text.slice(done);
}

/** Replaces what `besideCode` finds. `code` may answer with something for a piece of code; null: it stays with its marks. */
export function replaceBesideCode(text: string, expression: RegExp, by: (match: RegExpExecArray, end: number) => string, code: (code: string) => string | null = () => null): string {
  let out = '';
  let done = 0;
  for (const { start, end, code: inside, match } of besideCode(text, expression, 'last')) {
    out += text.slice(done, start) + (match ? by(match, end) : (code(inside!) ?? text.slice(start, end)));
    done = end;
  }
  return out + text.slice(done);
}
