/**
 * When a planned pause holds: once, from one moment to another, or each week between two times on the clock of the area.
 *
 * On the two nights on which the clock changes:
 *
 * - A time that does not exist comes later by what the clock leaves out: 02:30 comes at 03:30.
 * - Of a time that comes twice, the pause begins with the first one and ends with the second. So it is never shorter than somebody reads it: the system can
 *   still be away in the hour that comes once more.
 */
import { clockAt, momentOf } from '@nexgile/agent-spec/expr'

/** Which of the same days in a month: the first, the second, the third, the fourth or the last one. */
export const WEEKS_OF_MONTH = ['first', 'second', 'third', 'fourth', 'last'] as const
export type WeekOfMonth = (typeof WEEKS_OF_MONTH)[number]

export interface EachWeek {
  /** The days on which it begins: 1 is Monday, 7 is Sunday. */
  days: readonly number[]
  /** `02:00` on the clock of the area. */
  from: string
  /** Not later than `from`: on the next day. So it lasts a day at most. */
  to: string
  /** Only these weeks of a month, such as the second Tuesday. Null: each week. */
  weeks: readonly WeekOfMonth[] | null
}
export type PlannedTimes = { once: { from: Date; to: Date } } | { eachWeek: EachWeek }

export interface PauseWindow {
  from: Date
  to: Date
}

const MINUTE_MS = 60_000
const DAY_MINUTES = 1440
/** The fifth week is there in a month in three, and the clock can move a window. */
const MOST_DAYS = 80
/** By an hour, and by half of one on Lord Howe Island. */
const COMES_AGAIN_MINUTES = [60, 30]

const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
const NANOS_OF_MS = 1_000_000n
const clockOf = (at: number, zone: string): { day: number; minutes: number } => {
  const { day, time } = clockAt(BigInt(at) * NANOS_OF_MS, zone)
  return { day, minutes: Number(time / (60_000n * NANOS_OF_MS)) }
}
const momentAt = (day: number, minutes: number, zone: string): number =>
  Number(momentOf({ day: day + Math.floor(minutes / DAY_MINUTES), time: BigInt(minutes % DAY_MINUTES) * 60_000n * NANOS_OF_MS }, zone).moment / NANOS_OF_MS)

/** The last of the moments at which the clock shows this. */
function lastMomentAt(day: number, minutes: number, zone: string): number {
  const first = momentAt(day, minutes, zone)
  const shown = clockOf(first, zone)
  const again = COMES_AGAIN_MINUTES.map((more) => first + more * MINUTE_MS).find((at) => {
    const clock = clockOf(at, zone)
    return clock.day === shown.day && clock.minutes === shown.minutes
  })
  return again ?? first
}

/** `day` as days since 1970, which was a Thursday. */
const weekdayOf = (day: number): number => ((((day + 3) % 7) + 7) % 7) + 1

function isPlanned({ days, weeks }: EachWeek, day: number): boolean {
  if (!days.includes(weekdayOf(day))) return false
  if (weeks === null) return true
  const at = new Date(day * DAY_MINUTES * MINUTE_MS)
  const ofMonth = at.getUTCDate()
  const isLast = new Date(at.getTime() + 7 * DAY_MINUTES * MINUTE_MS).getUTCMonth() !== at.getUTCMonth()
  return weeks.some((week) => (week === 'last' ? isLast : WEEKS_OF_MONTH.indexOf(week) === Math.ceil(ofMonth / 7) - 1))
}

function windowOf({ from, to }: EachWeek, day: number, zone: string): PauseWindow {
  const [begins, ends] = [minutesOf(from), minutesOf(to)]
  const lasts = ends > begins ? ends - begins : ends - begins + DAY_MINUTES
  const first = momentAt(day, begins, zone)
  const last = lastMomentAt(day, begins + lasts, zone)
  // 02:00 to 03:00 in the night that has no such hour: the work over there is done all the same, an hour later
  return { from: new Date(first), to: new Date(last > first ? last : first + lasts * MINUTE_MS) }
}

/** The windows that end after `now`, from the one that holds or comes next on. */
function* windowsFrom(times: PlannedTimes, zone: string, now: Date): Generator<PauseWindow> {
  if ('once' in times) {
    if (times.once.to > now) yield times.once
    return
  }
  // the one of yesterday can go on until today, and the one of the day before where the clock of the zone jumps
  const today = clockOf(now.getTime(), zone).day
  for (let day = today - 2; day < today + MOST_DAYS; day++) {
    if (!isPlanned(times.eachWeek, day)) continue
    const window = windowOf(times.eachWeek, day, zone)
    if (window.to > now) yield window
  }
}

/** The one that holds at `now`, or null. Of two that touch each other, such as a whole day after another, the earlier one until its end. */
export function pauseAt(times: PlannedTimes, zone: string, now: Date): PauseWindow | null {
  for (const window of windowsFrom(times, zone, now)) return window.from <= now ? window : null
  return null
}

/** The first `most` that end after `now`. Empty: it never comes any more. */
export const nextPauses = (times: PlannedTimes, zone: string, now: Date, most: number): PauseWindow[] => [...windowsFrom(times, zone, now).take(most)]

/** `Sunday, 10 January 2027 at 06:00 (Europe/Berlin)`, for a sentence that a person or a model reads. */
export const untilWords = (until: string, timeZone: string): string =>
  `${new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'full', timeStyle: 'short', hourCycle: 'h23' }).format(new Date(until))} (${timeZone})`
