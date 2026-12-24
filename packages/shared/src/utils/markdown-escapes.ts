/**
 * Markdown puts a backslash before a sign that is only a sign: `ghp\_a1B2`, `anna\_lee@…`. The text of a ticket, a chat or
 * a Word file comes with these after it was made Markdown. Whoever looks for a shape in such a text (a key, an email address)
 * looks at the text as a person reads it, or finds nothing or only its half. Pure: no Node module.
 */

const ESCAPED = /\\([!-/:-@[-`{-~])/g;

/** The text without these backslashes. Every line stays one, with its number. */
export const withoutEscapes = (text: string): string => (text.includes('\\') ? text.replace(ESCAPED, '$1') : text);

/** The same with the place of each part in `text`: where what stands from `start` to `end` in the read text begins and ends there. */
export function readWithoutEscapes(text: string): { read: string; placeOf(start: number, end: number): { start: number; end: number } } {
  const read = withoutEscapes(text);
  if (read.length === text.length) return { read, placeOf: (start, end) => ({ start, end }) };
  // where the backslashes were, by the character of the read text that they stood before
  const before = [...text.matchAll(ESCAPED)].map((match, i) => match.index - i);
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
