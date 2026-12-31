/** What a model may see of a page that is a picture: the words that the rules of the area keep from it are black (FIL-2, BLD-4). */
import { SIGN } from '../content-checks/signs.ts'
import type { Cover } from '@nexgile/text-recognition'
import { type KeptPage, wordsOf } from './words.ts'

/** The longer side in dots. Vendors make a larger one smaller, or count more for it: an A4 page has 135 dots an inch then, and small print can be read. */
export const MOST_SIDE = 1_568

const wordsIn = (text: string): string[] => text.split(/\s+/).filter((word) => word !== '')
const isHidden = (text: string, hidden: ReadonlySet<string>): boolean => wordsIn(text).some((word) => hidden.has(word))

/** The words that stand less often in a text after a check. Which one of two equal words it took, nobody can say, so both are hidden. */
export function takenOut(before: string, after: string): ReadonlySet<string> {
  const left = new Map<string, number>()
  for (const word of wordsIn(before)) left.set(word, (left.get(word) ?? 0) + 1)
  for (const word of wordsIn(after.replaceAll(SIGN, ' '))) left.set(word, (left.get(word) ?? 0) - 1)
  return new Set([...left].filter(([, count]) => count > 0).map(([word]) => word))
}

/** Where these words stand on the page. `unsure`: also the ones of which nobody is sure, because one of them could be a part of what is hidden. */
export const coversOf = (page: Pick<KeptPage, 'lines'>, hidden: ReadonlySet<string>, { unsure }: { unsure: boolean }): Cover[] =>
  wordsOf(page).filter(({ text, isSure }) => text !== '' && ((unsure && !isSure) || isHidden(text, hidden))).map(({ x, y, w, h }) => ({ x, y, w, h }))
