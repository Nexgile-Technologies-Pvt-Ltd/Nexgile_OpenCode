/** Which entries of a memory a question is about. Pure. */
import { Finder, searchWords, tellingWords, wordsOf } from '@nexgile/agent-spec/documents'
import { codesOf, type FoundBy, hasCode, joinByRank } from '../search/index.ts'

export interface Chosen<T> {
  entry: T
  /** Null: nothing in it says that the question is about it. */
  by: FoundBy | null
}

/** By the number of the entry. `least`: one that is less like the question says something else. */
export interface Meanings {
  likeness: ReadonlyMap<number, number>
  least: number
}

/** An entry with fewer of the telling words of the question comes behind what the meaning has found: "customer" alone stands in half of them. */
export const ENOUGH_WORDS = 0.5

/**
 * Those that fit the question the best, then the others: an agent that asks for "address" hears of "street" too. Of the others, those that nobody
 * has read yet come first, because they are new, and then the ones that are the most like the question: with 200 entries, one that a model takes
 * for something else is still among those that the agent gets. Without `meanings`, only the words are compared, the others are the newest ones,
 * and as long as all have room, the newest one is the first.
 */
export function chosenEntries<T extends { number: number; text: string; at: Date }>(entries: readonly T[], words: string | null, most: number, meanings: Meanings | null = null): Chosen<T>[] {
  const newest = [...entries].sort((one, other) => other.at.getTime() - one.at.getTime())
  const asked = words === null ? [] : tellingWords(searchWords(words))
  const finder = new Finder(asked)
  const fits = new Map(newest.map((entry) => [entry.number, asked.length === 0 ? 0 : finder.countIn(wordsOf(entry.text)).size]))
  const alone = (entry: T): Chosen<T> => ({ entry, by: fits.get(entry.number)! > 0 ? 'words' : null })
  // the sort keeps the newest first among those that fit as well
  const byWords = newest.filter(({ number }) => fits.get(number)! > 0).sort((one, other) => fits.get(other.number)! - fits.get(one.number)!)
  if (meanings === null) {
    if (asked.length === 0 || entries.length <= most) return newest.slice(0, most).map(alone)
    return [...byWords, ...newest.filter(({ number }) => fits.get(number) === 0)].slice(0, most).map(alone)
  }
  const { likeness, least } = meanings
  const byMeaning = newest.filter(({ number }) => (likeness.get(number) ?? -1) >= least).sort((one, other) => likeness.get(other.number)! - likeness.get(one.number)!)
  const codes = codesOf(words ?? '')
  const joined = joinByRank({
    words: byWords, meaning: byMeaning, keyOf: ({ number }) => String(number),
    isFaint: ({ number }) => fits.get(number)! / asked.length < ENOUGH_WORDS, isFirst: ({ text }) => hasCode(text, codes),
  }).map(({ hit, by }): Chosen<T> => ({ entry: hit, by }))
  const found = new Set(joined.map(({ entry }) => entry.number))
  const others = newest.filter(({ number }) => !found.has(number)).sort((one, other) => (likeness.get(other.number) ?? 1) - (likeness.get(one.number) ?? 1))
  return [...joined, ...others.map(alone)].slice(0, most)
}
