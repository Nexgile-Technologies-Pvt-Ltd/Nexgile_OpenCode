/** What somebody types to say which record they mean: "4711", "customer C-4711" or "Nordwerk". The source is asked for the keys first, and then for the words of a name. Pure. */
import { bare, even, wordOf, written } from '../clean/letters.ts'
import { cleanName } from '../clean/names.ts'
import { Names } from './names.ts'
import { numbersIn } from './numbers.ts'
import { keysOf, type ListHead, makersOf } from './settle.ts'
import { labelsOf } from './words.ts'

export interface AskedFor {
  /** Common keys. */
  keys: string[]
  /** Each word of the name, the longest first, in the ways in which a source may write it. A name has all of them. */
  words: string[][]
}

/** "4711", "C-4711", "C 4711", "0000004711": a few letters, and then digits with what stands between them. A name such as "Studio 54" is none. */
const A_NUMBER = /^\s*\p{L}{0,4}[\s.:#_/-]{0,2}\d[\d\s.\/_-]*\p{L}?\s*$/u
/** A key of letters alone, such as "ACME", is one word. */
const ONE_WORD = /^\s*[^\s]{1,60}\s*$/u
const MOST_KEYS = 10
const MOST_WORDS = 4

export function askedFor(said: string, { called, parts }: ListHead): AskedFor {
  const [makers, labels] = [makersOf(parts), labelsOf(called)]
  // behind the word for it, "C 4711" can be all of the number or only the digits
  const isNumber = A_NUMBER.test(said)
  const forms = [...(isNumber || ONE_WORD.test(said) ? [said] : []), ...numbersIn(isNumber ? `${called[0] ?? ''} no. ${said}` : said, labels).flatMap((one) => one.forms)]
  const rest = said.replace(labels.named, ' ').replace(labels.alone, ' ')
  const known = new Set(cleanName(rest)?.words.map((word) => word.written))
  const words = [...new Set(rest.match(/[\p{L}\p{N}\p{M}]+/gu) ?? [])].filter((word) => word.length >= 3 && /\p{L}/u.test(word) && known.has(wordOf(even(word)).written))
  return {
    keys: [...new Set(keysOf(forms, makers))].slice(0, MOST_KEYS),
    words: words.sort((a, b) => b.length - a.length).slice(0, MOST_WORDS).map(waysOf),
  }
}

/** "Müller", "Mueller" and "Muller". */
function waysOf(word: string): string[] {
  const small = even(word)
  const long = written(small)
  return [...new Set([small, long, bare(small), long.replaceAll('ae', 'ä').replaceAll('oe', 'ö').replaceAll('ue', 'ü')])]
}

/** Which of these names somebody means. `same`: it is exactly this one. */
export function namesMeant(said: string, names: ReadonlyArray<string | null>): { same: number[]; like: number[] } {
  const clean = names.map((name) => (name === null ? null : cleanName(name)))
  // whoever types a name does not always begin it with a large letter
  const large = said.replace(/(?<![\p{L}\p{N}])\p{Ll}/gu, (letter) => letter.toUpperCase())
  const found = new Names(clean).in(large)
  const own = cleanName(said)
  // "Nordwerk" alone is a part of several names, and the whole of none
  const same = own === null ? [] : clean.flatMap((name, at) => (name !== null && (name.joined === own.joined || isSameWords(name.words, own.words)) ? [at] : []))
  return { same, like: [...new Set(found.flatMap((one) => [...one.same, ...one.like]))] }
}
const isSameWords = (a: ReadonlyArray<{ written: string }>, b: ReadonlyArray<{ written: string }>): boolean => a.length === b.length && a.every((one) => b.some(({ written: other }) => other === one.written))
