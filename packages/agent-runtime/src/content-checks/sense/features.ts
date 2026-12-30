/**
 * What the small model sees of a word when it says whether somebody meant something by it: the word's groups of one to four letters, with its
 * beginning and its end. Each is a number between 0 and `ROWS`, the row of the model that belongs to it. The training uses this same file
 * (`scripts/without-sense`), so a change here needs a new model.
 */

/** A power of two. */
export const ROWS = 1 << 17
const LONGEST = 4
/** Of a longer word only so many letters are looked at. */
export const LETTERS_MOST = 60

const START = 2
const END = 3

/** Words as a reader sees them: letters with their marks, also with an apostrophe in between. */
export const WORDS = /\p{L}[\p{L}\p{M}]*(?:['’ʼ][\p{L}\p{M}]+)*/gu

/** `sooooo` is `soo`: how often somebody pressed the key says nothing. */
export const plain = (word: string): string => word.normalize('NFC').toLowerCase().replaceAll('’', "'").replaceAll(/(.)\1{2,}/gsu, '$1$1')

/** Puts the rows of one word into `rows` and says how many there are. */
export function rowsOf(word: string, rows: Uint32Array): number {
  const text = plain(word)
  const length = Math.min(text.length, LETTERS_MOST)
  let count = 0
  for (let at = -1; at <= length; at++) {
    let hash = 0x811c9dc5
    for (let size = 1; size <= LONGEST && at + size - 1 <= length; size++) {
      const place = at + size - 1
      const code = place < 0 ? START : place === length ? END : text.charCodeAt(place)
      hash = Math.imul(hash ^ code, 0x01000193)
      // the beginning or the end alone is in every word
      if (size === 1 && code < 4) continue
      let mixed = hash ^ (hash >>> 15)
      mixed = Math.imul(mixed, 0x2c1b3c6d)
      rows[count++] = ((mixed ^ (mixed >>> 12)) >>> 0) & (ROWS - 1)
    }
  }
  return count
}
export const ROWS_MOST = (LETTERS_MOST + 2) * LONGEST
