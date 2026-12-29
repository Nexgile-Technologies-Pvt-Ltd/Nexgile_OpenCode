/**
 * When a schedule starts, as a person says it and as the lines of five fields that the Runtime keeps (docs/agents/schedules.md): "every working day at 07:00" is
 * `0 7 * * 1-5`. What a person says is always a line, and a line that says more than the form can show stays a text.
 */
import type { Language, TextKey } from '../i18n/index.ts'
import type { Texts } from '../i18n/index.ts'

/** `lines`: a text of the person's own. */
export const EVERY = ['hour', 'day', 'working_day', 'week', 'month', 'month_end', 'lines'] as const
export type Every = (typeof EVERY)[number]

export interface When {
  every: Every
  /** `07:00`, for everything but `hour` and `lines`. */
  times: readonly string[]
  /** 1 is Monday and 7 is Sunday. For `week`, and the days on which there is an `hour`. */
  days: readonly number[]
  /** Of `hour`: how many minutes after each hour, and the first and the last hour of a day. */
  minute: string
  from: number
  to: number
  /** Of `month`. */
  date: string
  /** Of `lines`. */
  text: string
}

export const WEEK = [1, 2, 3, 4, 5, 6, 7] as const
const WORKING_DAYS = [1, 2, 3, 4, 5] as const
export const USUAL_WHEN: When = { every: 'working_day', times: ['07:00'], days: WORKING_DAYS, minute: '0', from: 0, to: 23, date: '1', text: '' }

const TWO = (number: number): string => String(number).padStart(2, '0')
const NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const same = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((one, at) => one === b[at])

/** `1,3-5` as numbers up to `most`, or null: it says "every" or "every second", or something that no clock shows. */
function numbersOf(field: string, most: number, names: readonly string[] = []): number[] | null {
  const read = (word: string): number => (/^\d+$/.test(word) ? Number(word) : names.indexOf(word.toUpperCase()))
  const all = field.split(',').map((part): number[] | null => {
    if (!/^\w+(-\w+)?$/.test(part)) return null
    const [from, to = from] = part.split('-').map(read) as [number, number?]
    return from! < 0 || to! < from! || to! > most ? null : Array.from({ length: to! - from! + 1 }, (_, n) => from! + n)
  })
  return all.includes(null) ? null : [...new Set(all.flat() as number[])].sort((a, b) => a - b)
}

/** The days of a week from Monday on, or null. A line can call a Sunday 0 or 7. */
function daysOf(field: string): number[] | null {
  if (field === '*') return [...WEEK]
  const days = numbersOf(field, 7, NAMES)
  return days && [...new Set(days.map((day) => (day === 0 ? 7 : day)))].sort((a, b) => a - b)
}

/** What these lines say, as far as the form can show it. */
export function whenOf(lines: readonly string[]): When {
  const asText: When = { ...USUAL_WHEN, every: 'lines', text: lines.join('\n') }
  const all = lines.map((line) => line.trim().split(/ +/))
  if (all.length === 0 || all.some((fields) => fields.length !== 5 || fields[3] !== '*')) return asText
  const [[minute, hour, date, , weekday] = []] = all
  const days = daysOf(weekday!)
  if (days === null || all.some((fields) => fields[2] !== date || fields[4] !== weekday)) return asText
  const minutes = numbersOf(minute!, 59)
  // every hour, or every hour of a part of the day
  if (all.length === 1 && date === '*' && minutes?.length === 1 && (hour === '*' || (/^\d+-\d+$/.test(hour!) && numbersOf(hour!, 23) !== null))) {
    const [from = 0, to = 23] = hour === '*' ? [] : hour!.split('-').map(Number)
    return { ...USUAL_WHEN, every: 'hour', minute: String(minutes[0]), from, to, days }
  }
  const times = all.map(([m, h]) => ({ minutes: numbersOf(m!, 59), hours: numbersOf(h!, 23) }))
  if (times.some((one) => one.minutes === null || one.hours === null)) return asText
  const found = [...new Set(times.flatMap((one) => one.hours!.flatMap((h) => one.minutes!.map((m) => `${TWO(h)}:${TWO(m)}`))))].sort()
  // a page with a hundred fields helps nobody
  if (found.length > MOST_TIMES) return asText
  const when: When = { ...USUAL_WHEN, times: found }
  if (date === '*') return days.length === 7 ? { ...when, every: 'day' } : same(days, WORKING_DAYS) ? when : { ...when, every: 'week', days }
  if (weekday !== '*') return asText
  return date === 'L' ? { ...when, every: 'month_end' } : /^([1-9]|[12]\d|3[01])$/.test(date!) ? { ...when, every: 'month', date: date! } : asText
}

/** Times of one day, as fields one beside the other. The Runtime takes 24 lines. */
export const MOST_TIMES = 24

export type WhenProblem = 'times' | 'days' | 'minute' | 'hours' | 'text'

/** The lines, or what is missing. Whether a text of the person's own is right, the Runtime says. */
export function linesOf(when: When): { lines: string[] } | { problem: WhenProblem } {
  const { every, days, minute, from, to, date } = when
  if (every === 'lines') {
    const lines = when.text.split('\n').map((line) => line.trim()).filter((line) => line !== '')
    return lines.length > 0 ? { lines } : { problem: 'text' }
  }
  if ((every === 'week' || every === 'hour') && days.length === 0) return { problem: 'days' }
  const weekday = every === 'working_day' ? '1-5' : every === 'week' || every === 'hour' ? fieldOfDays(days) : '*'
  if (every === 'hour') {
    if (!/^\d{1,2}$/.test(minute.trim()) || Number(minute) > 59) return { problem: 'minute' }
    if (to < from) return { problem: 'hours' }
    return { lines: [`${Number(minute)} ${from === 0 && to === 23 ? '*' : `${from}-${to}`} * * ${weekday}`] }
  }
  const times = [...new Set(when.times)].filter((time) => time !== '')
  if (times.length === 0 || when.times.includes('')) return { problem: 'times' }
  const byMinute = Map.groupBy(times.toSorted(), (time) => Number(time.slice(3, 5)))
  const day = every === 'month' ? date : every === 'month_end' ? 'L' : '*'
  return { lines: [...byMinute].map(([m, those]) => `${m} ${those.map((time) => Number(time.slice(0, 2))).join(',')} ${day} * ${weekday}`) }
}

function fieldOfDays(days: readonly number[]): string {
  const sorted = days.toSorted((a, b) => a - b)
  if (sorted.length === 7) return '*'
  // three or more in a row are a part of the week: 1-5
  const isRow = sorted.length > 2 && sorted.at(-1)! - sorted[0]! === sorted.length - 1 && sorted.at(-1)! < 7
  return isRow ? `${sorted[0]}-${sorted.at(-1)}` : sorted.map((day) => day % 7).join(',')
}

// --- In words ---------------------------------------------------------------------------------------------------------------------------------

/** `Monday`, or `Mo` with `short`. */
export const dayName = (language: Language, day: number, width: 'long' | 'short' = 'long'): string => {
  // the 5th of January 1970 was a Monday
  const name = new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { weekday: width, timeZone: 'UTC' }).format((3 + day) * 86_400_000)
  return width === 'short' ? name.replace('.', '').slice(0, 2) : name
}

/** `Berlin` of `Europe/Berlin`: what people call the zone. */
export const cityOf = (timeZone: string): string => timeZone.split('/').at(-1)!.replaceAll('_', ' ')

const listIn = (language: Language, words: readonly string[]): string => new Intl.ListFormat(language === 'en' ? 'en-GB' : 'de-DE').format(words)

/** Every so many minutes, of a line such as `*\/15 * * * *`. Only a part of an hour comes at the same distance over the full hour too. */
function everyMinutes(lines: readonly string[]): number | null {
  const [, step = '1'] = /^\*(?:\/(\d+))? \* \* \* \*$/.exec(lines.length === 1 ? lines[0]!.trim().replace(/ +/g, ' ') : '') ?? [, '0']
  return Number(step) > 0 && 60 % Number(step) === 0 ? Number(step) : null
}

/** "Every working day at 07:00". Null: only its text says it. */
export function whenWords({ t, language }: Pick<Texts, 't' | 'language'>, lines: readonly string[]): string | null {
  const { every, times, days, minute, from, to, date } = whenOf(lines)
  const at = listIn(language, times)
  switch (every) {
    case 'lines': {
      const count = everyMinutes(lines)
      return count === null ? null : t('schedules.when.minutes', { count })
    }
    case 'hour': {
      const [isAll, isWorking] = [days.length === 7, same(days, WORKING_DAYS)]
      const words = from === 0 && to === 23 ? (Number(minute) === 0 ? t('schedules.when.hour') : t('schedules.when.hour.minute', { count: Number(minute) })) : t('schedules.when.hour.between', { from: `${TWO(from)}:${TWO(Number(minute))}`, to: `${TWO(to)}:${TWO(Number(minute))}` })
      return isAll ? words : isWorking ? t('schedules.when.hour.working', { hours: words }) : t('schedules.when.hour.days', { hours: words, days: listIn(language, days.map((day) => dayName(language, day))) })
    }
    case 'week':
      return t('schedules.when.week', { days: listIn(language, days.map((day) => dayName(language, day))), at })
    case 'month':
      return date === '1' ? t('schedules.when.month.first', { at }) : t('schedules.when.month', { date, at })
    default:
      return t(`schedules.when.${every}` satisfies TextKey, { at })
  }
}

/** `place`: what the place of these holidays is called. */
export interface LeaveOut {
  holidays?: string
  place?: Readonly<Record<Language, string>>
  days?: readonly string[]
}

/** On which days it does not start: "not on public holidays of Germany, Berlin". */
export function leaveOutWords({ t, language }: Pick<Texts, 't' | 'language'>, leaveOut: LeaveOut | null): string[] {
  if (!leaveOut) return []
  const { holidays, place, days = [] } = leaveOut
  return [...(holidays === undefined ? [] : [t('schedules.not.holidays', { place: place?.[language] ?? holidays })]), ...(days.length > 0 ? [t('schedules.not.days', { count: days.length })] : [])]
}
