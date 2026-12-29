/**
 * TRC-1: finding a quoted passage in the text of a file, so that an invented quote never becomes a source.
 *
 * A model, a person or a converter writes the same sentence in different ways: broken over lines, hyphenated at a line
 * end, with soft hyphens, with other quotation marks and dashes, with or without the marks of Markdown, a table row with
 * or without its bars. So a passage is compared without spaces, hyphens and those marks, and without regard to capitals.
 * What carries the meaning is compared as it is: letters, digits, a minus or a "more than" sign, and the other
 * punctuation. A space, a hyphen or a table bar between two digits counts as one mark, so `5-10 days` is never found in
 * `510 days`, and `14` never in `1 4`, nor `102` in `10²`. A quote also starts and ends where a word or a number does: `able to pay` is not
 * in `unable to pay`, `10 days` not in `5-10 days`, and `5 days` not in `1.5 days`.
 *
 * The answer is the passage in the file's own words, with the headings above it. Pure and browser-safe.
 */
import { withoutEnd } from './text-ends.ts';

/** A quote is kept up to this length; a longer one is refused, since it would copy the file. */
export const SOURCE_QUOTE_MAX_CHARS = 1_000;
/** Letters and digits a quote needs, so that a word or a number that stands everywhere proves nothing. */
export const SOURCE_QUOTE_MIN_SIGNS = 5;

/** A piece of a file's text under one path of headings, in the file's order. */
export interface QuotePassage {
  headingPath: readonly string[];
  text: string;
}

export interface FoundQuote {
  /** The passage as the file writes it (from its first to its last sign). */
  exact: string;
  /** The headings above its start. */
  headingPath: string[];
  /** How many places of the text hold it (counted up to 20). */
  count: number;
  /** The index of the piece it starts in. */
  passage: number;
}

/** Where a quote stands in the pieces: from a place in one to a place in the same one or a later one (TRC-6). */
export interface QuotePlace {
  start: { passage: number; at: number };
  /** After its last sign. */
  end: { passage: number; at: number };
}

export type QuoteProblem = 'empty' | 'too_short' | 'too_long' | 'not_found';

const DIGIT = /\p{N}/u;
const WORD = /[\p{L}\p{M}\p{N}]/u;
/** Writing without spaces between words: a quote may start anywhere in it. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const HYPHEN = /[\p{Pd}\u2212]/u;
/** An accent or a voicing mark written after its letter, as a Mac and some PDF files have them. */
const ACCENT = /[\u0300-\u036F\u3099\u309A]/;
/** Left out of a comparison: spaces, hyphens and dashes, soft hyphens and joiners, Markdown's marks, table bars. */
const LEFT_OUT = /[\s\p{Pd}\u00AD\u200B-\u200D\u2060\uFEFF\u2212*_`|\\]/u;
/** Marks of Markdown only at the start of a line (a heading, a quotation). */
const LINE_MARK = /[#>]/;
const QUOTES: Record<string, string> = { '\u2018': "'", '\u2019': "'", '\u201A': "'", '\u201C': '"', '\u201D': '"', '\u201E': '"', '\u00AB': '"', '\u00BB': '"', '\u2026': '...' };
/** A small digit above or below the line: `10²` is no `102`. */
const SMALL_DIGIT = /[\u00B2\u00B3\u00B9\u2070-\u2079\u2080-\u2089]/;
/** Stands for what was between two digits. */
const BETWEEN = '\u0001';

interface Signs {
  text: string;
  /** For each unit of `text`: the piece and the offset in it that it came from. */
  piece: number[];
  from: number[];
  to: number[];
}

/** The signs of the pieces that are compared, each with where it stands. */
function signsOf(pieces: readonly string[]): Signs {
  const out: string[] = [];
  const piece: number[] = [];
  const from: number[] = [];
  const to: number[] = [];
  let lastDigit = false;
  let lastSmall = false;
  let skipped = false;
  const push = (sign: string, p: number, start: number, end: number) => {
    out.push(sign);
    piece.push(p);
    from.push(start);
    to.push(end);
  };
  for (let p = 0; p < pieces.length; p++) {
    const text = pieces[p]!;
    if (p > 0) skipped = true;
    let lineStart = true;
    for (let i = 0; i < text.length; ) {
      const ch = String.fromCodePoint(text.codePointAt(i)!);
      const at = i;
      i += ch.length;
      const minus = HYPHEN.test(ch) && DIGIT.test(text[i] ?? '') && !WORD.test(text[at - 1] ?? '') && !HYPHEN.test(text[at - 1] ?? '');
      const strike = ch === '~' && (text[i] === '~' || text[at - 1] === '~');
      if (!minus && (LEFT_OUT.test(ch) || strike || (lineStart && LINE_MARK.test(ch)))) {
        skipped = true;
        if (ch === '\n') lineStart = true;
        continue;
      }
      lineStart = false;
      while (ACCENT.test(text[i] ?? '')) i++;
      const plain = minus ? '-' : (QUOTES[ch] ?? text.slice(at, i).normalize('NFKC')).toLowerCase();
      const digit = DIGIT.test(ch);
      const small = SMALL_DIGIT.test(ch);
      if (digit && lastDigit && (skipped || small !== lastSmall)) push(BETWEEN, p, at, at);
      for (let u = 0; u < plain.length; u++) push(plain[u]!, p, at, i);
      lastDigit = digit;
      lastSmall = small;
      skipped = false;
    }
  }
  return { text: out.join(''), piece, from, to };
}

/** A passage in one line as people read it: a wrapped sentence joined, Markdown's emphasis, code and line marks gone; a table row keeps its bars. */
function readableQuote(text: string): string {
  return text
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/(?<=\p{L})-[ \t]*\n[ \t]*(?=\p{L})/gu, '-')
    .replace(/\n[ \t]*(?:[#>]+[ \t]*)+/g, '\n')
    // an escaped sign is the sign itself: a code of a Word table stands as `NOT\_RECEIVED` in the text
    .replace(/\\([^\w\s]|_)|\*{1,3}|`+|~~/g, (_, sign: string | undefined) => sign ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .normalize('NFC');
}

/** The text of a file prepared for several quotes: `find` looks one up. */
export interface QuoteIndex {
  find(quote: string, section?: string | null): FoundQuote | QuoteProblem;
  /** Where `find` finds it. */
  place(quote: string, section?: string | null): QuotePlace | QuoteProblem;
}

/** Whether `text` goes on over the edge at `at` in direction `step` (-1: what stands before it, 1: after it): the quote would cut a word or a number. */
function cutsWord(text: string, at: number, step: -1 | 1): boolean {
  const charAt = (n: number) => text[step === -1 ? at - n : at + n - 1] ?? '';
  const edge = text[step === -1 ? at : at - 1] ?? '';
  if (!WORD.test(edge)) return false;
  let n = 1;
  while (charAt(n) === '\u00AD') n++;
  const next = charAt(n);
  if (WORD.test(next)) return !(UNSPACED.test(edge) && UNSPACED.test(next));
  const beyond = charAt(n + 1);
  if (HYPHEN.test(next)) return WORD.test(beyond);
  return /[.,]/.test(next) && DIGIT.test(edge) && DIGIT.test(beyond);
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Whether a piece with `path` is under the heading `section` (one of its headings, or the start of its path). */
function under(path: readonly string[], section: string): boolean {
  const want = flat(section.replace(/^#+\s*/, ''));
  if (!want) return true;
  return path.some((h) => flat(h) === want) || flat(path.join(' > ')).startsWith(want) || flat(path.join(' / ')).startsWith(want);
}

/** A quote as people write one: without the marks around it and the dots of a shortened one. */
function trimQuote(quote: string): string {
  return withoutEnd(quote.trim().replace(/^["'\u2018-\u201E\u00AB\u00BB]+/u, ''), '"\'\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u00AB\u00BB')
    .replace(/^(?:\u2026|\.{3})|(?:\u2026|\.{3})$/gu, '')
    .trim();
}

/** Whether a sign is a quotation mark of the double kind, which an apostrophe is not. */
const isDoubleMark = (sign: string | undefined): boolean => sign !== undefined && (QUOTES[sign] ?? sign) === '"';

/**
 * A quote is looked for without the marks around it, so one that ends in a quoted word (`Open the panel "Queue"`) is found
 * without its last mark. It gets the mark back that stands right beside it in the file and closes, or opens, what it holds.
 */
function withItsMark(text: string, start: number, end: number): { start: number; end: number } {
  const marks = Array.from(text.slice(start, end)).filter(isDoubleMark).length;
  if (marks % 2 === 0) return { start, end };
  if (isDoubleMark(text[end])) return { start, end: end + 1 };
  return isDoubleMark(text[start - 1]) ? { start: start - 1, end } : { start, end };
}

/** A text as it is compared: two that differ only in spaces, hyphens, marks and capitals have the same key. */
export function quoteKey(text: string): string {
  return signsOf([trimQuote(text)]).text;
}

/** The same for a whole paragraph, whose own quotation marks count: what a file's text is compared by. */
export function textKey(text: string): string {
  return signsOf([text]).text;
}

/** What is wrong with a quote before it is looked for; null when nothing is. */
export function quoteProblem(quote: string, maxChars = SOURCE_QUOTE_MAX_CHARS): Exclude<QuoteProblem, 'not_found'> | null {
  const q = trimQuote(quote);
  if (!q) return 'empty';
  if (Array.from(q).length > maxChars) return 'too_long';
  return (q.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < SOURCE_QUOTE_MIN_SIGNS ? 'too_short' : null;
}

/** `maxChars`: the longest quote (a demand of a tender, SCP-1, is longer than a source may be). */
export function quoteIndex(passages: readonly QuotePassage[], maxChars = SOURCE_QUOTE_MAX_CHARS): QuoteIndex {
  const signs = signsOf(passages.map((p) => p.text));
  const placed = (quote: string, section: string | null | undefined): (QuotePlace & { count: number }) | QuoteProblem => {
    const problem = quoteProblem(quote, maxChars);
    if (problem) return problem;
    const want = signsOf([trimQuote(quote)]).text;
    const whole = (at: number) => {
      const last = at + want.length - 1;
      return !cutsWord(passages[signs.piece[at]!]!.text, signs.from[at]!, -1) && !cutsWord(passages[signs.piece[last]!]!.text, signs.to[last]!, 1);
    };
    let first = -1;
    let inSection = -1;
    let count = 0;
    for (let at = signs.text.indexOf(want); at !== -1 && count < 20; at = signs.text.indexOf(want, at + 1)) {
      if (!whole(at)) continue;
      count++;
      if (first === -1) first = at;
      if (inSection === -1 && section && under(passages[signs.piece[at]!]!.headingPath, section)) inSection = at;
    }
    const at = inSection !== -1 ? inSection : first;
    if (at === -1) return 'not_found';
    const last = at + want.length - 1;
    const start = { passage: signs.piece[at]!, at: signs.from[at]! };
    const end = { passage: signs.piece[last]!, at: signs.to[last]! };
    if (start.passage !== end.passage) return { start, end, count };
    const marked = withItsMark(passages[start.passage]!.text, start.at, end.at);
    return { start: { ...start, at: marked.start }, end: { ...end, at: marked.end }, count };
  };
  return {
    find(quote, section) {
      const found = placed(quote, section);
      if (typeof found === 'string') return found;
      const { start, end, count } = found;
      const parts: string[] = [];
      for (let p = start.passage; p <= end.passage; p++) {
        parts.push(passages[p]!.text.slice(p === start.passage ? start.at : 0, p === end.passage ? end.at : undefined));
      }
      return { exact: Array.from(readableQuote(parts.join('\n'))).slice(0, maxChars).join(''), headingPath: [...passages[start.passage]!.headingPath], count, passage: start.passage };
    },
    place(quote, section) {
      const found = placed(quote, section);
      return typeof found === 'string' ? found : { start: found.start, end: found.end };
    },
  };
}

/** Looks one quote up (`quoteIndex` for several in one file). */
export function findQuote(passages: readonly QuotePassage[], quote: string, section?: string | null): FoundQuote | QuoteProblem {
  return quoteIndex(passages).find(quote, section);
}
