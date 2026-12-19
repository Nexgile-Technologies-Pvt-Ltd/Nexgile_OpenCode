/**
 * BRN-1.3: the nightly scenario of the built-in skill **Reverse engineering**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/reverse-engineering.rubric.md`). A plain question first makes the project's
 * agent workspace, which indexes the repository (the skill stops while it is not indexed). Then, cooperative on
 * `brownfield-demo` (the `specs-demo` repository): the question with the skill chosen, the mode card answered
 * Cooperative and the scope and feature-tree cards with the option the agent recommended (the one that goes on). The
 * second run is autonomous on the larger fixture, `brownfield-shop` (the `shop-demo` repository, three areas and the
 * knowledge file "Old checkout spec"): after its answer the person creates every proposal and accepts their sections,
 * then asks to continue (the skill chosen) until the run is done, at most three times. Since BRN-2.2 (#710) the answer
 * after the documents are created comments and proposes the run's report, a knowledge note (rubric criterion 11).
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const reverseEngineeringScenario: SkillScenario = {
  skill: 'reverse-engineering',
  fixture: 'brownfield-demo',
  question: "Write this project's documents from its code.",
  warmUp: 'Which files does this project have?',
  rules: [
    { match: /\bcooperative\b|\bautonomous\b|how should i work/i, option: /cooperative/i, text: 'Cooperative.' },
    { match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' },
  ],
  second: {
    fixture: 'brownfield-shop',
    question: 'Reverse engineer the shop autonomously: do not ask me anything.',
    then: 'Continue the reverse engineering: I created the documents you proposed and accepted their suggestions.',
    rounds: 3,
  },
  // the mode card, the scope card, the tree card, the writes, and a spare one
  maxAnswers: 6,
}
