/**
 * BRN-7: the nightly scenario of the built-in skill **Compare old specs**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/compare-old-specs.rubric.md`): the room bookings project, whose knowledge
 * folder "Old specs" holds two old specs that disagree with today's documents in three places, the question in a chat
 * with the skill chosen and no document; the skill asks nothing (a card it asks anyway is answered with its
 * recommendation). The second run asks the same question in a new chat, with the first run's threads still open and its point waiting. The
 * run record names the project's notes by file id (`SkillRun.notes`), so that criterion 1 knows which file was read.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const compareOldSpecsScenario: SkillScenario = {
  skill: 'compare-old-specs',
  fixture: 'greenfield-rooms',
  question: 'Compare the old specs with our current documents and raise every place where they disagree.',
  rules: [{ match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' }],
  second: { again: true },
  maxAnswers: 2,
}
