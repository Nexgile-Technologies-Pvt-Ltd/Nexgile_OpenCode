import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWordTip } from '../components/word-tips'
import type { PlaceWord } from './place-word'
import { wordWords, type WordId } from './words'

/** The word of a page, for `PlaceWordContext`; null for a page without one. `isOnePage`: a feature has one page here (DPH-7). */
export function usePlaceWord(word: WordId | undefined, isOnePage = false): PlaceWord | null {
  const { t } = useTranslation()
  const [empty, onEmpty] = useState<false | { mayMake: boolean }>(false)
  const tip = useWordTip(word ?? '', empty !== false && empty.mayMake)
  const { isOpen, cardId, button, open, close } = tip
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `tip` is a new object at each drawing; these are its parts
  return useMemo(() => (word ? { tip, words: wordWords(word, t, isOnePage), isEmpty: empty !== false, onEmpty } : null), [word, t, isOnePage, empty, isOpen, cardId, button, open, close])
}
