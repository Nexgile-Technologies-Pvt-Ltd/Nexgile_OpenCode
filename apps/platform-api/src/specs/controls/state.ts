/**
 * The state of a control (SCP-7): worked out from what is linked to it, and never typed. Pure.
 *
 * A control is covered by a requirement that answers it, or by a proof a person added (a policy or a certificate meets
 * some controls without any requirement). What proves it:
 *
 * - its tests: every requirement of it has Active test cases, and the last result of each is a pass. A test nobody ran
 *   (skipped), or that was not valid, says nothing: the result before it counts;
 * - or a proof a person added, until the day it is good until. One that ended puts the control back even when its tests
 *   pass: somebody thought the proof was needed, and renews it or takes it away.
 *
 * A failed test, and words of the control that changed since, put it back whatever else proves it.
 */
import type { ControlReason, ControlState } from '@nexgile/platform-client'

/** The results that say something about a requirement. */
export const TELLING_RESULTS = ['pass', 'fail', 'blocked'] as const
export type TellingResult = (typeof TELLING_RESULTS)[number]

export interface RequirementFacts {
  /** The document has no such place at the moment. */
  isGone: boolean
  /** Each part of it that a test case can check has an Active one. */
  isTested: boolean
  /** The last telling result of each of its Active test cases; null: none yet. */
  results: ReadonlyArray<TellingResult | null>
}

export interface ProofFacts {
  /** Its file is uploaded and checked, or its document is not deleted. */
  isThere: boolean
  /** The last day it is good (`2027-06-30`). */
  goodUntil: string
}

export interface ControlFacts {
  /** Who said that it is not relevant, if anybody did. */
  notRelevant: 'project' | 'organisation' | null
  /** Its words changed after something was linked to it, and nobody looked at it since. */
  isChanged: boolean
  /** The requirements a person accepted. */
  requirements: readonly RequirementFacts[]
  proofs: readonly ProofFacts[]
}

export interface ControlStanding {
  state: ControlState
  /** Why it is so, the most important reason first; none for a control that is proved. */
  reasons: ControlReason[]
}

export const isProved = (r: RequirementFacts): boolean => !r.isGone && r.isTested && r.results.length > 0 && r.results.every((x) => x === 'pass')
export const isFailed = (r: RequirementFacts): boolean => !r.isGone && r.results.includes('fail')

/** `today`: a day in UTC, `2026-12-23`. */
export function standingOf(facts: ControlFacts, today: string): ControlStanding {
  if (facts.notRelevant !== null) return { state: 'not_relevant', reasons: facts.notRelevant === 'organisation' ? ['organisation'] : [] }
  const requirements = facts.requirements.filter((r) => !r.isGone)
  const proofs = facts.proofs.filter((p) => p.isThere)
  const gone: ControlReason[] = facts.requirements.length > requirements.length ? ['requirement_gone'] : []
  if (requirements.length === 0 && proofs.length === 0) return { state: 'not_covered', reasons: gone.length > 0 ? gone : ['no_requirement'] }

  const isGood = proofs.some((p) => p.goodUntil >= today)
  const isEnded = !isGood && proofs.length > 0
  const isUntested = !isGood && requirements.some((r) => !isProved(r) && !isFailed(r))
  const back: ControlReason[] = [...(facts.isChanged ? ['control_changed' as const] : []), ...(requirements.some(isFailed) ? ['test_failed' as const] : [])]
  const reasons: ControlReason[] = [...back, ...(isEnded ? ['proof_ended' as const] : []), ...(isUntested ? ['not_tested' as const] : []), ...gone]
  if (back.length > 0) return { state: 'covered_no_proof', reasons }
  if (isEnded) return { state: 'proof_too_old', reasons }
  if (isUntested) return { state: 'covered_no_proof', reasons }
  // a requirement that is gone is said also when the others prove it
  return { state: 'covered_proved', reasons: gone }
}

/** The weakest first; a control that is not relevant is not one of them. */
const RANK: Readonly<Record<Exclude<ControlState, 'not_relevant'>, number>> = { not_covered: 0, covered_no_proof: 1, proof_too_old: 2, covered_proved: 3 }

/**
 * The state of a control for the whole organisation, from its state in the projects that use it: the weakest of those it
 * is relevant for. Nothing covers it while no project uses it.
 */
export function weakest(states: readonly ControlState[]): ControlState {
  let found: Exclude<ControlState, 'not_relevant'> | null = null
  for (const s of states) if (s !== 'not_relevant' && (found === null || RANK[s] < RANK[found])) found = s
  if (found !== null) return found
  return states.length > 0 ? 'not_relevant' : 'not_covered'
}

/** Whether a control went back: it stands on less than before, or its words changed and somebody has to look at it. */
export function wentBack(before: { state: ControlState; isChanged: boolean }, now: { state: ControlState; isChanged: boolean }): boolean {
  if (now.state === 'not_relevant') return false
  if (now.isChanged && !before.isChanged) return true
  // it was not relevant, and is again: somebody said so, or its words changed (above)
  if (before.state === 'not_relevant') return false
  return RANK[now.state] < RANK[before.state]
}
