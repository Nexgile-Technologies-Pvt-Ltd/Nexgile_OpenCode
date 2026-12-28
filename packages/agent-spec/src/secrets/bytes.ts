/** Keys and tokens in a file that may be no text (LIB-2). */
import { bytesOfWords, isNoText } from '../files/bytes.ts'
import { secretPlaces } from './secrets.ts'

const oneByOne = new TextDecoder('latin1')

/**
 * Whether a key stands in the bytes of a file that is no text: in a text saved as UTF-16, or in what another program wrote as it is, such as a
 * PDF file or a database. What is packed inside, as in a Word file, nobody sees here.
 */
export const holdsSecret = (bytes: Uint8Array): boolean => secretPlaces(oneByOne.decode(bytes).replaceAll('\0', '')).length > 0

/** The line of the first key in a file, given as `wordsOf` writes it, or null. A file that is no text has one line. */
export function lineOfSecret(words: string): number | null {
  if (isNoText(words)) return holdsSecret(bytesOfWords(words)) ? 1 : null
  const first = secretPlaces(words).reduce((least, [start]) => Math.min(least, start), Infinity)
  return first === Infinity ? null : words.slice(0, first).split('\n').length
}
