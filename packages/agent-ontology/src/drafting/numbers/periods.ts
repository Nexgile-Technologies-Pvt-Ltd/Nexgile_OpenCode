/**
 * The times by which a view counts, read out of its answer: `2026-11-01` in a column of months is November 2026. A number is only held against its place for a time that is over, because of
 * the month that goes on both can say something else a second later.
 */
import type { Unit } from '../../from-models/days.ts'
import type { DayShown } from '../../from-queries/index.ts'

/** The first and the last day. */
export interface Days { from: string; to: string }

const DAY_MS = 86_400_000
const written = (at: number): string => new Date(at).toISOString().slice(0, 10)
export const laterBy = (day: string, days: number): string => written(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS)
const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(`${text}T00:00:00Z`)) && written(Date.parse(`${text}T00:00:00Z`)) === text
const two = (n: number): string => String(n).padStart(2, '0')

/** The whole unit that begins on this day. Null: nothing begins on it. */
function unitFrom(day: string, unit: Unit): Days | null {
  const [year, month] = [Number(day.slice(0, 4)), Number(day.slice(5, 7))]
  if (unit === 'day') return { from: day, to: day }
  if (unit === 'week') return { from: day, to: laterBy(day, 6) }
  if (!day.endsWith('-01') || (unit === 'quarter' && month % 3 !== 1) || (unit === 'year' && month !== 1)) return null
  const months = unit === 'month' ? 1 : unit === 'quarter' ? 3 : 12
  return { from: day, to: written(Date.UTC(year, month - 1 + months, 0)) }
}
function unitUpTo(day: string, unit: Unit): Days | null {
  if (unit === 'day') return { from: day, to: day }
  if (unit === 'week') return { from: laterBy(day, -6), to: day }
  const months = unit === 'month' ? 1 : unit === 'quarter' ? 3 : 12
  const next = laterBy(day, 1)
  const found = unitFrom(written(Date.UTC(Number(next.slice(0, 4)), Number(next.slice(5, 7)) - 1 - months, 1)), unit)
  return found?.to === day ? found : null
}
const ofYear = (year: string): Days | null => (/^\d{4}$/.test(year) ? { from: `${year}-01-01`, to: `${year}-12-31` } : null)
function ofMonth(year: string, month: string): Days | null {
  const day = `${year}-${two(Number(month))}-01`
  return /^\d{4}$/.test(year) && /^\d{1,2}$/.test(month) && isDay(day) ? unitFrom(day, 'month') : null
}
/** A number as databases write it: `2026`, `2026.0`. */
const whole = (text: string | null | undefined): string => (text ?? '').trim().replace(/\.0+$/, '')

/** The time of one line of an answer. Null: it says none, or none that can be read. */
export function daysOf(shown: DayShown, unit: Unit, valueOf: (column: string) => string | null | undefined): Days | null {
  if (!('in' in shown)) return shown.month === undefined ? ofYear(whole(valueOf(shown.year))) : ofMonth(whole(valueOf(shown.year)), whole(valueOf(shown.month)))
  const text = (valueOf(shown.in) ?? '').trim()
  switch (shown.written) {
    // a day that a system keeps as 20261104
    case 'first': { const day = text.slice(0, 10).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'); return isDay(day) ? unitFrom(day, unit) : null }
    case 'last': { const day = text.slice(0, 10); return isDay(day) ? unitUpTo(day, unit) : null }
    case 'YYYY': case 'YYYY as a number': return ofYear(whole(text))
    default: { const [, year, month] = /^(\d{4})-?(\d{2})$/.exec(whole(text)) ?? []; return year && month ? ofMonth(year, month) : null }
  }
}

/** A month of 30 days on average: how long ago a place had its last line. */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
