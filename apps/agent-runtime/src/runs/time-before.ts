/**
 * The time before, beside which the numbers of the runs stand (SEE-3, #2196). It is fair: the same length, and until the same time of the clock. So
 * "today until 10:14" stands beside yesterday until 10:14, seven days beside the seven before them, and a month beside the month before it, also when
 * the clocks were changed in between or a month is shorter.
 */
import { dayOf, sameClockBefore, windowOf } from '@nexgile/agent-runtime/ledger'
import { edgesOf, type FinderQuery, LAST, type Period } from './finder.ts'

/** `before`: the time right before this one. `year_ago`: the same days a year ago. */
export const AGAINST = ['before', 'year_ago'] as const
export type Against = (typeof AGAINST)[number]

/** How far back it lies: so many days or months of the calendar, or so many milliseconds for a time that is no whole days. */
export type StepBack = { days: number } | { months: number } | { ms: number }

type Asked = Pick<FinderQuery, 'last' | 'from' | 'to'>

const DAY_MS = 86_400_000
const daysFrom = (first: string, last: string): number => Math.round((Date.parse(last) - Date.parse(first)) / DAY_MS)
const isFirstOfMonth = (day: string): boolean => day.endsWith('-01')
const monthOf = (day: string): number => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7))

/**
 * How far back the time before lies of the time between `start` and `end`. Null: there is none, because the filter names no beginning, or because
 * everything that it asks for is still to come.
 */
export function stepBackOf(against: Against, { last, from }: Asked, { start, end }: { start: Date; end: Date }, timeZone: string, now: Date): StepBack | null {
  if ((last === undefined && from === undefined) || start >= now) return null
  if (against === 'year_ago') return { months: 12 }
  if (last !== undefined) return { days: last === '24h' ? 1 : LAST[last].times }
  const isMidnight = (at: Date): boolean => windowOf('day', at, timeZone, null).start!.getTime() === at.getTime()
  if (!isMidnight(start) || !isMidnight(end)) return { ms: Math.min(end.getTime(), now.getTime()) - start.getTime() }
  // whole days: a time with a clock change in it has as many of them as the one before it, and not as many hours
  const [first, after, today] = [dayOf(start, timeZone), dayOf(end, timeZone), dayOf(now, timeZone)]
  const days = daysFrom(first, after)
  // whole months, the last one maybe until today only. The first day of a month alone is a day
  if (days > 1 && isFirstOfMonth(first) && (isFirstOfMonth(after) || after > today)) return { months: monthOf(after) + (isFirstOfMonth(after) ? 0 : 1) - monthOf(first) }
  return { days }
}

/** The moment that lies so far back. */
export const stepBack = (step: StepBack, at: Date, timeZone: string): Date => ('ms' in step ? new Date(at.getTime() - step.ms) : sameClockBefore(at, step, timeZone))

/**
 * The bars of the time before, for those between `edges`. The first lies before the first, and so on, so that both can stand on top of each other. What
 * is still to come of the last ones is missing before, too. A month before that has more days gets more bars than this one.
 */
export function edgesBefore(step: StepBack, edges: readonly Date[], per: Period, timeZone: string, now: Date): Date[] {
  const end = new Date(Math.min(edges.at(-1)!.getTime(), now.getTime()))
  const shifted = [...edges.filter((at) => at < end), end].map((at) => stepBack(step, at, timeZone))
  // where the clock was put forward between two of them, both can be the same moment, and the bar between them is empty
  const [before, over] = [shifted.at(-2)!, shifted.at(-1)!]
  return 'months' in step && over > before ? [...shifted.slice(0, -2), ...edgesOf(before, over, per, timeZone)] : shifted
}
