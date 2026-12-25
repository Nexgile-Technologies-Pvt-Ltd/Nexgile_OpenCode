/**
 * The times of a schedule in its time zone, also on the days on which the clock changes:
 *
 * - A time that does not exist comes later by what the clock leaves out: 02:30 comes at 03:30.
 * - A time that comes twice counts once, the first time.
 * - A schedule of every hour, such as "every 20 minutes", goes by the time that passes. So it has no gap and does not wait.
 *
 * Only the zone comes from the system. The library that Studio has for schedules leaves out an hour in autumn, and asked in that hour it gives
 * a time that is over: a start would come again and again.
 */
const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
/** The 29th of February can be eight years away. */
const MOST_DAYS = 9 * 366

export interface Schedule {
  /** Five fields, as `cronProblem` of the package's schema lets them through. */
  cron: string
  timeZone: string
}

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

  constructor({ cron, timeZone }: Schedule) {
    const fields = cron.trim().split(/ +/)
    const [minutes, hours, days, months, weekdays] = fields.map((field, index) => numbersOf(field, FIELDS[index]!)) as [number[], number[], number[], number[], number[]]
    this.minutes = minutes
    this.hours = hours
    this.isEveryHour = hours.length === 24
    const eitherDay = fields[2] !== '*' && fields[4] !== '*'
    this.isDay = (day) => {
      if (!months.includes(day.getUTCMonth() + 1)) return false
      const byMonth = days.includes(day.getUTCDate())
      const byWeek = weekdays.some((one) => one % 7 === day.getUTCDay())
      return eitherDay ? byMonth || byWeek : byMonth && byWeek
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
function readerOf(schedule: Schedule): Reader {
  const key = `${schedule.timeZone} ${schedule.cron}`
  let reader = readers.get(key)
  if (!reader) readers.set(key, (reader = new Reader(schedule)))
  // Schedules come with releases, so there are few. This is only for a process that lives for years
  if (readers.size > 1000) readers.delete(readers.keys().next().value!)
  return reader
}
const dayOf = (time: Wall): Wall => Math.floor(time / DAY_MS) * DAY_MS

/** The first time after `after`, or null when there is none, as for the 31st of February. */
export function nextTime(schedule: Schedule, after: Date): Date | null {
  const reader = readerOf(schedule)
  // The day before can end after midnight, when the clock leaves that hour out
  const first = dayOf(reader.wallAt(after.getTime())) - DAY_MS
  for (let days = 0; days < MOST_DAYS; days++) {
    const found = reader.timesOf(first + days * DAY_MS).find((at) => at > after.getTime())
    if (found !== undefined) return new Date(found)
  }
  return null
}

/** The last time that is not after `now`, when `due` is one of them. */
export function lastTime(schedule: Schedule, due: Date, now: Date): Date {
  const reader = readerOf(schedule)
  const last = dayOf(reader.wallAt(due.getTime())) - DAY_MS
  for (let day = dayOf(reader.wallAt(now.getTime())); day >= last; day -= DAY_MS) {
    const found = reader.timesOf(day).findLast((at) => at <= now.getTime())
    if (found !== undefined) return new Date(Math.max(found, due.getTime()))
  }
  return due
}
