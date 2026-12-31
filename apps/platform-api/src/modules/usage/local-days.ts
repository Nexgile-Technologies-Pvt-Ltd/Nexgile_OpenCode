/**
 * Days, weeks and months that begin at midnight in a time zone (CTL-1, docs/cloud/budgets.md). A day has 23 or 25 hours when the clocks change, and
 * begins at 1:00 where they change at midnight.
 */
import type { BudgetPeriod } from '@nexgile/platform-client'

/** The step of `spend_buckets`: every time zone of today is a multiple of it away from UTC, so that every midnight begins one. */
export const QUARTER_MS = 15 * 60_000
const HOUR_MS = 3_600_000

export interface LocalDay {
  year: number
  /** 1 to 12. */
  month: number
  day: number
}

/** From the first moment of a period to the first moment of the next one. */
export interface Span {
  start: Date
  end: Date
}

const formats = new Map<string, Intl.DateTimeFormat | null>()

/** Null for a name that this program does not know (the database may know others): then it is UTC. */
function formatOf(timeZone: string): Intl.DateTimeFormat | null {
  let format = formats.get(timeZone)
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', era: 'short' })
    } catch {
      format = null
    }
    formats.set(timeZone, format)
  }
  return format
}

export function localDayOf(at: Date, timeZone: string): LocalDay {
  const format = formatOf(timeZone)
  if (!format) return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() }
  const parts = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]))
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) }
}

/** The day as a number that grows by one from day to day. */
const dayNumber = (d: LocalDay): number => Date.UTC(d.year, d.month - 1, d.day) / 86_400_000
const dayOfNumber = (n: number): LocalDay => {
  const at = new Date(n * 86_400_000)
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() }
}

/** `2026-12-31`, and back. */
export const dayText = (d: LocalDay): string => new Date(Date.UTC(d.year, d.month - 1, d.day)).toISOString().slice(0, 10)
export function parseDay(text: string): LocalDay {
  const [year, month, day] = text.split('-').map(Number)
  return { year: year!, month: month!, day: day! }
}

/** The first moment of a day in a time zone. */
export function startOfDay(day: LocalDay, timeZone: string): Date {
  const utc = Date.UTC(day.year, day.month - 1, day.day)
  const wanted = dayNumber(day)
  // No time zone is more than 14 hours ahead of UTC, or 12 behind it
  let before = Math.floor((utc - 15 * HOUR_MS) / QUARTER_MS)
  let from = Math.ceil((utc + 13 * HOUR_MS) / QUARTER_MS)
  while (from - before > 1) {
    const middle = Math.floor((before + from) / 2)
    if (dayNumber(localDayOf(new Date(middle * QUARTER_MS), timeZone)) >= wanted) from = middle
    else before = middle
  }
  return new Date(from * QUARTER_MS)
}

/** The day, the week (from Monday) or the month that `at` is in. */
export function spanOf(period: BudgetPeriod, at: Date, timeZone: string): Span {
  const today = localDayOf(at, timeZone)
  const span = (first: LocalDay, next: LocalDay): Span => ({ start: startOfDay(first, timeZone), end: startOfDay(next, timeZone) })
  if (period === 'month') return span({ ...today, day: 1 }, today.month === 12 ? { year: today.year + 1, month: 1, day: 1 } : { year: today.year, month: today.month + 1, day: 1 })
  const n = dayNumber(today)
  // Day 0 (1 January 1970) was a Thursday
  const first = period === 'week' ? n - ((n + 3) % 7) : n
  return span(dayOfNumber(first), dayOfNumber(first + (period === 'week' ? 7 : 1)))
}

/** The quarter of an hour that `at` is in. */
export const quarterOf = (at: Date): Date => new Date(Math.floor(at.getTime() / QUARTER_MS) * QUARTER_MS)

/**
 * What a period will have cost when it goes on as it did: by the share of its time that is over. Null while less than a twentieth of it is over (an hour of a
 * day), when nothing can be said, and when nothing was used.
 */
export function forecast(usedMicrousd: number, span: Span, now: Date): number | null {
  const all = span.end.getTime() - span.start.getTime()
  const over = now.getTime() - span.start.getTime()
  if (usedMicrousd <= 0 || over < all / 20) return null
  return over >= all ? usedMicrousd : Math.round((usedMicrousd * all) / over)
}
