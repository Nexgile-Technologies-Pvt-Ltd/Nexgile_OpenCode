/**
 * Days in the words of people: "last month", "this year to date", "last quarter, a year before". The program works them out from the day on which
 * somebody asks, so that no model counts days, and the end of February is the end of February.
 */
import { parseDay, writeDay as written } from '../expr/dates.ts'

export const PERIOD_UNITS = ['day', 'week', 'month', 'quarter', 'year'] as const
export type PeriodUnit = (typeof PERIOD_UNITS)[number]

/** The first and the last day, year-month-day. */
export interface Days {
  from: string
  to: string
}

/** How they are written, for the model. */
export const PERIOD_HELP = "'today', 'yesterday', 'this month', 'last month', 'next week', 'last 3 months' (whole ones, before this one), 'last 30 days' (before today), 'last 30 days to date' (the last of them is today), 'this year to date', 'last year to date' (up to the same day), and with ', a year before' behind any of them the same days of the year before. Units: day, week (from Monday on), month, quarter, year. Fixed ones: '2026', '2026-Q1', '2026-03', '2026-03-31', '2026-01 to 2026-03'."

/** Before the year 1 or after 9999. */
class NoYear extends Error {}
const writeDay = (day: number): string => {
  const text = written(day)
  if (!/^(?!0000)\d{4}-/.test(text)) throw new NoYear()
  return text
}

const MONTHS: Readonly<Record<Exclude<PeriodUnit, 'day' | 'week'>, number>> = { month: 1, quarter: 3, year: 12 }
/** Of a month: 0 is January of the year 0. */
const monthOf = (day: number): number => { const [year, month] = writeDay(day).split('-').map(Number); return year! * 12 + month! - 1 }
const dayOfMonth = (day: number): number => Number(writeDay(day).slice(8))
const firstOf = (month: number): number => {
  const day = month < 12 ? null : parseDay(`${String(Math.floor(month / 12)).padStart(4, '0')}-${String((month % 12) + 1).padStart(2, '0')}-01`)
  if (day === null) throw new NoYear()
  return day
}
/** The same day of another month, or its last one. */
const inMonth = (month: number, day: number): number => Math.min(firstOf(month) + day - 1, firstOf(month + 1) - 1)
/** 1970-01-01 was a Thursday. */
const mondayOf = (day: number): number => day - ((((day + 3) % 7) + 7) % 7)

/** The first day of the unit in which this day lies, or of one so many before or after it. */
function beginOf(day: number, unit: PeriodUnit, by = 0): number {
  if (unit === 'day') return day + by
  if (unit === 'week') return mondayOf(day) + 7 * by
  const size = MONTHS[unit]
  return firstOf((Math.floor(monthOf(day) / size) + by) * size)
}
function moved(day: string, unit: PeriodUnit, by: number): string {
  const number = parseDay(day)!
  if (unit === 'day' || unit === 'week') return writeDay(number + by * (unit === 'week' ? 7 : 1))
  return writeDay(inMonth(monthOf(number) + by * MONTHS[unit], dayOfMonth(number)))
}
const beginOfUnit = (day: string, unit: PeriodUnit): string => writeDay(beginOf(parseDay(day)!, unit))
const endOfUnit = (day: string, unit: PeriodUnit): string => writeDay(beginOf(parseDay(day)!, unit, 1) - 1)

const within = <T>(work: () => T): T | null => {
  try {
    return work()
  } catch (error) {
    if (error instanceof NoYear) return null
    throw error
  }
}
/** So many units later, or null when no calendar goes so far. The 31st becomes the last day of a shorter month. */
export const dayMoved = (day: string, unit: PeriodUnit, by: number): string | null => within(() => moved(day, unit, by))
/** The first and the last day of the unit in which this day lies. */
export const unitAround = (day: string, unit: PeriodUnit): Days | null => within(() => ({ from: beginOfUnit(day, unit), to: endOfUnit(day, unit) }))

/** What an answer calls the unit that begins with this day: `2026-11-30`, `2026-W49`, `2026-11`, `2026-Q4`, `2026`. */
export function nameOfUnit(from: string, unit: PeriodUnit): string {
  const year = from.slice(0, 4)
  switch (unit) {
    case 'day': return from
    // the year of a week is the one of its Thursday
    case 'week': { const thursday = writeDay(parseDay(from)! + 3); return `${thursday.slice(0, 4)}-W${String(Math.floor((parseDay(thursday)! - parseDay(`${thursday.slice(0, 4)}-01-01`)!) / 7) + 1).padStart(2, '0')}` }
    case 'month': return from.slice(0, 7)
    case 'quarter': return `${year}-Q${Math.ceil(Number(from.slice(5, 7)) / 3)}`
    case 'year': return year
  }
}

/** So many units of which this day is the last. A month up to the 28th of February is that February, and a year up to it begins on the first of March also where the 29th is still to come. */
export const daysUpTo = (to: string, unit: PeriodUnit, count: number): Days | null => within(() => {
  // months are not all as long: the two ways to count differ at their ends, and the shorter one has no day twice
  const [whole, same] = [moved(moved(to, 'day', 1), unit, -count), moved(moved(to, unit, -count), 'day', 1)]
  return { from: whole > same ? whole : same, to }
})

/** Whole months stay whole ones: the February before one with 29 days has 28. */
function shifted({ from, to }: Days, unit: PeriodUnit, by: number): Days {
  const isWhole = unit !== 'day' && unit !== 'week' && from.endsWith('-01') && writeDay(parseDay(to)! + 1).endsWith('-01')
  return { from: moved(from, unit, by), to: isWhole ? endOfUnit(moved(beginOfUnit(to, 'month'), unit, by), 'month') : moved(to, unit, by) }
}

const UNIT = '(day|week|month|quarter|year)'
const RELATIVE = new RegExp(`^(this|current|last|previous|past|next)(?: (\\d{1,4}))? ${UNIT}s?( to date)?$`)
const SHIFT = new RegExp(`^(.+?),? (a|an|one|\\d{1,3}) ${UNIT}s? (?:before|earlier|ago)$`)

function fixed(words: string): Days | null {
  const [, year, rest = ''] = /^(\d{4})(-.+)?$/.exec(words) ?? []
  if (year === undefined || year === '0000') return null
  if (rest === '') return { from: `${year}-01-01`, to: `${year}-12-31` }
  if (/^-\d\d$/.test(rest) && parseDay(`${words}-01`) !== null) return { from: `${words}-01`, to: endOfUnit(`${words}-01`, 'month') }
  if (/^-q[1-4]$/.test(rest)) { const from = `${year}-${String(Number(rest[2]) * 3 - 2).padStart(2, '0')}-01`; return { from, to: endOfUnit(from, 'quarter') } }
  if (/^-w\d\d$/.test(rest)) {
    // the first week of a year is the one with its 4th of January
    const from = mondayOf(parseDay(`${year}-01-04`)!) + (Number(rest.slice(2)) - 1) * 7
    return Number(rest.slice(2)) > 0 && writeDay(from + 3).startsWith(year) ? { from: writeDay(from), to: writeDay(from + 6) } : null
  }
  return parseDay(words) === null ? null : { from: words, to: words }
}

/** Null: these words name no days. */
export const periodOf = (words: string, today: string): Days | null => within(() => named(words, today))

function named(words: string, today: string): Days | null {
  const text = words.toLowerCase().replace(/[\s_]+/g, ' ').trim()
  const parts = text.split(/ to (?!date\b)|\.\./)
  if (parts.length === 2) {
    const [first, last] = [named(parts[0]!, today), named(parts[1]!, today)]
    return first && last && first.from <= last.to ? { from: first.from, to: last.to } : null
  }
  const [, inner, count, unit] = SHIFT.exec(text) ?? []
  if (inner !== undefined) {
    const days = named(inner, today)
    return days && shifted(days, unit as PeriodUnit, -(/\d/.test(count!) ? Number(count) : 1))
  }
  if (text === 'today') return { from: today, to: today }
  if (text === 'yesterday' || text === 'tomorrow') { const day = moved(today, 'day', text === 'tomorrow' ? 1 : -1); return { from: day, to: day } }
  return relative(text, today) ?? fixed(text)
}

function relative(text: string, today: string): Days | null {
  const [, which, many, name, toDate] = RELATIVE.exec(text) ?? []
  if (which === undefined) return null
  const unit = name as PeriodUnit
  const now = parseDay(today)!
  const isNow = which === 'this' || which === 'current'
  if (isNow && many !== undefined) return null
  const count = many === undefined ? 1 : Number(many)
  if (count === 0) return null
  if (toDate !== undefined) {
    if (which === 'next') return null
    if (many !== undefined) return daysUpTo(today, unit, count)
    const from = beginOf(now, unit, isNow ? 0 : -1)
    // as far into it as today is into this one
    const to = isNow ? now : unit === 'day' || unit === 'week' ? now - (unit === 'day' ? 1 : 7) : inMonth(monthOf(now) - MONTHS[unit], dayOfMonth(now))
    return { from: writeDay(from), to: writeDay(to) }
  }
  if (isNow) return { from: writeDay(beginOf(now, unit)), to: writeDay(beginOf(now, unit, 1) - 1) }
  if (which === 'next') return { from: writeDay(beginOf(now, unit, 1)), to: writeDay(beginOf(now, unit, 1 + count) - 1) }
  return { from: writeDay(beginOf(now, unit, -count)), to: writeDay(beginOf(now, unit) - 1) }
}
