/**
 * Two keys that a person reads as one (END-5). The invoice `RE-2027-0815` comes once more as a scan, and an agent reads `RE 2027 0815` from it, or
 * `re-2027/0815`, or `RE-2O27-O8I5`. To some systems these are different numbers, so the ledger never says that it is the same work. But before money
 * goes out for the second one, a person is asked.
 *
 * It looks for what a person, a scanner and a model write in another way: capital letters, the signs between the parts, zeros in front of a number, and
 * letters that look like digits. A number that a program has made is taken as it is: in `0015g00000abcDE`, a large and a small letter are two records.
 */
import { createHash } from 'node:crypto'
import { signsIn } from '../content-checks/signs.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { canonicalJson, spelled } from './key.ts'
import { keyedDigests } from './keyed-digest.ts'

const LIKE_DIGITS: Readonly<Record<string, string>> = { O: '0', I: '1', L: '1', Z: '2', S: '5', B: '8' }
/** `Rechnung4711` is no number of a program, and `pi_3MtwBwLkdIwHu7ix28a3tqPa` is one. Shorter ones are too few to be drawn by chance. */
const isMade = (word: string): boolean => word.length >= 8 && /\d/.test(word) && /\p{Ll}/u.test(word) && /\p{Lu}/u.test(word) && !/^\p{Lu}\p{Ll}+\d+$/u.test(word)
/** `12.5` and `125` are two amounts. */
const isAmount = (text: string): boolean => /^-?\d+\.\d+$/.test(text)
const wordsOf = (text: string): string[] => text.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '')
const inDigits = (word: string): string => word.toUpperCase().replace(/[OILZSB]/g, (letter) => LIKE_DIGITS[letter]!)

/** One field of a key as it reads. */
export function asRead(part: string): string {
  const text = spelled(part)
  const words = wordsOf(text)
  if (words.length === 0 || isAmount(text) || words.some(isMade)) return `=${text}`
  const all = words.join('')
  return /^\d+$/.test(all) ? all.replace(/^0+(?=\d)/, '') : inDigits(all)
}

/** The numbers between the other signs: `4711-1-12` has three, and `47111-12` two. */
const numbersOf = (part: string): string[] => wordsOf(spelled(part)).flatMap((word) => inDigits(word).match(/\d+/g) ?? [])

/**
 * Whether two keys with the same digest can be one. The digest leaves out what stands between the parts, so line 1, position 12 of an order would be the
 * same as line 11, position 2. Where both say how the number is divided, it has to be the same way. `other` can be the key of a case whose values are hidden or gone.
 */
export function canBeOne(key: readonly string[], other: readonly string[]): boolean {
  if (key.length !== other.length) return other.length === 0
  return key.every((part, at) => {
    const beside = other[at]!
    if (signsIn(beside).length > 0 || asRead(part).startsWith('=')) return true
    const [a, b] = [numbersOf(part), numbersOf(beside)]
    return a.length < 2 || b.length < 2 || (a.length === b.length && a.every((number, place) => number === b[place]))
  })
}

/** The digests under which such a key is found again: one for each key of the settings, the one to keep first. Nobody can guess the number from it. */
export function readDigests(keys?: RuntimeKeys): (areaId: string, actionId: string, key: readonly string[]) => [string, ...string[]] {
  const keyed = keys && keyedDigests(keys, 'keys that read alike: digest')
  return (areaId, actionId, key) => {
    const plain = createHash('sha256').update(canonicalJson([areaId, actionId, ...key.map(asRead)])).digest('hex')
    return keyed ? (keyed(plain).map((one) => `${one.key}:${one.digest}`) as [string, ...string[]]) : [plain]
  }
}
