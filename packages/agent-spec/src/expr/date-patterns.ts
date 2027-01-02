/**
 * Patterns such as `dd.MM.yyyy HH:mm`, with which `format_date` writes and `parse_date` reads. The letters are those of Unicode, which most
 * programs use. A letter that means nothing, or something else than it seems to, is said in the check.
 */
import { startOf } from '../cut/index.ts'
import { MAX_DAY, MIN_DAY, parseDay, writeDay } from './dates.ts'
import { namesOf } from './languages.ts'
import { clockAt, momentOf, offsetText, writeMoment } from './zones.ts'

/** What each group of letters is. `reads`: how many digits stand for it. */
const FIELDS = {
  yyyy: { reads: 4 }, yy: { reads: 2 }, MM: { reads: 2 }, M: { reads: 1 }, MMMM: {}, MMM: {}, dd: { reads: 2 }, d: { reads: 1 }, EEEE: {}, EEE: {},
  HH: { reads: 2 }, H: { reads: 1 }, mm: { reads: 2 }, ss: { reads: 2 }, SSS: { reads: 3 }, XXX: {}, YYYY: {}, ww: {},
} as const satisfies Record<string, { reads?: number }>
type Field = keyof typeof FIELDS

export type Part = { field: Field } | { text: string }
export interface DatePattern {
  parts: Part[]
  /** It has an hour, so what is read with it is a time. */
  hasTime: boolean
}

const ALL = 'Write dd for the day, MM for the month, yyyy for the year, HH, mm and ss for the time, and put words between \'…\''
const MEANT: Readonly<Record<string, string>> = {
  D: 'The day is dd', T: 'The day is dd, and a T of its own stands between \'…\'', J: 'The year is yyyy', Y: 'The year is yyyy', y: 'The year is yyyy or yy', h: 'The hour is HH, from 00 to 23', S: 'The thousandths of a second are SSS', s: 'The seconds are ss', m: 'The minutes are mm, and the month is MM',
}

/** Reads a pattern, or says what is wrong with it. `isRead`: it stands in `parse_date`. */
export function readPattern(pattern: string, isRead: boolean): DatePattern | { problem: string } {
  const parts: Part[] = []
  for (let at = 0; at < pattern.length; ) {
    const sign = pattern[at]!
    if (sign === "'") {
      // two of them are one that is written
      let end = at + 1
      let text = ''
      while (end < pattern.length && (pattern[end] !== "'" || pattern[end + 1] === "'")) {
        text += pattern[end]
        end += pattern[end] === "'" ? 2 : 1
      }
      if (end >= pattern.length) return { problem: "A text in this pattern begins with ' and does not end." }
      parts.push({ text: end === at + 1 ? "'" : text })
      at = end + 1
    } else if (/[A-Za-z]/.test(sign)) {
      let end = at
      while (pattern[end] === sign) end++
      const letters = pattern.slice(at, end)
      if (!Object.hasOwn(FIELDS, letters)) return { problem: `"${startOf(letters, 20)}" means nothing in a pattern. ${MEANT[sign] ?? ALL}.` }
      parts.push({ field: letters as Field })
      at = end
    } else {
      parts.push({ text: sign })
      at++
    }
  }
  const has = (...fields: Field[]) => parts.some((part) => 'field' in part && fields.includes(part.field))
  const hasTime = has('HH', 'H')
  if (!parts.some((part) => 'field' in part)) return { problem: `This pattern has no part of a date. ${ALL}.` }
  if (has('mm') && !hasTime) return { problem: 'mm are minutes, and there is no hour in this pattern. The month is MM.' }
  if (hasTime && !has('mm') && /H\W?MM/.test(pattern)) return { problem: 'MM is the month. The minutes are mm.' }
  if ((has('ss') && !has('mm')) || (has('SSS') && !has('ss'))) return { problem: `${has('ss') ? 'There are seconds and no minutes' : 'There are thousandths of a second and no seconds'} in this pattern.` }
  if (has('YYYY') && !has('ww')) return { problem: 'YYYY is the year to which a week belongs, and is another one on some days around New Year. The year is yyyy.' }
  if (has('ww') && has('yyyy', 'yy')) return { problem: 'The first days of January can be in week 53 of the year before. Write YYYY for the year beside ww.' }
  if (isRead) {
    const seen = new Set<string>()
    for (const part of parts) {
      if (!('field' in part)) continue
      if (part.field === 'ww' || part.field === 'YYYY' || part.field.startsWith('E')) return { problem: `A date cannot be read from ${part.field.startsWith('E') ? 'the name of a day' : 'a week'}. ${ALL}.` }
      const what = part.field[0]!
      if (seen.has(what)) return { problem: `The same part is there twice in this pattern: "${part.field}".` }
      seen.add(what)
    }
    for (const [letter, name] of [['d', 'day (dd)'], ['M', 'month (MM)'], ['y', 'year (yyyy)']] as const) if (!seen.has(letter)) return { problem: `A date needs its day, its month and its year. There is no ${name} in this pattern.` }
    if (seen.has('X') && !hasTime) return { problem: 'XXX is the time zone of a time, and there is no hour in this pattern.' }
  }
  return { parts, hasTime }
}

/** The week by ISO 8601, and the year to which it belongs. A week belongs to the year in which its Thursday is. */
export function weekOf(day: number): { year: number; week: number } {
  const thursday = day - (((day + 3) % 7) + 7) % 7 + 3
  const year = Number(writeDay(Math.min(MAX_DAY, Math.max(MIN_DAY, thursday))).slice(0, 4))
  return { year, week: Math.floor((thursday - parseDay(`${String(year).padStart(4, '0')}-01-01`)!) / 7) + 1 }
}

/** `day`: a date. `moment` and `zone`: a time, as the clock of the place shows it. */
export function writeWith({ parts }: DatePattern, value: { day: number } | { moment: bigint; zone: string }, language: string): string {
  const { day, time } = 'day' in value ? { day: value.day, time: 0n } : clockAt(value.moment, value.zone)
  const [year = '', month = '', date = ''] = writeDay(Math.min(MAX_DAY, Math.max(MIN_DAY, day))).split('-')
  const seconds = Number(time / 1_000_000_000n)
  const pad = (number: number, digits = 2) => String(number).padStart(digits, '0')
  const weekday = (((day + 3) % 7) + 7) % 7
  const write = (field: Field): string => {
    switch (field) {
      case 'yyyy': return year
      case 'yy': return year.slice(2)
      case 'MM': return month
      case 'M': return String(Number(month))
      case 'MMMM': return namesOf(language, 'months')[Number(month) - 1]!
      case 'MMM': return namesOf(language, 'short months')[Number(month) - 1]!
      case 'dd': return date
      case 'd': return String(Number(date))
      case 'EEEE': return namesOf(language, 'days')[weekday]!
      case 'EEE': return namesOf(language, 'short days')[weekday]!
      case 'HH': return pad(Math.floor(seconds / 3600))
      case 'H': return String(Math.floor(seconds / 3600))
      case 'mm': return pad(Math.floor(seconds / 60) % 60)
      case 'ss': return pad(seconds % 60)
      case 'SSS': return pad(Number((time % 1_000_000_000n) / 1_000_000n), 3)
      case 'XXX': return 'day' in value ? '' : (offsetText(value.moment, value.zone) ?? 'Z')
      case 'YYYY': return pad(weekOf(day).year, 4)
      case 'ww': return pad(weekOf(day).week)
    }
  }
  return parts.map((part) => ('text' in part ? part.text : write(part.field))).join('')
}

export type ReadDate = { ok: true; day: number; text: string } | { ok: true; moment: bigint; text: string } | { ok: false; why: string }

/** Reads a text that is written with the pattern. Every sign has to fit, and a day or a time that does not exist is none. */
export function readWith({ parts, hasTime }: DatePattern, text: string, zone: () => string, language: string): ReadDate {
  let at = 0
  const got: Partial<Record<'y' | 'M' | 'd' | 'H' | 'm' | 's' | 'S', number>> = {}
  let offset: string | null = null
  const no = (what: string): ReadDate => ({ ok: false, why: `at character ${at + 1} ${what} is expected` })
  for (const part of parts) {
    if ('text' in part) {
      if (!text.startsWith(part.text, at)) return no(`"${part.text}"`)
      at += part.text.length
      continue
    }
    const { field } = part
    if (field === 'XXX') {
      const match = /^(Z|[+-]\d{2}:\d{2})/.exec(text.slice(at, at + 6))
      if (!match) return no('a time zone such as +02:00')
      offset = match[1]!
      at += offset.length
      continue
    }
    if (field === 'MMMM' || field === 'MMM') {
      const rest = text.slice(at, at + 30).toLowerCase()
      const names = namesOf(language, field === 'MMMM' ? 'months' : 'short months').map((name) => name.toLowerCase())
      const found = names.reduce((best, name, index) => (rest.startsWith(name) && name.length > (names[best]?.length ?? 0) ? index : best), -1)
      if (found < 0) return no('the name of a month')
      got.M = found + 1
      at += names[found]!.length
      continue
    }
    const { reads } = FIELDS[field] as { reads: number }
    const digits = new RegExp(reads === 1 ? '^\\d{1,2}' : `^\\d{${reads}}`).exec(text.slice(at, at + 4))?.[0]
    if (digits === undefined) return no(reads === 1 ? 'a number' : `a number with ${reads} digits`)
    // two digits are a year of this century
    got[field[0] as 'y'] = Number(digits) + (field === 'yy' ? 2000 : 0)
    at += digits.length
  }
  if (at < text.length) return no('the end')
  const pad = (number: number | undefined, digits = 2) => String(number ?? 0).padStart(digits, '0')
  const written = `${pad(got.y, 4)}-${pad(got.M)}-${pad(got.d)}`
  const day = parseDay(written)
  if (day === null) return { ok: false, why: 'there is no such day' }
  if (!hasTime) return { ok: true, day, text: written }
  if (got.H! > 23 || (got.m ?? 0) > 59 || (got.s ?? 0) > 59) return { ok: false, why: 'there is no such time' }
  const time = BigInt((got.H! * 60 + (got.m ?? 0)) * 60 + (got.s ?? 0)) * 1_000_000_000n + BigInt(got.S ?? 0) * 1_000_000n
  if (offset !== null) {
    const [hours = 0, minutes = 0] = offset === 'Z' ? [] : offset.slice(1).split(':').map(Number)
    if (hours > 18 || minutes > 59) return { ok: false, why: 'there is no such time zone' }
    const moment = BigInt(day) * 86_400_000_000_000n + time - BigInt((offset.startsWith('-') ? -1 : 1) * (hours * 60 + minutes)) * 60_000_000_000n
    const fraction = got.S ? `.${pad(got.S, 3).replace(/0+$/, '')}` : ''
    return { ok: true, moment, text: `${written}T${pad(got.H)}:${pad(got.m)}:${pad(got.s)}${fraction}${offset === '+00:00' ? 'Z' : offset}` }
  }
  const { moment, isThere } = momentOf({ day, time }, zone())
  if (!isThere) return { ok: false, why: `the clocks of ${zone()} went forward then, so this time was not there` }
  const whole = writeMoment(moment, zone())
  return whole === null ? { ok: false, why: 'there is no such day' } : { ok: true, moment, text: whole }
}
