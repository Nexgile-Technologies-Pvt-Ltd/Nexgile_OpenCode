/** By which days a query groups: a day cut to its month, a month written as `2026-11`, or a year and a month in two columns. */
import { unitOf, type Unit } from '../from-models/days.ts'
import { isDayKind, type Columns } from '../from-models/scope.ts'
import { digitDay, digitMonth, type DigitsOf } from '../from-models/sql/digit-days.ts'
import type { ColumnName } from '../from-models/tree.ts'
import type { Sql } from '../from-models/sql/parse.ts'

/** How a group stands in what comes out: its first or its last day, or its name as a text or as a number. */
export type Written = 'first' | 'last' | 'YYYY-MM' | 'YYYYMM' | 'YYYYMM as a number' | 'YYYY as a number' | 'YYYY'
/** A time that is over, by the day of one column. */
export interface GroupDay {
  column: ColumnName
  unit: Unit
  written: Written
}
/** Only the number of the month, or only the year. Two of them together are a month. */
export interface DayPart {
  column: ColumnName
  part: 'year' | 'quarter' | 'month'
}
export type DayFound = ({ is: 'day' } & GroupDay) | ({ is: 'part' } & DayPart)

const SIZE: Readonly<Record<Unit, number>> = { day: 0, week: 1, month: 2, quarter: 3, year: 4 }
/** A week lies in two months. */
const isCoarser = (unit: Unit, than: Unit): boolean => SIZE[unit] >= SIZE[than] && (than !== 'week' || unit === 'week')
const wordIn = (sql: Sql | undefined): string => (sql?.is === 'text' ? sql.text : sql?.is === 'name' && sql.parts.length === 1 ? sql.parts[0]!.text : '')
const isNumber = (sql: Sql | undefined, value: number): boolean => sql?.is === 'number' && Number(sql.text) === value

/** `YYYY-MM`, whatever the database calls it. */
function patternOf(text: string): Written | null {
  const plain = text.replace(/%Y/g, 'YYYY').replace(/%m/g, 'MM').replace(/y/g, 'Y')
  return plain === 'YYYY-MM' || plain === 'YYYYMM' || plain === 'YYYY' ? plain : null
}

/** What a value says about the day of a row. The names in it are looked up already. */
export function dayOf(sql: Sql, columns: Columns): DayFound | null {
  const digitsOf: DigitsOf = ({ found }) => { const written = found?.is === 'column' ? columns.writtenOf?.(found.column) : undefined; return written && found?.is === 'column' ? { column: found.column, written } : null }
  const digits = digitDay(sql, digitsOf)
  if (digits) {
    const { column, unit } = digits
    return unit === 'year' ? { is: 'part', column, part: 'year' } : { is: 'day', column, unit, written: unit === 'day' ? 'first' : digits.written === 'yyyymmdd' ? 'YYYYMM' : 'YYYY-MM' }
  }
  const month = digitMonth(sql, digitsOf)
  if (month) return { is: 'part', column: month.column, part: 'month' }
  const inside = (one: Sql | undefined): DayFound | null => (one ? dayOf(one, columns) : null)
  const cut = (of: DayFound | null, unit: Unit, written: Written): DayFound | null => (of?.is === 'day' && (of.written === 'first' || of.written === 'last') && isCoarser(unit, of.unit) ? { is: 'day', column: of.column, unit, written } : null)
  switch (sql.is) {
    case 'name': if (sql.found?.is === 'cut') return { is: 'day', column: sql.found.column, unit: sql.found.unit, written: 'first' }; return sql.found?.is === 'column' && isDayKind(columns.kindOf(sql.found.column)) ? { is: 'day', column: sql.found.column, unit: 'day', written: 'first' } : null
    case 'cast': {
      if (/^(?:date|timestamp|datetime|smalldatetime)/.test(sql.type)) return inside(sql.of)
      const of = inside(sql.of)
      return of?.is === 'part' && /^(?:(?:big|small|tiny)?int(?:eger)?\d*|numeric|decimal)/.test(sql.type) ? of : null
    }
    // year(a) * 100 + month(a)
    case 'math': {
      if (sql.op !== '+' || sql.left.is !== 'math' || sql.left.op !== '*' || !isNumber(sql.left.right, 100)) return null
      const [year, month] = [inside(sql.left.left), inside(sql.right)]
      return bothParts(year, month) ? { is: 'day', column: (year as DayPart).column, unit: 'month', written: 'YYYYMM as a number' } : null
    }
    case 'call': break
    default: return null
  }
  const { name, args } = sql
  const [first, second, third] = args
  if (name === 'date_trunc' || (name === 'trunc' && args.length === 2)) {
    // BigQuery names the column first, and so does trunc(ordered_on, 'mm')
    const isUnitFirst = name !== 'trunc' && unitOf(wordIn(first)) !== null && !(unitOf(wordIn(second)) !== null && inside(first))
    const unit = unitOf(wordIn(isUnitFirst ? first : second))
    return unit === null ? null : cut(inside(isUnitFirst ? second : first), unit, 'first')
  }
  if (name === 'eomonth' || name === 'last_day') return args.length === 1 ? cut(inside(first), 'month', 'last') : null
  if (name === 'date' || name === 'to_date') return args.length === 1 ? inside(first) : args.length === 3 ? fromParts() : second?.is === 'text' && second.text === 'start of month' ? cut(inside(first), 'month', 'first') : null
  if (name === 'datefromparts' || name === 'make_date' || name === 'date_from_parts') return fromParts()
  // dateadd(month, datediff(month, 0, a), 0), the first day of the month as older servers write it
  if (name === 'dateadd' && args.length === 3 && isNumber(third, 0) && second!.is === 'call' && second!.name === 'datediff' && isNumber(second!.args[1], 0)) {
    const unit = unitOf(wordIn(first))
    return unit !== null && unit === unitOf(wordIn(second!.args[0])) ? cut(inside(second!.args[2]), unit, 'first') : null
  }
  if ((name === 'year' || name === 'month' || name === 'quarter') && args.length === 1) return part(name, first)
  if ((name === 'extract' || name === 'date_part') && args.length === 2) { const unit = unitOf(wordIn(first)); return unit === 'year' || unit === 'month' || unit === 'quarter' ? part(unit, second) : null }
  if (name === 'to_char' || name === 'format' || name === 'date_format' || name === 'format_date') {
    const [of, pattern] = name === 'format_date' ? [second, first] : [first, second]
    const written = pattern?.is === 'text' ? patternOf(pattern.text) : null
    return written === null ? null : cut(inside(of), written === 'YYYY' ? 'year' : 'month', written)
  }
  // convert(varchar(7), a, 120)
  if (name === 'convert' && first?.is === 'text' && third?.is === 'number') return cutText(/\((\d+)\)/.exec(first.text)?.[1], second, third.text)
  if ((name === 'left' || name === 'substring') && first?.is === 'call' && first.name === 'convert' && first.args[2]?.is === 'number') {
    const length = name === 'left' ? second : isNumber(second, 1) ? third : undefined
    return length?.is === 'number' ? cutText(length.text, first.args[1], first.args[2].text) : null
  }
  return null

  function part(unit: 'year' | 'month' | 'quarter', of: Sql | undefined): DayFound | null {
    const day = inside(of)
    return day?.is === 'day' && isCoarser(unit, day.unit) && (day.written === 'first' || day.written === 'last') ? { is: 'part', column: day.column, part: unit } : null
  }
  function fromParts(): DayFound | null {
    const [year, month] = [inside(first), inside(second)]
    if (!isNumber(third, 1) || year?.is !== 'part' || year.part !== 'year') return null
    if (isNumber(second, 1)) return { is: 'day', column: year.column, unit: 'year', written: 'first' }
    return bothParts(year, month) ? { is: 'day', column: year.column, unit: 'month', written: 'first' } : null
  }
  function cutText(length: string | undefined, of: Sql | undefined, style: string): DayFound | null {
    const isDashed = /^(?:20|21|23|25|12[0167])$/.test(style)
    if (isDashed && length === '7') return cut(inside(of), 'month', 'YYYY-MM')
    if (style === '112' && length === '6') return cut(inside(of), 'month', 'YYYYMM')
    return (isDashed || style === '112') && length === '4' ? cut(inside(of), 'year', 'YYYY') : null
  }
}

export const isSameColumn = (left: ColumnName, right: ColumnName): boolean => left.table === right.table && left.field === right.field
function bothParts(year: DayFound | null, month: DayFound | null): boolean {
  return year?.is === 'part' && month?.is === 'part' && year.part === 'year' && month.part === 'month' && isSameColumn(year.column, month.column)
}

/** In which columns of the answer the time stands. */
export type DayShown = { in: string; written: Written } | { year: string; month?: string }
/** The day by which the groups count, and how one of them is found in the answer. Null: it does not group by time, or not in a way that is known here. */
export function groupedBy(groups: readonly { name: string | null; day: DayFound | null }[]): { column: ColumnName; unit: Unit; shown: DayShown | null } | null {
  const days = groups.flatMap(({ name, day }) => (day?.is === 'day' ? [{ name, ...day }] : [])).toSorted((left, right) => SIZE[left.unit] - SIZE[right.unit] || Number(left.name === null) - Number(right.name === null))
  const [finest] = days
  if (finest) return { column: finest.column, unit: finest.unit, shown: finest.name === null ? null : { in: finest.name, written: finest.written } }
  const parts = groups.flatMap(({ name, day }) => (day?.is === 'part' ? [{ name, ...day }] : []))
  const years = parts.filter(({ part }) => part === 'year')
  const year = years.find(({ name }) => name !== null) ?? years[0]
  if (!year) return null
  const months = parts.filter(({ part, column }) => part === 'month' && isSameColumn(column, year.column))
  const month = months.find(({ name }) => name !== null) ?? months[0]
  if (!month) return parts.some(({ part }) => part === 'quarter') ? null : { column: year.column, unit: 'year', shown: year.name === null ? null : { year: year.name } }
  return { column: year.column, unit: 'month', shown: year.name === null || month.name === null ? null : { year: year.name, month: month.name } }
}
