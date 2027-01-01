/**
 * Whether the words from one place on are a town, a country, a region, an organisation or a job that people know: `Frankfurt am Main` as one, `head of buying`
 * as one. The lists hold no word that can be read out of them (`KnownWords`), and a name of the list says nothing yet: `Essen` is a meal too. It is one thing
 * of many that the small model sees.
 */
import { plainOf } from '../meaning/features.ts'
import { beginOf, type KnownWords, mixed, SECOND, through } from '../meaning/known-words.ts'

/** `town` has more than 50,000 people, `place` fewer; `firm` is an organisation that many encyclopedias write about. */
export const PHRASES = ['town', 'place', 'country', 'region', 'firm', 'organisation', 'job'] as const
export type Phrases = Readonly<Record<(typeof PHRASES)[number], KnownWords>>

/** So many words has a name of the lists at most, its signs with it: `St . Pölten`. */
export const WORDS_MOST = 6

/** What a word is of a phrase, two bits for each list: a phrase of its own, the first of several words, or a later one. */
export const [ALONE, FIRST, LATER] = [1, 2, 3]

export interface Marks {
  /** For each word: two bits for each list. */
  of: Uint16Array
  /** For each word: where the longest phrase begins that it belongs to, and where that ends. A word of none is its own. */
  begins: Uint32Array
  ends: Uint32Array
}

/** A word as the lists hold it, small and without accents, and its two hashes (`KnownWords`). */
export interface PlainWord {
  word: string
  one: number
  two: number
  /** No phrase goes over it: the end of a line, a colon. */
  isEnd: boolean
  /** It begins with a letter. */
  isWord: boolean
}

export function marksOf(words: readonly PlainWord[], phrases: Phrases): Marks {
  const n = words.length
  const of = new Uint16Array(n)
  const begins = Uint32Array.from({ length: n }, (_, i) => i)
  const ends = Uint32Array.from({ length: n }, (_, i) => i + 1)
  const lists = PHRASES.map((name) => phrases[name])
  /** Up to where a longer phrase of each list goes already. */
  const taken = new Uint32Array(lists.length)
  const longest = new Uint8Array(lists.length)
  for (let i = 0; i < n; i++) {
    const { isWord, isEnd } = words[i]!
    let { one, two } = words[i]!
    if (!isWord || isEnd) continue
    longest.fill(0)
    for (let length = 1; ; ) {
      const [first, step] = [mixed(one), mixed(two) | 1]
      for (let list = 0; list < lists.length; list++) if (lists[list]!.hasHashed(first, step)) longest[list] = length
      const next = words[i + length]
      if (++length > WORDS_MOST || !next || next.isEnd) break
      one = through(through(one, ' '), next.word)
      two = through(through(two, ' '), next.word)
    }
    for (let list = 0; list < lists.length; list++) {
      const length = longest[list]!
      if (length === 0 || i + length <= taken[list]!) continue
      const from = Math.max(i, taken[list]!)
      taken[list] = i + length
      for (let k = from; k < i + length; k++) {
        of[k]! |= (length === 1 ? ALONE : k === i ? FIRST : LATER) << (2 * list)
        if (length > ends[k]! - begins[k]!) [begins[k], ends[k]] = [i, i + length]
      }
    }
  }
  return { of, begins, ends }
}

/** `text` as a word of its own: for whoever has no features to share the hashes with. */
export function plainWord(text: string): PlainWord {
  const word = plainOf(text)
  return { word, one: beginOf(word), two: through(SECOND, word), isEnd: SIGN_THAT_ENDS.test(word), isWord: /^\p{L}/u.test(text) }
}
const SIGN_THAT_ENDS = /^[\n:;()[\]{}<>"“”„|=!?]$/
