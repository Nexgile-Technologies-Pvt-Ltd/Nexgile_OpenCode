import type { Clock } from '../contracts/index.ts'
import { waitBy } from './wait.ts'

export { AtOnce, eachOf } from './at-once.ts'
export { ByTurns } from './by-turns.ts'
export { forWhom, workFor } from './for-whom.ts'
export { Ones } from './ones.ts'
export { pause } from './pause.ts'
export { AreaRounds } from './rounds.ts'
export { ClocksFarApart, type ClocksSeen, FAR_APART_MS, SAME_TIME_MS, SharedClock, type SharedClockParts } from './shared.ts'
export { atOnce, inTurns, Turns } from './turns.ts'

/** The time for a signature or a token, which another system compares with its own clock. */
export const machineNow = (clock: Pick<Clock, 'machineNow' | 'now'>): Date => clock.machineNow?.() ?? clock.now()

/** The clock of the machine. */
export const systemClock: Clock = {
  now: () => new Date(),
  waitUntil: (time, signal) => waitBy(() => Date.now(), time, signal),
}

/** For pauses between two questions to another system: where somebody can set `clock` forward, as in the test of a package, the minute of that system does not go by sooner. */
export const clockOutside = (clock: Clock): Clock => (clock.machineNow ? { now: () => clock.machineNow!(), waitUntil: systemClock.waitUntil } : clock)
