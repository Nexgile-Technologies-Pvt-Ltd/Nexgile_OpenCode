/**
 * GRN-5.1: the nightly scenario of the built-in skill **Organise features**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/organise-features.rubric.md`): the Event tickets project with its nine
 * feature documents (Seat map under Event page), "Organise our features." asked on the skill's page with the skill
 * chosen, by an Admin of the project (only an Admin or Owner may delete a feature). The person answers the card with
 * "Apply all", and any other card with the option the agent recommended.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const organiseFeaturesScenario: SkillScenario = {
  skill: 'organise-features',
  fixture: 'greenfield-features',
  question: 'Organise our features.',
  role: 'admin',
  rules: [
    { match: /\bpropose\b|\bchanges?\b|\bapply\b/i, option: /^apply all\b/i, text: 'Apply all.' },
    { match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' },
  ],
  // the tree and its card, the changes, and a spare one
  maxAnswers: 3,
}
