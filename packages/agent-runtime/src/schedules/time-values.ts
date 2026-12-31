/** Values that go with the time for which a start is planned, by the calendar of the schedule's zone. */
export const TIME_VALUES = ['day', 'day_before', 'week_start', 'last_week_start', 'last_week_end', 'month', 'last_month', 'month_start', 'last_month_start', 'last_month_end', 'year', 'moment'] as const
export type TimeValue = (typeof TIME_VALUES)[number]

const DAY_MS = 86_400_000
const dateOf = (at: number): string => new Date(at).toISOString().slice(0, 10)

/** What these are for one planned time. */
export function valuesOfTime(at: Date, timeZone: string): Record<TimeValue, string> {
  const [year, month, date] = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at).split('-').map(Number) as [number, number, number]
  const day = Date.UTC(year, month - 1, date)
  const monday = day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS
  const [first, firstBefore] = [Date.UTC(year, month - 1, 1), Date.UTC(year, month - 2, 1)]
  return {
    day: dateOf(day), day_before: dateOf(day - DAY_MS), week_start: dateOf(monday), last_week_start: dateOf(monday - 7 * DAY_MS), last_week_end: dateOf(monday - DAY_MS),
    month: dateOf(first).slice(0, 7), last_month: dateOf(firstBefore).slice(0, 7), month_start: dateOf(first), last_month_start: dateOf(firstBefore), last_month_end: dateOf(first - DAY_MS), year: String(year), moment: at.toISOString(),
  }
}
