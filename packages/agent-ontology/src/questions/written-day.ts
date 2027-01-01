/**
 * The day of a column that holds none for its database: `20261104` as a whole number or as eight letters, `2026-11-04` as a text. Many business systems write their days so, and "none" as 0 or as
 * 00000000. What is no day of the calendar is no value and never an error, in no system: `20261399`, `20260230`, and everything before the year 1000.
 *
 * Each of these first looks whether there are the right digits, in a CASE, and only then makes a day of them: a database may refuse the whole question for one text that it cannot read.
 */
import type { WrittenDay } from '@nexgile/agent-spec/schema'
import type { ColumnSort } from '../from-sql/plain.ts'

export interface DayInDigits {
  /** The day, or no value. */
  day: string
  /** That as many digits as a day has stand there, and nothing else. Between two days of one month that is always a day. */
  isWritten: string
}
export type DayOfWritten = (name: string, sort: ColumnSort, written: WrittenDay) => DayInDigits

const DIGITS = '[1-9][0-9]{7}'
const WITH_LINES = '[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}'
const isNumber = ({ kind }: ColumnSort): boolean => kind === 'integer' || kind === 'decimal'
/** An amount with something behind its point is no day. */
const areEight = (name: string, { kind }: ColumnSort): string => `${name} between 10000101 and 99991231${kind === 'decimal' ? ` and ${name} = floor(${name})` : ''}`
const made = (isWritten: string, day: string): DayInDigits => ({ isWritten, day: whenSo(isWritten, day) })
const whenSo = (isSo: string, day: string): string => `case when ${isSo} then ${day} end`

/**
 * A day of the calendar, worked out of the whole number itself, for a system that stops at the 31st of a month without one. `n` stands in it as few times as possible, because for a text each of
 * them reads the text again: `(x + 11) / 12 = 1` is "from 1 to 12" in whole numbers.
 */
function byCalendar(n: string, day: string): string {
  const [year, month, of] = [`${n} / 10000`, `${n} / 100 % 100`, `${n} % 100`]
  const isLeap = `(${year} % 4 = 0 and ${year} % 100 <> 0 or ${year} % 400 = 0)`
  const isThere = `((${of} + 27) / 28 = 1 or ${of} in (29, 30) and ${month} <> 2 or ${of} = 31 and ${month} in (1, 3, 5, 7, 8, 10, 12) or ${n} % 10000 = 229 and ${isLeap})`
  return whenSo(`(${month} + 11) / 12 = 1 and ${isThere}`, day)
}
/** PostgreSQL before its version 16, and Redshift, read no text as a day without the danger of an error. */
const ofPostgres = (text: (name: string, sort: ColumnSort) => string, dayOf: (n: string) => string): DayOfWritten => (name, sort, written) => {
  const day = (n: string): string => byCalendar(n, dayOf(n))
  if (isNumber(sort)) return made(areEight(name, sort), day(sort.type === 'integer' ? name : `cast(${name} as integer)`))
  const [own, isLined] = [text(name, sort), written === 'yyyy-mm-dd']
  // three times as fast as a pattern
  const hasDigits = `translate(${own}, '0123456789', '##########') = '${isLined ? '####-##-##' : '########'}'`
  const n = `cast(${isLined ? `replace(${own}, '-', '')` : own} as integer)`
  return made(hasDigits, whenSo(`${n} > 9999999`, byCalendar(n, `cast(${own} as date)`)))
}

interface Parts {
  /** The column as a text, without the blanks that only its type puts behind it. */
  text(name: string, sort: ColumnSort): string
  /** A whole number as a text of its digits. */
  digits(name: string): string
  isLike(text: string, pattern: string): string
  /** Nothing for a day that is none. */
  eight(text: string): string
  withLines(text: string): string
}
const usual = ({ text, digits, isLike, eight, withLines }: Parts): DayOfWritten => (name, sort, written) => {
  if (isNumber(sort)) return made(areEight(name, sort), eight(digits(name)))
  const own = text(name, sort)
  return written === 'yyyymmdd' ? made(isLike(own, DIGITS), eight(own)) : made(isLike(own, WITH_LINES), withLines(own))
}

const own = (name: string): string => name
const binary = (text: string): string => `${text} collate Latin1_General_100_BIN2`
const LIKE: Record<string, string> = { [DIGITS]: `[1-9]${'[0-9]'.repeat(7)}`, [WITH_LINES]: `[1-9]${'[0-9]'.repeat(3)}-[0-9][0-9]-[0-9][0-9]` }

export const postgresDay = (text: (name: string, sort: ColumnSort) => string): DayOfWritten => ofPostgres(text, (n) => `make_date(${n} / 10000, ${n} / 100 % 100, ${n} % 100)`)
export const redshiftDay = (text: (name: string, sort: ColumnSort) => string): DayOfWritten => ofPostgres(text, (n) => `to_date(cast(${n} as varchar(8)), 'YYYYMMDD')`)
export const sqlserverDay = (text: (name: string, sort: ColumnSort) => string): DayOfWritten => usual({
  text: (name, sort) => `rtrim(${text(name, sort)})`, digits: (name) => `cast(try_cast(${name} as int) as varchar(20))`,
  // in the orders of letters of a language "²" is a digit too
  isLike: (one, pattern) => `${binary(one)} like '${LIKE[pattern]}'`, eight: (one) => `try_convert(date, ${one}, 112)`, withLines: (one) => `try_convert(date, ${one}, 23)`,
})
/** It makes a day of "the 0th of a month" too, unless the pattern keeps that away. `str_to_date` of MariaDB knows a 30th of February. */
/** MariaDB makes nothing of 30 February, and takes it for a day all the same as soon as another day stands beside it. With something added to it, it is nothing there too. */
export const mysqlDay: DayOfWritten = (name, sort, written) => {
  const text = isNumber(sort) ? `cast(cast(${name} as signed) as char)` : name
  const line = isNumber(sort) || written === 'yyyymmdd' ? '' : '-'
  return made(`${isNumber(sort) ? `${areEight(name, sort)} and ` : ''}${text} regexp '^[1-9][0-9]{3}${line}(0[1-9]|1[0-2])${line}(0[1-9]|[12][0-9]|3[01])$'`, `cast(${text} as date) + interval 0 day`)
}
export const oracleDay = (text: (name: string, sort: ColumnSort) => string): DayOfWritten => usual({
  text, digits: (name) => `to_char(${name}, 'FM99999999')`, isLike: (one, pattern) => `regexp_like(${one}, '^${pattern}$')`,
  eight: (one) => `to_date(${one} default null on conversion error, 'YYYYMMDD')`, withLines: (one) => `to_date(${one} default null on conversion error, 'YYYY-MM-DD')`,
})
export const snowflakeDay = usual({
  // a pattern takes no text with an order of letters of its own
  text: (name) => `collate(${name}, '')`, digits: (name) => `to_varchar(cast(${name} as number(38, 0)))`, isLike: (text, pattern) => `regexp_like(${text}, '${pattern}')`,
  eight: (text) => `try_to_date(${text}, 'YYYYMMDD')`, withLines: (text) => `try_to_date(${text}, 'YYYY-MM-DD')`,
})
export const databricksDay = (text: (name: string, sort: ColumnSort) => string): DayOfWritten => usual({
  text: (name, sort) => `collate(${text(name, sort)}, 'UTF8_BINARY')`, digits: (name) => `cast(cast(${name} as int) as string)`, isLike: (one, pattern) => `${one} rlike '^${pattern}$'`,
  eight: (one) => `try_cast(concat(substr(${one}, 1, 4), '-', substr(${one}, 5, 2), '-', substr(${one}, 7, 2)) as date)`, withLines: (one) => `try_cast(${one} as date)`,
})
export const bigqueryDay = usual({
  text: (name) => `collate(${name}, '')`, digits: (name) => `cast(cast(${name} as int64) as string)`, isLike: (text, pattern) => `regexp_contains(${text}, r'^${pattern}$')`,
  eight: (text) => `safe.parse_date('%Y%m%d', ${text})`, withLines: (text) => `safe.parse_date('%Y-%m-%d', ${text})`,
})
export const duckdbDay = usual({
  text: own, digits: (name) => `cast(cast(${name} as integer) as varchar)`, isLike: (text, pattern) => `regexp_full_match(${text}, '${pattern}')`,
  eight: (text) => `cast(try_strptime(${text}, '%Y%m%d') as date)`, withLines: (text) => `try_cast(${text} as date)`,
})
