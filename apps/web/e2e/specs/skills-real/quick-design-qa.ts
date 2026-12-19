/**
 * GRN-3.2: the nightly scenario of the built-in skill **Quick design Q&A**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/quick-design-qa.rubric.md`): the invitations project, the question in a chat
 * on the spec's design with the skill chosen, and the person answers each card with the option the agent recommended
 * (in the second card, the default it shows chosen). The second run asks the same question in a new chat and skips
 * every card.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const quickDesignQaScenario: SkillScenario = {
  skill: 'quick-design-qa',
  fixture: 'greenfield-invites',
  question: 'Ask me the questions that would change how we build this, and update the design with my answers.',
  context: { spec: 'invitations', kind: 'design' },
  rules: [{ match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' }],
  // the skipped first card, the second card, and the defaults written
  second: { skip: true, answers: 3 },
}
