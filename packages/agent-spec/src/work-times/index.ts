/**
 * How the time of an answer runs while people are not at work (`clock` beside a deadline, docs/agents/approvals.md#only-while-people-work). Without the
 * word all of the time counts, also nights and weekends. `working_days` leaves out the days on which nobody works, and `working_hours` the nights too.
 *
 * When people work says the area. This file only counts: which days are public holidays, whoever asks knows (`isFree`). The Runtime uses it for what really
 * waits, and Studio to show somebody who writes a package what the words come to.
 *
 * All of it goes by the clock on the wall: a day on which the clock changes has 23 hours or 25, and a shift over that night is as long as it really is.
 */
import { clockAt, momentOf } from '../expr/index.ts'
import type { AnswerClock } from '../schema/values.ts'

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type Weekday = (typeof WEEKDAYS)[number]
/** From and until for each day on which somebody works: `{ mon: '09:00-17:00', fri: '09:00-14:00' }`. A shift such as `22:00-06:00` belongs to the day on which it begins. */
export type WorkWeek = Partial<Record<Weekday, string>>
export const USUAL_WEEK: WorkWeek = { mon: '09:00-17:00', tue: '09:00-17:00', wed: '09:00-17:00', thu: '09:00-17:00', fri: '09:00-17:00' }

const HOURS = /^(?:([01]\d|2[0-3]):([0-5]\d))-(?:([01]\d|2[0-3]):([0-5]\d)|(24):(00))$/
/** In minutes of the day. The end of a night shift is behind midnight, so it is more than 1,440. Null: these are no hours. */
export function hoursOf(text: string): { from: number; to: number } | null {
  const found = HOURS.exec(text)
  if (!found) return null
  const [from, to] = [Number(found[1]) * 60 + Number(found[2]), Number(found[3] ?? found[5]) * 60 + Number(found[4] ?? found[6])]
  return from === to ? null : { from, to: to > from ? to : to + 1_440 }
}

export interface WorkCalendar {
  week: WorkWeek
  timeZone: string
  /** A day such as `2027-12-24` on which nobody works, whatever day of the week it is. */
  isFree?(day: string): boolean
}

/** How much of the time between two moments counts, and when so much of it is over. */
export interface AnswerTimes {
  later(from: Date, ms: number): Date
  between(from: Date, to: Date): number
  /** When half of it is over, for a reminder. One that would go out as everybody goes home comes when they are back. */
  middle(from: Date, to: Date): Date
}

/** Every hour counts. */
export const ALL_TIME: AnswerTimes = {
  later: (from, ms) => new Date(from.getTime() + ms),
  between: (from, to) => Math.max(0, to.getTime() - from.getTime()),
  middle: (from, to) => new Date(from.getTime() + Math.floor((to.getTime() - from.getTime()) / 2)),
}

const DAY_MS = 86_400_000
const MINUTE = 60_000_000_000n
const MILLISECOND = 1_000_000n
/** 20 years. Whoever works one hour a week has an answer by then, and a calendar without any working day does not hold up the program. */
const MOST_DAYS = 20 * 366

class Working implements AnswerTimes {
  private readonly clock: AnswerClock
  private readonly calendar: WorkCalendar

  constructor(clock: AnswerClock, calendar: WorkCalendar) {
    this.clock = clock
    this.calendar = calendar
  }

  later(from: Date, ms: number): Date {
    let left = ms
    let at = from.getTime()
    if (left <= 0) return from
    for (const { start, end } of this.from(at)) {
      const begin = Math.max(at, start)
      if (end <= begin) continue
      if (left <= end - begin) return new Date(begin + left)
      left -= end - begin
      at = end
    }
    return new Date(at + left)
  }

  between(from: Date, to: Date): number {
    let [at, sum] = [from.getTime(), 0]
    for (const { start, end } of this.from(at)) {
      if (start >= to.getTime()) break
      const [begin, until] = [Math.max(at, start), Math.min(end, to.getTime())]
      if (until <= begin) continue
      sum += until - begin
      at = until
    }
    return sum
  }

  middle(from: Date, to: Date): Date {
    const all = this.between(from, to)
    if (all === 0) return to
    const half = this.later(from, Math.floor(all / 2)).getTime()
    for (const { start, end } of this.from(half)) if (end > half) return new Date(Math.min(Math.max(half, start), to.getTime()))
    return to
  }

  /** The times that count, in the order in which they begin. The first one can have begun on the day before. */
  private *from(at: number): Generator<{ start: number; end: number }> {
    const { week, timeZone, isFree } = this.calendar
    const first = clockAt(BigInt(at) * MILLISECOND, timeZone).day - 1
    const momentAt = (day: number, minutes: number): number => Number(momentOf({ day: day + Math.floor(minutes / 1_440), time: BigInt(minutes % 1_440) * MINUTE }, timeZone).moment / MILLISECOND)
    for (let day = first; day < first + MOST_DAYS; day++) {
      const hours = week[WEEKDAYS[(((day + 3) % 7) + 7) % 7]!]
      if (hours === undefined || isFree?.(new Date(day * DAY_MS).toISOString().slice(0, 10))) continue
      const { from, to } = this.clock === 'working_days' ? { from: 0, to: 1_440 } : (hoursOf(hours) ?? { from: 0, to: 0 })
      yield { start: momentAt(day, from), end: momentAt(day, to) }
    }
  }
}

/** `clock`: what the package says. Without a word, every hour counts. */
export const answerTimes = (clock: AnswerClock | null | undefined, calendar: WorkCalendar): AnswerTimes => (clock ? new Working(clock, calendar) : ALL_TIME)

/**
 * How much of the calendar such a time can take, asked for as everybody goes home on a Friday: a usual week, without any holiday. For whoever checks a package,
 * which knows no area.
 */
export function overWeekendMs(ms: number, clock: AnswerClock | null | undefined): number {
  // the 1st of January 1971 was a Friday
  const friday = new Date(clock === 'working_days' ? Date.UTC(1971, 0, 2) : Date.UTC(1971, 0, 1, 17))
  return answerTimes(clock, { week: USUAL_WEEK, timeZone: 'UTC' }).later(friday, ms).getTime() - friday.getTime()
}
