/**
 * RUL-1: evidence from code for a rule: the lines of a file, at a commit, that the rule was read from. An agent says
 * which lines and copies what decides the rule; the platform reads the file and compares, so that a wrong line number or
 * code nobody wrote never becomes evidence. After a push the same words are looked for in the new file.
 *
 * Code is compared without its spaces and line breaks: a formatter that breaks a line differently or indents it anew
 * changes nothing. Everything else counts, letter case too. Pure and browser-safe.
 */

/** Most lines one piece of evidence has. */
export const CODE_EVIDENCE_MAX_LINES = 20;
/** The longest text of them that is kept. */
export const CODE_EVIDENCE_MAX_CHARS = 4_000;
/** Signs (no spaces) that a quote needs: a bracket that stands everywhere proves nothing. */
export const CODE_EVIDENCE_MIN_SIGNS = 4;
/** Places of the same words that are told. */
export const CODE_PLACES_MAX = 5;

/** 1-based lines, both included. */
export interface CodeRange {
  from: number;
  to: number;
}

/** The lines of a file as an editor numbers them: a line break at the end does not start another. */
export function codeLinesOf(text: string): string[] {
  const lines = text.replace(/^\ufeff/, '').split(/\r\n|\r|\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** What is compared of a piece of code. */
export const codeSigns = (text: string): string => text.replace(/[\s\u200b\ufeff]+/g, '');

/** The lines `from` to `to` of a file, as it writes them. */
export const codeText = (lines: readonly string[], range: CodeRange): string => lines.slice(range.from - 1, range.to).join('\n');

/** Line numbers that a tool put before each line (`12| x`, `12: x`, `12<tab>x`), counted up by one. */
const NUMBERED = /^[ \t]*(\d{1,7})(?:[ \t]*[|:→\u2502]|\t)[ \t]?/;

/** A quote without the line numbers it was copied with: only when each of its lines has one, one more than the last. */
export function withoutLineNumbers(quote: string): string {
  const lines = quote.split(/\r\n|\r|\n/).filter((l, i, all) => l.trim() !== '' || (i > 0 && i < all.length - 1));
  if (lines.length === 0) return quote;
  let last: number | null = null;
  const out: string[] = [];
  for (const line of lines) {
    const m = NUMBERED.exec(line);
    const n = m ? Number(m[1]) : NaN;
    if (!m || (last !== null && n !== last + 1)) return quote;
    last = n;
    out.push(line.slice(m[0].length));
  }
  return out.join('\n');
}

/** Finds words in a file, ignoring spaces: every place where they stand, first to last, at most `max`. */
export type CodeFinder = (quote: string, max?: number) => CodeRange[];

/** Every place of a file where these words stand, ignoring spaces: at most `CODE_PLACES_MAX`, first to last. */
export const findCode = (lines: readonly string[], quote: string, max = CODE_PLACES_MAX): CodeRange[] => codeFinder(lines)(quote, max);

/** `findCode` for a file that is searched more than once: its text is put together once. */
export function codeFinder(lines: readonly string[]): CodeFinder {
  let all = '';
  /** Where each line's signs start in `all`. */
  const starts: number[] = [];
  for (const line of lines) {
    starts.push(all.length);
    all += codeSigns(line);
  }
  const lineAt = (offset: number): number => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid]! <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
  return (quote, max = CODE_PLACES_MAX) => {
    const want = codeSigns(quote);
    const out: CodeRange[] = [];
    if (!want) return out;
    for (let at = all.indexOf(want); at >= 0 && out.length < max; at = all.indexOf(want, at + 1)) {
      const range = { from: lineAt(at), to: lineAt(at + want.length - 1) };
      const last = out[out.length - 1];
      if (!last || last.from !== range.from || last.to !== range.to) out.push(range);
    }
    return out;
  };
}

export type CodeCheckProblem =
  /** The file has fewer lines. */
  | 'lines_outside'
  | 'too_many_lines'
  | 'too_long'
  | 'quote_too_short'
  /** The words are in the file, at other lines (`places`). */
  | 'lines_wrong'
  | 'quote_not_found';

export type CodeCheck = { ok: true; text: string } | { ok: false; problem: CodeCheckProblem; places: CodeRange[]; lines: number };

/**
 * Whether the lines `range` of a file hold `quote`: all of them or a part of them, spaces ignored. The answer has the
 * file's own lines, or why not, with where the words are when they stand elsewhere. Without a quote the lines are taken
 * as they are.
 */
export function checkCode(lines: readonly string[], range: CodeRange, quote: string | null): CodeCheck {
  const no = (problem: CodeCheckProblem, places: CodeRange[] = []): CodeCheck => ({ ok: false, problem, places, lines: lines.length });
  if (range.to - range.from + 1 > CODE_EVIDENCE_MAX_LINES) return no('too_many_lines');
  const words = quote === null ? null : withoutLineNumbers(quote);
  const inside = range.from >= 1 && range.from <= range.to && range.to <= lines.length;
  const text = inside ? codeText(lines, range) : '';
  if (words !== null) {
    const want = codeSigns(words);
    const have = codeSigns(text);
    // a line that is only `}` can be quoted whole, not as a part of others
    if (want.length < CODE_EVIDENCE_MIN_SIGNS && want !== have) return no('quote_too_short');
    if (!want || !have.includes(want)) {
      const places = findCode(lines, words);
      if (places.length > 0) return no('lines_wrong', places);
      return no(inside ? 'quote_not_found' : 'lines_outside');
    }
  }
  if (!inside) return no('lines_outside');
  if (codeSigns(text).length < CODE_EVIDENCE_MIN_SIGNS) return no('quote_too_short');
  if (Array.from(text).length > CODE_EVIDENCE_MAX_CHARS) return no('too_long');
  return { ok: true, text };
}
