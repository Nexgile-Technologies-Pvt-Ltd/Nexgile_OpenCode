/**
 * CWK-7: **Recommended**, **Strong** and **Quick** in words, without React. A person says how hard the work is and never which model does
 * it: the name of a model stands only in a tooltip, and in the settings, where an admin says once what stands behind each word
 * (`settings/ModelWordsPanel`). TIM-2: with `specs.full_depth` there is no such tooltip either: the names stand under Details of the picker
 * (`ModelWordPicker`), beside what each word is good for and about what it costs. `model-words.test.ts` checks it.
 */
import { MODEL_WORDS, pricedWork, type CloudRunOptions, type ModelKind, type ModelWord, type ModelWordsFor, type ModelWork, type ProjectModelWords } from '@nexgile/platform-client'
import { formatDollars } from '../../format'

type T = (key: string, values?: Record<string, unknown>) => string

export const MODEL_WORD_NAMES: Readonly<Record<ModelWord, string>> = {
  recommended: 'specs.modelWord.recommended',
  strong: 'specs.modelWord.strong',
  quick: 'specs.modelWord.quick',
}

/** The word of what stands behind it: the one in the middle is what the settings name for Recommended. */
export const MODEL_KIND_NAMES: Readonly<Record<ModelKind, string>> = { strong: MODEL_WORD_NAMES.strong, middle: MODEL_WORD_NAMES.recommended, quick: MODEL_WORD_NAMES.quick }

/** There is something to choose. While it is not known, and where all words mean the same model, no choice is shown. */
export const mayChooseModel = <W extends ProjectModelWords>(words: W | null): words is W => words?.canChoose === true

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

// ---- the picker (TIM-2) ----

const USES: Readonly<Record<ModelWordsFor, Readonly<Record<ModelWord, string>>>> = {
  agent: { recommended: 'specs.modelWord.use.recommended', strong: 'specs.modelWord.use.strong', quick: 'specs.modelWord.use.quick' },
  run: { recommended: 'specs.modelWord.use.recommendedRun', strong: 'specs.modelWord.use.strongRun', quick: 'specs.modelWord.use.quickRun' },
}
/** What a word is good for, beside it in the list. Until an admin said what stands behind the words, a run by Recommended is as every run was. */
export const modelWordUse = (word: ModelWord, of: ModelWordsFor, isSet: boolean): string => (word === 'recommended' && !isSet ? 'specs.modelWord.use.recommendedOpen' : USES[of][word])

/** About what a piece of work costs by each word. Undefined: it is not known here (who may not see costs, or it is still read). */
export type PriceByWord = Readonly<Record<ModelWord, number | null>>
export const pricesOfWork = (words: Pick<ProjectModelWords, 'prices'> | null, work: ModelWork): PriceByWord | undefined => words?.prices?.[pricedWork(work)]

/** "about $0.60". Nothing costs 0: without a price it says so. */
export function aboutWords(usd: number | null, t: T): string {
  if (usd === null || !(usd > 0)) return t('specs.modelWord.noPrice')
  if (usd < 0.005) return t('specs.modelWord.lessThan', { cost: formatDollars(0.01) })
  // as nobody can know it better: whole dollars from ten on
  return t('specs.modelWord.about', { cost: usd >= 10 ? formatDollars(Math.round(usd), { short: true }) : formatDollars(Math.max(0.01, usd)) })
}

export interface WordNames {
  word: ModelWord
  /** A sentence with the names. */
  names: string
}
/** What stands behind each word, under Details. */
export function namesBehind({ words: now, isSet }: Pick<ProjectModelWords, 'words' | 'isSet'>, of: ModelWordsFor, t: T): WordNames[] {
  if (!now) return []
  const nameOf = (word: ModelWord) => (now[word].insteadOf ? t('specs.modelWord.tipInstead', { model: now[word].model, insteadOf: now[word].insteadOf }) : now[word].model)
  const [strong, middle, quick] = [nameOf('strong'), nameOf('recommended'), nameOf('quick')]
  const recommended = isSet ? t(of === 'run' ? 'specs.modelWord.namesRun' : 'specs.modelWord.namesAgent', { strong, middle, quick }) : t('specs.modelWord.namesOpen')
  return [{ word: 'recommended', names: recommended }, { word: 'strong', names: strong }, { word: 'quick', names: quick }]
}
