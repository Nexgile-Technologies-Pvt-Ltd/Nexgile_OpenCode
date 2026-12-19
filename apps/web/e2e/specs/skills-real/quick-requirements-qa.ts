/**
 * GRN-3.1: the nightly scenario of the built-in skill **Quick requirements Q&A**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/quick-requirements-qa.rubric.md`): the invitations project, the question in a
 * chat on the spec's requirements with the skill chosen, and the person answers each card with the option the agent
 * recommended (in the second card, the default it shows chosen). The second run asks the same question in a new chat
 * and skips every card.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const quickRequirementsQaScenario: SkillScenario = {
  skill: 'quick-requirements-qa',
  fixture: 'greenfield-invites',
  question: 'Ask me the questions that would change what we build, and update the requirements with my answers.',
  context: { spec: 'invitations', kind: 'requirements' },
  rules: [{ match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' }],
  // the skipped first card, the second card, and the defaults written
  second: { skip: true, answers: 3 },
}
