/** The words of a page as they are kept: with their places, how sure each of them is, and what a person has corrected. */
import type { PageRead, PlacedWord } from '@nexgile/text-recognition'

export interface KeptWord extends PlacedWord {
  /** A person has looked at the picture and says that this is the word. It is sure from then on. */
  corrected?: { was: string; by: string; at: string }
}
/** A page whose words stand in lines, cells and their order. */
export interface KeptPage extends Omit<PageRead, 'lines' | 'isBlank'> {
  lines: KeptWord[][][]
}

/** The words in the order in which a person reads them. Their places in this list are their numbers. */
export const wordsOf = ({ lines }: Pick<KeptPage, 'lines'>): KeptWord[] => lines.flat(2)

/** Less than this, of the words together, and nobody can rely on any of them. */
const LEAST_CERTAINTY = 60
/** The part of the words that has to be sure. Of handwriting, both readings see the same word now and then. */
const LEAST_SURE = 0.6

/** Handwriting, a photo that is too dark or not sharp, or one of something else than a text: what was read there is worth nothing, and nobody gets it as a text. */
export const isUnclear = ({ words, unsure, certainty }: { words: number; unsure: number; certainty: number }): boolean => words === 0 || certainty < LEAST_CERTAINTY || (words - unsure) / words < LEAST_SURE
