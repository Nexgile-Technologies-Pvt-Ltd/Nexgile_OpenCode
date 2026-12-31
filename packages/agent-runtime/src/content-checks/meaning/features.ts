/**
 * What the small model sees of a word: the word and its ends, its letters, what stands around it, and whether it is in a list of names or of
 * other words. Each of these is a number between 0 and `ROWS`, the row of the model that belongs to it. The training uses this same file, so
 * a change here needs a new model (`scripts/personal-data/meaning/train.ts`).
 */
import { beginOf, type KnownWords, mixed, through } from './known-words.ts'
import type { Word } from './words.ts'

/** A power of two. Two features in one row are rare and do little harm. */
export const ROWS = 1 << 19

export const LISTS = ['firstOften', 'first', 'familyOften', 'family', 'small', 'large'] as const
export type Lists = Readonly<Record<(typeof LISTS)[number], KnownWords>>

const NO_ACCENT = /\p{M}/gu
/** Nothing but the letters and signs of an English keyboard: most words, and none of them has an accent to take away. */
const SIMPLE = /^[ -~]*$/
export const plainOf = (word: string): string => (SIMPLE.test(word) ? word : word.normalize('NFD').replace(NO_ACCENT, '').replaceAll('ß', 'ss')).toLowerCase()

/** `Müller` is `Xx`, `IBM` is `XX`, `4711` is `99`, `de` is `xx`. */
export function shapeOf(text: string): string {
  if (text === '\n') return 'n'
  const first = text[0]!
  if (/\p{N}/u.test(first)) return text.length > 5 ? '9+' : `9${text.length}`
  if (!/\p{L}/u.test(first)) return text
  const hasLarge = /\p{Lu}/u.test(text)
  const hasSmall = /\p{Ll}/u.test(text)
  if (!hasLarge) return hasSmall ? 'x' : 'a'
  if (!hasSmall) return text.length === 1 ? 'X' : 'XX'
  if (/^\p{Lu}[^\p{Lu}]*$/u.test(text)) return 'Xx'
  return /['’-]/.test(text) ? 'X-X' : /^\p{Lu}/u.test(text) ? 'XxX' : 'xX'
}

interface Seen {
  word: string
  shape: string
  /** One letter for each list that the word is in. */
  lists: string
  end: string
}

function seenOf({ text }: Word, lists: Lists): Seen {
  const word = plainOf(text)
  const shape = shapeOf(text)
  let named = ''
  if (/^\p{L}/u.test(text)) {
    for (const part of [word, ...(word.includes('-') ? word.split('-').slice(0, 1) : [])]) {
      named += lists.firstOften.has(part) ? 'F' : lists.first.has(part) ? 'f' : ''
      named += lists.familyOften.has(part) ? 'S' : lists.family.has(part) ? 's' : ''
      named += lists.small.has(part) ? 'w' : ''
      named += lists.large.has(part) ? 'n' : ''
      named += ';'
    }
  }
  return { word, shape, lists: named, end: word.slice(-3) }
}

const EDGE: Seen = { word: '<>', shape: '<>', lists: '', end: '<>' }

const FEATURES = [
  '', 'w', 'W', 's', 'l', 'L', 'e2', 'e3', 'e4', 'b3', 'E', 'm', '-1', '+1', '-2', '+2', '-1w', '+1w', '-21', '+12', '-1s', '+1s', '3s', '5s', '-1l', '+1l', '-1L', '+1L', '-1e', '+1e', 'p', 'h',
] as const
/** What each feature begins with, hashed: two of them never have the same text. */
const F = Object.fromEntries(FEATURES.map((name) => [name, beginOf(name)])) as Record<(typeof FEATURES)[number], number>
/** At most so many features has a word: 33, and 11 for the letters inside of it. */
const MOST = 48

/**
 * The rows of each word, one word after the other; `ends[i]` is where those of word `i` end. A row is the hash of what the feature says, such as `-21der|frau` for the
 * two words before. That text is never written: it is hashed piece by piece, because this is most of the work for a page.
 */
export function featuresOf(words: readonly Word[], lists: Lists): { rows: Uint32Array; ends: Uint32Array } {
  const seen = words.map((word) => seenOf(word, lists))
  const rows = new Uint32Array(words.length * MOST)
  let count = 0
  const ends = new Uint32Array(words.length)
  const add = (hash: number): void => void (rows[count++] = mixed(hash) & (ROWS - 1))
  const both = (begin: number, a: string, b: string): number => through(through(through(begin, a), '|'), b)
  // the words of a line say much: `Name: …` alone, a greeting, a row of a table
  let lineStart = 0
  let lineHead = '<>'
  for (let i = 0; i < seen.length; i++) {
    const one = seen[i]!
    if (one.shape === 'n') {
      lineStart = i + 1
      lineHead = '<>'
    }
    const [b2, b1, a1, a2] = [seen[i - 2] ?? EDGE, seen[i - 1] ?? EDGE, seen[i + 1] ?? EDGE, seen[i + 2] ?? EDGE]
    const { word, shape } = one
    add(F[''])
    add(through(F.w, word))
    add(through(through(F.W, shape), word))
    add(through(F.s, shape))
    add(through(F.l, one.lists))
    add(through(through(F.L, one.lists), shape))
    if (word.length > 2 && shape !== 'n') {
      add(through(F.e2, word.slice(-2)))
      add(through(F.e3, one.end))
      add(through(F.e4, word.slice(-4)))
      add(through(F.b3, word.slice(0, 3)))
      add(through(through(F.E, shape), word.slice(-5)))
      for (let n = 1; n + 3 < word.length && n < 12; n += 1) add(through(F.m, word.slice(n, n + 3)))
    }
    add(through(F['-1'], b1.word))
    add(through(F['+1'], a1.word))
    add(through(F['-2'], b2.word))
    add(through(F['+2'], a2.word))
    add(both(F['-1w'], b1.word, shape))
    add(both(F['+1w'], shape, a1.word))
    add(both(F['-21'], b2.word, b1.word))
    add(both(F['+12'], a1.word, a2.word))
    add(both(F['-1s'], b1.shape, shape))
    add(both(F['+1s'], shape, a1.shape))
    add(both(both(F['3s'], b1.shape, shape), '', a1.shape))
    add(both(both(both(both(F['5s'], b2.shape, b1.shape), '', shape), '', a1.shape), '', a2.shape))
    add(both(F['-1l'], b1.lists, one.lists))
    add(both(F['+1l'], one.lists, a1.lists))
    add(both(F['-1L'], b1.lists, b1.shape))
    add(both(F['+1L'], a1.lists, a1.shape))
    add(through(F['-1e'], b1.end))
    add(through(F['+1e'], a1.end))
    add(through(through(through(F.p, i === lineStart ? '0' : i === lineStart + 1 ? '1' : '2'), a1.shape === 'n' || i === seen.length - 1 ? 'z' : ''), shape))
    add(both(F.h, lineHead, shape))
    ends[i] = count
    // the word before a colon is what the line is about
    if (a1.word === ':' && shape !== 'n') lineHead = word
  }
  return { rows: rows.subarray(0, count), ends }
}
