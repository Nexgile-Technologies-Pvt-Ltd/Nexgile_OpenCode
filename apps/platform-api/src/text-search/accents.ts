/**
 * The same word with and without its accents: "Café" and "Cafe", "Größe", "Groesse" and "Grosse". Keyboards, old
 * programs and people in a hurry write the second ones, and PostgreSQL compares letters, so each side needs a part:
 *
 * - **A text** (`passage.ts`) also holds its accented words in their base letters, so "cafe" finds "Café".
 * - **A question** (`readQuestion`) is asked in each way its words can be written (`letterWays`), so "Café" also finds a
 *   text that has "Cafe", and "Größe" one that has "GROESSE".
 * - **"Groesse" typed for "Größe"** is asked in an organisation that has texts in German only (`withUmlauts`): elsewhere
 *   "ue" and "oe" are two letters ("value", "does"). Its English texts are asked too: "Mueller" finds "Müller" there.
 *
 * Latin and Greek letters only: the marks of other scripts make another letter ("й") or are not written with words.
 */
import { PLAIN_LETTERS } from '@nexgile/spec-model/plain-letters'

/** Letters whose base is no accent taken away: `ß`, `æ`, `ø`. */
const SPELLED_LETTERS = new RegExp(`[${Object.keys(PLAIN_LETTERS).join('')}]`, 'giu')
/** A letter as Unicode takes it apart, with its marks. */
const MARKED = /([\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu
/** Nothing in most texts of a program: a quick look before a word is taken apart. */
const NOT_PLAIN = /[^\0-\u007F]/

/** `text` in base letters: `Größe` is `Grosse`, `crème brûlée` is `creme brulee`. */
export function baseLetters(text: string): string {
  if (!NOT_PLAIN.test(text)) return text
  return text.normalize('NFD').replace(MARKED, '$1').normalize('NFC').replace(SPELLED_LETTERS, (letter) => {
    const plain = PLAIN_LETTERS[letter.toLowerCase()]!
    return letter === letter.toLowerCase() ? plain : plain.toUpperCase()
  })
}

const UMLAUT_AS_TWO: Readonly<Record<string, string>> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue' }

/** `text` as it is written without umlauts: `Rückerstattung` is `Rueckerstattung`; other accents as in `baseLetters`. */
export const umlautsAsTwo = (text: string): string => baseLetters(text.replace(/[äöüÄÖÜ]/g, (c) => UMLAUT_AS_TWO[c]!))

/** `Rueckerstattung` with its umlaut. After a vowel or a q the two letters are what they say: `Steuer`, `neue`, `Quelle`. */
export const withUmlauts = (text: string): string => text.replace(/(?<![aeiouyäöüq])(?:ae|oe|ue)/gi, (two) => ({ a: 'ä', o: 'ö', u: 'ü', A: 'Ä', O: 'Ö', U: 'Ü' })[two[0]!]!)

/** Words of a question that are each asked with and without their umlauts: `aktuelle Groesse` has one of each kind. */
const SINGLE_WORDS = 3

/** The ways `text` may stand for in German, as typed first: with more than three such words, all of them or none. */
export function umlautWays(text: string): string[] {
  const parts = text.split(/(\s+)/)
  const changed = parts.flatMap((part, i) => (withUmlauts(part) === part ? [] : [i]))
  if (changed.length > SINGLE_WORDS) return [text, withUmlauts(text)]
  return Array.from({ length: 2 ** changed.length }, (_, ways) => parts.map((part, i) => ((ways >> changed.indexOf(i)) & 1 && changed.includes(i) ? withUmlauts(part) : part)).join(''))
}

/** The ways `text` can be written, as typed first; one alone for a text without accents. */
export const letterWays = (text: string): string[] => (NOT_PLAIN.test(text) ? [...new Set([text, baseLetters(text), umlautsAsTwo(text)])] : [text])

const WORD = /[\p{L}\p{M}\p{N}]+(?:-[\p{L}\p{M}\p{N}]+)*/gu

/**
 * The accented words of a text in base letters, each once, to be read beside it; null without one. A text that is read
 * with German word rules alone needs none for its umlauts and ß: those rules take them away.
 */
export function accentedWords(text: string, isGermanOnly: boolean): string | null {
  if (!NOT_PLAIN.test(text)) return null
  const found = new Set<string>()
  for (const [word] of text.matchAll(WORD)) {
    const base = baseLetters(word)
    if (base === word || (isGermanOnly && baseLetters(word.replace(/[äöüßÄÖÜ]/g, '')) === word.replace(/[äöüßÄÖÜ]/g, ''))) continue
    found.add(base)
  }
  return found.size > 0 ? [...found].join(' ') : null
}
