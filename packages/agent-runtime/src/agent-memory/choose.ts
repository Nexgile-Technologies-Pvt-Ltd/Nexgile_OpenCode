/** Which entries of a memory a question is about, and in which order an agent gets them. Pure. */
import { Finder, searchWords, tellingWords, wordsOf } from '@nexgile/agent-spec/documents'
import { codesOf, type FoundBy, hasCode, joinByRank } from '../search/index.ts'
import { inOrder, type Score, type Weight } from './weight.ts'

export interface Chosen<T> {
  entry: T
  /** Null: nothing in it says that the question is about it. */
  by: FoundBy | null
  /** Why it stands where it stands. Null: the area does not weigh its entries. */
  score: Score | null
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
 *
 * `weightOf`: how much an entry counts today. Then what has faded comes behind what is fresh and fits as well, and with equal weights nothing changes.
 */
export function chosenEntries<T extends { number: number; text: string; at: Date }>(entries: readonly T[], words: string | null, most: number, meanings: Meanings | null = null, weightOf: ((entry: T) => Weight) | null = null): Chosen<T>[] {
  const ranked = rankedEntries(entries, words, most, meanings)
  if (weightOf === null) return ranked.slice(0, most).map(({ entry, by }) => ({ entry, by, score: null }))
  return inOrder(ranked.map((one) => ({ ...one, weight: weightOf(one.entry) }))).slice(0, most).map(({ entry, by, score }) => ({ entry, by, score }))
}

/** `fits`: how well an entry fits the question, from 0 to 1. Null: the words make no difference. */
interface Ranked<T> {
  entry: T
  by: FoundBy | null
  fits: number | null
}

function rankedEntries<T extends { number: number; text: string; at: Date }>(entries: readonly T[], words: string | null, most: number, meanings: Meanings | null): Ranked<T>[] {
  const newest = [...entries].sort((one, other) => other.at.getTime() - one.at.getTime())
  const asked = words === null ? [] : tellingWords(searchWords(words))
  const finder = new Finder(asked)
  const has = new Map(newest.map((entry) => [entry.number, asked.length === 0 ? 0 : finder.countIn(wordsOf(entry.text)).size]))
  const shareOf = ({ number }: T): number => (asked.length === 0 ? 0 : has.get(number)! / asked.length)
  const byOf = (entry: T): FoundBy | null => (has.get(entry.number)! > 0 ? 'words' : null)
  // the sort keeps the newest first among those that fit as well
  const byWords = newest.filter(({ number }) => has.get(number)! > 0).sort((one, other) => has.get(other.number)! - has.get(one.number)!)
  if (meanings === null) {
    if (asked.length === 0 || entries.length <= most) return newest.map((entry) => ({ entry, by: byOf(entry), fits: null }))
    return [...byWords, ...newest.filter(({ number }) => has.get(number) === 0)].map((entry) => ({ entry, by: byOf(entry), fits: shareOf(entry) }))
  }
  const { likeness, least } = meanings
  const byMeaning = newest.filter(({ number }) => (likeness.get(number) ?? -1) >= least).sort((one, other) => likeness.get(other.number)! - likeness.get(one.number)!)
  const codes = codesOf(words ?? '')
  const joined = joinByRank({
    words: byWords, meaning: byMeaning, keyOf: ({ number }) => String(number),
    isFaint: (entry) => shareOf(entry) < ENOUGH_WORDS, isFirst: ({ text }) => hasCode(text, codes),
  }).map(({ hit, by }): Ranked<T> => ({ entry: hit, by, fits: Math.max(by === 'meaning' ? 0 : shareOf(hit), likeness.get(hit.number) ?? 0) }))
  const found = new Set(joined.map(({ entry }) => entry.number))
  const others = newest.filter(({ number }) => !found.has(number)).sort((one, other) => (likeness.get(other.number) ?? 1) - (likeness.get(one.number) ?? 1))
  return [...joined, ...others.map((entry) => ({ entry, by: byOf(entry), fits: likeness.get(entry.number) ?? 0 }))]
}
