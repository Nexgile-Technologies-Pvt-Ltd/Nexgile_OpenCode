/**
 * CWK-7: **Recommended**, **Strong** and **Quick** in words, without React. A person says how hard the work is and never which model does
 * it: the name of a model stands only in a tooltip, and in the settings, where an admin says once what stands behind each word
 * (`settings/ModelWordsPanel`). `model-words.test.ts` checks it.
 */
import { MODEL_WORDS, type CloudRunOptions, type ModelKind, type ModelWord, type ProjectModelWords } from '@nexgile/platform-client'

type T = (key: string, values?: Record<string, unknown>) => string

export const MODEL_WORD_NAMES: Readonly<Record<ModelWord, string>> = {
  recommended: 'specs.modelWord.recommended',
  strong: 'specs.modelWord.strong',
  quick: 'specs.modelWord.quick',
}

/** The word of what stands behind it: the one in the middle is what the settings name for Recommended. */
export const MODEL_KIND_NAMES: Readonly<Record<ModelKind, string>> = { strong: MODEL_WORD_NAMES.strong, middle: MODEL_WORD_NAMES.recommended, quick: MODEL_WORD_NAMES.quick }

/** There is something to choose. While it is not known, and where all words mean the same model, no choice is shown. */
export const mayChooseModel = (words: ProjectModelWords | null): words is ProjectModelWords => words?.canChoose === true

/** No budget stops a run by this word: nobody entered a price for its model. `null`: each piece of work has its own word, so it is said when all of them are like that. */
export const isWithoutPrice = ({ withoutPrice = [] }: Pick<CloudRunOptions, 'withoutPrice'>, word: ModelWord | null): boolean =>
  word === null ? withoutPrice.length === MODEL_WORDS.length : withoutPrice.includes(word)

/** What a word does, in one sentence. */
export function modelWordHint(word: ModelWord, words: Pick<ProjectModelWords, 'isSet'> | null): string {
  if (word === 'recommended') return words?.isSet ? 'specs.modelWord.recommendedHint' : 'specs.modelWord.recommendedHintOpen'
  return word === 'strong' ? 'specs.modelWord.strongHint' : 'specs.modelWord.quickHint'
}

/** The tooltip of a word: which model it is now, and which one it stands in for. Empty while nothing stands behind it. */
export function modelWordTip(word: ModelWord, words: ProjectModelWords | null, t: T): string {
  const now = words?.words
  if (!now) return ''
  const nameOf = (of: ModelWord) => (now[of].insteadOf ? t('specs.modelWord.tipInstead', { model: now[of].model, insteadOf: now[of].insteadOf }) : now[of].model)
  if (word !== 'recommended') return nameOf(word)
  // Recommended decides by the work, and leaves everything as it was until an admin said what stands behind the words
  return words.isSet ? t('specs.modelWord.tipRecommended', { strong: nameOf('strong'), middle: nameOf('recommended'), quick: nameOf('quick') }) : ''
}
