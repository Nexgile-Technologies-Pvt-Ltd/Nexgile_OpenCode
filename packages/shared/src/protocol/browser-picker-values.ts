/**
 * The values a date, time or colour field holds, in the formats HTML gives them ("2026-10-24",
 * "2026-W43", "13:05", "#1e90ff"), and the rules its `min`, `max` and `step` put on them: what the
 * Browser panel's field picker card (BRW-11) offers and sets. Pure, so the card's calendar and the
 * field's own rules cannot drift; ported from the Coding Agent's `pickerValues.ts`.
 *
 * Dates are civil dates (no time zone): a day number counts days from 1970-01-01 in the proleptic
 * Gregorian calendar, as HTML does.
 */

export interface CivilDate {
  year: number
  /** 1..12 */
  month: number
  /** 1..31 */
  day: number
}

export interface CivilTime {
  hour: number
  minute: number
  second: number
  millisecond: number
}

export interface YearMonth {
  year: number
  month: number
}

export interface YearWeek {
  year: number
  week: number
}

const pad = (value: number, width = 2) => String(Math.abs(value)).padStart(width, '0')
const year4 = (year: number) => (year < 0 ? `-${pad(year, 4)}` : pad(year, 4))

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** Days from 1970-01-01. */
export function dayNumber(date: CivilDate): number {
  const utc = new Date(0)
  utc.setUTCFullYear(date.year, date.month - 1, date.day)
  return Math.round(utc.getTime() / 86_400_000)
}

export function fromDayNumber(days: number): CivilDate {
  const utc = new Date(days * 86_400_000)
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() }
}

export function addDays(date: CivilDate, days: number): CivilDate {
  return fromDayNumber(dayNumber(date) + days)
}

export function addMonths(at: YearMonth, months: number): YearMonth {
  const index = at.year * 12 + (at.month - 1) + months
  return { year: Math.floor(index / 12), month: (((index % 12) + 12) % 12) + 1 }
}

/** The same day of another month, or that month's last day. */
export function shiftMonths(date: CivilDate, months: number): CivilDate {
  const target = addMonths(date, months)
  return { ...target, day: Math.min(date.day, daysInMonth(target.year, target.month)) }
}

export function sameDate(a: CivilDate | undefined, b: CivilDate | undefined): boolean {
  return Boolean(a && b && a.year === b.year && a.month === b.month && a.day === b.day)
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(date: CivilDate): number {
  return (((dayNumber(date) + 4) % 7) + 7) % 7
}

export function parseDate(value: string | undefined): CivilDate | undefined {
  const match = /^(\d{4,6})-(\d{2})-(\d{2})$/.exec(value ?? '')

  if (!match) {
    return undefined
  }

  const date = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }

  if (date.month < 1 || date.month > 12 || date.day < 1 || date.day > daysInMonth(date.year, date.month)) {
    return undefined
  }

  return date
}

export function formatDate(date: CivilDate): string {
  return `${year4(date.year)}-${pad(date.month)}-${pad(date.day)}`
}

export function parseMonth(value: string | undefined): YearMonth | undefined {
  const match = /^(\d{4,6})-(\d{2})$/.exec(value ?? '')

  if (!match) {
    return undefined
  }

  const month = Number(match[2])
  return month >= 1 && month <= 12 ? { year: Number(match[1]), month } : undefined
}

export function formatMonth(at: YearMonth): string {
  return `${year4(at.year)}-${pad(at.month)}`
}

/** How many ISO weeks a year has: 53 when it starts on a Thursday, or a leap year starts on a Wednesday. */
export function weeksInYear(year: number): number {
  const first = weekday({ year, month: 1, day: 1 })
  const leap = daysInMonth(year, 2) === 29
  return first === 4 || (leap && first === 3) ? 53 : 52
}

export function parseWeek(value: string | undefined): YearWeek | undefined {
  const match = /^(\d{4,6})-W(\d{2})$/.exec(value ?? '')

  if (!match) {
    return undefined
  }

  const at = { year: Number(match[1]), week: Number(match[2]) }
  return at.week >= 1 && at.week <= weeksInYear(at.year) ? at : undefined
}

export function formatWeek(at: YearWeek): string {
  return `${year4(at.year)}-W${pad(at.week)}`
}

/** The ISO week a day is in: weeks start on Monday, week 1 holds the year's first Thursday. */
export function isoWeekOf(date: CivilDate): YearWeek {
  // The Thursday of the day's week decides its year.
  const thursday = addDays(date, 3 - ((weekday(date) + 6) % 7))
  const firstThursdayYearStart = dayNumber({ year: thursday.year, month: 1, day: 1 })
  return { year: thursday.year, week: Math.floor((dayNumber(thursday) - firstThursdayYearStart) / 7) + 1 }
}

export function mondayOfWeek(at: YearWeek): CivilDate {
  const jan4 = { year: at.year, month: 1, day: 4 }
  const week1Monday = addDays(jan4, -((weekday(jan4) + 6) % 7))
  return addDays(week1Monday, (at.week - 1) * 7)
}

export function parseTime(value: string | undefined): CivilTime | undefined {
  const match = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value ?? '')

  if (!match) {
    return undefined
  }

  const time = {
    hour: Number(match[1]),
    minute: Number(match[2]),
    second: match[3] ? Number(match[3]) : 0,
    millisecond: match[4] ? Number(match[4].padEnd(3, '0')) : 0,
  }

  return time.hour < 24 && time.minute < 60 && time.second < 60 ? time : undefined
}

export function formatTime(time: CivilTime, withSeconds: boolean): string {
  const base = `${pad(time.hour)}:${pad(time.minute)}`

  if (!withSeconds && time.second === 0 && time.millisecond === 0) {
    return base
  }

  return time.millisecond > 0
    ? `${base}:${pad(time.second)}.${pad(time.millisecond, 3)}`
    : `${base}:${pad(time.second)}`
}

export function secondsOf(time: CivilTime): number {
  return time.hour * 3600 + time.minute * 60 + time.second + time.millisecond / 1000
}

export function parseDateTime(value: string | undefined): { date: CivilDate; time: CivilTime } | undefined {
  const [datePart, timePart] = (value ?? '').split('T')
  const date = parseDate(datePart)
  const time = parseTime(timePart)
  return date && time ? { date, time } : undefined
}

export function formatDateTime(date: CivilDate, time: CivilTime, withSeconds: boolean): string {
  return `${formatDate(date)}T${formatTime(time, withSeconds)}`
}

/** A field's `step`: a positive number of its units, or undefined for 'any' (or none given: the default). */
export function stepOf(step: string | undefined): number | 'any' | undefined {
  if (step === undefined) {
    return undefined
  }

  if (step.trim().toLowerCase() === 'any') {
    return 'any'
  }

  const value = Number(step)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

/** The days the card offers for a date field: within `min`/`max`, and on its `step` (in days). */
export function dateAllowed(date: CivilDate, limits: { min?: string; max?: string; step?: string }): boolean {
  const days = dayNumber(date)
  const min = parseDate(limits.min)
  const max = parseDate(limits.max)

  if ((min && days < dayNumber(min)) || (max && days > dayNumber(max))) {
    return false
  }

  const step = stepOf(limits.step)

  if (typeof step === 'number' && step !== 1) {
    const base = min ? dayNumber(min) : 0
    return Number.isInteger(step) ? (((days - base) % step) + step) % step === 0 : true
  }

  return true
}

/** A day of a date-and-time field is offered when some time of it is within `min`/`max`. */
export function dateTimeDayAllowed(date: CivilDate, limits: { min?: string; max?: string }): boolean {
  const days = dayNumber(date)
  const min = parseDateTime(limits.min)
  const max = parseDateTime(limits.max)
  return !(min && days < dayNumber(min.date)) && !(max && days > dayNumber(max.date))
}

/** A date and time within the field's `min`/`max`. */
export function dateTimeAllowed(date: CivilDate, time: CivilTime, limits: { min?: string; max?: string }): boolean {
  const at = dayNumber(date) * 86_400 + secondsOf(time)
  const min = parseDateTime(limits.min)
  const max = parseDateTime(limits.max)

  if (min && at < dayNumber(min.date) * 86_400 + secondsOf(min.time)) {
    return false
  }

  return !(max && at > dayNumber(max.date) * 86_400 + secondsOf(max.time))
}

const monthIndex = (at: YearMonth) => at.year * 12 + at.month - 1

export function monthAllowed(at: YearMonth, limits: { min?: string; max?: string; step?: string }): boolean {
  const min = parseMonth(limits.min)
  const max = parseMonth(limits.max)
  const index = monthIndex(at)

  if ((min && index < monthIndex(min)) || (max && index > monthIndex(max))) {
    return false
  }

  const step = stepOf(limits.step)

  if (typeof step === 'number' && Number.isInteger(step) && step > 1) {
    const base = min ? monthIndex(min) : monthIndex({ year: 1970, month: 1 })
    return (((index - base) % step) + step) % step === 0
  }

  return true
}

const weekIndex = (at: YearWeek) => Math.round(dayNumber(mondayOfWeek(at)) / 7)

export function weekAllowed(at: YearWeek, limits: { min?: string; max?: string; step?: string }): boolean {
  const min = parseWeek(limits.min)
  const max = parseWeek(limits.max)
  const index = weekIndex(at)

  if ((min && index < weekIndex(min)) || (max && index > weekIndex(max))) {
    return false
  }

  const step = stepOf(limits.step)

  if (typeof step === 'number' && Number.isInteger(step) && step > 1) {
    const base = min ? weekIndex(min) : weekIndex({ year: 1970, week: 1 })
    return (((index - base) % step) + step) % step === 0
  }

  return true
}

/** A time within `min`/`max`; a `min` after `max` is a range across midnight, as HTML has it. */
export function timeAllowed(time: CivilTime, limits: { min?: string; max?: string }): boolean {
  const at = secondsOf(time)
  const min = parseTime(limits.min)
  const max = parseTime(limits.max)

  if (min && max && secondsOf(min) > secondsOf(max)) {
    return at >= secondsOf(min) || at <= secondsOf(max)
  }

  return !(min && at < secondsOf(min)) && !(max && at > secondsOf(max))
}

/**
 * The steps the time columns offer: minutes by the field's `step` when it is
 * whole minutes dividing an hour (every 15 for 900), seconds when it is less
 * than a minute or not whole minutes.
 */
export function timeColumns(step: string | undefined, value: CivilTime | undefined) {
  const seconds = stepOf(step)
  const each = typeof seconds === 'number' ? seconds : 60
  const wholeMinutes = each >= 60 && each % 60 === 0
  const minuteStep = wholeMinutes && each < 3600 && 3600 % each === 0 ? each / 60 : 1
  const showSeconds = !wholeMinutes || Boolean(value && (value.second !== 0 || value.millisecond !== 0))
  const secondStep = !wholeMinutes && each < 60 && Number.isInteger(each) && 60 % each === 0 ? each : 1
  const hourOnly = wholeMinutes && each >= 3600 && each % 3600 === 0

  return { minuteStep: hourOnly ? 60 : minuteStep, showSeconds, secondStep }
}

/** The 42 days of a month's calendar, from the week's first day (`firstDay`: 0 Sunday … 6 Saturday). */
export function monthGrid(at: YearMonth, firstDay: number): CivilDate[] {
  const first = { year: at.year, month: at.month, day: 1 }
  const lead = (weekday(first) - firstDay + 7) % 7
  const start = addDays(first, -lead)
  return Array.from({ length: 42 }, (_, index) => addDays(start, index))
}

/** '#1E90FF', '#abc' → '#1e90ff'; undefined for anything else. */
export function normalizeColor(value: string | undefined): string | undefined {
  const text = (value ?? '').trim().toLowerCase()
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text)

  if (short) {
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`
  }

  const long = /^#?([0-9a-f]{6})$/.exec(text)
  return long ? `#${long[1]}` : undefined
}

/** Today as a civil date where the panel runs. */
export function today(now = new Date()): CivilDate {
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }
}

export function nowTime(now = new Date()): CivilTime {
  return { hour: now.getHours(), minute: now.getMinutes(), second: 0, millisecond: 0 }
}
