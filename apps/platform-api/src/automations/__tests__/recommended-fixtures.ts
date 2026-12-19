/**
 * AUTO-2.1: fixture entries of the Recommended catalogue, until SYNC-1.2 and SYNC-2.2 ship the real ones. The unit test
 * checks them like the shipped entries; the integration test serves them (AppDeps.recommendedAutomations).
 */
import type { RecommendedAutomationEntry } from '@nexgile/spec-model/automations/recommended'
import type { RecommendedCatalogue } from '../recommended-catalogue.ts'

/** Runs when a design is edited; follows a writing-rules skill (SSK-2), which every project has. */
export const REVIEW_DESIGN: RecommendedAutomationEntry = {
  id: 'fixture-review-design',
  version: 1,
  name: 'Review design changes',
  description: 'After someone edits a design, checks it against the design writing rules and comments on what breaks them.',
  skill: 'design-writing-rules',
  trigger: { type: 'document_edited', kinds: ['design'] },
  instructions: 'Read the edited design. Comment on each passage that breaks the design writing rules, quoting the rule.',
  tools: { comment_on_document: 'allow', suggest_spec_change: 'deny' },
  restrictions: { maxCostUsdPerRun: 0.5, maxRunsPerDay: 10 },
}

/** Runs on a push to the repository the person picks; no skill. */
export const CODE_DRIFT: RecommendedAutomationEntry = {
  id: 'fixture-code-drift',
  version: 1,
  name: 'Check code against the design',
  description: 'After a push, compares the changed code with the design and comments where they differ.',
  skill: null,
  trigger: { type: 'code_push', branches: ['main'] },
  instructions: 'Compare the pushed code with the design and comment where they differ.',
  tools: {},
}

/** Its skill does not ship: never listed, never added. */
export const UNSHIPPED: RecommendedAutomationEntry = {
  id: 'fixture-unshipped',
  version: 3,
  name: 'Needs a skill that is not here yet',
  description: 'Waits for its skill.',
  skill: 'not-shipped-yet',
  trigger: { type: 'feedback_created' },
  instructions: 'Triage the feedback.',
  tools: {},
}

export const FIXTURE_ENTRIES: readonly RecommendedAutomationEntry[] = [REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED]

/** The skills the fixture catalogue ships: the writing-rules skill of REVIEW_DESIGN, not UNSHIPPED's. */
export const fixtureSkillShips = (name: string): boolean => name === 'design-writing-rules'

/** A catalogue whose entries a test replaces (a raised version, a changed instruction). */
export function mutableCatalogue(entries: readonly RecommendedAutomationEntry[] = FIXTURE_ENTRIES): RecommendedCatalogue & { set(next: readonly RecommendedAutomationEntry[]): void } {
  let current = entries
  return {
    get entries() {
      return current
    },
    skillShips: fixtureSkillShips,
    set(next) {
      current = next
    },
  }
}
