/** The time that the overview counts (SEE-6): its steps for the chart, and as long a time before. All in the time zone of whoever asks, also over a day of 23 or 25 hours. */
import type { AuditOverviewStep } from '@nexgile/platform-client'
import { localDayOf, type LocalDay, startOfDay } from '../../modules/usage/local-days.ts'

export interface Span {
  from: Date
  to: Date
}
export interface AskedTime extends Span {
  timeZone: string
  step: AuditOverviewStep
  /** Each step in its order; the first and the last one are cut at the ends of the time. */
  steps: Span[]
}

/** More days than this are shown by week, more than half a year by month. */
const DAYS_BY_DAY = 62
const DAYS_BY_WEEK = 184

/** The day as a number that grows by one from day to day. */
const numberOf = (day: LocalDay): number => Date.UTC(day.year, day.month - 1, day.day) / 86_400_000
const dayOf = (number: number): LocalDay => {
  const at = new Date(number * 86_400_000)
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() }
}
const startOf = (number: number, timeZone: string): Date => startOfDay(dayOf(number), timeZone)
const numberAt = (at: Date, timeZone: string): number => numberOf(localDayOf(at, timeZone))

/** The number of the first day after the step that `day` is in. */
function next(day: number, step: AuditOverviewStep): number {
  if (step === 'day') return day + 1
  // day 0 (1 January 1970) was a Thursday, and a week begins on Monday
  if (step === 'week') return day - ((day + 3) % 7) + 7
  const { year, month } = dayOf(day)
  return Date.UTC(year, month, 1) / 86_400_000
}

export function askedTime({ from, to }: Span, timeZone: string): AskedTime {
  const last = new Date(Math.max(from.getTime(), to.getTime() - 1))
  const days = numberAt(last, timeZone) - numberAt(from, timeZone) + 1
  const step = days <= DAYS_BY_DAY ? 'day' : days <= DAYS_BY_WEEK ? 'week' : 'month'
  const steps: Span[] = []
  for (let day = numberAt(from, timeZone), start = from; start < to; ) {
    day = next(day, step)
    const end = startOf(day, timeZone)
    steps.push({ from: start, to: end < to ? end : to })
    start = end
  }
  return { from, to, timeZone, step, steps }
}

/** The same moment so many days earlier, by the clock of the time zone. */
function earlier(at: Date, days: number, timeZone: string): Date {
  const day = numberAt(at, timeZone)
  const [start, end] = [startOf(day - days, timeZone), startOf(day - days + 1, timeZone)]
  return new Date(Math.min(start.getTime() + (at.getTime() - startOf(day, timeZone).getTime()), end.getTime()))
}

/**
 * As many days before. A time that is not over yet is held against the same part of the time before: "the last 7 days" at ten in the morning against the seven
 * days before them until ten in the morning, or today would always look quiet.
 */
export function timeBefore({ from, to }: Span, timeZone: string, now: Date): Span {
  const isAtMidnight = (at: Date) => startOf(numberAt(at, timeZone), timeZone).getTime() === at.getTime()
  const until = to > now && now > from ? now : to
  if (!isAtMidnight(from)) return { from: new Date(from.getTime() - (to.getTime() - from.getTime())), to: new Date(until.getTime() - (to.getTime() - from.getTime())) }
  const days = Math.max(1, numberAt(new Date(Math.max(from.getTime(), to.getTime() - 1)), timeZone) - numberAt(from, timeZone) + 1)
  return { from: earlier(from, days, timeZone), to: until.getTime() === to.getTime() && isAtMidnight(to) ? earlier(to, days, timeZone) : earlier(until, days, timeZone) }
}

export interface Pieces {
  /** Days of UTC that lie in the time as a whole, as `YYYY-MM-DD`, each with the number of the step that its noon is in. */
  days: Array<{ day: string; step: number }>
  /** What is left of the time at its ends. */
  parts: Array<Span & { step: number }>
  /** Hours of these days that belong to another step: the last hour of a day of UTC is the next day in Berlin. */
  moved: Array<Span & { step: number; not: number }>
}

/** Which days can come from the counts of the days, and which parts of the time have to come from the log itself. */
export function piecesOf(steps: readonly Span[]): Pieces {
  const DAY = 86_400_000
  const pieces: Pieces = { days: [], parts: [], moved: [] }
  const [start, end] = [steps[0]!.from.getTime(), steps.at(-1)!.to.getTime()]
  const [first, last] = [Math.ceil(start / DAY), Math.floor(end / DAY)]
  /** The parts of each step that lie in a time, with the number of the step. */
  const within = (from: number, to: number) => steps.flatMap((one, step) => {
    const [a, b] = [Math.max(from, one.from.getTime()), Math.min(to, one.to.getTime())]
    return a < b ? [{ from: new Date(a), to: new Date(b), step }] : []
  })
  if (last <= first) return { ...pieces, parts: within(start, end) }
  pieces.parts.push(...within(start, first * DAY), ...within(last * DAY, end))
  for (let day = first; day < last; day++) {
    const own = within(day * DAY, (day + 1) * DAY)
    const { step } = own.find(({ to }) => to.getTime() > (day + 0.5) * DAY)!
    pieces.days.push({ day: new Date(day * DAY).toISOString().slice(0, 10), step })
    pieces.moved.push(...own.filter((one) => one.step !== step).map((one) => ({ ...one, not: step })))
  }
  return pieces
}
