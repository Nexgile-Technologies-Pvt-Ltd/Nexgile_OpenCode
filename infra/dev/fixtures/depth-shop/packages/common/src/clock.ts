export const SECOND = 1_000
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

/** The time as every service asks for it. A test puts its own clock in. */
export interface Clock {
  now(): Date
}

export const realClock: Clock = { now: () => new Date() }

/** A clock that stands still until a test moves it. */
export function handClock(start: string): Clock & { forward(ms: number): void } {
  let at = new Date(start).getTime()
  return { now: () => new Date(at), forward: ms => { at += ms } }
}

export const isPast = (iso: string, clock: Clock): boolean => new Date(iso).getTime() <= clock.now().getTime()

export const after = (clock: Clock, ms: number): string => new Date(clock.now().getTime() + ms).toISOString()
