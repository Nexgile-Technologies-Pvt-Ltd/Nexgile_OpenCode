/**
 * A document of a database, whichever one it is from. Here a document has fields of its own, and two of them can hold different sorts of values in the
 * same field. So the sort stands at each value and not at a column, and every number keeps its digits.
 */
import { withoutExponent } from '../../numbers.ts'
import type { Scalar } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { type ColumnKind, type SimpleKind, toJson } from '../values.ts'

/** A value that JSON has no word for, or whose digits JavaScript would lose. */
export class Exact {
  constructor(
    readonly kind: SimpleKind,
    /** As `toJson` reads it for this kind. */
    readonly text: string,
    /** In the words of the database: `decimal`, `objectId`. */
    readonly type: string,
  ) {}
}
export type Value = null | boolean | string | Exact | Value[] | Doc
/** A map keeps the order of the fields, and a field can have any name. */
export type Doc = Map<string, Value>

/** More zeros than these say nothing to a reader. */
const MOST_ZEROS = 40
export const exactNumber = (text: string, type: string): Exact => {
  const plain = withoutExponent(text, MOST_ZEROS)
  return new Exact(/^-?\d+$/.test(plain) ? 'integer' : 'decimal', plain, type)
}
/** A whole number stays one: many programs write every number in this form. */
export const floatNumber = (number: number, type: string): Exact => new Exact(Number.isSafeInteger(number) ? 'integer' : 'float', String(number), type)

/** `customer.address.city` in its parts. A name that begins with a dollar sign is an order to some databases, and never the name of a field that is read. */
export function pathOf(name: string): string[] {
  const parts = name.split('.')
  if (parts.includes('') || name.includes('\0')) throw noField(name, 'Write the name of a field, and for one inside of another both with a point: "customer.city".')
  if (parts.some((part) => part.startsWith('$'))) throw noField(name, 'A name of a field that is read does not begin with "$".')
  return parts
}
const noField = (name: string, why: string): SqlFailure => new SqlFailure('refused', 'no_column', `"${name}" is no field. ${why}`)

/**
 * What stands at a place of a document. Undefined: the document has no such field. For a list of documents it is the list of what stands there in
 * each of them, with nothing for one that has no such field, so that two such lists fit together.
 */
export function at(value: Value | undefined, path: readonly string[]): Value | undefined {
  const [name, ...rest] = path
  if (name === undefined) return value
  if (value instanceof Map) return at(value.get(name), rest)
  if (!Array.isArray(value)) return undefined
  if (/^\d{1,9}$/.test(name)) return at(value[Number(name)], rest)
  if (value.length === 0) return value
  const found = value.map((item) => at(item, path))
  return found.every((item) => item === undefined) ? undefined : found.map((item) => item ?? null)
}

/** The value as a cell of an answer. `lost`: called for each value inside of it that JSON cannot hold and that is left out. */
export function cellOf(value: Value | undefined, lost: () => void = () => {}): { kind: ColumnKind; text: string | null } {
  if (value === null || value === undefined) return { kind: 'text', text: null }
  if (typeof value === 'string') return { kind: 'text', text: value }
  if (typeof value === 'boolean') return { kind: 'boolean', text: String(value) }
  if (value instanceof Exact) return { kind: value.kind, text: value.text }
  return { kind: 'json', text: jsonOf(value, lost)! }
}

/** JSON with every digit of a number. Undefined: nothing that JSON can hold. */
export function jsonOf(value: Value, lost: () => void = () => {}): string | undefined {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (value instanceof Exact) {
    const { kind, text } = value
    const read = toJson(text, kind, { name: 'UTC' })
    if ('lost' in read) return void lost()
    return kind === 'integer' || kind === 'decimal' || kind === 'float' ? text : JSON.stringify(read.value)
  }
  if (Array.isArray(value)) return `[${value.map((item) => jsonOf(item, lost) ?? 'null').join(',')}]`
  return `{${[...value].flatMap(([name, item]) => { const text = jsonOf(item, lost); return text === undefined ? [] : [`${JSON.stringify(name)}:${text}`] }).join(',')}}`
}

/** The rows of an answer out of documents. */
export class Cells {
  private readonly there: boolean[]
  private inside = new Map<string, number>()

  constructor(private readonly columns: ReadonlyArray<{ field: string; column: string; path: readonly string[] }>) {
    this.there = columns.map(() => false)
  }

  rowOf(document: Doc): Array<{ kind: ColumnKind; text: string | null }> {
    return this.columns.map(({ path, field }, index) => {
      const value = at(document, path)
      if (value !== undefined) this.there[index] = true
      return cellOf(value, () => void this.inside.set(field, (this.inside.get(field) ?? 0) + 1))
    })
  }

  /** What a reader has to know. `what`: the word of the system for its documents. */
  notes(rows: number, what: string): string[] {
    const missing = rows === 0 ? [] : this.columns.filter((_, index) => !this.there[index]).map(({ column }) => `"${column}"`)
    return [
      ...(missing.length === 0 ? [] : [`${rows === 1 ? `This ${what} has no` : `None of these ${rows} ${what}s has the`} field ${missing.join(', ')}.`]),
      ...[...this.inside].map(([field, count]) => `Inside of "${field}" ${count === 1 ? 'a value is' : `${count} values are`} a file, or no number or day that can be written. ${count === 1 ? 'It is' : 'They are'} left out.`),
    ]
  }
}

/** What the value of a condition can be in a document. In a table the column says which of them is meant, and here each document says it for itself. */
export interface Meant {
  text: string
  number: string | null
  flag: boolean | null
}

type Compares = readonly [is: 'less' | 'at_most' | 'more' | 'at_least', number: string][]
/**
 * The numbers whose writing begins like this, for a database that finds the beginning of texts only: "49" is the beginning of 49, of every number from 490
 * up to 500, and so on. Of a beginning with a point nothing is said here, because 80.1 and 80.10 are one number.
 */
export function numbersThatBegin(text: string, digits: number): Compares[] {
  if (text === '-') return [[['less', '0']]]
  if (!/^-?(0|[1-9]\d*)$/.test(text) || text.length > digits) return []
  const own = text.replace('-', '')
  const all = Array.from({ length: own === '0' ? 1 : digits - own.length + 1 }, (_, zeros) => [own, String(BigInt(own) + 1n)].map((number) => number + '0'.repeat(zeros)) as [string, string])
  return all.map(([from, before]) => (!text.startsWith('-') ? [['at_least', from], ['less', before]] : [own === '0' ? ['less', '0'] : ['at_most', `-${from}`], ['more', `-${before}`]]))
}

/** The days that begin like this: a year, a month or the day itself. `before` is the first one after them. */
export function daysThatBegin(text: string): { from: string; before: string } | null {
  const [, year, month, day] = /^(\d{4})(?:-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?)?$/.exec(text) ?? []
  if (year === undefined) return null
  const at = (years: number, months: number, days: number) => new Date(Date.UTC(Number(year) + years, Number(month ?? 1) - 1 + months, Number(day ?? 1) + days)).toISOString().slice(0, 10)
  const from = at(0, 0, 0)
  // the 30th of February is no day
  return from.startsWith(text) ? { from, before: day !== undefined ? at(0, 0, 1) : month !== undefined ? at(0, 1, 0) : at(1, 0, 0) } : null
}

/** `0049` is a number of a street or of a post office: no database writes the number 49 so. */
const AS_A_NUMBER_IS_WRITTEN = /^-?(0|[1-9]\d*)(\.\d+)?$/
/** Every digit of the largest and of the smallest number that a database of documents has. */
export const ALL_ZEROS = 6_300
/** The number with all its digits, or null when it is none or has more of them than one there. Zeros before and behind them do not count. */
function numberIn(value: string | number, digits: number): string | null {
  const text = String(value)
  // a person who writes 1e5 means a text, and an answer has an exponent only for a number that nobody could read without one
  const plain = typeof value === 'number' || withoutExponent(text, MOST_ZEROS) === text ? withoutExponent(text, ALL_ZEROS) : text
  return AS_A_NUMBER_IS_WRITTEN.test(plain) && plain.replace(/[-.]/g, '').replace(/^0+|0+$/g, '').length <= digits ? plain : null
}
export function meantBy(value: Scalar, digits: number): Meant {
  const number = typeof value === 'boolean' ? null : numberIn(value, digits)
  return {
    text: number !== null && typeof value === 'number' ? number : String(value),
    number,
    flag: value === true || value === 'true' ? true : value === false || value === 'false' ? false : null,
  }
}
