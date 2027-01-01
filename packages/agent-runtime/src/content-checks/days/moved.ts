/**
 * The day that a text means, and the same words with another one (GRD-7). An area that moves its days gives a model `21 April` for `3 May` and `28 April` for
 * `10 May`: the model still counts seven days between them, and nobody reads when it was.
 *
 * What is written stays as it was in all but the day: the language, the order, the zeros, `3rd`, and a month that is short. `3–10 May` becomes `26 April–3 May`,
 * because a part that two days share has to be said twice once they lie in two months.
 */
import { dayExists } from '../check-digits.ts'
import { likeMonth, MONTH_WORDS, monthOf } from './months.ts'
import { dayInWords, ORDINALS } from './ordinals.ts'

/** What the text around a day says about how to read it. */
export interface HowRead {
  /** `04/05/2026` is 5 April. */
  monthFirst: boolean
  /** Of a day without one. Null: nobody has said it. */
  year: number | null
}

/** A part of a day as it stands in the text. Two days can share one. */
interface Part {
  start: number
  end: number
}
interface Day {
  year: Part | null
  month: Part
  day: Part | null
  y: number | null
  m: number
  /** Null: only the month is written. */
  d: number | null
}
export interface WrittenDays {
  words: string
  days: Day[]
  /** The month stands before its days: `May 3, 2026`, `5/3/2026`, `2026-05-03`. */
  monthFirst: boolean
  /** What stands between a day and its month: `. `, `/`, ` of `. */
  between: string
}

const yearOf = (digits: string): number => (digits.length === 4 ? Number(digits) : Number(digits) + (Number(digits) < 70 ? 2000 : 1900))

type Groups = Record<string, string | undefined>
/** `3.5.–10.5.2026` and `3.–10.5.2026`, `3.5.–10.5.`, `03/05/2026`, `3-5-26`. */
const NUMBERS = /^(?:(?<d1>\d{1,2})\. ?(?:(?<m1>\d{1,2})\.)?\D{1,10})?(?<a>\d{1,2})(?<sep>\. ?|[/-])(?<b>\d{1,2})(?:(?:\. ?|[/-])(?<y>\d{4}|\d{2}))?\.?$/d
const DOTS_TWICE = /^(?<d1>\d{1,2})\. ?(?<m1>\d{1,2})\. ?- ?(?<a>\d{1,2})(?<sep>\. ?)(?<b>\d{1,2})\.$/d
const YEAR_FIRST = /^(?<y>\d{4})(?<sep>[-/.]| ?年 ?)(?<b>\d{1,2})(?:(?:[-/.]| ?月 ?)(?<a>\d{1,2})(?: ?[日号號])?| ?月)?$/d
const COMPACT = /^(?<y>\d{4})(?<sep>)(?<b>\d{2})(?<a>\d{2})$/d
const CHINESE = /^(?<b>\d{1,2})(?<sep> ?月 ?)(?<a>\d{1,2}) ?[日号號]$/d
const MONTH_AND_YEAR = /^(?<b>\d{1,2})(?<sep>[/.])(?<y>\d{4})$/d

/** The days of a text that is a day (`find-days.ts`). Null: it cannot be read as one. */
export function daysIn(words: string, how: HowRead): WrittenDays | null {
  const read = /\p{L}{2}/u.test(words) ? withNames(words) : inNumbers(words, how)
  return read !== null && read.days.length > 0 && read.days.every(({ d, m }) => m >= 1 && m <= 12 && (d === null || dayExists(d, m))) ? read : null
}

function inNumbers(words: string, how: HowRead): WrittenDays | null {
  const match = COMPACT.exec(words) ?? YEAR_FIRST.exec(words) ?? MONTH_AND_YEAR.exec(words) ?? CHINESE.exec(words) ?? DOTS_TWICE.exec(words) ?? NUMBERS.exec(words)
  if (!match) return null
  const [at, all] = [match.indices!.groups!, match.groups as Groups]
  const part = (name: string): Part | null => (at[name] ? { start: at[name][0], end: at[name][1] } : null)
  const isYearFirst = /^\d{4}/.test(words)
  const [a, b] = [Number(all.a), Number(all.b)]
  // between dots the day stands first in every country
  const isMonthFirst = !isYearFirst && all.a !== undefined && !all.sep!.startsWith('.') && !all.sep!.includes('月') && (b > 12 || (a <= 12 && how.monthFirst))
  const [dayName, monthName] = isMonthFirst ? ['b', 'a'] : ['a', 'b']
  const year = part('y')
  const y = all.y === undefined ? null : yearOf(all.y)
  const last: Day = { year, month: part(monthName)!, day: part(dayName), y, m: Number(all[monthName]), d: all[dayName] === undefined ? null : Number(all[dayName]) }
  const days = [last]
  if (all.d1 !== undefined) {
    const month = part('m1') ?? last.month
    days.unshift({ year, month, day: part('d1'), y, m: all.m1 === undefined ? last.m : Number(all.m1), d: Number(all.d1) })
  }
  return { words, days, monthFirst: isYearFirst || isMonthFirst || all.sep!.includes('月'), between: all.sep! }
}

const NAMED = new RegExp(String.raw`(?<year>(?:1[89]|20)\d{2}(?!\d)|(?<=['’])\d{2}(?!\d)|(?<=\p{L}\.?-)\d{2}$)|(?<day>\d{1,2})(?!\d)|(?<month>(?<!\p{L})${MONTH_WORDS}(?!\p{L}))|(?<word>(?<!\p{L})${ORDINALS}(?!\p{L}))`, 'giu')

function withNames(words: string): WrittenDays | null {
  const days: Day[] = []
  const waiting: Array<{ part: Part; d: number }> = []
  let month: { part: Part; m: number; hasDay: boolean } | null = null
  let monthFirst: boolean | null = null
  let between = ' '
  for (const match of words.matchAll(NAMED)) {
    const part = { start: match.index, end: match.index + match[0].length }
    const groups = match.groups as Groups
    if (groups.year !== undefined) {
      const y = yearOf(groups.year)
      if (month && !month.hasDay && monthFirst !== false) days.push({ year: null, month: month.part, day: null, y: null, m: month.m, d: null })
      if (month) month.hasDay = true
      for (const day of days) if (day.year === null) Object.assign(day, { year: part, y })
    } else if (groups.month !== undefined) {
      const m = monthOf(groups.month)
      if (m === undefined) return null
      monthFirst ??= waiting.length === 0
      if (month && !month.hasDay && waiting.length === 0) days.push({ year: null, month: month.part, day: null, y: null, m: month.m, d: null })
      month = { part, m, hasDay: false }
      if (!monthFirst) {
        if (waiting.length > 0) between = words.slice(waiting.at(-1)!.part.end, part.start)
        for (const one of waiting.splice(0)) days.push({ year: null, month: part, day: one.part, y: null, m, d: one.d })
        month.hasDay = true
      }
    } else {
      const d = groups.day === undefined ? dayInWords(groups.word!) : Number(groups.day)
      if (d === undefined) return null
      if (month && monthFirst) {
        if (!month.hasDay) between = words.slice(month.part.end, part.start)
        month.hasDay = true
        days.push({ year: null, month: month.part, day: part, y: null, m: month.m, d })
      } else waiting.push({ part, d })
    }
  }
  if (month && !month.hasDay) days.push({ year: null, month: month.part, day: null, y: null, m: month.m, d: null })
  return waiting.length > 0 ? null : { words, days, monthFirst: monthFirst === true, between }
}

/** A year in which February has the days that the text needs, for a day without one. It never leaves the Runtime. */
const anyYear = (days: readonly Day[]): number => (days.some(({ d, m }) => d === 29 && m === 2) ? 2024 : 2025)
const two = (value: number): string => String(value).padStart(2, '0')

/** What the words mean, whatever their form: `2026-05-03`, `2026-05`, and `--05-03` where nobody has said the year. */
export const meaningOf = ({ days }: WrittenDays, year: number | null): string =>
  days.map(({ y, m, d }) => `${y ?? year ?? '-'}-${two(m)}${d === null ? '' : `-${two(d)}`}`).join('..')

/** A day of the calendar as `HowRead` gives it, for `movedDays`. */
interface Moved {
  y: number
  m: number
  d: number
}
function movedDay({ y, m, d }: Pick<Day, 'y' | 'm' | 'd'>, year: number, by: number): Moved {
  // of a month alone, its middle
  const at = new Date(Date.UTC(y ?? year, m - 1, (d ?? 15) + by))
  return { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate() }
}

const ENDS_EN = ['th', 'st', 'nd', 'rd']
const endOfDay = (day: number): string => (day > 10 && day < 14 ? 'th' : (ENDS_EN[day % 10] ?? 'th'))

/** The same words with each day moved by so many days. `year`: for a day without one. */
export function movedWords(read: WrittenDays, by: number, year: number | null): string {
  const { words, days, monthFirst, between } = read
  const to = days.map((day) => movedDay(day, year ?? anyYear(days), by))
  const padded = isPadded(read)
  const number = (value: number, part: Part): string => (part.end - part.start === 2 && (padded || words[part.start] === '0') ? two(value) : String(value))
  const yearIn = (value: number, part: Part): string => (part.end - part.start === 2 ? two(value % 100) : String(value))
  const monthIn = (value: number, part: Part): string => (/^\d/.test(words.slice(part.start, part.end)) ? number(value, part) : likeMonth(words.slice(part.start, part.end), value, between.startsWith('.')))
  const writes: Array<Part & { text: string }> = []
  for (const [i, day] of days.entries()) {
    const now = to[i]!
    // the day whose month and year stand in the text: the last one behind which they stand, or the first one before which they do
    const others = days.flatMap((other, j) => (other.month === day.month ? [j] : []))
    const owner = monthFirst ? others[0]! : others.at(-1)!
    const yearOwner = days.flatMap((other, j) => (other.year === day.year ? [j] : [])).at(-1)!
    if (i === owner) writes.push({ ...day.month, text: monthIn(now.m, day.month) })
    if (day.year && i === yearOwner) writes.push({ ...day.year, text: yearIn(now.y, day.year) })
    if (!day.day) {
      if (day.year && i !== yearOwner && now.y !== to[yearOwner]!.y) writes.push({ start: day.month.end, end: day.month.end, text: ` ${now.y}` })
      continue
    }
    const written = words.slice(day.day.start, day.day.end)
    const end = /^(?:st|nd|rd|th|er(?!\p{L}))/iu.exec(words.slice(day.day.end, day.day.end + 3))?.[0] ?? ''
    const newEnd = end === '' ? '' : /^er$/i.test(end) ? (now.d === 1 ? end : '') : endOfDay(now.d)
    const text = /^\d/.test(written) ? `${number(now.d, day.day)}${newEnd}` : inWords(now.d, written)
    const neighbour = monthFirst ? to[others[others.indexOf(i) - 1] ?? i]! : to[others[others.indexOf(i) + 1] ?? i]!
    // `3–10 May` lies in two months now
    const needsMonth = i !== owner && neighbour.m !== now.m
    const needsYear = day.year !== null && i !== yearOwner && now.y !== to[yearOwner]!.y
    const month = monthIn(now.m, day.month)
    if (!needsMonth && !needsYear) writes.push({ start: day.day.start, end: day.day.end + end.length, text })
    else if (monthFirst) writes.push({ start: day.day.start, end: day.day.end + end.length, text: `${needsMonth ? `${month}${between}` : ''}${text}${needsYear ? `, ${now.y}` : ''}` })
    else {
      const isDotted = between.startsWith('.')
      const isNumber = /^\d/.test(month)
      const said = needsMonth ? `${text}${between.replace(/^(?:st|nd|rd|th|er)/i, '') || ' '}${month}` : text
      const tail = needsYear ? (isNumber ? `.${now.y}` : ` ${now.y}`) : needsMonth && isNumber && isDotted ? '.' : ''
      // the full stop of `3.` was written with it
      const skips = needsMonth && isDotted && words[day.day.end] === '.' ? 1 : 0
      writes.push({ start: day.day.start, end: day.day.end + end.length + skips, text: said + tail })
    }
  }
  let [out, at] = ['', 0]
  for (const { start, end, text } of writes.sort((a, b) => a.start - b.start || a.end - b.end)) {
    out += words.slice(at, start) + text
    at = end
  }
  return out + words.slice(at)
}

/**
 * The same for a model: `03/05/2026` is written as `2026-04-12`, because a day that could be told apart may lie before the thirteenth now, and nobody would know
 * which of its numbers is the month. A day without a year that lies in another one now gets it: from `3 January` to `10 January` are seven days, and from
 * `27 December` to `3 January` too, but only in this order.
 */
export function movedForModel(read: WrittenDays, by: number, year: number | null): string {
  const [day] = read.days
  const from = year ?? anyYear(read.days)
  const last = movedDay(read.days.at(-1)!, from, by)
  const hasNone = read.days.every(({ y }) => y === null)
  const isOther = hasNone && year !== null && read.days.some((one) => movedDay(one, from, by).y !== from)
  if (read.days.length > 1 || !day?.d || !/^[/-]$/.test(read.between) || /^\d{4}|\p{L}/u.test(read.words)) {
    const words = movedWords(read, by, year)
    return isOther ? withYear(words, last.y, read.monthFirst) : words
  }
  const { y, m, d } = last
  return hasNone ? `${d} ${likeMonth('January', m)}${isOther ? ` ${y}` : ''}` : `${y}-${two(m)}-${two(d)}`
}
/** The words of a day without a year, with one. */
export const withYear = (words: string, year: number, monthFirst: boolean): string => {
  if (/[日号號月]$/.test(words)) return `${year}年${words}`
  if (/\d\.$/.test(words)) return `${words}${year}`
  return `${words}${monthFirst ? ',' : ''} ${year}`
}

/** `03.05.2026`, and `12.10.2026`, whose next day may be the ninth: whoever writes only pairs of digits writes `09`. */
const isPadded = ({ words, days }: WrittenDays): boolean => {
  const parts = days.flatMap(({ day, month }) => [day, month]).filter((part) => part !== null).map(({ start, end }) => words.slice(start, end)).filter((text) => /^\d+$/.test(text))
  return parts.some((text) => text.startsWith('0')) || (!/\p{L}{2}/u.test(words) && parts.every((text) => text.length === 2))
}

const inWords = (day: number, before: string): string => (/^(?:premier|primero)$|[^\x00-\x7f]|(?:te|ste)[nrms]?$/iu.test(before) ? (/^(?:premier|primero)$/i.test(before) ? (day === 1 ? before : String(day)) : `${day}.`) : `${day}${endOfDay(day)}`)

/** The years of the words alone, for an area that keeps no more: `2026`. Empty where none is written. */
export const yearsOf = ({ days }: WrittenDays): string => [...new Set(days.flatMap(({ y }) => (y === null ? [] : [y])))].join('–')

/** What the days of one text say about each other: which year, and whether the month stands first. `words`: each of them as it is written. */
export function howRead(words: readonly string[], monthFirst: boolean): HowRead {
  let [months, days] = [0, 0]
  let year: number | null = null
  for (const one of words) {
    const numbers = /^(\d{1,2})[/-](\d{1,2})(?:[/-]|$)/.exec(one)
    if (numbers && Number(numbers[1]) > 12) days++
    else if (numbers && Number(numbers[2]) > 12) months++
    else if (/^\p{L}{3,}\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4}/u.test(one)) months++
    const written = /(?<!\d)(?:1[89]|20)\d{2}/.exec(one)
    if (written) year = Number(written[0])
  }
  return { monthFirst: months === days ? monthFirst : months > days, year }
}
