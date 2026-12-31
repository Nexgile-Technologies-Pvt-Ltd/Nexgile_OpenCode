/** The time that the numbers above the list of the changes are about (SEE-6): days of the area, their steps for the chart, and as long a time before. */
import { dayAfter, dayOf, sameClockBefore } from '../ledger/index.ts'
import { spanOf } from '../evidence/files.ts'
import type { Span } from '../store/index.ts'

export const STEPS = ['day', 'week', 'month'] as const
export type Step = (typeof STEPS)[number]
/** More days than this are shown by week, more than half a year by month. */
const DAYS_BY_DAY = 62
const DAYS_BY_WEEK = 184

const DAY_MS = 86_400_000
const numberOf = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY_MS
export const daysIn = (from: string, to: string): number => numberOf(to) - numberOf(from) + 1

/** The last day of the step that `day` is in. */
function lastOf(day: string, step: Step): string {
  if (step === 'day') return day
  // day 0 (1 January 1970) was a Thursday, and a week begins on Monday
  if (step === 'week') return dayAfter(day, 6 - ((numberOf(day) + 3) % 7))
  const [year, month] = day.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
}

/** Each step in its order, with its first and its last day. The first and the last one can be cut short. */
export function stepsOf(from: string, to: string): { step: Step; steps: Array<{ from: string; to: string }> } {
  const days = daysIn(from, to)
  const step: Step = days <= DAYS_BY_DAY ? 'day' : days <= DAYS_BY_WEEK ? 'week' : 'month'
  const steps: Array<{ from: string; to: string }> = []
  for (let day = from; day <= to; ) {
    const last = lastOf(day, step)
    steps.push({ from: day, to: last < to ? last : to })
    day = dayAfter(last, 1)
  }
  return { step, steps }
}

/**
 * As many days before. A time that is not over yet is held against the same part of the time before: "the last 7 days" at ten in the morning against the seven
 * days before them until ten in the morning, or today would always look quiet.
 */
export function timeBefore({ from, to }: { from: string; to: string }, timeZone: string, now: Date): { from: string; to: string; span: Span } {
  const days = daysIn(from, to)
  const before = { from: dayAfter(from, -days), to: dayAfter(to, -days) }
  const span = spanOf(before, timeZone)
  return { ...before, span: dayOf(now, timeZone) === to ? { from: span.from, to: sameClockBefore(now, { days }, timeZone) } : span }
}
