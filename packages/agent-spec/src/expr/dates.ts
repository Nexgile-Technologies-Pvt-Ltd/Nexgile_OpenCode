/**
 * Days and moments. A day is `2027-03-31` and has no time zone. A moment is `2027-03-31T09:30:00+02:00` and must say its zone. The two
 * are never compared with each other: which day a moment falls on depends on the place, so `days_between` and `today` use the time
 * zone of the workflow.
 */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const MOMENT = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:(Z)|([+-])(\d{2}):(\d{2}))$/

const DAY_MS = 86_400_000

/** The day as a number of days since 1 January 1970. Null when there is no such day. */
export function parseDay(text: string): number | null {
  const match = DAY.exec(text)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (year < 1) return null
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.getTime() / DAY_MS : null
}

/** 1 January of the year 1 and 31 December 9999: no other day can be written. */
export const [MIN_DAY, MAX_DAY] = [-719_162, 2_932_896] as const

export const writeDay = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10)

/** The moment in billionths of a second since 1970, so that no digit of a database's time is lost. Null when it is not one. */
export function parseMoment(text: string): bigint | null {
  const match = MOMENT.exec(text)
  if (!match) return null
  const day = parseDay(match[1]!)
  const [hour, minute, second] = [Number(match[2]), Number(match[3]), Number(match[4] ?? 0)]
  const [offsetHour, offsetMinute] = [Number(match[8] ?? 0), Number(match[9] ?? 0)]
  if (day === null || hour > 23 || minute > 59 || second > 59 || offsetHour > 18 || offsetMinute > 59) return null
  const offset = (match[7] === '-' ? -1 : 1) * (offsetHour * 60 + offsetMinute)
  const seconds = day * 86_400 + hour * 3600 + (minute - offset) * 60 + second
  return BigInt(seconds) * 1_000_000_000n + BigInt((match[5] ?? '').padEnd(9, '0'))
}

const MINUTE = 60_000_000_000n
/** The minute in which a moment lies, counted from 1970. Rounded down before it too. */
export const minuteOf = (moment: bigint): bigint => (moment - (((moment % MINUTE) + MINUTE) % MINUTE)) / MINUTE

const formats = new Map<string, Intl.DateTimeFormat>()

/** The day it is at this moment in this place. Null when the zone is not known here, and outside the years 1 to 9999. */
export function dayIn(moment: bigint, timeZone: string): number | null {
  let format = formats.get(timeZone)
  if (!format) {
    try {
      format = new Intl.DateTimeFormat('en-US-u-ca-iso8601-nu-latn', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      })
    } catch {
      return null
    }
    if (formats.size > 500) formats.clear()
    formats.set(timeZone, format)
  }
  // rounded down, also before 1970, where a division of bigints rounds up
  const ms = Number((moment - (((moment % 1_000_000n) + 1_000_000n) % 1_000_000n)) / 1_000_000n)
  const parts = new Map(format.formatToParts(ms).map((part) => [part.type, part.value]))
  const day = parseDay(`${(parts.get('year') ?? '').padStart(4, '0')}-${parts.get('month')}-${parts.get('day')}`)
  // the year before the year 1 is written as 1 too
  return day !== null && Math.abs(day - ms / DAY_MS) < 2 ? day : null
}
