/**
 * A text with its line ends read over, for values that are broken over one: a PDF, an email and a text with short lines
 * end a line where it is full, also in the middle of a telephone number. Pure: no Node module.
 */

/** Characters before and after a line end in which a digit (or the `@` of a domain that is broken at its hyphen) must stand for the line end to be read over. */
const BEFORE_CHARS = 40;
const AFTER_CHARS = 12;
/** Blanks read over on each side of a line end (an indented paragraph). */
const BLANKS = 40;

const BLANK = /[ \t\r]/;
/** What a line may end with, and the next one begin with, where one sentence goes on. A list, a table, a quotation and a heading begin with another sign. */
const GOES_ON = /[\p{L}\p{M}\p{N}+(),.:;/-]/u;
const BEGINS = /[\p{L}\p{N}(+]/u;
/** A line that is no running text: a heading, a row of a table. */
const NO_SENTENCE = /^[ \t]{0,40}#|\|/;

export interface ReadLines {
  read: string;
  /** Where a value of `read` stands in the text. */
  placeOf(start: number, end: number): { start: number; end: number };
  /** The place in `read` of the line end that the value from `start` to `end` goes over, or -1. */
  joinIn(start: number, end: number): number;
}

/**
 * `text` with every second line end read as a space (behind a hyphen as nothing), or null where none is: `odd` says which. So no two
 * line ends that follow each other are read over, and a value goes over one at most.
 */
export function readOverLines(text: string, odd: boolean): ReadLines | null {
  const parts: string[] = [];
  /** By line end that was read over: its place in the read text, and how much longer the text is up to there. */
  const joins: number[] = [];
  const longer: number[] = [];
  let from = 0;
  let length = 0;
  let lineStart = 0;
  let count = 0;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) {
    const line = lineStart;
    lineStart = at + 1;
    if ((count++ % 2 === 1) !== odd) continue;
    let end = at;
    while (end > line && at - end < BLANKS && BLANK.test(text[end - 1]!)) end--;
    let next = at + 1;
    while (next < text.length && next - at <= BLANKS && BLANK.test(text[next]!)) next++;
    if (end === line || !GOES_ON.test(text[end - 1]!) || !BEGINS.test(text[next] ?? '')) continue;
    const word = text[end - 1] === '-' && /[\p{L}\p{N}]/u.test(text[end - 2] ?? '');
    const ahead = text.slice(Math.max(line, end - BEFORE_CHARS), end);
    if (!/\d/.test(ahead) && !(word && ahead.includes('@')) && !/^[^\n]*\d/.test(text.slice(next, next + AFTER_CHARS))) continue;
    if (NO_SENTENCE.test(text.slice(line, end))) continue;
    parts.push(text.slice(from, end), word ? '' : ' ');
    length += end - from + (word ? 0 : 1);
    joins.push(length);
    longer.push(next - length);
    from = next;
  }
  if (joins.length === 0) return null;
  parts.push(text.slice(from));
  /** How many line ends were read over up to `index`. */
  const upTo = (index: number): number => {
    let [low, high] = [0, joins.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (joins[middle]! <= index) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const inText = (index: number) => index + (longer[upTo(index) - 1] ?? 0);
  return {
    read: parts.join(''),
    placeOf: (start, end) => ({ start: inText(start), end: inText(end - 1) + 1 }),
    joinIn(start, end) {
      const last = upTo(end - 1);
      const join = joins[last - 1] ?? -1;
      return join > start ? join : -1;
    },
  };
}
