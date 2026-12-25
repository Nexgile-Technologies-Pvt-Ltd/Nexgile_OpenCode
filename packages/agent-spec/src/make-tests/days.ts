/** The days on which cases are tested: one in the middle of the time in which an entry holds, and the first and the last one. */
import { parseDay, writeDay } from '../expr/dates.ts'
import type { Validity } from '../schema/entry.ts'

/** In the middle of the day it is the same day nearly everywhere, whatever the time zone of the area is. */
export const noon = (day: string): string => `${day}T12:00:00Z`

/** The day of a case. Its cases are at noon, so the time zone makes no difference. */
export const dayOf = (at: string): string => new Date(at).toISOString().slice(0, 10)

const plus = (day: string, days: number): string => writeDay(parseDay(day)! + days)
/** So far from the first day that nothing which counts back a week falls before it. */
const DAYS_IN = 14

export interface TestDays {
  usual: string
  first: string
  last: string | null
  before: string
  after: string | null
}

/** Null when there is no day on which all of them hold. */
export function daysOf(entries: ReadonlyArray<{ valid: Validity }>): TestDays | null {
  const first = entries.map(({ valid }) => valid.from).reduce((a, b) => (a > b ? a : b))
  const last = entries.map(({ valid }) => valid.until).reduce((a, b) => (a === null ? b : b === null ? a : a < b ? a : b), null)
  if (last !== null && last < first) return null
  const later = plus(first, DAYS_IN)
  const usual = last === null || later <= last ? later : plus(first, Math.floor((parseDay(last)! - parseDay(first)!) / 2))
  return { usual, first, last, before: plus(first, -1), after: last === null ? null : plus(last, 1) }
}
