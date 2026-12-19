/**
 * GRN-1.2: the nightly scenario of the built-in skill **Get started**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/get-started.rubric.md`): the Tool library project made with the starter set
 * and two knowledge notes, "Get started" asked on the skill's page with the skill chosen. The person answers "A new
 * product", the interview with the options the agent recommended (a question without options: "Go with what the
 * notes say") and the feature list with "One feature first". The second run creates both proposals, accepts their
 * suggestions and approves the requirements (`createProposed`), then asks "continue Get started" in a new chat with no
 * skill chosen.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const getStartedScenario: SkillScenario = {
  skill: 'get-started',
  fixture: 'greenfield-start',
  question: 'Get started',
  rules: [
    { match: /\bnew\b[\s\S]*\bexisting\b|\bexisting\b[\s\S]*\bnew\b/i, option: /\bnew product\b|^new\b/i, text: 'A new product.' },
    { match: /\bfeatures?\b[\s\S]*\b(first|start|begin)\b|\bwhich features?\b/i, option: /one feature first|one feature/i, text: 'Go with what the notes say.' },
    { match: /[\s\S]/, option: 'recommended', text: 'Go with what the notes say.' },
  ],
  second: { question: 'continue Get started', create: 'proposals' },
  // the read and new-or-existing card, the interview, the feature list, the feature's documents, and a spare one
  maxAnswers: 6,
}
