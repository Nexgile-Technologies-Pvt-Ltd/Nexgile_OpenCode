/**
 * Markdown puts a backslash before a sign that is only a sign: `ghp\_a1B2`, `anna\_lee@…`. The text of a ticket, a chat or
 * a Word file comes with these after it was made Markdown. Whoever looks for a shape in such a text (a key, an email address)
 * looks at the text as a person reads it, or finds nothing or only its half. Pure: no Node module.
 */

const ESCAPED = /\\([!-/:-@[-`{-~])/g;

/** The text without these backslashes. Every line stays one, with its number. */
export const withoutEscapes = (text: string): string => (text.includes('\\') ? text.replace(ESCAPED, '$1') : text);

/** What a pattern reads in place of a text, with the way back: where what stands from `start` to `end` in `read` begins and ends in the text. */
export interface ReadText {
  read: string;
  placeOf(start: number, end: number): { start: number; end: number };
}

/** The text without these backslashes and the place of each part. */
export const readWithoutEscapes = (text: string): ReadText => readWithoutFirst(text, ESCAPED, withoutEscapes(text));

/** `text` without the first character of each match of `pattern` (that is `read`), and the place of each part. */
export function readWithoutFirst(text: string, pattern: RegExp, read = text.replace(pattern, match => match.slice(1))): ReadText {
  if (read.length === text.length) return { read, placeOf: (start, end) => ({ start, end }) };
  // where these characters were, by the character of the read text that they stood before
  const before = [...text.matchAll(pattern)].map((match, i) => match.index - i);
  const countBelow = (index: number): number => {
    let [low, high] = [0, before.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (before[middle]! < index) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  // a value that begins with an escaped sign takes its backslash along
  return { read, placeOf: (start, end) => ({ start: start + countBelow(start), end: end + countBelow(end) }) };
}
