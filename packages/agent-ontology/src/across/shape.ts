/**
 * What the keys of a column look like: which texts stand in front of them and behind, which signs divide them, and where their digits and letters are.
 *
 * A shape holds no key. What stands in front of most keys (`C-`) is a part of the shape, and the digits behind it are not.
 */

/** Of so many keys a text in front or behind is worth a try, and not one of a single key. */
const SEEN_OFTEN = 0.05
/** So many texts in front, texts behind and signs are tried. */
const TRIED = 5
const LONGEST_EDGE = 20
/** The bank, the branch and half of an account are no text in front, and a rule is read by everybody who sees the map. */
const LONG_NUMBER = /[0-9]{7}/

export interface Shapes {
  /** Texts that stand in front of the keys, the longest one of each sort: `C-`, `DE/`. */
  starts: string[]
  ends: string[]
  /** What is no letter and no digit in them: `-`, `/`, a blank. */
  signs: string[]
  hasDigits: boolean
  hasCapitals: boolean
  hasSmallLetters: boolean
}

const isDigit = (letter: string): boolean => letter >= '0' && letter <= '9'
const isLetter = (letter: string): boolean => /\p{L}/u.test(letter)
export const isSign = (letter: string): boolean => !isDigit(letter) && !isLetter(letter) && !/\p{N}/u.test(letter)

/** The texts that come most often, each with its share. */
function most(texts: Iterable<string>, of: number): [string, number][] {
  const counts = new Map<string, number>()
  for (const one of texts) if (one !== '') counts.set(one, (counts.get(one) ?? 0) + 1)
  return [...counts].filter(([, count]) => count >= 2 && count >= SEEN_OFTEN * of).map(([text, count]): [string, number] => [text, count / of]).sort((left, right) => right[1] - left[1] || (left[0] < right[0] ? -1 : 1))
}

/** What stands in front of the first digit: `C-` of `C-004711`. Nothing when there is no digit behind it. */
const beforeDigits = (key: string): string => /^[^0-9]{1,20}(?=[0-9])/u.exec(key)?.[0] ?? ''
/** With the first sign: `49-` of `49-4711`, `2024/` of `2024/0815`. */
const withSign = (key: string): string => { const at = [...key.slice(0, LONGEST_EDGE)].findIndex(isSign); return at < 1 ? '' : [...key].slice(0, at + 1).join('') }

/** The longest text with which nearly all of them begin. It can end in the middle of a number, as `49` does. */
function inAll(keys: readonly string[]): string {
  let text = ''
  let left = keys
  const enough = Math.max(2, 0.9 * keys.length)
  for (let length = 1; length <= LONGEST_EDGE; length++) {
    const [best] = most(left.filter((key) => key.length > length).map((key) => key.slice(0, length)), keys.length)
    if (!best) break
    left = left.filter((key) => key.startsWith(best[0]))
    if (left.length < enough) break
    text = best[0]
  }
  return text
}

const backwards = (text: string): string => [...text].reverse().join('')

function edges(keys: readonly string[]): string[] {
  const sorts = [...most(keys.map(beforeDigits), keys.length), ...most(keys.map(withSign), keys.length)]
  const common = inAll(keys)
  const found = [...new Set([...sorts.sort((left, right) => right[1] - left[1]).slice(0, TRIED).map(([text]) => text), ...(common === '' ? [] : [common])])]
  // zeros in front have a step of their own
  return found.map((text) => text.replace(/0+$/, '')).filter((text, index, all) => text !== '' && !LONG_NUMBER.test(text) && all.indexOf(text) === index)
}

export function shapesOf(keys: readonly string[]): Shapes {
  const some = (test: RegExp): boolean => keys.some((key) => test.test(key))
  const signs = keys.flatMap((key) => [...new Set([...key].filter(isSign))])
  return {
    starts: edges(keys), ends: edges(keys.map(backwards)).map(backwards), signs: most(signs, keys.length).slice(0, TRIED).map(([sign]) => sign),
    hasDigits: some(/[0-9]/), hasCapitals: some(/\p{Lu}/u), hasSmallLetters: some(/\p{Ll}/u),
  }
}

/** Numbers by chance that are the same ones in each run, so that two looks at the same keys say the same. */
export function chance(seed: number): (below: number) => number {
  let state = (seed % 2_147_483_646) + 1
  return (below) => { state = (state * 48_271) % 2_147_483_647; return state % below }
}
const DIGITS = '0123456789'
const CAPITALS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** A key in the same shape that somebody made up: its digits are other ones, and so are the letters behind the first digit. */
export function madeUpLike(key: string, next: (below: number) => number): string {
  const first = [...key].findIndex(isDigit)
  return [...key].map((letter, at) => {
    if (isDigit(letter)) return letter === '0' ? '0' : DIGITS[1 + next(9)]!
    if (!isLetter(letter) || (first !== -1 && at < first)) return letter
    const made = CAPITALS[next(CAPITALS.length)]!
    return letter === letter.toLowerCase() ? made.toLowerCase() : made
  }).join('')
}
