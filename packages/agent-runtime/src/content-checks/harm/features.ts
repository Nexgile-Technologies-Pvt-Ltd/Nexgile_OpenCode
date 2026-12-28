/**
 * What the small model for harmful content sees of a word: the word, its parts, the group it belongs to (`words.ts`), whether it is disguised or
 * in capitals, and the one or two words before it. Each of these is a number between 0 and `ROWS`, the row of the model that belongs to it. The
 * training uses this same file, so a change here, in `words.ts` or in `plain-words.ts` needs a new model (`scripts/harmful-content/README.md`).
 */
import { hashOf } from '../meaning/known-words.ts'
import { type PlainWord, plainWordsOf } from './plain-words.ts'
import { groupsOf } from './words.ts'

/** A power of two. Two features in one row are rare and do little harm. */
export const ROWS = 1 << 17
/** More words of a sentence are not looked at together (`sentences.ts` cuts it before). */
export const WORDS_MOST = 80

export interface Features {
  rows: Uint32Array
  /** Where the rows of each word end. */
  ends: Uint32Array
}

const PARTS_MOST = 14

export function featuresOf(words: readonly PlainWord[]): Features {
  const rows: number[] = []
  const ends = new Uint32Array(words.length)
  const add = (name: string) => rows.push(hashOf(name) & (ROWS - 1))
  for (const [i, { text, look }] of words.entries()) {
    add(`w${text}`)
    for (const group of groupsOf(text)) add(`g${group}`)
    if (look !== '') add(`l${look}`)
    if (text.length > 2) {
      const whole = `<${text}>`
      for (let size = 3; size <= 5; size++) for (let at = 0; at + size <= whole.length && at < PARTS_MOST; at++) add(whole.slice(at, at + size))
    }
    const before = words[i - 1]?.text ?? '<'
    add(`b${before}|${text}`)
    add(`c${words[i - 2]?.text ?? '<'}|${text}`)
    ends[i] = rows.length
  }
  return { rows: Uint32Array.from(rows), ends }
}

export const featuresOfText = (text: string): Features => featuresOf(plainWordsOf(text).slice(0, WORDS_MOST))
