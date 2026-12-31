/**
 * Where a finding stands (SCN-1). People say `confirmed`, `not_a_problem` and `accepted`; `in_repair` and `repaired` follow the thread and
 * its pull request; and what the sources see decides whether it is still there. Pure.
 *
 * - Nobody sees it any more on any branch: an open one is repaired. One that is no problem or accepted stays what somebody said.
 * - A repaired one is seen again: it is open again, as what it was before (`new` or `confirmed`).
 * - The last day of an accepted one is over: it is open again when it is still there, and repaired when it is not.
 */
import type { CodeFindingState } from '@nexgile/platform-client'

export const OPEN_STATES = ['new', 'confirmed', 'in_repair'] as const satisfies readonly CodeFindingState[]
export const isOpen = (state: CodeFindingState): boolean => (OPEN_STATES as readonly string[]).includes(state)
/** Somebody decided about it: a source that finds it again tells nobody. */
export const isQuiet = (state: CodeFindingState): boolean => state === 'not_a_problem' || state === 'accepted'

export interface Standing {
  state: CodeFindingState
  openState: 'new' | 'confirmed'
  acceptedEndsAt: Date | null
}

/** The state after a look: `isThere`, whether any source still sees it on any branch. */
export function stateAfter(now: Standing, isThere: boolean, at: Date): CodeFindingState {
  if (now.state === 'not_a_problem') return 'not_a_problem'
  if (now.state === 'accepted') {
    if (now.acceptedEndsAt === null || now.acceptedEndsAt > at) return 'accepted'
    return isThere ? now.openState : 'repaired'
  }
  if (!isThere) return 'repaired'
  return now.state === 'repaired' ? now.openState : now.state
}

/** The moment after the last day `until` (`YYYY-MM-DD`) in the time zone of whoever said it. */
export function endOfDay(until: string, timeZone: string): Date {
  const [year, month, day] = until.split('-').map(Number) as [number, number, number]
  const wanted = Date.UTC(year, month - 1, day + 1)
  // the clock of the zone at a moment, as if it were UTC; two rounds are enough also on a day on which the clocks change
  const clock = (at: number): number => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map((p) => [p.type, Number(p.value)]))
    return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!)
  }
  let at = wanted
  for (let i = 0; i < 2; i++) at = wanted - (clock(at) - at)
  return new Date(at)
}
