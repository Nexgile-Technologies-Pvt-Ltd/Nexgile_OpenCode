/**
 * Two programs that answer each other, and a workflow that starts itself: an automatic reply to our automatic reply, two systems that two
 * workflows keep alike, a ticket that a workflow changes each time that it was changed. Nobody is in between, so it goes on all night.
 *
 * What a run has worked on in another system is written down (`../ledger/things.ts`). When something new comes there soon afterwards, it may be the
 * answer to it, and the run that it begins is one more in a row. People do that too, and then a row is short or has breaks. A row that is too
 * long is held: its next run is there, and waits at a stop until somebody has looked.
 */
import type { ThingHere } from '../contracts/index.ts'
import type { DoneThing } from '../store/index.ts'

/** Whoever answers within this time may have answered the work of the run. */
export const ANSWERS_WITHIN_MS = 10 * 60_000
/** Clocks differ, and a system may cut its times to the minute. */
const SLACK_MS = 60_000
/** Runs in a row about the same thing. A package can say another number: `limit.in_a_row`. */
export const USUAL_IN_A_ROW = 20
/** When the system says of each answer that a program has written it. */
export const AUTOMATIC_IN_A_ROW = 5
/** Runs of which each has made what began the next one. As deep as workflows may start each other (`../interpreter/others.ts`). */
export const MOST_LEVELS_MADE = 5

/** How many runs came before this one, each because of the one before. */
export interface Row {
  rounds: number
  levels: number
}
const NONE: Row = { rounds: 0, levels: 0 }

/** When somebody may have worked on something, so that what has happened at `at` is the answer. */
export const timeBefore = (at: Date): { from: Date; until: Date } => ({ from: new Date(at.getTime() - ANSWERS_WITHIN_MS), until: new Date(at.getTime() + SLACK_MS) })

/** `done`: who has worked on these things in `timeBefore(at)`. `isItself`: of the things, by their digests. */
export function rowOf(things: ReadonlyMap<string, Pick<ThingHere, 'isItself'>>, done: readonly DoneThing[], at: Date): Row {
  const row = { ...NONE }
  for (const one of done.toSorted((a, b) => b.doneAt.getTime() - a.doneAt.getTime())) {
    const isMadeByIt = one.isMade && things.get(one.thing)?.isItself === true && at.getTime() <= one.doneAt.getTime() + SLACK_MS
    if (isMadeByIt) row.levels = Math.max(row.levels, one.levels + 1)
    else {
      row.rounds = Math.max(row.rounds, one.rounds + 1)
      row.levels = Math.max(row.levels, one.levels)
    }
    // somebody has looked at this one and let it go on, so what came before it counts no more
    if (one.letGo) break
  }
  return row
}

/** Why the next run of this row has to wait for a person, for whoever reads the stop. Null: it does not. */
export function whyHeld({ rounds, levels }: Row, most: number): string | null {
  const wait = 'Take this stop away when that is right, and the run goes on. Or cancel the run.'
  if (levels >= MOST_LEVELS_MADE) return `This run began because another run had just made what it is about, and that one began in the same way: ${levels} in a row. It looks like a workflow that starts itself. ${wait}`
  if (rounds >= most) return `This would be run ${rounds + 1} in a row about the same thing. Each time, something new came there within 10 minutes after the work of the run before. It looks like two programs that answer each other, or a workflow that answers itself. ${wait}`
  return null
}
