/** The functions that calculate with dates and times, write them with a pattern and read them. */
import { startOf } from '../cut/index.ts'
import { MAX_DAY, MIN_DAY, parseDay, writeDay } from './dates.ts'
import { readPattern, readWith, writeWith } from './date-patterns.ts'
import type { DatePattern } from './date-patterns.ts'
import type { CheckedArg, Complain, ExprFunction, Tools } from './functions.ts'
import { LANGUAGE_NAMES, isLanguage, languageLike } from './languages.ts'
import { itemsOf, quoted, textIn } from './list-functions.ts'
import { compare, wholeNumber } from './number.ts'
import { closest } from './problem.ts'
import { DATE, TEXT, TIME, WHOLE, sayType } from './types.ts'
import type { ExprType } from './types.ts'
import type { Value } from './values.ts'
import { clockAt, isZone, momentOf, writeMoment } from './zones.ts'

const UNITS = ['years', 'months', 'weeks', 'days', 'working_days', 'hours', 'minutes'] as const
type Unit = (typeof UNITS)[number]

/** So far a date can be moved: from the year 1 to the year 9999, in minutes. */
const MOST_COUNT = 5_300_000_000
const MOST_WORKING_DAYS = 100_000

function wantDates(args: readonly (CheckedArg | undefined)[], complain: Complain): void {
  for (const arg of args) {
    if (!arg?.type || arg.type.kind === 'date' || arg.type.kind === 'time') continue
    complain('wrong_type', `A date or a time is expected here, and this is ${sayType(arg.type)}.${arg.type.kind === 'text' ? ' Read it first: parse_date(text, "dd.MM.yyyy").' : ''}`, arg)
  }
}

function wantHolidays(arg: CheckedArg | undefined, complain: Complain): void {
  if (arg?.type && (arg.type.kind !== 'list' || arg.type.of.kind !== 'date')) complain('wrong_type', `The holidays are a list of dates, and this is ${arg.type.kind === 'list' ? 'a list of something else' : sayType(arg.type)}.`, arg)
}

/** Monday to Friday, without the holidays. */
function workingDays(holidays: Value | undefined, tools: Tools): (day: number) => boolean {
  const free = new Set<number>()
  if (holidays) {
    for (const item of itemsOf(holidays, tools).items) {
      tools.spend(4)
      const day = typeof item === 'string' ? parseDay(item) : null
      free.add(day ?? tools.fail('wrong_value', 'An item of the holidays is no date.'))
    }
  }
  return (day) => (((day + 3) % 7) + 7) % 7 < 5 && !free.has(day)
}

/** How many days from Monday to Friday there are up to this one, from a Monday long ago on. */
const weekdaysTo = (day: number): number => {
  const from = day - MIN_DAY
  return Math.floor(from / 7) * 5 + Math.min((from % 7) + 1, 5)
}

function dayOrFail(day: number, tools: Tools): number {
  return Number.isInteger(day) && day >= MIN_DAY && day <= MAX_DAY ? day : tools.fail('too_large', 'This leads out of the years 1 to 9999.')
}

/** The same day some months later. Where that month is shorter, it is its last day: 31 January and one month is 28 February. */
function plusMonths(day: number, months: number, tools: Tools): number {
  const [year = 0, month = 0, date = 0] = writeDay(day).split('-').map(Number)
  const all = year * 12 + month - 1 + months
  const first = new Date(0)
  first.setUTCFullYear(Math.floor(all / 12), ((all % 12) + 12) % 12, 1)
  const last = new Date(0)
  last.setUTCFullYear(Math.floor(all / 12), (((all % 12) + 12) % 12) + 1, 0)
  return dayOrFail(first.getTime() / 86_400_000 + Math.min(date, last.getUTCDate()) - 1, tools)
}

function plusWorkingDays(day: number, count: number, isWorking: (day: number) => boolean, tools: Tools): number {
  if (Math.abs(count) > MOST_WORKING_DAYS) return tools.fail('too_large', `At most ${MOST_WORKING_DAYS} working days can be added.`)
  const step = Math.sign(count)
  // it ends: there are fewer holidays than days, and no year behind 9999
  for (let left = Math.abs(count); left > 0; ) {
    tools.spend(1)
    day = dayOrFail(day + step, tools)
    if (isWorking(day)) left--
  }
  return day
}

const dateOf = (day: number): Value => ({ kind: 'date', day, text: writeDay(day) })

function timeOf(moment: bigint, tools: Tools): Value {
  const text = writeMoment(moment, tools.timeZone())
  return text === null ? tools.fail('too_large', 'This leads out of the years 1 to 9999.') : { kind: 'time', at: moment, text }
}

/** One day of the month in which this date is. */
const ofMonth = (name: string, help: string, dayOf: (day: number, tools: Tools) => number): ExprFunction => ({
  usage: `${name}(date)`,
  help,
  min: 1,
  max: 1,
  check: (args, complain) => (wantDates(args, complain), DATE),
  run: ([value], tools) => dateOf(dayOf(tools.dayOf(value!), tools)),
})

const monthStart = (day: number): number => day - Number(writeDay(day).slice(8)) + 1

const patterns = new Map<string, DatePattern | { problem: string }>()

function patternOf(pattern: string, isRead: boolean): DatePattern | { problem: string } {
  const key = `${isRead ? 'r' : 'w'}${pattern}`
  let read = patterns.get(key)
  if (!read) {
    if (patterns.size > 200) patterns.clear()
    patterns.set(key, (read = readPattern(pattern, isRead)))
  }
  return read
}

/** The pattern, which stands in quotes, and behind it a time zone, a language or both. */
function checkPattern(name: string, [pattern, ...more]: readonly CheckedArg[], isRead: boolean, complain: Complain): DatePattern | null {
  for (const arg of more) {
    if (arg.type && arg.type.kind !== 'text') complain('wrong_type', `A time zone such as "Europe/Berlin" or a language such as "de" stands here, and this is ${sayType(arg.type)}.`, arg)
    const fixed = quoted(arg)
    if (fixed !== null && !isLanguage(fixed) && !isZone(fixed)) complain('wrong_arguments', whyNoPlace(fixed), arg)
  }
  const [a, b] = more.map(quoted)
  if (a !== null && b !== null && a !== undefined && b !== undefined && isLanguage(a) === isLanguage(b)) complain('wrong_arguments', isLanguage(a) ? 'These are two languages. Write a time zone and a language.' : 'These are two time zones. Write a time zone and a language.', more[1])
  const text = quoted(pattern)
  if (text === null) {
    complain('wrong_arguments', `The pattern of ${name} stands in quotes, such as "dd.MM.yyyy". It cannot come from a value.`, pattern)
    return null
  }
  const read = patternOf(text, isRead)
  if (!('problem' in read)) return read
  complain('bad_pattern', read.problem, pattern)
  return null
}

const whyNoPlace = (name: string): string => {
  const near = languageLike(name)
  return `"${startOf(name, 60)}" is no time zone and no language that is known here. A time zone is written as its place: "Europe/Berlin". The languages are ${LANGUAGE_NAMES.join(', ')}.${near && !name.includes('/') ? ` Did you mean "${near}"?` : ''}`
}

/** What stands behind the pattern, in the run. */
function placeIn(more: readonly Value[], tools: Tools): { zone: () => string; language: string } {
  let zone: string | null = null
  let language = 'en'
  for (const value of more) {
    const text = textIn(value) ?? ''
    if (isLanguage(text)) language = text
    else if (isZone(text)) zone = text
    else tools.fail('bad_time_zone', 'There is no time zone and no language with this name.')
  }
  return { zone: () => zone ?? tools.timeZone(), language }
}

export const DATE_FUNCTIONS: Readonly<Record<string, ExprFunction>> = {
  date_add: {
    usage: 'date_add(date, count, "days") or date_add(date, count, "working_days", holidays)',
    help: 'The date or time so much later, or earlier with a count below zero. The unit is one of years, months, weeks, days, working_days, hours and minutes: date_add(${input.invoiceDate}, 1, "months"). Where a month is shorter, it is its last day. Working days are Monday to Friday without the dates of the list of holidays.',
    rewrites: () => true,
    min: 3,
    max: 4,
    check: ([date, count, unit, holidays], complain) => {
      wantDates([date], complain)
      if (count?.type && count.type.kind !== 'whole') complain('wrong_type', `The count is a whole number, and this is ${sayType(count.type)}.`, count)
      const is = quoted(unit)
      if (is === null || !(UNITS as readonly string[]).includes(is)) {
        const near = is === null ? null : (closest(is, UNITS) ?? closest(`${is}s`, UNITS))
        complain('wrong_arguments', `The unit stands in quotes and is one of ${UNITS.map((one) => `"${one}"`).join(', ')}.${near ? ` Did you mean "${near}"?` : ''}`, unit)
      } else if (date?.type?.kind === 'date' && (is === 'hours' || is === 'minutes')) complain('wrong_arguments', `A date has no ${is}. Add them to a time.`, unit)
      if (holidays && is !== 'working_days') complain('wrong_arguments', 'Holidays count only for "working_days".', holidays)
      wantHolidays(holidays, complain)
      return date?.type?.kind === 'time' ? TIME : DATE
    },
    run: ([value, count, unit, holidays], tools) => {
      if (count?.kind !== 'number' || compare(count.number, wholeNumber(MOST_COUNT)) > 0 || compare(count.number, wholeNumber(-MOST_COUNT)) < 0) return tools.fail('too_large', 'This leads out of the years 1 to 9999.')
      const number = Number(count.number.num / count.number.den)
      const is = textIn(unit) as Unit
      if (value?.kind === 'time' && (is === 'hours' || is === 'minutes')) return timeOf(value.at + BigInt(number) * (is === 'hours' ? 3_600_000_000_000n : 60_000_000_000n), tools)
      const move = (day: number): number => {
        switch (is) {
          case 'years': return plusMonths(day, number * 12, tools)
          case 'months': return plusMonths(day, number, tools)
          case 'weeks': return dayOrFail(day + number * 7, tools)
          case 'working_days': return plusWorkingDays(day, number, workingDays(holidays, tools), tools)
          default: return dayOrFail(day + number, tools)
        }
      }
      if (value?.kind === 'date') return dateOf(move(value.day))
      if (value?.kind !== 'time') return tools.fail('wrong_type', 'A date or a time is expected here.')
      // the clock on the wall shows the same time on the other day, also when a day in between had 23 or 25 hours
      const clock = clockAt(value.at, tools.timeZone())
      return timeOf(momentOf({ ...clock, day: move(clock.day) }, tools.timeZone()).moment, tools)
    },
  },
  working_days_between: {
    usage: 'working_days_between(start, end) or working_days_between(start, end, holidays)',
    help: 'How many working days the end is after the start: from Friday to Monday it is 1. Working days are Monday to Friday without the dates of the list of holidays. Below zero when the end is before.',
    min: 2,
    max: 3,
    check: ([start, end, holidays], complain) => {
      wantDates([start, end], complain)
      wantHolidays(holidays, complain)
      return WHOLE
    },
    run: ([start, end, holidays], tools) => {
      const [from, to] = [tools.dayOf(start!), tools.dayOf(end!)]
      const [low, high] = [Math.min(from, to), Math.max(from, to)]
      const free = new Set<number>()
      const isWeekday = workingDays(undefined, tools)
      const isWorking = workingDays(holidays, tools)
      if (holidays) {
        for (const item of itemsOf(holidays, tools).items) {
          const day = parseDay(item as string)!
          if (day > low && day <= high && isWeekday(day) && !isWorking(day)) free.add(day)
        }
      }
      const count = weekdaysTo(high) - weekdaysTo(low) - free.size
      return { kind: 'number', number: wholeNumber(from <= to ? count : count === 0 ? 0 : -count) }
    },
  },
  month_start: ofMonth('month_start', 'The first day of the month in which this date is.', monthStart),
  month_end: ofMonth('month_end', 'The last day of the month in which this date is: month_end(2028-02-10) is 2028-02-29.', (day, tools) => (day > MAX_DAY - 31 ? MAX_DAY : plusMonths(monthStart(day), 1, tools) - 1)),
  format_date: {
    usage: 'format_date(date, "dd.MM.yyyy") or format_date(time, "dd.MM.yyyy HH:mm", "Europe/Berlin", "de")',
    help: 'The date or time as a text with this pattern. Behind it a time zone, a language or both can stand. Without them it is the time zone of the workflow, and English for the names of months and days.',
    rewrites: () => true,
    min: 2,
    max: 4,
    check: ([value, ...more], complain) => {
      wantDates([value], complain)
      const pattern = checkPattern('format_date', more, false, complain)
      if (value?.type?.kind === 'date') {
        const zone = more.slice(1).find((arg) => quoted(arg) !== null && !isLanguage(quoted(arg)!) && isZone(quoted(arg)!))
        if (zone) complain('wrong_arguments', 'A date is the same everywhere, so a time zone means nothing here.', zone)
        if (pattern && (pattern.hasTime || pattern.parts.some((part) => 'field' in part && part.field === 'XXX'))) complain('bad_pattern', 'A date has no time of the day. Take the hours out of the pattern.', more[0])
      }
      return TEXT
    },
    run: ([value, pattern, ...more], tools) => {
      const read = patternOf(textIn(pattern) ?? '', false)
      if ('problem' in read) return tools.fail('bad_pattern', read.problem)
      const { zone, language } = placeIn(more, tools)
      tools.spend(40)
      if (value?.kind !== 'date' && value?.kind !== 'time') return tools.fail('wrong_type', 'A date or a time is expected here.')
      return { kind: 'text', text: writeWith(read, value.kind === 'date' ? { day: value.day } : { moment: value.at, zone: zone() }, language) }
    },
  },
  parse_date: {
    usage: 'parse_date(text, "dd.MM.yyyy") or parse_date(text, "dd.MM.yyyy HH:mm", "Europe/Berlin", "de")',
    help: 'The date that the text holds, written with this pattern. With hours in the pattern it is a time, by the clock of the time zone, or of the workflow without one. Everything else is an error with its place, and never another day.',
    rewrites: () => true,
    min: 2,
    max: 4,
    check: ([value, ...more], complain) => {
      if (value?.type && value.type.kind !== 'text') complain('wrong_type', `A text is expected here, and this is ${sayType(value.type)}.`, value)
      const pattern = checkPattern('parse_date', more, true, complain)
      return pattern?.hasTime ? TIME : DATE
    },
    run: ([value, pattern, ...more], tools) => {
      const read = patternOf(textIn(pattern) ?? '', true)
      if ('problem' in read) return tools.fail('bad_pattern', read.problem)
      const { zone, language } = placeIn(more, tools)
      tools.spend(40)
      const found = readWith(read, textIn(value) ?? tools.fail('wrong_type', 'A text is expected here.'), zone, language)
      if (!found.ok) return tools.fail('wrong_value', `The text is not written like "${textIn(pattern)}": ${found.why}.`)
      return 'moment' in found ? { kind: 'time', at: found.moment, text: found.text } : { kind: 'date', day: found.day, text: found.text }
    },
  },
}
