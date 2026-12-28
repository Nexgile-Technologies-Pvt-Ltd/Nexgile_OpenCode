/** The words of a page as they are kept: with their places, how sure each of them is, and what a person has corrected. */
import type { PageRead, PlacedWord } from '@nexgile/text-recognition'

export interface KeptWord extends PlacedWord {
  /** A person has looked at the picture and says that this is the word, or that there is none (its text is empty). It is sure from then on. */
  corrected?: {
    /** What the program has read there. */
    was: string
    by: string
    at: string
  }
}
/** A page whose words stand in lines, cells and their order. */
export interface KeptPage extends Omit<PageRead, 'lines' | 'isBlank'> {
  lines: KeptWord[][][]
}

/** The words in the order in which a person reads them. Their places in this list are their numbers. */
export const wordsOf = ({ lines }: Pick<KeptPage, 'lines'>): KeptWord[] => lines.flat(2)

/** Without the places at which a person has found no word. */
export const countOf = (page: Pick<KeptPage, 'lines'>): { words: number; unsure: number } => {
  const words = wordsOf(page).filter(({ text }) => text !== '')
  return { words: words.length, unsure: words.filter(({ isSure }) => !isSure).length }
}

/** How certain the words are on the whole, a long one more than a short one, as the recognition says it. */
export function certaintyOf(page: Pick<KeptPage, 'lines'>): number {
  const words = wordsOf(page)
  const letters = words.reduce((sum, { text }) => sum + text.length, 0)
  return letters === 0 ? 0 : words.reduce((sum, { text, certainty }) => sum + text.length * certainty, 0) / letters
}

/** The page with this text at the place `number`, the first one is 1, because a person says so. */
export function withWord(page: KeptPage, number: number, { text, by, at }: { text: string; by: string; at: string }): KeptPage {
  let left = number
  const lines = page.lines.map((cells) => cells.map((cell) => cell.map((word) => (--left === 0 ? { ...word, text, certainty: 100, isSure: true, corrected: { was: word.corrected?.was ?? word.text, by, at } } : word))))
  return { ...page, lines }
}

/** Less than this, of the words together, and nobody can rely on any of them. */
const LEAST_CERTAINTY = 60
/** The part of the words that has to be sure. Of handwriting, both readings see the same word now and then. */
const LEAST_SURE = 0.6

/** Handwriting, a photo that is too dark or not sharp, or one of something else than a text: what was read there is worth nothing, and nobody gets it as a text. */
export const isUnclear = ({ words, unsure, certainty }: { words: number; unsure: number; certainty: number }): boolean => words === 0 || certainty < LEAST_CERTAINTY || (words - unsure) / words < LEAST_SURE
