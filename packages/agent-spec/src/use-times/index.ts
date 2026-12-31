/**
 * The time that a report is about, and the one beside it (SEE-4, #2197), in days of the calendar of the area, both with their last day. Nothing here
 * knows a clock or a zone: whoever asks says which day it is. The Runtime uses it for the reports of an area, and Studio for those over all Runtimes.
 */

/** In the order in which a page offers them. `this_…` ends today, and so do the last days and months. */
export const USE_TIMES = [
  'today', 'yesterday', 'this_week', 'last_week', '7_days', '30_days', '90_days', 'this_month', 'last_month', 'this_quarter', 'last_quarter', '6_months', '12_months',
] as const
export type UseTime = (typeof USE_TIMES)[number]

/** `before`: the time right before it. `year_ago`: the same days a year ago, and of a week the 52 weeks before, so that Mondays stand beside Mondays. */
export const USE_BESIDE = ['before', 'year_ago'] as const
export type UseBeside = (typeof USE_BESIDE)[number]

export interface Days {
  from: string
  /** The last one, and it is in the report. */
  to: string
}

const parts = (day: string): [year: number, month: number, day: number] => day.split('-').map(Number) as [number, number, number]
const dayOf = (year: number, month: number, day: number): string => new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10)
const lengthOf = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate()
const dayAfter = (day: string, days: number): string => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10)
const least = (a: string, b: string): string => (a < b ? a : b)

/** How many days it has. */
export const daysIn = ({ from, to }: Days): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1

/** The same day so many months later, or the last one of a month that is shorter. */
export function monthsLater(day: string, months: number): string {
  const [year, month, date] = parts(day)
  const first = new Date(Date.UTC(year, month - 1 + months, 1))
  const [y, m] = [first.getUTCFullYear(), first.getUTCMonth() + 1]
  return dayOf(y, m, Math.min(date, lengthOf(y, m)))
}
const lastOfMonth = (day: string): string => {
  const [year, month] = parts(day)
  return dayOf(year, month, lengthOf(year, month))
}
const firstOfMonth = (day: string): string => `${day.slice(0, 7)}-01`
/** A week begins on Monday, also the one over New Year. */
const mondayOf = (day: string): string => dayAfter(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7))
const firstOfQuarter = (day: string): string => {
  const [year, month] = parts(day)
  return dayOf(year, month - ((month - 1) % 3), 1)
}

/** The days of a time that has a name. */
export function daysOf(time: UseTime, today: string): Days {
  const wholeBefore = (first: string): string => dayAfter(first, -1)
  switch (time) {
    case 'today': return { from: today, to: today }
    case 'yesterday': return { from: dayAfter(today, -1), to: dayAfter(today, -1) }
    case 'this_week': return { from: mondayOf(today), to: today }
    case 'last_week': return { from: dayAfter(mondayOf(today), -7), to: wholeBefore(mondayOf(today)) }
    case '7_days': return { from: dayAfter(today, -6), to: today }
    case '30_days': return { from: dayAfter(today, -29), to: today }
    case '90_days': return { from: dayAfter(today, -89), to: today }
    case 'this_month': return { from: firstOfMonth(today), to: today }
    case 'last_month': return { from: monthsLater(firstOfMonth(today), -1), to: wholeBefore(firstOfMonth(today)) }
    case 'this_quarter': return { from: firstOfQuarter(today), to: today }
    case 'last_quarter': return { from: monthsLater(firstOfQuarter(today), -3), to: wholeBefore(firstOfQuarter(today)) }
    // this month and those before it, so that a report by month has six or twelve whole lines and no half one at its beginning
    case '6_months': return { from: monthsLater(firstOfMonth(today), -5), to: today }
    case '12_months': return { from: monthsLater(firstOfMonth(today), -11), to: today }
  }
}

/** The days of a month of the calendar, such as `2026-12`, until today when it is not over. */
export const daysOfMonth = (month: string, today: string): Days => ({ from: `${month}-01`, to: least(lastOfMonth(`${month}-01`), today) })

/**
 * How many months of the calendar a time has that begins on the first day of one: the whole months, and for one that runs until today those that have
 * begun. Null: it is not made of months.
 */
function monthsIn({ from, to }: Days, today: string): number | null {
  if (!from.endsWith('-01') || daysIn({ from, to }) === 1) return null
  if (to !== lastOfMonth(to) && to !== today) return null
  const [[y1, m1], [y2, m2]] = [parts(from), parts(to)]
  return y2 * 12 + m2 - (y1 * 12 + m1) + 1
}
const isWeeks = ({ from, to }: Days, today: string): boolean => mondayOf(from) === from && (daysIn({ from, to }) % 7 === 0 || to === today)

/**
 * The days beside these. The time before is fair: a month until the 12th stands beside the one before it until its 12th, a week until Wednesday beside
 * the last one until Wednesday, a quarter beside a quarter, and any other days beside as many right before them. A month that is over stands beside
 * the whole month before it, however many days that has.
 */
export function daysBeside(beside: UseBeside, time: UseTime | null, days: Days, today: string): Days {
  const { from, to } = days
  const byWeeks = time === null ? isWeeks(days, today) : time === 'this_week' || time === 'last_week'
  if (beside === 'year_ago') return byWeeks ? { from: dayAfter(from, -364), to: dayAfter(to, -364) } : back(days, 12)
  if (time === 'this_week') return { from: dayAfter(from, -7), to: dayAfter(to, -7) }
  if (time === '6_months' || time === '12_months') return back(days, time === '6_months' ? 6 : 12)
  // seven days that begin on the first of a month are seven days
  if (time === null || time.endsWith('_month') || time.endsWith('_quarter')) {
    const months = time === 'this_quarter' ? 3 : monthsIn(days, today)
    if (months !== null) return back(days, months)
    // the first day of a month or of a quarter, on that day
    if (time === 'this_month') return back(days, 1)
  }
  return { from: dayAfter(from, -daysIn(days)), to: dayAfter(from, -1) }
}

/** So many months of the calendar earlier. The end of a month stays one. */
function back({ from, to }: Days, months: number): Days {
  const end = monthsLater(to, -months)
  return { from: monthsLater(from, -months), to: to === lastOfMonth(to) && from.endsWith('-01') ? lastOfMonth(end) : end }
}
