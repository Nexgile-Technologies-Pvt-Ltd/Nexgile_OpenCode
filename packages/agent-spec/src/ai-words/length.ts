/**
 * What is short says nothing about who wrote it: one word, a name, a title, an address that a model has read in a letter. The guidelines of the
 * Commission leave it out ("a short sequence of numbers, symbols or letters", 20 July 2026, number 68), and so does a mark.
 */
import type { Json } from '../schema/index.ts'

/** So many letters have room on one line of a letter. */
const LINE = 80
/** One sign of these is as much as a short word. */
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu

export function isMoreThanALine(text: string): boolean {
  const words = text.trim()
  // an address, a number and a picture as a text have no blank in them
  return words.length > LINE / 4 && words.length + 3 * (words.match(WIDE)?.length ?? 0) > LINE && (/\s/.test(words) || WIDE_ONE.test(words))
}
const WIDE_ONE = new RegExp(WIDE.source, 'u')

/** Whether a value has a text in it that is longer than one line, at any depth. */
export function holdsText(value: Json): boolean {
  if (typeof value === 'string') return isMoreThanALine(value)
  return typeof value === 'object' && value !== null && Object.values(value).some((one) => holdsText(one as Json))
}
