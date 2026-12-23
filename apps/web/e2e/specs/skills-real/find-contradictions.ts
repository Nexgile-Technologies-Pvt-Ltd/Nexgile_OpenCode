/**
 * REG-1.2: the nightly scenario of the built-in skill **Find contradictions**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/find-contradictions.rubric.md`): the shop's refunds, whose knowledge folder
 * "Refunds" holds eleven files that contradict each other or the spec in three places and only seem to in three others,
 * the question in a chat with the skill chosen and no document; the skill asks nothing (a card it asks anyway is
 * answered with its recommendation). The second run asks the same question in a new chat, with the first run's points
 * still there. The run record names the project's notes by file id (`SkillRun.notes`), so that the checks know which
 * file a side is of.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const findContradictionsScenario: SkillScenario = {
  skill: 'find-contradictions',
  fixture: 'greenfield-refunds',
  question: 'Find the contradictions between the files in the folder Refunds, and with our spec.',
  rules: [{ match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' }],
  second: { again: true },
  maxAnswers: 2,
}
