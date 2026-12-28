/**
 * The bytes of a file as a text, and back. A project of Studio, the model of a package and both kits hold every file as a text, and a skill
 * can have a Word file or a picture beside its text (LIB-2). What is no text stands behind a mark as Base64, so nothing is lost on the way.
 */
import { fromBase64, toBase64 } from '../release/bytes.ts'

/** Stands in front of the bytes of a file that is no text. A text that begins with it by itself is written in this way too, so there is no doubt. */
export const NOT_A_TEXT = 'data:application/octet-stream;base64,'

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const encoder = new TextEncoder()

/** A sign that ends a text in a database. No text of a person has it, and most other files do. */
const hasNul = (bytes: Uint8Array): boolean => bytes.includes(0)

export function wordsOf(bytes: Uint8Array): string {
  if (!hasNul(bytes)) {
    try {
      const text = decoder.decode(bytes)
      if (!text.startsWith(NOT_A_TEXT)) return text
    } catch {
      // no UTF-8
    }
  }
  return NOT_A_TEXT + toBase64(bytes)
}

/** Whether these are the words of a file that is no text. */
export const isNoText = (words: string): boolean => words.startsWith(NOT_A_TEXT)

/** Whether behind the mark something stands that is no Base64: nobody wrote such words with `wordsOf`. */
export const areNoBytes = (words: string): boolean => isNoText(words) && fromBase64(words.slice(NOT_A_TEXT.length)) === null

/** How many bytes a file has, without making them. */
export function sizeOfWords(words: string): number {
  if (!isNoText(words)) return encoder.encode(words).byteLength
  const coded = words.length - NOT_A_TEXT.length
  return Math.floor((coded * 3) / 4) - (words.endsWith('==') ? 2 : words.endsWith('=') ? 1 : 0)
}

/** The bytes of a file. Of `wordsOf(bytes)` they are the same bytes, whatever they are. */
export function bytesOfWords(words: string): Uint8Array {
  return (isNoText(words) ? fromBase64(words.slice(NOT_A_TEXT.length)) : null) ?? encoder.encode(words)
}
