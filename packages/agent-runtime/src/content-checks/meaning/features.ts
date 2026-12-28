/**
 * What the small model sees of a word: the word and its ends, its letters, what stands around it, and whether it is in a list of names or of
 * other words. Each of these is a number between 0 and `ROWS`, the row of the model that belongs to it. The training uses this same file, so
 * a change here needs a new model (`scripts/personal-data/meaning/train.ts`).
 */
import { hashOf, type KnownWords } from './known-words.ts'
import type { Word } from './words.ts'

/** A power of two. Two features in one row are rare and do little harm. */
export const ROWS = 1 << 19

export const LISTS = ['firstOften', 'first', 'familyOften', 'family', 'small', 'large'] as const
export type Lists = Readonly<Record<(typeof LISTS)[number], KnownWords>>

const NO_ACCENT = /\p{M}/gu
export const plainOf = (word: string): string => word.normalize('NFD').replace(NO_ACCENT, '').replaceAll('ß', 'ss').toLowerCase()

/** `Müller` is `Xx`, `IBM` is `XX`, `4711` is `99`, `de` is `xx`. */
function shapeOf(text: string): string {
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

/** The rows of each word, one word after the other; `ends[i]` is where those of word `i` end. */
export function featuresOf(words: readonly Word[], lists: Lists): { rows: Uint32Array; ends: Uint32Array } {
  const seen = words.map((word) => seenOf(word, lists))
  const rows: number[] = []
  const ends = new Uint32Array(words.length)
  const at = (index: number): Seen => seen[index] ?? EDGE
  // the words of a line say much: `Name: …` alone, a greeting, a row of a table
  let lineStart = 0
  let lineHead = '<>'
  for (let i = 0; i < seen.length; i++) {
    const one = seen[i]!
    if (one.shape === 'n') {
      lineStart = i + 1
      lineHead = '<>'
    }
    const [b2, b1, a1, a2] = [at(i - 2), at(i - 1), at(i + 1), at(i + 2)]
    const { word, shape } = one
    const add = (name: string) => rows.push(hashOf(name) & (ROWS - 1))
    add('')
    add(`w${word}`)
    add(`W${shape}${word}`)
    add(`s${shape}`)
    add(`l${one.lists}`)
    add(`L${one.lists}${shape}`)
    if (word.length > 2 && shape !== 'n') {
      add(`e2${word.slice(-2)}`)
      add(`e3${one.end}`)
      add(`e4${word.slice(-4)}`)
      add(`b3${word.slice(0, 3)}`)
      add(`E${shape}${word.slice(-5)}`)
      for (let n = 1; n + 3 < word.length && n < 12; n += 1) add(`m${word.slice(n, n + 3)}`)
    }
    add(`-1${b1.word}`)
    add(`+1${a1.word}`)
    add(`-2${b2.word}`)
    add(`+2${a2.word}`)
    add(`-1w${b1.word}|${shape}`)
    add(`+1w${shape}|${a1.word}`)
    add(`-21${b2.word}|${b1.word}`)
    add(`+12${a1.word}|${a2.word}`)
    add(`-1s${b1.shape}|${shape}`)
    add(`+1s${shape}|${a1.shape}`)
    add(`3s${b1.shape}|${shape}|${a1.shape}`)
    add(`5s${b2.shape}|${b1.shape}|${shape}|${a1.shape}|${a2.shape}`)
    add(`-1l${b1.lists}|${one.lists}`)
    add(`+1l${one.lists}|${a1.lists}`)
    add(`-1L${b1.lists}|${b1.shape}`)
    add(`+1L${a1.lists}|${a1.shape}`)
    add(`-1e${b1.end}`)
    add(`+1e${a1.end}`)
    add(`p${i === lineStart ? 0 : i === lineStart + 1 ? 1 : 2}${a1.shape === 'n' || i === seen.length - 1 ? 'z' : ''}${shape}`)
    add(`h${lineHead}|${shape}`)
    ends[i] = rows.length
    // the word before a colon is what the line is about
    if (a1.word === ':' && shape !== 'n') lineHead = word
  }
  return { rows: Uint32Array.from(rows), ends }
}
