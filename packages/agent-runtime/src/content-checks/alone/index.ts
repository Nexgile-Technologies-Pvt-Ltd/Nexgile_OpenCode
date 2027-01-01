/**
 * The content checks for a text that somebody tries (SAF-2, docs/agents/content-rules.md#try-the-rules), with nothing around them: no database, no
 * engine, no connection. So Studio's server runs them too, with the code of the Runtime, and what a page shows is what a run does.
 *
 * **Nothing of this folder may import the rest of the Runtime** but the content checks, the reader of files, the clock and the contracts: the image of
 * Studio's server has only those (`infra/Dockerfile.api`). `__tests__/imports.test.ts` follows every import and says so.
 */
export { processMeaningFinder, type MeaningFinder, MeaningsAway } from '../meaning/finder.ts'
export type { ContentPolicy } from '../policy.ts'
export { onlyInARuntime } from './only-there.ts'
export { rulesForText, type RulesOfText } from './rules-for-text.ts'
export { ByMeaning, type PassageModel } from '../fit/by-meaning.ts'
export { ownKey, rulesTogether, tokensOfQuestion } from '../judged/rules.ts'
export { digestOfRule, TEXT_OF_THE_WORK, toMeasure, verdictOf } from '../judged/texts.ts'
export type { SaysTopics } from './try-fit.ts'
export { tryText, type TryTextOptions } from './try-text.ts'
