/**
 * IMP-7: the nightly scenario of the built-in skill **Find oddities**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/find-oddities.rubric.md`): the order exchange, whose code has three things that
 * look wrong and that somebody may rely on, and three that only look like it. The question is asked in a chat with the
 * skill chosen and no document; the skill asks nothing (a card it asks anyway is answered with its recommendation). The
 * second run asks the same question in a new chat, with the first run's points still there.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const findOdditiesScenario: SkillScenario = {
  skill: 'find-oddities',
  fixture: 'brownfield-oddities',
  question: 'Find the oddities in our code that somebody may rely on.',
  rules: [{ match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' }],
  second: { again: true },
  maxAnswers: 2,
}
