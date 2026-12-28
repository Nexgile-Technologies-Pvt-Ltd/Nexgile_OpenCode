/**
 * The word that a page of a project is about (HLP-3), for the three pieces that share its tip: the (i) beside the name of the page
 * (`PageBar`), the card (`PlaceTip`) and an empty page (`PlaceEmpty`), which shows the card beside its ways on.
 *
 * The card opens by itself only on an empty page, and only for somebody who may make the first one: there is where the question
 * "what is that, and when do I make one?" comes up. Everywhere else it takes no room until somebody presses the (i).
 */
import { createContext } from 'react'
import type { WordTipWords } from '../components/WordTip'
import type { WordTipState } from '../components/word-tips'

export interface PlaceWord {
  tip: WordTipState
  words: WordTipWords
  /** Nothing is in the place: `PlaceEmpty` shows the card. */
  isEmpty: boolean
  /** An empty page tells while it is there, and whether this person may make the first one. */
  onEmpty(isEmpty: false | { mayMake: boolean }): void
}

export const PlaceWordContext = createContext<PlaceWord | null>(null)
