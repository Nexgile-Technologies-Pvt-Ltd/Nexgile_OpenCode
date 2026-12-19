/**
 * GRN-4.2: the nightly scenario of the built-in skill **Review design**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/review-design.rubric.md`): the reviews project, the question in a chat on the
 * design of stock-alerts with the skill chosen. The second run asks the same question in a new chat on the same
 * document, the first run's comments still open; the clean run asks it on the order receipt's design.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const reviewDesignScenario: SkillScenario = {
  skill: 'review-design',
  fixture: 'greenfield-reviews',
  question: 'Review this document.',
  context: { spec: 'stock-alerts', kind: 'design' },
  // a review asks nothing; a card it asks anyway is answered with what it recommends
  rules: [{ match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' }],
  second: { again: true },
  clean: { spec: 'order-receipt', kind: 'design' },
  maxAnswers: 2,
}
