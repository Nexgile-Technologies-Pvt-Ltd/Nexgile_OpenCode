/**
 * How queries speak of days that a system keeps as digits (#2519). In a column with `20261104` a view writes `REDAT / 100` for the month and `REDAT >= 20260101` for "since January", and `ABGDAT = 0`
 * says that nothing has left yet. The map knows such a column as a day, so these are said as what they mean.
 */
import type { WrittenDay } from '@nexgile/agent-spec/schema'
import type { ColumnName } from '../tree.ts'
import type { Sql } from './parse.ts'

/** What is left of such a day. */
export interface DigitDay { column: ColumnName; written: WrittenDay; unit: 'day' | 'month' | 'year' }
/** The column behind a name, when days stand there as digits. */
export type DigitsOf = (name: Extract<Sql, { is: 'name' }>) => Omit<DigitDay, 'unit'> | null

/** So many letters from the left are the month, the year, or all of it. */
const LETTERS: Readonly<Record<WrittenDay, Readonly<Record<number, DigitDay['unit']>>>> = { yyyymmdd: { 4: 'year', 6: 'month', 8: 'day' }, 'yyyy-mm-dd': { 4: 'year', 7: 'month', 10: 'day' } }
const WHOLE = new Set(['floor', 'trunc', 'truncate'])
/** `to_date(budat, 'YYYYMMDD')`, and BigQuery names the pattern first. */
const AS_DAY = new Set(['to_date', 'try_to_date', 'str_to_date', 'parse_date', 'date'])
const isText = (type: string): boolean => /^(?:n?(?:var)?char2?|character|text|string|nvarchar|varchar)/i.test(type)
const wholeNumber = (sql: Sql | undefined): number | null => (sql?.is === 'number' && /^\d+$/.test(sql.text) ? Number(sql.text) : null)

export function digitDay(sql: Sql, of: DigitsOf): DigitDay | null {
  const inside = (one: Sql | undefined): DigitDay | null => (one ? digitDay(one, of) : null)
  const left = (found: DigitDay | null, letters: number | null): DigitDay | null => {
    const unit = found?.unit === 'day' && letters !== null ? LETTERS[found.written][letters] : undefined
    return unit === undefined ? null : { ...found!, unit }
  }
  /** 20261104 by 100 is 202611, and by 10,000 it is 2026. */
  const divided = (found: DigitDay | null, by: number | null): DigitDay | null => {
    if (found?.written !== 'yyyymmdd') return null
    const unit = found.unit === 'day' ? (by === 100 ? 'month' : by === 10_000 ? 'year' : null) : found.unit === 'month' && by === 100 ? 'year' : null
    return unit && { ...found, unit }
  }
  const cast = (type: string, one: Sql | undefined): DigitDay | null => {
    const found = inside(one)
    // a text of six letters is the month
    const size = isText(type) ? /\((\d+)\)/.exec(type)?.[1] : undefined
    return size !== undefined && found?.unit === 'day' && Number(size) < (found.written === 'yyyymmdd' ? 8 : 10) ? left(found, Number(size)) : found
  }
  switch (sql.is) {
    case 'name': { const found = of(sql); return found && { ...found, unit: 'day' } }
    case 'cast': return cast(sql.type, sql.of)
    case 'math': return sql.op === '/' ? divided(inside(sql.left), wholeNumber(sql.right)) : null
    case 'call': {
      const { name, args: [first, second, third] } = sql
      if (WHOLE.has(name) && first?.is === 'math' && (second === undefined || wholeNumber(second) === 0)) return inside(first)
      if (name === 'div') return divided(inside(first), wholeNumber(second))
      if (name === 'convert' && first?.is === 'text') return cast(first.text, second)
      if (name === 'left') return left(inside(first), wholeNumber(second))
      if (name === 'substring' || name === 'substr') return wholeNumber(second) === 1 ? left(inside(first), wholeNumber(third)) : null
      if (AS_DAY.has(name)) { const found = inside(first) ?? inside(second); return found?.unit === 'day' ? found : null }
      return null
    }
    default: return null
  }
}

/** `substring(BUDAT, 5, 2)`, `REDAT / 100 % 100` and `REDAT % 10000 / 100`: the number of the month, whatever the year is. */
export function digitMonth(sql: Sql, of: DigitsOf): Omit<DigitDay, 'unit'> | null {
  const unitOf = (one: Sql | undefined, unit: DigitDay['unit']): DigitDay | null => { const found = one ? digitDay(one, of) : null; return found?.unit === unit ? found : null }
  const rest = (one: Sql | undefined, by: number): Sql | null => (one?.is === 'call' && one.name === 'mod' && wholeNumber(one.args[1]) === by ? one.args[0]! : null)
  const [divided, by] = sql.is === 'math' && sql.op === '/' ? [sql.left, sql.right] : sql.is === 'call' && sql.name === 'div' ? sql.args : []
  if (divided) { const inYear = rest(divided, 10_000); return inYear && wholeNumber(by) === 100 ? unitOf(inYear, 'day') : null }
  if (sql.is !== 'call') return null
  const { name, args: [first, second, third] } = sql
  if (WHOLE.has(name) && first?.is === 'math' && second === undefined) return digitMonth(first, of)
  if (name === 'mod') return unitOf(rest(sql, 100) ?? undefined, 'month')
  if (name === 'right') return wholeNumber(second) === 2 ? unitOf(first, 'month') : null
  if (name !== 'substring' && name !== 'substr') return null
  const found = unitOf(first, 'day') ?? unitOf(first, 'month')
  return found && wholeNumber(third) === 2 && wholeNumber(second) === (found.written === 'yyyymmdd' ? 5 : 6) ? found : null
}

const two = (part: number): string => String(part).padStart(2, '0')
/** What such systems write where there is no day: 0, 00000000, 99999999. */
export const isNoDay = (digits: string): boolean => /^(?:0+|9{8})$/.test(digits)
/** `20261104` as the day that it is. Null: there is no such day, and then `firstAfter` says where it lies. */
export function dayOfDigits(digits: string): string | null {
  const [, year, month, day] = /^(\d{4})(\d{2})(\d{2})$/.exec(digits) ?? []
  if (year === undefined || month === undefined || day === undefined) return null
  const time = new Date(`${year}-${month}-${day}T00:00:00Z`)
  return !Number.isNaN(time.getTime()) && time.getUTCDate() === Number(day) && Number(year) >= 1000 ? `${year}-${month}-${day}` : null
}
/** `20260000` stands right before the first of January, and `20261199` after the end of November: the first day that is larger. Null: these are no digits of a day. */
export function firstAfter(digits: string): string | null {
  const [, year, month, day] = /^(\d{4})(\d{2})(\d{2})$/.exec(digits)?.map(Number) ?? []
  if (year === undefined || month === undefined || day === undefined || year < 1000 || year > 9998) return null
  if (month === 0) return `${year}-01-01`
  if (month > 12) return `${year + 1}-01-01`
  if (day === 0) return `${year}-${two(month)}-01`
  return month === 12 ? `${year + 1}-01-01` : `${year}-${two(month + 1)}-01`
}
/** `202611` as the first day of that month. */
export const monthOfDigits = (digits: string): string | null => { const [, year, month] = /^(\d{4})-?(\d{2})$/.exec(digits) ?? []; return year !== undefined && month !== undefined && Number(month) >= 1 && Number(month) <= 12 && Number(year) >= 1000 ? `${year}-${month}-01` : null }
