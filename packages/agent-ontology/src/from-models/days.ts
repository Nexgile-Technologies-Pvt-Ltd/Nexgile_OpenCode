/** Days as they stand in the formulas of other programs: cut to the month, one later, and a time that is the first moment of a day. */
import { parseDay, writeDay } from '@nexgile/agent-spec/expr'
import { Untold } from './why.ts'

export const UNITS = ['day', 'week', 'month', 'quarter', 'year'] as const
export type Unit = (typeof UNITS)[number]
/** The short forms that databases take beside the word: `date_trunc('mm', …)`. */
const SHORT: Readonly<Record<string, Unit>> = {
  d: 'day', dd: 'day', days: 'day', w: 'week', wk: 'week', ww: 'week', weeks: 'week', mm: 'month', mon: 'month', mons: 'month', months: 'month',
  q: 'quarter', qtr: 'quarter', qtrs: 'quarter', quarters: 'quarter', y: 'year', yy: 'year', yyy: 'year', yyyy: 'year', yr: 'year', yrs: 'year', years: 'year',
}
export function unitOf(text: string): Unit | null {
  const word = text.toLowerCase()
  return (UNITS as readonly string[]).includes(word) ? (word as Unit) : Object.hasOwn(SHORT, word) ? SHORT[word]! : null
}

const numberOf = (day: string): number => {
  const number = parseDay(day)
  if (number === null) throw new Untold('not_readable', `there is no day "${day}"`)
  return number
}
export const laterBy = (day: string, days: number): string => writeDay(numberOf(day) + days)

const isoOf = (year: number, month: number): string => new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
/** The first day of the week (Monday), month, quarter or year in which a day lies. */
export function firstOf(unit: Unit, day: string): string {
  const number = numberOf(day)
  const [year, month] = day.split('-').map(Number) as [number, number]
  switch (unit) {
    case 'day': return day
    // the first day of 1970 was a Thursday
    case 'week': return writeDay(number - ((number + 3) % 7 + 7) % 7)
    case 'month': return isoOf(year, month - 1)
    case 'quarter': return isoOf(year, Math.floor((month - 1) / 3) * 3)
    case 'year': return isoOf(year, 0)
  }
}
/** The first day of the next one. */
export function nextOf(unit: Unit, day: string): string {
  const first = firstOf(unit, day)
  const [year, month] = first.split('-').map(Number) as [number, number]
  switch (unit) {
    case 'day': return laterBy(first, 1)
    case 'week': return laterBy(first, 7)
    case 'month': return isoOf(year, month)
    case 'quarter': return isoOf(year, month + 2)
    case 'year': return isoOf(year + 1, 0)
  }
}

/** `2026-01-31`, also with the first moment of this day behind it. Null: it is no day. Another time of the day is refused, because the map counts whole days. */
export function dayIn(text: string): string | null {
  const parts = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:Z|[+-]00(?::?00)?)?)?$/.exec(text.trim())
  if (!parts) return null
  if (parts[2] !== undefined && /[1-9]/.test(parts[2])) throw new Untold('time_of_day')
  numberOf(parts[1]!)
  return parts[1]!
}
