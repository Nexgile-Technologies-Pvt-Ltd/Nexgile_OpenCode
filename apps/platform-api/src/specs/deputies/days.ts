/** The days of a deputy (SGN-8) as moments: a day begins and ends where the person is, not where the server is. Pure. */
import { dateInTimeZone } from '@nexgile/platform-client'

const DAY_MS = 86_400_000
/** Farther than any time zone is from UTC (`+14:00` and `-12:00`). */
const FARTHEST_MS = 15 * 3_600_000

/** The day after `day` (`2027-02-28` → `2027-03-01`), or `days` later. */
export const dayAfter = (day: string, days = 1): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/** The first moment of `day` in `timeZone`: midnight, or later where the clocks go forward over midnight. */
export function startOfDay(day: string, timeZone: string): Date {
  const utc = Date.parse(`${day}T00:00:00Z`)
  let before = utc - FARTHEST_MS
  let at = utc + FARTHEST_MS
  while (at - before > 1) {
    const middle = Math.floor((before + at) / 2)
    if (dateInTimeZone(middle, timeZone) < day) before = middle
    else at = middle
  }
  return new Date(at)
}

/** From the first moment of the first day until the first one after the last day. */
export const periodOf = (from: string, until: string, timeZone: string): { startsAt: Date; endsAt: Date } => ({ startsAt: startOfDay(from, timeZone), endsAt: startOfDay(dayAfter(until), timeZone) })
