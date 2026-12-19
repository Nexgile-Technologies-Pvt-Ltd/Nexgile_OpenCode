/**
 * SYNC-4: the nightly scenario of the built-in skill **Fix design from drift**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/fix-design-from-drift.rubric.md`): the Greeting API project, whose design
 * still says what the code said before the push, with its two drift comments, a teammate's question and a resolved
 * comment; the question in a chat on the spec's design with the skill chosen. The skill asks nothing (a card it asks
 * anyway is answered with its recommendation). A plain question first makes the project's workspace, which clones the
 * repository the skill reads.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const fixDesignFromDriftScenario: SkillScenario = {
  skill: 'fix-design-from-drift',
  fixture: 'brownfield-drift-fixes',
  question: 'Fix this design from its drift comments.',
  context: { spec: 'greeting-api', kind: 'design' },
  rules: [{ match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' }],
  warmUp: 'Which files does this project have?',
  maxAnswers: 2,
}
