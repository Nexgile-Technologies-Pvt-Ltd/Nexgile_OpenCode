/**
 * SYNC-2.1: the nightly scenario of the built-in skill **Requirements and design in step**, as its rubric's Scenario
 * says it (`packages/spec-model/src/skills/rubrics/requirements-and-design-in-step.rubric.md`): the reports project,
 * the question in a chat on the spec's design with the skill chosen; the skill asks nothing (a card it asks anyway is
 * answered with its recommendation). The second run asks the same question in a new chat, with the first run's
 * threads still open.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const requirementsAndDesignInStepScenario: SkillScenario = {
  skill: 'requirements-and-design-in-step',
  fixture: 'greenfield-reports',
  question: 'Check this design against the requirements and comment wherever they disagree.',
  context: { spec: 'csv-export', kind: 'design' },
  rules: [{ match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' }],
  second: { again: true },
  maxAnswers: 2,
}
