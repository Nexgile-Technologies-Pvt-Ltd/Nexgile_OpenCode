/**
 * Whether a value holds what is known of a person: a name, an address, a number (RTM-8). People and systems write the same in many ways, so
 * capitals, accents, spaces and signs do not count. Rather one case too many than one that nobody hears of: a person looks at what was found.
 */
import type { Json } from '../contracts/index.ts'

/** Letters that Unicode does not take apart, as systems without them write them. */
const PLAIN: Record<string, string> = { ø: 'o', ł: 'l', đ: 'd', ς: 'σ' }
/** `Straße` and `STRASSE`, `Élodie` and `elodie`, full-width letters, and a name with a sign in it that nobody sees. */
const fold = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\p{Script=Inherited}\p{Cf}\u0591-\u05c7]+/gu, '')
    .toUpperCase()
    .toLowerCase()
    .replace(/[øłđς]/g, (letter) => PLAIN[letter]!)

const WORD = /[\p{L}\p{N}\p{M}]+/gu
const wordsOf = (text: string): string[] => fold(text).match(WORD) ?? []
/** Two signs are a name there. */
const SHORT_NAMES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
/** In these scripts a word begins after a space or a sign. In others, a name stands in the middle of a line, or a letter is put before it. */
const WITH_SPACES = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u
/** A field with a name in it, and not a letter that names many people. */
const SHORT_FIELD = 80

/** It has too few letters and digits: it would be found everywhere. */
export class TextTooShort extends Error {
  override readonly name = 'TextTooShort'
}

export interface PersonText {
  isIn(value: string): boolean
  /** In several fields beside each other: a first and a last name. */
  isAcross(fields: readonly string[]): boolean
}

export function personText(text: string): PersonText {
  const words = wordsOf(text)
  const signs = [...text.normalize('NFC').matchAll(/[\p{L}\p{N}\p{M}]/gu)].length
  if (signs < (SHORT_NAMES.test(text) ? 2 : 3)) throw new TextTooShort('It needs at least 3 letters or digits, or 2 signs of a Chinese, Japanese or Korean name')

  // a word has letters and digits alone, so nothing in it means something in a pattern
  const patterns = words.map((word) => (/\p{N}/u.test(word) ? [...word].join(String.raw`[^\p{L}\p{N}]{0,3}`) : word))
  const before = WITH_SPACES.test(words[0]!) ? String.raw`(?<!\p{L})` : /^\p{N}/u.test(words[0]!) ? String.raw`(?<!\p{N})` : ''
  // "Anna Meiers letter", but not 10425 for 1042
  const after = /\p{N}$/u.test(words.at(-1)!) ? String.raw`(?!\p{N})` : ''
  const pattern = new RegExp(`${before}${patterns.join(String.raw`[^\p{L}\p{N}]{0,20}`)}${after}`, 'u')

  return {
    isIn: (value) => pattern.test(fold(value)),
    isAcross(fields) {
      if (words.length < 2) return false
      const names = fields.filter((field) => field.length <= SHORT_FIELD).map(wordsOf).filter((some) => some.some((word) => words.includes(word)))
      const isWhole = names.some((some) => words.every((word) => some.includes(word)))
      // "Anna Schmidt" and "Peter Meier" are not Anna Meier: one field has nothing but a part of the name
      return isWhole || (words.every((word) => names.some((some) => some.includes(word))) && names.some((some) => some.every((word) => words.includes(word))))
    },
  }
}

const isList = (value: object): value is readonly Json[] => Array.isArray(value)

/** The places of the texts that the value holds, anywhere in it: also in the names of fields, and in JSON that somebody wrote into a text. */
export function textsIn(texts: readonly PersonText[], value: Json): number[] {
  const found = new Set<number>()
  // a list of its own and not a function that calls itself: a value can be nested deeper than that goes
  const left: Json[] = [value]
  while (left.length > 0 && found.size < texts.length) {
    const next = left.pop()!
    if (typeof next === 'string' || typeof next === 'number') {
      const text = String(next)
      texts.forEach((one, at) => void (found.has(at) || (one.isIn(text) && found.add(at))))
      if (typeof next === 'string' && /^\s*[[{]/.test(next)) {
        const inside = jsonIn(next)
        if (inside !== null) left.push(inside)
      }
    } else if (typeof next === 'object' && next !== null) {
      if (isList(next)) for (const one of next) left.push(one)
      else {
        const fields: string[] = []
        for (const [name, one] of Object.entries(next)) {
          left.push(name, one)
          if (typeof one === 'string') fields.push(one)
        }
        texts.forEach((one, at) => void (found.has(at) || (one.isAcross(fields) && found.add(at))))
      }
    }
  }
  return [...found].sort((a, b) => a - b)
}

function jsonIn(text: string): Json {
  try {
    return JSON.parse(text) as Json
  } catch {
    return null
  }
}
