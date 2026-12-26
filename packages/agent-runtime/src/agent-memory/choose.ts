/** Which entries of a memory a question is about. Pure. */
import { Finder, searchWords, tellingWords, wordsOf } from '@nexgile/agent-spec/documents'

/** The newest ones, or those with the most of the words. When none has a word, the newest ones too: "address" does not find "street". */
export function chosenEntries<T extends { text: string; at: Date }>(entries: readonly T[], words: string | null, most: number): T[] {
  const newest = [...entries].sort((one, other) => other.at.getTime() - one.at.getTime())
  const asked = words === null ? [] : tellingWords(searchWords(words))
  if (asked.length === 0 || entries.length <= most) return newest.slice(0, most)
  const finder = new Finder(asked)
  const fits = new Map(newest.map((entry) => [entry, finder.countIn(wordsOf(entry.text)).size]))
  // the sort keeps the newest first among those that fit as well
  return newest.sort((one, other) => fits.get(other)! - fits.get(one)!).slice(0, most)
}
