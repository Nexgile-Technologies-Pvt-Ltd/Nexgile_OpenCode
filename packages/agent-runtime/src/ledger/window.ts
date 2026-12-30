/**
 * The windows of a limit (GTW-3): an hour, a day, a week or a month in the time zone of the area, or the life of a case.
 *
 * The name of a window is what counts, not its first second: `day:2027-03-28` is that day of the calendar, also when it
 * has 23 hours, 25 hours or no midnight. An hour is named by the moment it begins, because the hour from two to three
 * exists twice in the night when the clock goes back, and those are two hours.
 */
export const LIMIT_WINDOWS = ['hour', 'day', 'week', 'month', 'case'] as const
export type LimitWindow = (typeof LIMIT_WINDOWS)[number]

export interface Window {
  /** The same for each moment in the window, and for no other. */
  key: string
  /** For people and for cleaning up; null for a case, which has no end that a clock knows. */
  start: Date | null
  end: Date | null
}

interface Local {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const formats = new Map<string, Intl.DateTimeFormat>()

/** Throws for a name that is no time zone. */
function formatOf(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, calendar: 'iso8601', numberingSystem: 'latn', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    formats.set(timeZone, format)
  }
  return format
}

export function isTimeZone(timeZone: string): boolean {
  try {
    formatOf(timeZone)
    return true
  } catch {
    return false
  }
}

function localOf(at: number, timeZone: string): Local {
  const parts = Object.fromEntries(formatOf(timeZone).formatToParts(at).map((p) => [p.type, Number(p.value)]))
  return { year: parts.year!, month: parts.month!, day: parts.day!, hour: parts.hour!, minute: parts.minute!, second: parts.second! }
}

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** What the clock on the wall shows at `at`, as if it were UTC. */
const wallOf = (at: number, timeZone: string): number => {
  const l = localOf(at, timeZone)
  return Date.UTC(l.year, l.month - 1, l.day, l.hour, l.minute, l.second)
}

/**
 * The moment at which the clock on the wall shows this, given as if it were UTC. Of an hour that is there twice, the first one counts. An hour that is
 * left out gives the moment at which the clock was put forward: so a later time on the wall is never an earlier moment.
 */
function momentAt(wall: number, timeZone: string): number {
  const offsetAt = (at: number) => wallOf(at, timeZone) - Math.floor(at / 1000) * 1000
  const before = offsetAt(wall - DAY)
  const after = offsetAt(wall + DAY)
  // the larger offset is the earlier moment
  for (const offset of [Math.max(before, after), Math.min(before, after)]) {
    if (offsetAt(wall - offset) === offset) return wall - offset
  }
  // the clock was put forward between these two
  let [early, late] = [wall - after, wall - before]
  while (late - early > 1000) {
    const middle = Math.floor((early + late) / 2000) * 1000
    if (offsetAt(middle) === before) early = middle
    else late = middle
  }
  return late
}

/** The first moment of a day of the calendar in a time zone. A day whose midnight is left out begins when the clock was put forward. */
export const startOfDay = (year: number, month: number, day: number, timeZone: string): Date => new Date(momentAt(Date.UTC(year, month - 1, day), timeZone))

/**
 * The moment at which the clock on the wall showed the same, so many days or months of the calendar before. A month that has no such day is over then:
 * a month before the 31st of March is the end of February.
 */
export function sameClockBefore(at: Date, { days = 0, months = 0 }: { days?: number; months?: number }, timeZone: string): Date {
  const { year, month, day, hour, minute, second } = localOf(at.getTime(), timeZone)
  const wall = Date.UTC(year, month - 1 - months, day - days, hour, minute, second)
  const over = months === 0 ? wall : Math.min(wall, Date.UTC(year, month - months, 1))
  return new Date(momentAt(over, timeZone) + (over === wall ? at.getTime() % 1000 : 0))
}

const two = (n: number): string => String(n).padStart(2, '0')
const name = (d: Date): string => `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`

/** The day of the calendar on which `at` is, such as 2027-03-28. */
export function dayOf(at: Date, timeZone: string): string {
  const { year, month, day } = localOf(at.getTime(), timeZone)
  return name(new Date(Date.UTC(year, month - 1, day)))
}

/** Whoever has to do something about a last day hears of it so many days before: of an entry of the map, an agent, an access key, a release key and a document. */
export const END_NOTICE_DAYS = 14

/** So many days of the calendar after this one. */
export const dayAfter = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/** A moment as people of the area read it, such as `2027-03-28 at 01:00 (Europe/Berlin)`. */
export const momentOf = (at: Date, timeZone: string): string => `${dayOf(at, timeZone)} at ${timeOf(at, timeZone)} (${timeZone})`

/** What a clock of the area shows, such as `01:00`. */
export function timeOf(at: Date, timeZone: string): string {
  const { hour, minute } = localOf(at.getTime(), timeZone)
  return [hour, minute].map((part) => String(part).padStart(2, '0')).join(':')
}

/** When the clock on the wall shows this hour on a day of the calendar, such as eight in the morning. */
export const hourOfDay = (day: string, hour: number, timeZone: string): Date => new Date(momentAt(Date.parse(`${day}T00:00:00Z`) + hour * HOUR, timeZone))

/** The moment at which this day of the calendar is over in a time zone. */
export function endOfDay(day: string, timeZone: string): Date {
  const [year, month, date] = dayAfter(day, 1).split('-').map(Number) as [number, number, number]
  return startOfDay(year, month, date, timeZone)
}

/** The window of `per` that `at` is in. A week begins on Monday. */
export function windowOf(per: LimitWindow, at: Date, timeZone: string, caseId: string | null): Window {
  if (per === 'case') {
    if (caseId === null || caseId === '') throw new TypeError('ledger: a limit for each case needs a case')
    return { key: `case:${caseId}`, start: null, end: null }
  }
  const ms = at.getTime()
  if (!Number.isFinite(ms)) throw new TypeError('ledger: not a time')
  const local = localOf(ms, timeZone)
  if (per === 'hour') {
    const start = Math.floor(ms / 1000) * 1000 - (local.minute * 60 + local.second) * 1000
    return { key: `hour:${new Date(start).toISOString().slice(0, 16)}Z`, start: new Date(start), end: new Date(start + HOUR) }
  }
  // days of the calendar are counted in UTC, where each has 24 hours
  const today = new Date(Date.UTC(local.year, local.month - 1, local.day))
  const first =
    per === 'day' ? today : per === 'week' ? new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * DAY) : new Date(Date.UTC(local.year, local.month - 1, 1))
  const next =
    per === 'day' ? new Date(first.getTime() + DAY) : per === 'week' ? new Date(first.getTime() + 7 * DAY) : new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1))
  const from = (d: Date) => startOfDay(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), timeZone)
  return { key: `${per}:${name(first)}`, start: from(first), end: from(next) }
}
