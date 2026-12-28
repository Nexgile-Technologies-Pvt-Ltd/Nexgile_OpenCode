/** A word of Specs that is explained in a dialog (HLP-3): the (i) beside the dialog's heading, and the card. The pages have theirs from `ProjectFrame`. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useKnownSession } from '../../shell/session'
import { WordTip, WordTipButton } from '../components/WordTip'
import { setWordTipChoice, useWordTip, wordTipChoice } from '../components/word-tips'
import { useNewScreens } from '../hooks/useNewScreens'
import { wordWords, type WordId } from './words'

export interface WordHelp {
  button: ReactNode
  card: ReactNode
  /** The card opened by itself once: from now on the (i) opens it. */
  seen(): void
}

/** `byItself`: the card is open until the person closes it, or was here once. On the screens of before there is neither. */
export function useWordHelp(word: WordId, byItself: boolean): WordHelp {
  const { t } = useTranslation()
  const userId = useKnownSession().session?.user.id ?? ''
  const isOn = useNewScreens()
  const tip = useWordTip(isOn ? word : '', isOn && byItself)
  if (!isOn) return { button: null, card: null, seen: () => {} }
  const words = wordWords(word, t)
  return {
    button: <WordTipButton tip={tip} question={words.question} />,
    card: <WordTip tip={tip} words={words} />,
    seen: () => {
      if (wordTipChoice(userId, word) === null) setWordTipChoice(userId, word, 'closed')
    },
  }
}
