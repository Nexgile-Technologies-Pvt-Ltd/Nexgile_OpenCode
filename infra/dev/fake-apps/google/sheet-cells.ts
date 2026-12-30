/**
 * The cells of the made-up Google Sheets (BAS-3, #1982): what somebody typed, how it looks in the language of the spreadsheet, and
 * the names of ranges.
 *
 * - https://developers.google.com/workspace/sheets/api/guides/formats (dates are days since 30 December 1899)
 * - https://developers.google.com/workspace/sheets/api/guides/concepts#cell (A1 notation)
 */
import { columnName } from '../microsoft/xlsx.ts'

export type Plain = string | number | boolean | null
export interface Format { type: string; pattern: string }
/** Never changed in place: a change puts a new one there. */
export interface Cell { value: Plain; formula: string | null; format: Format | null }
export interface Grid {
  id: number
  title: string
  hidden: boolean
  rows: number
  columns: number
  frozen: number
  cells: (Cell | undefined)[][]
  /** The rows that a filter hides. */
  filtered?: ReadonlySet<number>
}
/** Rows and columns count from 0; `bottom` and `right` are not in it any more. */
export interface Area { grid: Grid; top: number; left: number; bottom: number; right: number }

// ── Languages ───────────────────────────────────────────────────────────────────────────

export interface Locale { decimal: string; group: string; date: string; time: string; currency: string; yes: string; no: string; sheet: string; order: 'mdy' | 'dmy' }
export const LOCALES: Readonly<Record<string, Locale>> = {
  en_US: { decimal: '.', group: ',', date: 'M/d/yyyy', time: 'h:mm:ss am/pm', currency: '"$"#,##0.00', yes: 'TRUE', no: 'FALSE', sheet: 'Sheet', order: 'mdy' },
  en_GB: { decimal: '.', group: ',', date: 'dd/MM/yyyy', time: 'HH:mm:ss', currency: '"£"#,##0.00', yes: 'TRUE', no: 'FALSE', sheet: 'Sheet', order: 'dmy' },
  de_DE: { decimal: ',', group: '.', date: 'dd.MM.yyyy', time: 'HH:mm:ss', currency: '#,##0.00\\ "€"', yes: 'WAHR', no: 'FALSCH', sheet: 'Tabellenblatt', order: 'dmy' },
}
const DAY = 86_400_000
const ZERO = Date.UTC(1899, 11, 30)
export const serialOf = (year: number, month: number, day: number): number => (Date.UTC(year, month - 1, day) - ZERO) / DAY
export const dateOf = (serial: number): Date => new Date(ZERO + Math.round(serial * DAY))
const typed = (value: Plain, format: Format | null = null): Cell => ({ value, formula: null, format })
const real = (year: number, month: number, day: number) => {
  const at = new Date(Date.UTC(year, month - 1, day))
  return at.getUTCMonth() === month - 1 && at.getUTCDate() === day
}

/** `USER_ENTERED`: "as if the user typed them into the UI". */
export function entered(text: string, locale: Locale): Cell {
  if (text.startsWith('=') && text.length > 1) return { value: null, formula: text, format: null }
  // "Leading single quotes are not included"
  if (text.startsWith('\'')) return typed(text.slice(1))
  const trimmed = text.trim()
  if (trimmed.toUpperCase() === locale.yes || trimmed.toUpperCase() === 'TRUE') return typed(true)
  if (trimmed.toUpperCase() === locale.no || trimmed.toUpperCase() === 'FALSE') return typed(false)
  const [group, decimal] = [`\\${locale.group}`, `\\${locale.decimal}`]
  const number = new RegExp(`^([-+]?)([$€£]?)\\s*((?:\\d{1,3}(?:${group}\\d{3})+|\\d+)(?:${decimal}\\d*)?|${decimal}\\d+)(?:[eE]([-+]?\\d+))?\\s*([%€$£]?)$`).exec(trimmed)
  if (number) {
    const [, sign, before, digits, power, after] = number
    const size = Number(digits!.replaceAll(locale.group, '').replace(locale.decimal, '.')) * 10 ** Number(power ?? 0) * (sign === '-' ? -1 : 1)
    if (after === '%') return typed(size / 100, { type: 'PERCENT', pattern: digits!.includes(locale.decimal) ? '0.00%' : '0%' })
    if (before || after) return typed(size, { type: 'CURRENCY', pattern: before ? `"${before}"#,##0.00` : `#,##0.00\\ "${after}"` })
    return typed(size, digits!.includes(locale.group) ? { type: 'NUMBER', pattern: digits!.includes(locale.decimal) ? '#,##0.00' : '#,##0' } : null)
  }
  const [, day = '', clock] = /^(\S+?)(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?$/.exec(trimmed) ?? []
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(day)
  const local = /^(\d{1,2})([./])(\d{1,2})\2(\d{4})$/.exec(day)
  const parts = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : local && (local[2] === '.') === (locale.decimal === ',') ? (locale.order === 'mdy' ? [Number(local[4]), Number(local[1]), Number(local[3])] : [Number(local[4]), Number(local[3]), Number(local[1])]) : null
  const time = (written: string) => written.split(':').reduce((sum, part, i) => sum + Number(part) / [24, 1440, 86_400][i]!, 0)
  if (parts && real(parts[0]!, parts[1]!, parts[2]!)) {
    const shape = iso ? 'yyyy-MM-dd' : locale.date
    return typed(serialOf(parts[0]!, parts[1]!, parts[2]!) + (clock ? time(clock) : 0), clock ? { type: 'DATE_TIME', pattern: `${shape} ${clock.split(':').length === 3 ? 'HH:mm:ss' : 'HH:mm'}` } : { type: 'DATE', pattern: shape })
  }
  if (/^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(trimmed)) return typed(time(trimmed), { type: 'TIME', pattern: trimmed.split(':').length === 3 ? 'HH:mm:ss' : 'HH:mm' })
  return typed(text)
}

export const isDate = (format: Format | null): boolean => format !== null && ['DATE', 'TIME', 'DATE_TIME'].includes(format.type)
const grouped = (whole: string, by: string) => whole.replace(/\B(?=(\d{3})+$)/g, by)
function inPattern(value: number, pattern: string, locale: Locale): string {
  const [positive = '', negative] = pattern.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/)
  const shape = value < 0 && negative !== undefined ? negative : positive
  const digits = /[#0][#0,]*(?:\.[#0]+)?/.exec(shape.replace(/"[^"]*"|\\./g, all => '\u0000'.repeat(all.length)))
  const percent = /%/.test(shape)
  const places = digits?.[0].split('.')[1] ?? ''
  const [whole = '0', rest = ''] = Math.abs(percent ? value * 100 : value).toFixed(places.length).split('.')
  const least = places.replace(/#+$/, '').length
  const after = rest.replace(/0+$/, '').padEnd(least, '0')
  const text = (digits?.[0].includes(',') ? grouped(whole, locale.group) : whole) + (after ? locale.decimal + after : '')
  const around = digits ? shape.slice(0, digits.index) + text + shape.slice(digits.index + digits[0].length) : shape
  return (value < 0 && negative === undefined ? '-' : '') + around.replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1')
}
function inDate(serial: number, pattern: string): string {
  const at = dateOf(serial)
  const two = (n: number) => String(n).padStart(2, '0')
  const half = /am\/pm/i.test(pattern)
  const hours = half ? at.getUTCHours() % 12 || 12 : at.getUTCHours()
  // "m" is a month, and minutes after hours or before seconds
  return pattern.replace(/"([^"]*)"|\\(.)|yyyy|yy|M{1,2}|d{1,2}|H{1,2}|h{1,2}|m{1,2}|s{1,2}|am\/pm/gi, (sign: string, quoted: string | undefined, escaped: string | undefined, index: number) => {
    if (quoted !== undefined || escaped !== undefined) return quoted ?? escaped!
    switch (sign.toLowerCase()) {
      case 'yyyy': return String(at.getUTCFullYear())
      case 'yy': return two(at.getUTCFullYear() % 100)
      case 'dd': return two(at.getUTCDate())
      case 'd': return String(at.getUTCDate())
      case 'hh': return two(hours)
      case 'h': return String(hours)
      case 'ss': return two(at.getUTCSeconds())
      case 's': return String(at.getUTCSeconds())
      case 'am/pm': return at.getUTCHours() < 12 ? 'AM' : 'PM'
      default: {
        const value = sign.startsWith('m') && /h+[^a-z]*$/i.test(pattern.slice(0, index)) ? at.getUTCMinutes() : sign.startsWith('M') || !/h+[^a-z]*$/i.test(pattern.slice(0, index)) ? at.getUTCMonth() + 1 : at.getUTCMinutes()
        return sign.length === 2 ? two(value) : String(value)
      }
    }
  })
}
/** The usual pattern of a kind of number, in the language of the spreadsheet. */
export const patternOf = (type: string, locale: Locale): string => ({ DATE: locale.date, TIME: locale.time, DATE_TIME: `${locale.date} ${locale.time}`, PERCENT: '0.00%', CURRENCY: locale.currency, NUMBER: '#,##0.00', SCIENTIFIC: '0.00E+00', TEXT: '@' })[type] ?? ''
/** As the person sees it. */
export function shown(value: Plain, format: Format | null, locale: Locale): string {
  if (value === null) return ''
  if (typeof value === 'boolean') return value ? locale.yes : locale.no
  if (typeof value === 'string') return value
  if (format && isDate(format)) return inDate(value, format.pattern || patternOf(format.type, locale))
  if (format && format.type !== 'TEXT') return inPattern(value, format.pattern || patternOf(format.type, locale), locale)
  return String(Number(value.toPrecision(12))).replace('.', locale.decimal)
}

// ── Ranges ─────────────────────────────────────────────────────────────────────────────

const columnOf = (name: string): number => [...name.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1
export const quoted = (title: string): string => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(title) && !/^[A-Za-z]{1,3}\d+$/.test(title) ? title : `'${title.replaceAll('\'', '\'\'')}'`)
/** `Sheet1!A1:C3`. */
export function nameOf(area: Area): string {
  const [first, last] = [`${columnName(area.left)}${area.top + 1}`, `${columnName(area.right - 1)}${area.bottom}`]
  return `${quoted(area.grid.title)}!${first === last ? first : `${first}:${last}`}`
}
/** The place in A1 notation without a sheet: sides that are not given are null. */
export function cornersOf(text: string): { top: number; left: number; bottom: number | null; right: number | null } | null {
  const [from = '', to, ...rest] = text.replaceAll('$', '').split(':')
  const read = (corner: string) => /^([A-Za-z]{0,3})(\d{0,8})$/.exec(corner)
  const [a, b] = [read(from), to === undefined ? read(from) : read(to)]
  if (!a || !b || rest.length > 0 || from === '' || to === '' || (to === undefined && (!a[1] || !a[2]))) return null
  const [rows, columns] = [[a[2], b[2]].map(n => (n ? Number(n) - 1 : null)), [a[1], b[1]].map(n => (n ? columnOf(n) : null))] as const
  // A:B, 1:2, A5:A, A5:B7, but not A:5
  if ((columns[0] === null) !== (columns[1] === null) || (columns[0] === null && (rows[0] === null || rows[1] === null)) || rows.some(n => n !== null && n! < 0)) return null
  const order = (x: number | null, y: number | null): [number, number | null] => (x === null || y === null ? [x ?? 0, y === null ? null : y + 1] : [Math.min(x, y), Math.max(x, y) + 1])
  const [[top, bottom], [left, right]] = [order(rows[0]!, rows[1]!), order(columns[0]!, columns[1]!)]
  return { top, left, bottom, right }
}
/** `'My sheet'!A1:B2`, `Sheet1` or `A1:B2`: the name of the sheet, and the rest. */
export function splitRange(text: string): { title: string | null; rest: string | null } {
  const named = /^'((?:[^']|'')*)'(?:!(.*))?$/s.exec(text) ?? /^'(.*)'(?:!([^!]*))?$/s.exec(text)
  if (named) return { title: named[1]!.replaceAll('\'\'', '\''), rest: named[2] ?? null }
  const at = text.lastIndexOf('!')
  return at === -1 ? { title: null, rest: text } : { title: text.slice(0, at), rest: text.slice(at + 1) }
}
