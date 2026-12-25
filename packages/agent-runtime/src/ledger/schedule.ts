/**
 * When the sweep looks at an attempt again by itself (GTW-3). A system may do late what it answered with an error, and
 * a person may be wrong, so also a settled attempt is looked at once or twice more when nobody but a look or a person
 * said what happened. What the look then shows does not change the state, it becomes a loud entry for the operator.
 */
import type { AttemptState } from '../contracts/index.ts'
import type { SettledBy } from '../store/index.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** After an attempt became `unknown`: often enough that a late answer settles it before a person has to. */
export const UNKNOWN_LOOKS_MS = [15 * MINUTE, HOUR, 4 * HOUR, 16 * HOUR, 64 * HOUR] as const

/** After a look or a person settled it. */
export const SETTLED_LOOKS_MS = [30 * MINUTE, 24 * HOUR] as const

/** A claim that was not sent for so long is of a process that stopped. It is taken back; nothing was sent. */
export const STALE_CLAIM_MS = 10 * MINUTE

/**
 * Milliseconds until the next look, or null for none; `looks` is how many there were in this state. `isAnother`: an attempt before this one
 * went out with the same key, and only a look or a person said that nothing came of it. Its work can still come beside this one's.
 */
export function nextLookIn(state: AttemptState, by: SettledBy | null, looks: number, isAnother = false): number | null {
  if (state === 'unknown') return UNKNOWN_LOOKS_MS[looks] ?? null
  // the answer of the system itself is proof; a look that saw the result is, too
  if (isAnother || (state === 'failed' && by !== 'answer') || (state === 'done' && by === 'person')) return SETTLED_LOOKS_MS[looks] ?? null
  return null
}
