/**
 * What the second small model sees of a word: the word and its ends, what stands around it, the row of words with a capital that it belongs to,
 * which phrases of the lists it is a part of (`phrases.ts`), and what the lists of the first model know of it: `Paris Hilton` has a first name and
 * a family name, and `Paris` is a town as well. The training uses this same file, so a change here needs a new model
 * (`scripts/personal-data/places/train.ts`).
 *
 * This is most of the work for a page, so each different word is turned into a number once, and a feature is a few steps of arithmetic with such numbers.
 */
import type { Features } from '../meaning/chain.ts'
import { type Lists as Names, shapeOf } from '../meaning/features.ts'
import { beginOf, mixed } from '../meaning/known-words.ts'
import type { Word } from '../meaning/words.ts'
import { marksOf, type Phrases, plainWord, type PlainWord } from './phrases.ts'

/** A power of two. Two features in one row are rare and do little harm. */
export const ROWS = 1 << 19

const FEATURES = [
  '', 'w', 'W', 's', 'e2', 'e3', 'e4', 'e6', 'b3', 'm', '-1', '+1', '-2', '+2', '-1w', '+1w', '-21', '+12', '3s', '5s', 'n', 'N', '-1n', '+1n',
  'g', 'gs', 'gn', 'gw', 'g-', 'g+', 'g-w', 'g+w', 'g-2w', 'g+-', 'o', 'on', '1o', '2o', 'p', 'h', 'hg',
  'r', 'r-', 'r+', 'r<', 'r>', 'r<4', 'r>4',
] as const
/** A number for each kind of feature. */
const F = Object.fromEntries(FEATURES.map((name) => [name, mixed(beginOf(name)) | 0])) as Record<(typeof FEATURES)[number], number>
/** At most so many features has a word: 48, and 8 for the letters inside of it. */
const MOST = 60

/** What can stand between two parts of a name: `Museum of Glass`, `Kliniken ohne Zaun`, `Bank für Wein`. */
const BETWEEN = new Set('& + of de del della di do da van von vom der den des dem das for für and und et y the la le am an im in zum zur ohne mit'.split(' '))
export const isBetween = (word: string | undefined): boolean => word !== undefined && BETWEEN.has(word)
/** A longer row of words with a capital is a title or a text in capitals. */
const RUN_MOST = 7

/** One more number of a feature: the order counts. */
const and = (hash: number, value: number): number => {
  hash = Math.imul(hash ^ value, 0x5bd1e995)
  return hash ^ (hash >>> 13)
}
/** Kept small, so that the numbers stay whole ones of 32 bits. */
const hash = (text: string): number => mixed(beginOf(text)) | 0

interface Seen extends PlainWord {
  hash: number
  shape: number
  isLineEnd: boolean
  /** It begins with a capital. */
  isLarge: boolean
  isBetween: boolean
  /** The hash of its last four letters. */
  end: number
  names: number
  /** The rows of the features that the word has wherever it stands. */
  own: number[]
}

const EDGE: Seen = { word: '<>', isEnd: true, isWord: false, one: 0, two: 0, hash: hash('<>'), shape: hash('<>'), isLineEnd: false, isLarge: false, isBetween: false, end: 0, names: 0, own: [] }

const rowOf = (value: number): number => mixed(value) & (ROWS - 1)

function seenOf(text: string, lists: Names): Seen {
  const plain = plainWord(text)
  const { word } = plain
  const [first, step] = [mixed(plain.one), mixed(plain.two) | 1]
  let names = 0
  if (plain.isWord) {
    names = lists.firstOften.hasHashed(first, step) ? 1 : lists.first.hasHashed(first, step) ? 2 : 0
    names += lists.familyOften.hasHashed(first, step) ? 4 : lists.family.hasHashed(first, step) ? 8 : 0
    names += (lists.small.hasHashed(first, step) ? 16 : 0) + (lists.large.hasHashed(first, step) ? 32 : 0)
  }
  const [form, itself] = [shapeOf(text), first | 0]
  const shape = hash(form)
  const own = [and(F.w, itself), and(and(F.W, shape), itself), and(F.s, shape), and(and(F.n, names), shape)]
  if (word.length > 2 && form !== 'n') {
    own.push(and(F.e2, hash(word.slice(-2))), and(F.e3, hash(word.slice(-3))), and(F.e4, hash(word.slice(-4))), and(F.b3, hash(word.slice(0, 3))))
    if (word.length > 6) own.push(and(F.e6, hash(word.slice(-6))))
    for (let n = 1; n + 3 < word.length && n < 9; n++) own.push(and(F.m, hash(word.slice(n, n + 3))))
  }
  return { ...plain, hash: itself, shape, isLineEnd: form === 'n', isLarge: /^\p{Lu}/u.test(text), isBetween: BETWEEN.has(text), end: hash(word.slice(-4)), names, own: own.map(rowOf) }
}

/**
 * Where the row of words with a capital begins and ends that a word belongs to: `Coast Road Baptist Church`, `Theatergruppe Rampenlicht`. No list knows such a
 * name, and what stands around the whole of it says what it is. A word of a sentence that is large because it is the first one belongs to none.
 */
function runsOf(seen: readonly Seen[]): { begins: Uint32Array; ends: Uint32Array } {
  const n = seen.length
  const begins = Uint32Array.from({ length: n }, (_, i) => i)
  const ends = Uint32Array.from({ length: n }, (_, i) => i + 1)
  const isLarge = (i: number): boolean => i < n && seen[i]!.isLarge
  for (let i = 0; i < n; i++) {
    if (!isLarge(i) || ((seen[i]!.names & 16) !== 0 && (i === 0 || !seen[i - 1]!.isWord))) continue
    let end = i + 1
    for (;;) {
      if (isLarge(end)) end++
      else if (seen[end]?.isBetween && isLarge(end + 1)) end += 2
      else if (seen[end]?.isBetween && seen[end + 1]?.isBetween && isLarge(end + 2)) end += 3
      else break
    }
    if (end - i > 1 && end - i <= RUN_MOST) for (let k = i; k < end; k++) [begins[k], ends[k]] = [i, end]
    i = end - 1
  }
  return { begins, ends }
}

/** The rows of each word, one word after the other; `ends[i]` is where those of word `i` end. */
export function featuresOf(words: readonly Word[], phrases: Phrases, lists: Names): Features {
  const known = new Map<string, Seen>()
  const seen = words.map(({ text }) => {
    let one = known.get(text)
    if (!one) known.set(text, (one = seenOf(text, lists)))
    return one
  })
  const marks = marksOf(seen, phrases)
  const runs = runsOf(seen)
  const rows = new Uint32Array(words.length * MOST)
  let count = 0
  const ends = new Uint32Array(words.length)
  const add = (value: number): void => void (rows[count++] = rowOf(value))
  const mark = (i: number): number => marks.of[i] ?? 0xffff
  let lineStart = 0
  let lineHead = EDGE.hash
  for (let i = 0; i < seen.length; i++) {
    const one = seen[i]!
    const { hash: word, shape, names } = one
    if (one.isLineEnd) {
      lineStart = i + 1
      lineHead = EDGE.hash
    }
    const [b2, b1, a1, a2] = [seen[i - 2] ?? EDGE, seen[i - 1] ?? EDGE, seen[i + 1] ?? EDGE, seen[i + 2] ?? EDGE]
    for (const row of one.own) rows[count++] = row
    add(F[''])
    add(and(F['-1'], b1.hash))
    add(and(F['+1'], a1.hash))
    add(and(F['-2'], b2.hash))
    add(and(F['+2'], a2.hash))
    add(and(and(F['-1w'], b1.hash), shape))
    add(and(and(F['+1w'], a1.hash), shape))
    add(and(and(F['-21'], b2.hash), b1.hash))
    add(and(and(F['+12'], a1.hash), a2.hash))
    add(and(and(and(F['3s'], b1.shape), shape), a1.shape))
    add(and(and(and(and(and(F['5s'], b2.shape), b1.shape), shape), a1.shape), a2.shape))
    add(and(and(and(F.N, b1.names), names), a1.names))
    add(and(and(F['-1n'], b1.names), names))
    add(and(and(F['+1n'], names), a1.names))
    const own = mark(i)
    const [begin, end] = [marks.begins[i]!, marks.ends[i]!]
    add(and(F.g, own))
    add(and(and(F.gs, own), shape))
    add(and(and(and(F.gn, own), names), shape))
    if (own !== 0) add(and(and(F.gw, own), word))
    add(and(and(F['g-'], mark(i - 1)), own))
    add(and(and(F['g+'], own), mark(i + 1)))
    add(and(and(F['g-w'], own), b1.hash))
    add(and(and(F['g+w'], own), a1.hash))
    add(and(and(and(F['g-2w'], own), b2.hash), b1.hash))
    add(and(and(and(F['g+-'], mark(i - 1)), own), mark(i + 1)))
    // the words around the whole phrase, for each of its words
    if (end - begin > 1) {
      const [before, behind] = [(seen[begin - 1] ?? EDGE).hash, (seen[end] ?? EDGE).hash]
      add(and(and(F['1o'], own), before))
      add(and(and(F['2o'], own), behind))
      add(and(and(and(F.o, own), before), behind))
    } else add(and(and(F.on, b1.hash), a1.hash))
    const [from, to] = [runs.begins[i]!, runs.ends[i]!]
    if (to - from > 1) {
      const long = Math.min(to - from, 4)
      const [head, last] = [seen[from]!, seen[to - 1]!]
      const at = i === from ? 0 : i === to - 1 ? 1 : 2
      add(and(and(F.r, long), at))
      add(and(and(and(F['r-'], (seen[from - 1] ?? EDGE).hash), at), one.isBetween ? 1 : 0))
      add(and(and(and(F['r+'], (seen[to] ?? EDGE).hash), at), one.isBetween ? 1 : 0))
      add(and(and(F['r<'], head.hash), at))
      add(and(and(F['r>'], last.hash), at))
      add(and(and(F['r<4'], head.end), at))
      add(and(and(F['r>4'], last.end), at))
    }
    add(and(and(F.p, (i === lineStart ? 0 : i === lineStart + 1 ? 1 : 2) + (a1.isLineEnd || i === seen.length - 1 ? 4 : 0)), shape))
    add(and(and(F.h, lineHead), shape))
    add(and(and(F.hg, own), lineHead))
    ends[i] = count
    // the word before a colon is what the line is about
    if (a1.word === ':' && !one.isLineEnd) lineHead = word
  }
  return { rows: rows.subarray(0, count), ends }
}
