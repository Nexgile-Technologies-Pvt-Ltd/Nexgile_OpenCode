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

type Add = (hash: number) => void
const both = (begin: number, a: string, b: string): number => through(through(through(begin, a), '|'), b)

/**
 * What a word says wherever it stands, by its place: at 0 of itself, at -1 of the word behind it, at +1 of the one before it, and so on. It is the same each time
 * that the word comes, so `KnownSums` adds it up once.
 */
const WORD_ALONE: ReadonlyArray<(add: Add, one: Seen) => void> = [
  (add, { word, shape, lists, end }) => {
    add(F[''])
    add(through(F.w, word))
    add(through(through(F.W, shape), word))
    add(through(F.s, shape))
    add(through(F.l, lists))
    add(through(through(F.L, lists), shape))
    if (word.length > 2 && shape !== 'n') {
      add(through(F.e2, word.slice(-2)))
      add(through(F.e3, end))
      add(through(F.e4, word.slice(-4)))
      add(through(F.b3, word.slice(0, 3)))
      add(through(through(F.E, shape), word.slice(-5)))
      for (let n = 1; n + 3 < word.length && n < 12; n += 1) add(through(F.m, word.slice(n, n + 3)))
    }
  },
  (add, before) => {
    add(through(F['-1'], before.word))
    add(both(F['-1L'], before.lists, before.shape))
    add(through(F['-1e'], before.end))
  },
  (add, after) => {
    add(through(F['+1'], after.word))
    add(both(F['+1L'], after.lists, after.shape))
    add(through(F['+1e'], after.end))
  },
  (add, { word }) => add(through(F['-2'], word)),
  (add, { word }) => add(through(F['+2'], word)),
]
/** How far away the word is that each of `WORD_ALONE` speaks of. */
const FROM = [0, -1, 1, -2, 2] as const

/** What the words around it say together with a word; calls `ended` after each. */
function around(seen: readonly Seen[], add: Add, ended: (i: number) => void): void {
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
    add(through(through(through(F.p, i === lineStart ? '0' : i === lineStart + 1 ? '1' : '2'), a1.shape === 'n' || i === seen.length - 1 ? 'z' : ''), shape))
    add(both(F.h, lineHead, shape))
    ended(i)
    // the word before a colon is what the line is about
    if (a1.word === ':' && shape !== 'n') lineHead = word
  }
}

/**
 * The rows of each word, one word after the other; `ends[i]` is where those of word `i` end. A row is the hash of what the feature says, such as `-21der|frau` for the
 * two words before. That text is never written: it is hashed piece by piece, because this is most of the work for a page. The training reads this; `sumsOf` says the
 * same faster.
 */
export function featuresOf(words: readonly Word[], lists: Lists): { rows: Uint32Array; ends: Uint32Array } {
  const seen = words.map((word) => seenOf(word, lists))
  const rows = new Uint32Array(words.length * MOST)
  let count = 0
  const ends = new Uint32Array(words.length)
  const add = (hash: number): void => void (rows[count++] = mixed(hash) & (ROWS - 1))
  const alone = (i: number): void => WORD_ALONE.forEach((say, at) => say(add, seen[i + FROM[at]!] ?? EDGE))
  if (seen.length > 0) alone(0)
  around(seen, add, (i) => {
    ends[i] = count
    if (i + 1 < seen.length) alone(i + 1)
  })
  return { rows: rows.subarray(0, count), ends }
}

/** After so many different words the sums begin again, so that they do not fill the memory: 8 MB. */
const MOST_WORDS = 65_536

/**
 * What the model of `count` labels says for each word of a text before it looks at the labels beside each other: for each label the sum of the rows of
 * `featuresOf`. A text has most of its words many times, so what a word says by itself is added up once and kept.
 */
export class KnownSums {
  private readonly places = new Map<string, number>()
  private readonly seen: Seen[] = []
  private readonly wide: number
  private sums: Int16Array

  constructor(private readonly rows: Int8Array, private readonly count: number, private readonly lists: Lists) {
    this.wide = count * FROM.length
    this.sums = new Int16Array(1_024 * this.wide)
    this.placeOf('', EDGE)
  }

  /** EDGE has the first place: no word is empty. */
  private placeOf(text: string, one: Seen): number {
    const place = this.seen.length
    this.places.set(text, place)
    this.seen.push(one)
    if ((place + 1) * this.wide > this.sums.length) {
      const more = new Int16Array(this.sums.length * 2)
      more.set(this.sums)
      this.sums = more
    }
    const { rows, sums, count } = this
    WORD_ALONE.forEach((say, k) => {
      const at = place * this.wide + k * count
      say((hash) => {
        const row = (mixed(hash) & (ROWS - 1)) * count
        for (let label = 0; label < count; label++) sums[at + label]! += rows[row + label]!
      }, one)
    })
    return place
  }

  of(words: readonly Word[]): Float64Array {
    if (this.seen.length + words.length > MOST_WORDS) {
      this.places.clear()
      this.seen.length = 0
      this.sums.fill(0)
      this.placeOf('', EDGE)
    }
    const { count, rows, wide } = this
    // two words of edge on each side
    const places = new Int32Array(words.length + 4)
    const seen = words.map((word, i) => {
      const place = this.places.get(word.text) ?? this.placeOf(word.text, seenOf(word, this.lists))
      places[i + 2] = place
      return this.seen[place]!
    })
    const out = new Float64Array(words.length * count)
    const { sums } = this
    for (let i = 0; i < words.length; i++) {
      const at = i * count
      const [own, before, after, before2, after2] = [
        places[i + 2]! * wide, places[i + 1]! * wide + count, places[i + 3]! * wide + 2 * count, places[i]! * wide + 3 * count, places[i + 4]! * wide + 4 * count,
      ]
      for (let label = 0; label < count; label++) out[at + label] = sums[own + label]! + sums[before + label]! + sums[after + label]! + sums[before2 + label]! + sums[after2 + label]!
    }
    let at = 0
    around(seen, (hash) => {
      const row = (mixed(hash) & (ROWS - 1)) * count
      for (let label = 0; label < count; label++) out[at + label]! += rows[row + label]!
    }, (i) => {
      at = (i + 1) * count
    })
    return out
  }
}
