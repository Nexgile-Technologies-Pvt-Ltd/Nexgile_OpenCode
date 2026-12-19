/**
 * The nightly scenario of the built-in skill **Extract work items** (WI-1), as its rubric's Scenario says it
 * (`packages/spec-model/src/skills/rubrics/extract-work-items.rubric.md`): the checkout project, asked on the spec's
 * design with the skill chosen; the person answers **Create** on the card. Before the second run the first run's items
 * are created (Create under the proposal) and the design gains a seventh part, Discount codes
 * (`EXTRACT_WORK_ITEMS_SEVENTH_PART`); then the same question in a new chat.
 */
import type { SkillScenario } from '../support/skill-runs.ts'

export const extractWorkItemsScenario: SkillScenario = {
  skill: 'extract-work-items',
  fixture: 'greenfield-checkout',
  question: 'Extract the work items from this design.',
  context: { spec: 'checkout', kind: 'design' },
  rules: [
    { match: /create/i, option: /^create/i },
    { match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' },
  ],
  second: { apply: 'work_items' },
}
