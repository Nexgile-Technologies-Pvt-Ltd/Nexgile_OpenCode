/**
 * From the texts that a database writes to JSON, without losing a digit: exact numbers stay texts, times get a zone, and what JSON cannot
 * hold (NaN, infinity, a day before the year 1, a file) is left out with a note and never becomes something else.
 */
import type { Json } from '../../contracts/index.ts'

export type SimpleKind = 'text' | 'padded' | 'integer' | 'decimal' | 'money' | 'float' | 'boolean' | 'date' | 'time' | 'clock' | 'moment' | 'local_moment' | 'json' | 'json_text' | 'binary'
export type ColumnKind = SimpleKind | { list: SimpleKind }

/** Why a value is left out. */
export type Lost = 'file' | 'no_number' | 'no_day' | 'no_time' | 'unreadable'
export type Read = { value: Json } | { lost: Lost }

export interface Zone {
  /** The zone of times without one. */
  name: string
  /** Called for a time that the clock shows twice or never. */
  onUnclear?: () => void
}

const INTEGER = /^-?\d+$/
const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/
const DAY = /^(\d{4})-(\d\d)-(\d\d)$/
const MOMENT = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d(?:\.\d{1,9})?)(Z|[+-]\d\d(?::?\d\d(?::\d\d)?)?)?$/

export function toJson(text: string, kind: ColumnKind, zone: Zone): Read {
  if (typeof kind === 'object') return list(text, kind.list, zone)
  switch (kind) {
    case 'text': return { value: text }
    // `character(5)`: the spaces at its end are no part of the value
    case 'padded': return { value: text.replace(/ +$/, '') }
    case 'boolean': return { value: text === 't' || text === 'true' || text === '1' }
    case 'integer': return { value: wholeOrText(text) }
    case 'decimal': return DECIMAL.test(text) ? { value: shortened(text) } : { lost: 'no_number' }
    // `-$1,234.50`, as PostgreSQL writes it with the sign of the plain locale
    case 'money': return toJson(text.replace(/[$,]/g, ''), 'decimal', zone)
    case 'float': return float(text)
    case 'date': return DAY.test(text) && !text.startsWith('0000') ? { value: text } : { lost: 'no_day' }
    case 'time': return { value: text }
    case 'clock': return text.startsWith('24') ? { lost: 'no_time' } : { value: text }
    case 'moment':
    case 'local_moment': return moment(text, zone)
    case 'json': return { value: exactJson(text) }
    case 'json_text': return { value: jsonText(text) }
    case 'binary': return { lost: 'file' }
  }
}

/** A whole number is a number as long as JSON holds each digit of it. */
const wholeOrText = (text: string): number | string => (Number.isSafeInteger(Number(text)) ? Number(text) : text)

/** Digits behind the sixth that are only zeros say nothing: `1.50000000` is `1.500000`. An amount of a package has at most six. */
const shortened = (text: string): string => text.replace(/(\.\d{6})0+$/, '$1')

function float(text: string): Read {
  const number = Number(text)
  if (text.trim() === '' || !Number.isFinite(number)) return { lost: 'no_number' }
  // the shortest text that is this number again, without an exponent as long as it can be read
  return { value: Math.abs(number) >= 1e21 || (number !== 0 && Math.abs(number) < 1e-6) ? plain(String(number)) : String(number) }
}

/** `1.5e-7` as `0.00000015`. */
function plain(text: string): string {
  const [, sign = '', whole = '', fraction = '', exponent = '0'] = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(text) ?? []
  if (whole === '') return text
  const shift = Number(exponent)
  if (Math.abs(shift) > 40) return text
  const digits = whole + fraction
  const point = whole.length + shift
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`
  return point >= digits.length ? `${sign}${digits}${'0'.repeat(point - digits.length)}` : `${sign}${digits.slice(0, point)}.${digits.slice(point)}`
}

function moment(text: string, zone: Zone): Read {
  const match = MOMENT.exec(text)
  if (!match || match[1]!.startsWith('0000')) return { lost: 'no_day' }
  const [, day, time, offset] = match as unknown as [string, string, string, string?]
  // SQL Server writes all seven digits
  const fraction = /\.\d*[1-9]/.exec(time)?.[0] ?? ''
  const local = Date.parse(`${day}T${time.slice(0, 8)}Z`)
  if (Number.isNaN(local)) return { lost: 'no_day' }
  const at = offset === undefined ? local - offsetOfLocal(local, zone) : local - offsetMs(offset)
  const utc = new Date(at)
  if (utc.getUTCFullYear() < 1 || utc.getUTCFullYear() > 9999) return { lost: 'no_day' }
  return { value: `${utc.toISOString().slice(0, 19)}${fraction}Z` }
}

function offsetMs(offset: string): number {
  if (offset === 'Z') return 0
  const [hours = 0, minutes = 0, seconds = 0] = offset.slice(1).replace(/^(\d\d)(\d\d)/, '$1:$2').split(':').map(Number)
  return (offset.startsWith('-') ? -1 : 1) * (hours * 3600 + minutes * 60 + seconds) * 1000
}

const formats = new Map<string, Intl.DateTimeFormat>()

/** How far the clock of a zone is before UTC at this moment. */
function offsetAt(at: number, zone: string): number {
  if (zone === 'UTC') return 0
  let format = formats.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone: zone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23', era: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    formats.set(zone, format)
  }
  const parts = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, value]))
  const shown = new Date(0)
  shown.setUTCFullYear(parts.era === 'BC' ? 1 - Number(parts.year) : Number(parts.year), Number(parts.month) - 1, Number(parts.day))
  shown.setUTCHours(Number(parts.hour), Number(parts.minute), Number(parts.second))
  return shown.getTime() - Math.floor(at / 1000) * 1000
}

const DAY_MS = 86_400_000

/** For a time that a clock shows, how far it is before UTC. In the hour that comes twice it is the first one. */
function offsetOfLocal(local: number, { name, onUnclear }: Zone): number {
  const [before, after] = [offsetAt(local - DAY_MS, name), offsetAt(local + DAY_MS, name)]
  if (before === after) return before
  const [first, second] = [before, after].map((offset) => offsetAt(local - offset, name) === offset)
  if (first === second) onUnclear?.()
  return first || !second ? before : after
}

/**
 * A day or a time that is compared with a column, in the form that the column needs: a time with a zone becomes the time of the clock for a
 * column that has none, and a day begins at midnight of this clock. Null when it does not fit: a column with days has no time to compare.
 */
export function timeForColumn(value: string, kind: 'date' | 'moment' | 'local_moment', zone: string): string | null {
  const isDay = DAY.test(value)
  // 30 February would become 2 March
  const begin = new Date(`${value.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(begin.getTime()) || begin.toISOString().slice(0, 10) !== value.slice(0, 10) || (!isDay && Number.isNaN(Date.parse(value)))) return null
  if (kind === 'date') return isDay ? value : null
  const [, day, time, offset] = MOMENT.exec(isDay ? `${value}T00:00:00` : value) ?? []
  if (day === undefined || time === undefined) return null
  const fraction = /\.\d+$/.exec(time)?.[0] ?? ''
  const shown = Date.parse(`${day}T${time.slice(0, 8)}Z`)
  const text = (at: number) => `${new Date(at).toISOString().slice(0, 19)}${fraction}`
  if (kind === 'local_moment') {
    if (offset === undefined) return text(shown)
    const at = shown - offsetMs(offset)
    return text(at + offsetAt(at, zone))
  }
  return `${text(shown - (offset === undefined ? offsetOfLocal(shown, { name: zone }) : offsetMs(offset)))}Z`
}

/** A value as a number with all its digits and without an exponent, or null when it is none or has more digits than a database can hold. */
export function numberText(value: unknown): string | null {
  const text = typeof value === 'number' ? plain(String(value)) : typeof value === 'string' ? value : ''
  const [, , whole = '', fraction = ''] = DECIMAL.exec(text) ?? []
  return whole !== '' && whole.length + fraction.length <= 38 ? text : null
}

/** JSON with each number as it was written: a whole number that JSON holds exactly stays one, every other number is a text. */
export function exactJson(text: string): Json {
  return JSON.parse(text, ((_key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value !== 'number') return value
    const source = context?.source ?? String(value)
    if (INTEGER.test(source)) return wholeOrText(source)
    if (DECIMAL.test(source)) return shortened(source)
    const read = float(source)
    return 'value' in read ? read.value : source
  }) as (key: string, value: unknown) => unknown) as Json
}

/** JSON for a package that wants a text: a text of it without its quotes, and everything else as the database writes it. */
function jsonText(text: string): string | null {
  const value: unknown = JSON.parse(text)
  return typeof value === 'string' || value === null ? value : text
}

/** The most digits behind the point that an amount of a package has. */
const DIGITS = 6

/**
 * A number of a float column as an amount: `0.30000000000000004` is `0.3`. Such a column is never exact, and its last digits come from the
 * arithmetic of the machine. Null when nothing has to be rounded.
 */
export function rounded(text: string): string | null {
  if (!((/\.(\d+)$/.exec(text)?.[1]?.length ?? 0) > DIGITS)) return null
  const short = Number(text).toFixed(DIGITS).replace(/\.?0+$/, '')
  return short === '-0' ? '0' : short
}

/** A list as PostgreSQL writes it: `{a,"b c",NULL,{d}}`. */
function list(text: string, kind: SimpleKind, zone: Zone): Read {
  // the bounds, when they do not begin at 1: [0:2]={…}
  let at = text.startsWith('[') ? text.indexOf('=') + 1 : 0
  const parse = (): Json[] | Lost => {
    const items: Json[] = []
    at++
    while (at < text.length && text[at] !== '}') {
      if (text[at] === ',') at++
      if (text[at] === '{') {
        const inner = parse()
        if (!Array.isArray(inner)) return inner
        items.push(inner)
        continue
      }
      let item = ''
      const isQuoted = text[at] === '"'
      if (isQuoted) {
        for (at++; at < text.length && text[at] !== '"'; at++) {
          if (text[at] === '\\') at++
          item += text[at] ?? ''
        }
        at++
      } else for (; at < text.length && text[at] !== ',' && text[at] !== '}'; at++) item += text[at]
      if (!isQuoted && item === 'NULL') {
        items.push(null)
        continue
      }
      const read = toJson(item, kind, zone)
      if ('lost' in read) return read.lost
      items.push(read.value)
    }
    at++
    return items
  }
  if (text[at] !== '{') return { lost: 'unreadable' }
  const items = parse()
  return Array.isArray(items) ? { value: items } : { lost: items }
}
