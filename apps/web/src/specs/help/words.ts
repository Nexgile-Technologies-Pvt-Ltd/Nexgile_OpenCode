/**
 * The ten words of Specs that a new person cannot know (HLP-3), each with what it is, when to make a new one, when to use another
 * instead, what not to do, and a good example, which stands in the guide **Good examples** (`docs/specs/good-examples.md`).
 *
 * A tip has 60 words at most, and `help/__tests__/words.test.ts` counts them. `docs/specs/getting-started.md` has the same words
 * with the same meaning ("The ten words").
 *
 * DPH-7: where a feature has one page (`specs.full_depth`), the card of a requirement page says the two sentences that every screen and guide says.
 */
import type { TFunction } from 'i18next'
import { guidePath } from '../../guides/guides'
import type { WordTipWords } from '../components/WordTip'

/** Each word's keys (literal, so that the coverage lint sees them), and its heading in the guide. */
export const WORDS = {
  'requirement-page': { question: 'specs.help.word.requirementPage.question', answer: 'specs.help.word.requirementPage.answer', makeNew: 'specs.help.word.requirementPage.makeNew', putUnder: 'specs.help.word.requirementPage.putUnder', doNot: 'specs.help.word.requirementPage.doNot', example: 'a-requirement-page' },
  'criterion': { question: 'specs.help.word.criterion.question', answer: 'specs.help.word.criterion.answer', makeNew: 'specs.help.word.criterion.makeNew', putUnder: 'specs.help.word.criterion.putUnder', doNot: 'specs.help.word.criterion.doNot', example: 'a-criterion' },
  'design': { question: 'specs.help.word.design.question', answer: 'specs.help.word.design.answer', makeNew: 'specs.help.word.design.makeNew', putUnder: 'specs.help.word.design.putUnder', doNot: 'specs.help.word.design.doNot', example: 'a-design' },
  'work-item': { question: 'specs.help.word.workItem.question', answer: 'specs.help.word.workItem.answer', makeNew: 'specs.help.word.workItem.makeNew', putUnder: 'specs.help.word.workItem.putUnder', doNot: 'specs.help.word.workItem.doNot', example: 'a-work-item' },
  'phase': { question: 'specs.help.word.phase.question', answer: 'specs.help.word.phase.answer', makeNew: 'specs.help.word.phase.makeNew', useThere: 'specs.help.word.phase.useThere', doNot: 'specs.help.word.phase.doNot', example: 'a-phase' },
  'test': { question: 'specs.help.word.test.question', answer: 'specs.help.word.test.answer', makeNew: 'specs.help.word.test.makeNew', useThere: 'specs.help.word.test.useThere', doNot: 'specs.help.word.test.doNot', example: 'a-test' },
  'feedback-theme': { question: 'specs.help.word.theme.question', answer: 'specs.help.word.theme.answer', makeNew: 'specs.help.word.theme.makeNew', useThere: 'specs.help.word.theme.useThere', doNot: 'specs.help.word.theme.doNot', example: 'a-feedback-theme' },
  'knowledge': { question: 'specs.help.word.knowledge.question', answer: 'specs.help.word.knowledge.answer', makeNew: 'specs.help.word.knowledge.makeNew', useThere: 'specs.help.word.knowledge.useThere', doNot: 'specs.help.word.knowledge.doNot', example: 'knowledge' },
  'automation': { question: 'specs.help.word.automation.question', answer: 'specs.help.word.automation.answer', makeNew: 'specs.help.word.automation.makeNew', useThere: 'specs.help.word.automation.useThere', doNot: 'specs.help.word.automation.doNot', example: 'an-automation' },
  'skill': { question: 'specs.help.word.skill.question', answer: 'specs.help.word.skill.answer', makeNew: 'specs.help.word.skill.makeNew', useThere: 'specs.help.word.skill.useThere', doNot: 'specs.help.word.skill.doNot', example: 'a-skill' },
} as const satisfies Record<string, { [Part in keyof WordTipWords]?: string }>

export type WordId = keyof typeof WORDS
export const WORD_IDS = Object.keys(WORDS) as WordId[]

export const goodExample = (word: WordId): string => `${guidePath('good-examples')}#${WORDS[word].example}`

export function wordWords(word: WordId, t: TFunction, isOnePage = false): WordTipWords {
  const keys: { [Part in keyof WordTipWords]?: string } = WORDS[word]
  return {
    question: t(keys.question!),
    answer: isOnePage && word === 'requirement-page' ? t('specs.onePage.twoSentences') : t(keys.answer!),
    ...(keys.makeNew && { makeNew: t(keys.makeNew) }),
    ...(keys.putUnder && { putUnder: t(keys.putUnder) }),
    ...(keys.useThere && { useThere: t(keys.useThere) }),
    ...(keys.doNot && { doNot: t(keys.doNot) }),
    example: goodExample(word),
  }
}
