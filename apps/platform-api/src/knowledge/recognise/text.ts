/** The text of a recognised page, made fit for search and for an agent (DRD-5). */

/** A word cut at the end of a line: "Rück-" and "sendung" on the next. A capital after the hyphen is a compound that keeps it. */
const CUT_WORD = /(\p{L})[-\u00ad\u2010]\n(?=\p{Ll})/gu
const CONTROLS = /[\p{Cc}\u2028\u2029]/gu

/**
 * Lines without a letter or a digit are borders, specks and folds of the paper: they go. Words cut at a line's end are
 * joined, so that search finds them, and paragraphs keep one empty line between them.
 */
export function tidyText(recognised: string): string {
  return recognised
    .toWellFormed()
    .split('\n')
    .map((line) => line.replace(CONTROLS, ' ').replace(/ {2,}/g, ' ').trim())
    .filter((line) => line === '' || /[\p{L}\p{N}]/u.test(line))
    .join('\n')
    .replace(CUT_WORD, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
