/** When somebody looks whether a letter came back. Pure. */
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/**
 * So long after it went out. Most reports are there after a minute. A mail system that reaches nobody says so after about four hours, tries on for one to five days, and then gives up
 * (RFC 5321, 4.5.4.1).
 */
export const LOOKS_MS = [3 * MINUTE, 30 * MINUTE, 5 * HOUR, 1 * DAY, 3 * DAY, 5.5 * DAY] as const
/** When nobody has answered, or the system has too much to do. That counts as no look. */
export const AGAIN_MS = 15 * MINUTE
/** A system that is away for longer than this after the last look is asked no more. */
export const WAITS_MS = 2 * DAY

/** Null: everybody who would have said something has said it. */
export function nextLook(sentAt: Date, now: Date): Date | null {
  const next = LOOKS_MS.find((after) => sentAt.getTime() + after > now.getTime())
  return next === undefined ? null : new Date(sentAt.getTime() + next)
}
/** After somebody could not look. `isSoon`: it was no answer of the system that keeps. Null: nobody looks any more. */
export function lookAfterFailure(sentAt: Date, now: Date, isSoon: boolean): Date | null {
  const next = nextLook(sentAt, now)
  if (!isSoon) return next
  const soon = new Date(now.getTime() + AGAIN_MS)
  if (next !== null) return next < soon ? next : soon
  return soon.getTime() <= sentAt.getTime() + LOOKS_MS.at(-1)! + WAITS_MS ? soon : null
}
