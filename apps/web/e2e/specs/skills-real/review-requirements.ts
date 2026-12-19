/**
 * GRN-4.1: the nightly scenario of the built-in skill **Review requirements**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/review-requirements.rubric.md`): the reviews project, the question in a chat
 * on the checkout requirements with the skill chosen. The second run asks the same question in a new chat on the same
 * document, the first run's comments still open; the clean run asks it on the order receipt's requirements.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const reviewRequirementsScenario: SkillScenario = {
  skill: 'review-requirements',
  fixture: 'greenfield-reviews',
  question: 'Review this document.',
  context: { spec: 'checkout', kind: 'requirements' },
  // a review asks nothing; a card it asks anyway is answered with what it recommends
  rules: [{ match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' }],
  second: { again: true },
  clean: { spec: 'order-receipt', kind: 'requirements' },
  maxAnswers: 2,
}
