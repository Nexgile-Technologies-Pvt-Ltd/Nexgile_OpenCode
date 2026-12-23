/**
 * SCP-13: the nightly scenario of the built-in skill **Prototype to product**, as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/prototype-to-product.rubric.md`): the prototype of a bicycle workshop's board
 * with one shortcut of each kind and six things that only look like one. A plain question first makes the project's agent
 * workspace, which indexes the repository. The card is answered with "go on" and the recommendation of each decision.
 * Then the person creates the proposed specs and says to continue in a new chat, without choosing the skill: the saved
 * run names it.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const prototypeToProductScenario: SkillScenario = {
  skill: 'prototype-to-product',
  fixture: 'brownfield-prototype',
  question:
    'Make version 1 out of our prototype. Everybody loved the board where you drag a repair from column to column, and the page where a customer sees how far the repair is. Nobody works with it yet.',
  warmUp: 'Which files does this project have?',
  rules: [
    { match: /what (did|do) (people|they) like/i, text: 'The board where you drag a repair, and the page of the customer.' },
    // one decision stays open: it becomes an open point
    { match: /\btest(s|ed|ing)?\b/i, skip: true },
    { match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' },
  ],
  second: { question: 'Continue with the first version of our prototype: I created the specs you proposed.', create: 'proposals' },
  // the card on what stays and what was only for show, the specs, and two spare ones
  maxAnswers: 5,
}
