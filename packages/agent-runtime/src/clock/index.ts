import type { Clock } from '../contracts/index.ts'
import { waitBy } from './wait.ts'

export { AtOnce } from './at-once.ts'
export { Ones } from './ones.ts'
export { pause } from './pause.ts'
export { ClocksFarApart, type ClocksSeen, FAR_APART_MS, SAME_TIME_MS, SharedClock, type SharedClockParts } from './shared.ts'
export { atOnce, inTurns, Turns } from './turns.ts'

/** The clock of the machine. */
export const systemClock: Clock = {
  now: () => new Date(),
  waitUntil: (time, signal) => waitBy(() => Date.now(), time, signal),
}
