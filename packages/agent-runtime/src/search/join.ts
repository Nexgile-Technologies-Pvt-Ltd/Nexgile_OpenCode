/**
 * One list out of two: what was found by the words of a question, and what was found by its meaning. The two count in ways that cannot be
 * compared, so only the places in the lists do: a part that is high in one of them is high, and one that is in both comes before one that is in
 * one of them (reciprocal rank).
 */

/** How little the first places of a list outweigh the next ones. */
export const RANK_CONSTANT = 60

/** What a place in the list counts for a hit that has little of the question: less than any place that says something. */
const FAINT = 1e-3

export type FoundBy = 'words' | 'meaning' | 'both'

export interface Joined<T> {
  hit: T
  by: FoundBy
  /** Its place in each of the lists, from 1. Null: it is not in there. */
  inWords: number | null
  inMeaning: number | null
  score: number
}

export interface Lists<T> {
  /** Each with the best one first, and each hit once. */
  words: readonly T[]
  meaning: readonly T[]
  /** Two hits with the same key are the same part. */
  keyOf(hit: T): string
  /** Those that come before all others, whatever their places say. */
  isFirst?(hit: T): boolean
  /** Of a hit in the words' list: it has so little of the question that it comes behind whatever the meaning has found. Nobody asks it when nothing was found by meaning. */
  isFaint?(hit: T): boolean
  /** What a list counts, between 0 and 1. Both the same: each counts as much as the other one. */
  weights?: { words: number; meaning: number }
}

/** With the same score, the one that the words found better comes first, and then the order of the lists decides: the same two lists always give the same one. */
export function joinByRank<T>({ words, meaning, keyOf, isFirst = () => false, isFaint = () => false, weights = { words: 1, meaning: 1 } }: Lists<T>): Joined<T>[] {
  const joined = new Map<string, Joined<T>>()
  let faint = 0
  words.forEach((hit, i) => {
    const key = keyOf(hit)
    if (joined.has(key)) return
    // those that say something move up, so that the first of them counts as a first one
    const score = meaning.length > 0 && isFaint(hit) ? FAINT / (RANK_CONSTANT + ++faint) : weights.words / (RANK_CONSTANT + i + 1 - faint)
    joined.set(key, { hit, by: 'words', inWords: i + 1, inMeaning: null, score })
  })
  meaning.forEach((hit, i) => {
    const key = keyOf(hit)
    const score = weights.meaning / (RANK_CONSTANT + i + 1)
    const known = joined.get(key)
    if (!known) joined.set(key, { hit, by: 'meaning', inWords: null, inMeaning: i + 1, score })
    else if (known.inMeaning === null) joined.set(key, { ...known, by: 'both', inMeaning: i + 1, score: known.score + score })
  })
  const last = Number.MAX_SAFE_INTEGER
  return [...joined.values()]
    .map((one) => ({ one, first: isFirst(one.hit) ? 0 : 1 }))
    .sort((a, b) => a.first - b.first || b.one.score - a.one.score || (a.one.inWords ?? last) - (b.one.inWords ?? last) || (a.one.inMeaning ?? last) - (b.one.inMeaning ?? last))
    .map(({ one }) => one)
}
