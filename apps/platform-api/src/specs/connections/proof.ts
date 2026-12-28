/**
 * Whether something is proved (LNK-1), from the last results of its tests. Pure. The words are those of the lines of Done when (WRK-3).
 *
 * A pass counts for what it was a pass of: when the steps of the test, or the words of what it checks, are others since, the
 * thing *was* proved and somebody has to run the test again. A result that says nothing (skipped, blocked) leaves it not run.
 */
import type { ProofState } from '@nexgile/platform-client'
import type { LastResult } from './details.ts'

/** What the last result of one test says. `sameWords`: what it checks says what it did when the test was linked to it. */
export function testProof(last: Pick<LastResult, 'result' | 'same'> | null, sameWords: boolean): Exclude<ProofState, 'no_test'> {
  if (last?.result === 'fail') return 'failed'
  if (last?.result !== 'pass') return 'not_run'
  return last.same && sameWords ? 'proved' : 'was_proved'
}

/** Of a criterion with several tests: one that fails counts before one that passes, and one that passes before one that nobody ran. */
export function proofOf(tests: ReadonlyArray<Exclude<ProofState, 'no_test'>>): ProofState {
  for (const state of ['failed', 'proved', 'was_proved', 'not_run'] as const) if (tests.includes(state)) return state
  return 'no_test'
}

/** Of a requirement: as good as its weakest criterion, since it holds only when all of them do. */
export function weakestProof(criteria: readonly ProofState[]): ProofState {
  for (const state of ['failed', 'no_test', 'not_run', 'was_proved'] as const) if (criteria.includes(state)) return state
  return criteria.length === 0 ? 'no_test' : 'proved'
}
