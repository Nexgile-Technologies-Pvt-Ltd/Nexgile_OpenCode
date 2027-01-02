/** What stands behind a sentence that has no source, and behind one that says that something was done, when nothing shows it. */
import type { TextKey } from '../i18n/index.ts'

interface Sentence {
  is: 'held' | 'none' | 'nothing' | 'unknown'
  /** It says that something was done, or that somebody is going to do it. */
  deed?: 'did' | 'will' | null | undefined
}

export const noSourceKey = ({ is, deed }: Sentence): TextKey => (is === 'unknown' ? 'sentences.unknown' : deed === 'did' ? 'sentences.notDone' : deed === 'will' ? 'sentences.nobodyWill' : 'sentences.none')

export const wordsBehind = ({ deed }: Sentence): TextKey => (deed === 'did' ? 'sentences.wordsDid' : deed === 'will' ? 'sentences.wordsWill' : 'sentences.words')
