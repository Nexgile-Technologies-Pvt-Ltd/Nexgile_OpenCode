/**
 * The times of a schedule in its time zone, also on the days on which the clock changes:
 *
 * - A time that does not exist comes later by what the clock leaves out: 02:30 comes at 03:30.
 * - A time that comes twice counts once, the first time.
 * - A schedule of every hour, such as "every 20 minutes", goes by the time that passes. So it has no gap and does not wait.
 *
 * A schedule of an area (FLW-1) can have several lines, such as 07:00 and 13:30, the last day of the month (`L`), and days on which nothing starts.
 * Which day it is says the wall clock of its zone, also when the time comes later because the clock changes.
 *
 * Only the zone comes from the system. The library that Studio has for schedules leaves out an hour in autumn, and asked in that hour it gives
 * a time that is over: a start would come again and again.
 */
import { holidayOn, type Words } from '@nexgile/agent-spec/holidays'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
/** The 29th of February can be eight years away. */
const MOST_DAYS = 9 * 366

/** Days on which a schedule starts nothing. */
export interface DaysLeftOut {
  /** Those of a place, such as `de-be` (`@nexgile/agent-spec/holidays`). */
  holidays?: string
  /** Days of its own: `2026-12-31`. */
  days?: readonly string[]
}

export interface Schedule {
  /** Five fields, as `cronProblem` of the package's schema lets them through, or several lines of them. In a line, the day of the month can be `L`, the last one. */
  cron: string | readonly string[]
  timeZone: string
  leaveOut?: DaysLeftOut
}

const linesOf = ({ cron }: Schedule): readonly string[] => (typeof cron === 'string' ? [cron] : cron)

/** Why nothing starts on a day: the name of a holiday, or that somebody has named the day. */
export type LeftOutBy = { holiday: Words } | 'own_day'

function leftOutBy(day: number, { holidays, days }: DaysLeftOut = {}): LeftOutBy | null {
  if (days?.includes(new Date(day).toISOString().slice(0, 10))) return 'own_day'
  const holiday = holidays === undefined ? null : holidayOn(holidays, day)
  return holiday && { holiday }
}

const LAST_DAY = 'L'
const FIELDS = [
  { first: 0, last: 59, names: '' },
  { first: 0, last: 23, names: '' },
  { first: 1, last: 31, names: '' },
  { first: 1, last: 12, names: 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC' },
  { first: 0, last: 7, names: 'SUN MON TUE WED THU FRI SAT' },
] as const

/** The numbers of a field: `*`, `5`, `MON-FRI`, `10-50/20`, `5/15` (from 5 on), and lists of them. */
function numbersOf(field: string, { first, last, names }: (typeof FIELDS)[number]): number[] {
  const numberOf = (word: string): number => (/^\d+$/.test(word) ? Number(word) : names.split(' ').indexOf(word.toUpperCase()) + first)
  const found = new Set<number>()
  for (const part of field.split(',')) {
    if (part === LAST_DAY) continue
    const [range = '', step] = part.split('/')
    const [from = '', to] = range.split('-')
    const start = from === '*' ? first : numberOf(from)
    // The seventh day of the week is Sunday again, so a star ends at the sixth
    const end = from === '*' ? Math.min(last, names.length > 0 && last === 7 ? 6 : last) : to !== undefined ? numberOf(to) : step !== undefined ? last : start
    for (let at = start; at <= end; at += Number(step ?? 1)) found.add(at)
  }
  return [...found].sort((a, b) => a - b)
}

/** A day or a time on a wall clock, in milliseconds as if the zone were UTC. */
type Wall = number

class Reader {
  private readonly minutes: number[]
  private readonly hours: number[]
  private readonly isDay: (day: Date) => boolean
  private readonly isEveryHour: boolean
  private readonly format: Intl.DateTimeFormat
  /** The days that were asked for last: a schedule of every minute asks for the same ones all the time. */
  private readonly known = new Map<Wall, number[]>()

  constructor(cron: string, timeZone: string, leaveOut?: DaysLeftOut) {
    const fields = cron.trim().split(/ +/)
    const isLastDay = fields[2]!.split(',').includes(LAST_DAY)
    const [minutes, hours, days, months, weekdays] = fields.map((field, index) => numbersOf(field, FIELDS[index]!)) as [number[], number[], number[], number[], number[]]
    this.minutes = minutes
    this.hours = hours
    this.isEveryHour = hours.length === 24
    const eitherDay = fields[2] !== '*' && fields[4] !== '*'
    this.isDay = (day) => {
      if (!months.includes(day.getUTCMonth() + 1)) return false
      const byMonth = days.includes(day.getUTCDate()) || (isLastDay && new Date(day.getTime() + DAY_MS).getUTCDate() === 1)
      const byWeek = weekdays.some((one) => one % 7 === day.getUTCDay())
      return (eitherDay ? byMonth || byWeek : byMonth && byWeek) && leftOutBy(day.getTime(), leaveOut) === null
    }
    this.format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
  }

  /** What a wall clock shows at a moment. */
  wallAt(at: number): Wall {
    const found: Record<string, number> = {}
    for (const { type, value } of this.format.formatToParts(at)) if (type !== 'literal') found[type] = Number(value)
    return Date.UTC(found.year!, found.month! - 1, found.day, found.hour, found.minute)
  }

  /** The moments of one day on the wall clock, in their order. */
  timesOf(day: Wall): number[] {
    if (!this.isDay(new Date(day))) return []
    const known = this.known.get(day)
    if (known) return known
    const times = this.momentsOf(day)
    this.known.set(day, times)
    if (this.known.size > 4) this.known.delete(this.known.keys().next().value!)
    return times
  }

  private momentsOf(day: Wall): number[] {
    const before = this.aheadAt(day - DAY_MS)
    const after = this.aheadAt(day + 2 * DAY_MS)
    if (before !== after && this.isEveryHour) return this.minutesThatPass(day, before, after)
    const times = this.hours.flatMap((hour) => this.minutes.map((minute) => day + hour * HOUR_MS + minute * MINUTE_MS))
    if (before === after) return times.map((time) => time - before)
    // 02:15 that does not exist and 03:15 are one moment
    return [...new Set(times.map((time) => this.momentOf(time, before, after)))].sort((a, b) => a - b)
  }

  private minutesThatPass(day: Wall, before: number, after: number): number[] {
    const found: number[] = []
    const end = this.momentOf(day + DAY_MS, before, after)
    for (let at = this.momentOf(day, before, after); at < end; at += MINUTE_MS) if (this.minutes.includes(new Date(this.wallAt(at)).getUTCMinutes())) found.push(at)
    return found
  }

  private momentOf(time: Wall, before: number, after: number): number {
    // Of two moments the first one, and for none what the clock would show without the change
    return this.wallAt(time - before) !== time && this.wallAt(time - after) === time ? time - after : time - before
  }

  /** By how much the wall clock is ahead of UTC. */
  private aheadAt(at: number): number {
    return this.wallAt(at) - at
  }
}

const readers = new Map<string, Reader>()
/** One for each line. */
function readersOf(schedule: Schedule): Reader[] {
  const { timeZone, leaveOut } = schedule
  return linesOf(schedule).map((line) => {
    const key = `${timeZone} ${line} ${leaveOut ? JSON.stringify(leaveOut) : ''}`
    let reader = readers.get(key)
    if (!reader) readers.set(key, (reader = new Reader(line, timeZone, leaveOut)))
    // the program lives for years, and people try times in a form
    if (readers.size > 5_000) readers.delete(readers.keys().next().value!)
    return reader
  })
}
const dayOf = (time: Wall): Wall => Math.floor(time / DAY_MS) * DAY_MS

function nextOfLine(reader: Reader, after: number): number | null {
  // The day before can end after midnight, when the clock leaves that hour out
  const first = dayOf(reader.wallAt(after)) - DAY_MS
  for (let days = 0; days < MOST_DAYS; days++) {
    const found = reader.timesOf(first + days * DAY_MS).find((at) => at > after)
    if (found !== undefined) return found
  }
  return null
}

function lastOfLine(reader: Reader, due: number, now: number): number {
  const last = dayOf(reader.wallAt(due)) - DAY_MS
  for (let day = dayOf(reader.wallAt(now)); day >= last; day -= DAY_MS) {
    const found = reader.timesOf(day).findLast((at) => at <= now)
    if (found !== undefined) return found
  }
  return due
}

/** The first time after `after`, or null when there is none, as for the 31st of February. */
export function nextTime(schedule: Schedule, after: Date): Date | null {
  const found = readersOf(schedule).flatMap((reader) => nextOfLine(reader, after.getTime()) ?? [])
  return found.length === 0 ? null : new Date(Math.min(...found))
}

/** The last time that is not after `now`, when `due` is one of them. */
export const lastTime = (schedule: Schedule, due: Date, now: Date): Date =>
  new Date(Math.max(due.getTime(), ...readersOf(schedule).map((reader) => lastOfLine(reader, due.getTime(), now.getTime()))))

/** The times from `due` on, up to `now`, when `due` is one of them. The last `most` of them, and how many there are in all: no more than `MOST_COUNTED` are counted. */
export function timesUntil(schedule: Schedule, due: Date, now: Date, most: number): { times: Date[]; all: number } {
  const times: Date[] = []
  let all = 0
  for (let at: Date | null = due; at && at.getTime() <= now.getTime() && all < MOST_COUNTED; at = nextTime(schedule, at)) {
    all++
    times.push(at)
    if (times.length > most) times.shift()
  }
  return { times, all }
}
/** A schedule of every minute has as many in a week. */
const MOST_COUNTED = 10_080

export interface PlannedTime {
  at: Date
  /** Null: it starts. */
  leftOut: LeftOutBy | null
}

/** The next times for whoever looks at a schedule: `most` that start, and those between them that are left out. */
export function plannedTimes(schedule: Schedule, after: Date, most: number): PlannedTime[] {
  const { leaveOut, ...everyDay } = schedule
  const [reader] = readersOf(everyDay)
  const found: PlannedTime[] = []
  let starts = 0
  // a schedule whose every day is left out has no end
  for (let at = nextTime(everyDay, after); at && starts < most && found.length < most * 20; at = nextTime(everyDay, at)) {
    const day = dayOf(reader!.wallAt(at.getTime()))
    // where the clock leaves out the last hour of a day, 23:30 comes at 00:30 and belongs to the day before
    const leftOut = nextTime(schedule, new Date(at.getTime() - 1))?.getTime() === at.getTime() ? null : (leftOutBy(day, leaveOut) ?? leftOutBy(day - DAY_MS, leaveOut))
    found.push({ at, leftOut })
    if (!leftOut) starts++
  }
  return found
}
