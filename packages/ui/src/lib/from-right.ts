/**
 * A name in Arabic or Hebrew inside a sentence of ours. A browser lays a number that follows such letters on their other side, because nobody
 * tells it where the name ends: "Anna pays <name> 12.50 EUR" stands on the page as "Anna pays 12.50 <name> EUR", and a name and an amount
 * change places. Two signs of Unicode that nobody sees hold the name together, and everything else stays where it was written.
 *
 * They are for the eyes only. What goes to the server, into a field, into a file or into the clipboard is the text itself (`plain-copy.ts`).
 */
const FROM_RIGHT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u

/** A name that is held together already, such as one in a sentence that stands in another sentence. */
export const HELD = /(\u2068[^\n\u2068\u2069]*\u2069)/

/** The text, held together when it has such letters. Each line for itself: a line ends what its beginning held together. */
export const inItsPlace = (text: string): string => (FROM_RIGHT.test(text) && !HELD.test(text) ? text.replace(/[^\n]+/g, '\u2068$&\u2069') : text)
/** The text itself again, for what goes out of the page. */
export const outOfItsPlace = (text: string): string => text.replace(/[\u2068\u2069]/g, '')
