/**
 * SSK-3.3: the nightly scenario of the built-in skill **Plan**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/plan.rubric.md`): the brownfield project, the question on the skill's page,
 * and the person picks the option the agent recommended (any other question is answered the same way, or in words).
 * The second run asks the same question in a new chat and skips the card.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const planScenario: SkillScenario = {
  skill: 'plan',
  fixture: 'brownfield-hello',
  question: 'We want greetings in Spanish too: `¡Hola, <name>!` for Spanish speakers. Plan the change.',
  rules: [{ match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' }],
  second: { skip: true },
}
