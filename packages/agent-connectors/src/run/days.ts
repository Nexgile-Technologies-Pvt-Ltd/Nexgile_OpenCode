/** Days without a time and a zone, for systems that move the dates of a whole project. They know weekends, and no public holiday of anybody. */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../calls/fill.ts'

const DAY = 86_400_000
export const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
export const daysAfter = (day: string, count: number): string => new Date(Date.parse(day) + count * DAY).toISOString().slice(0, 10)
export const isWeekend = (day: string): boolean => [0, 6].includes(new Date(day).getUTCDay())

export interface Free { days: ReadonlySet<string>; hasWeekends: boolean }
/** `days`: those on which nobody works. `alsoWeekends`: people work on Saturdays and Sundays too, so only `days` are free. */
export function freeFrom(days: readonly unknown[], alsoWeekends = false): Free {
  for (const day of days) if (!isDay(day)) throw new BadInput(`"${startOf(String(day), 40)}" is no day. Write it as 2027-05-01.`)
  return { days: new Set(days as string[]), hasWeekends: !alsoWeekends }
}
const isFree = (day: string, { days, hasWeekends }: Free): boolean => days.has(day) || (hasWeekends && isWeekend(day))
/** The day itself when somebody works on it, or the next one on which somebody does. */
export function workdayFrom(day: string, free: Free): string {
  // nobody has a year without a day of work
  for (let at = day, count = 0; count < 366; at = daysAfter(at, 1), count++) if (!isFree(at, free)) return at
  throw new BadInput('There is no day of work within a year after a date. Look at "freeDays".')
}

/**
 * Where a task goes whose dates lie on a day that is named as free, or null when it stays. A weekend alone moves nothing: whoever has made the plan
 * may have wanted it. The time between start and due may become shorter, and never less than nothing.
 */
export function offFree(at: { start: string | null; due: string | null }, free: Free): { start: string | null; due: string | null } | null {
  const [isStart, isDue] = [at.start !== null && free.days.has(at.start), at.due !== null && free.days.has(at.due)]
  if (!isStart && !isDue) return null
  const start = isStart ? workdayFrom(at.start!, free) : at.start
  const due = isDue ? workdayFrom(at.due!, free) : at.due
  return { start, due: start !== null && due !== null && due < start ? start : due }
}
