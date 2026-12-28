/**
 * The dates of an uploaded table (OLD-8): the way a column writes them, so that a date that was moved or rounded is written
 * as the others are. One way for a whole column: `03/04/2020` alone does not say which of the two is the month, another row of the
 * column (`25/04/2020`) does. When none does, a point or a hyphen stands behind the day, a slash behind the month.
 *
 * Days that stand for "no date" or "no end" (0001-01-01, 9999-12-31, zeros, 1900-01-01, 1970-01-01) stay as they are: moved, they
 * would become dates.
 */
import { calendarDay, dayNumber, isCalendarDay, type CalendarDay } from '@nexgile/shared/test-data'

export const DATE_FORMATS = ['YYYY-MM-DD', 'YYYY/MM/DD', 'YYYY.MM.DD', 'YYYYMMDD', 'DD.MM.YYYY', 'DD-MM-YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'MM-DD-YYYY', 'DD.MM.YY', 'DD/MM/YY', 'MM/DD/YY'] as const
export type DateFormat = (typeof DATE_FORMATS)[number]

const YEAR_FIRST = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})((?:[T ]\d.*)?)$/
const YEAR_LAST = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})((?: \d.*)?)$/
const EIGHT = /^(\d{4})(\d{2})(\d{2})()$/

interface Parts extends CalendarDay {
  /** A time of day behind the date, as it is written. */
  rest: string
}

const readAs = (value: string, format: DateFormat): Parts | null => {
  if (format === 'YYYYMMDD') {
    const m = EIGHT.exec(value)
    return m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]), rest: '' } : null
  }
  const separator = format.replace(/[A-Z]/g, '')[0]!
  if (format.startsWith('YYYY')) {
    const m = YEAR_FIRST.exec(value)
    return m && m[2] === separator ? { year: Number(m[1]), month: Number(m[3]), day: Number(m[4]), rest: m[5]! } : null
  }
  const m = YEAR_LAST.exec(value)
  if (!m || m[2] !== separator || (m[4]!.length === 4) !== format.endsWith('YYYY')) return null
  const [first, second] = [Number(m[1]), Number(m[3])]
  // two digits: this century up to 49, as spreadsheets read them (30 there), so that a date of birth is seldom in the future
  const year = m[4]!.length === 4 ? Number(m[4]) : Number(m[4]) + (Number(m[4]) < 50 ? 2000 : 1900)
  return { year, rest: m[5]!, ...(format.startsWith('DD') ? { day: first, month: second } : { day: second, month: first }) }
}

const isNoDate = ({ year, month, day }: CalendarDay): boolean =>
  year < 1000 || year >= 9000 || month === 0 || day === 0 || ((year === 1900 || year === 1970) && month === 1 && day === 1)

export interface ReadDate {
  /** Null for a day that stands for "no date". */
  day: number | null
  rest: string
  /** `3.4.2020` has no zeros. */
  isShort: boolean
}

/** What `value` writes in `format`, or null when it writes no date in it. */
export function readDate(value: string, format: DateFormat): ReadDate | null {
  const parts = readAs(value, format)
  if (!parts) return null
  const isShort = format !== 'YYYYMMDD' && /(?:^|\D)\d(?:\D|$)/.test(value.slice(0, value.length - parts.rest.length))
  if (isNoDate(parts)) return { day: null, rest: parts.rest, isShort }
  return isCalendarDay(parts) ? { day: dayNumber(parts), rest: parts.rest, isShort } : null
}

/** The day as `format` writes it. */
export function writeDate(day: number, format: DateFormat, { rest = '', isShort = false }: { rest?: string; isShort?: boolean } = {}): string {
  const at = calendarDay(day)
  const two = (n: number) => (isShort ? String(n) : String(n).padStart(2, '0'))
  return format.replace('YYYY', String(at.year).padStart(4, '0')).replace('YY', String(at.year % 100).padStart(2, '0')).replace('MM', two(at.month)).replace('DD', two(at.day)) + rest
}

/**
 * The format in which all filled values of a column write a date, or null. Eight digits are dates only when each is a day of the
 * years 1800 to 2199: numbers of an account can be days by chance, all of a column can not. One value is not enough for them.
 */
export function dateFormatOf(values: Iterable<string>): DateFormat | null {
  let left: DateFormat[] = [...DATE_FORMATS]
  let filled = 0
  let days = 0
  for (const value of values) {
    if (value === '') continue
    filled += 1
    let isDay = false
    left = left.filter((format) => {
      const read = readDate(value, format)
      if (!read || (format === 'YYYYMMDD' && read.day !== null && (calendarDay(read.day).year < 1800 || calendarDay(read.day).year > 2199))) return false
      isDay ||= read.day !== null
      return true
    })
    if (left.length === 0) return null
    if (isDay) days += 1
  }
  if (days === 0 || (left[0] === 'YYYYMMDD' && filled < 3)) return null
  return left.find((f) => f.startsWith(f.includes('/') ? 'MM' : 'DD')) ?? left[0]!
}
