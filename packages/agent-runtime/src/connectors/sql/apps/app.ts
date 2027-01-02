/**
 * What a system that is no database says and does, so that it can be asked like one (ACR-8): Salesforce, SAP, ServiceNow and Dynamics. Each of them has a file with its
 * `App`; `reading.ts` finds out of a statement what goes there, and `session.ts` asks for it and works out the rest.
 *
 * Nothing here can write: an `App` has no method for it, and `__tests__/only-reads.test.ts` looks for one.
 */
import type { AccountReport } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import type { Client } from './client.ts'

/** `local`: a time that says no zone, as somebody reads it from a clock on the wall. */
export type FieldType = 'text' | 'whole' | 'decimal' | 'double' | 'yes_no' | 'day' | 'clock' | 'moment' | 'local'
export interface AppField {
  /** As the system writes it. */
  name: string
  type: FieldType
  /** Digits of a `decimal`, all of them and those behind the point. */
  digits?: readonly [all: number, behind: number]
  /** "a" and "A" are two texts here, also in a system that ignores capitals: the number of a record. */
  keepsCase?: boolean
  /** The kind in the words of the system: `currency(18, 2)`. */
  said: string
  /** What people see beside it, and what the system tells about it. */
  about: string | null
  /** The only values that it can have. */
  choices?: readonly string[]
  /** Where a reference leads to. */
  to?: ReadonlyArray<{ table: string; field: string }>
  /** It has a value in every record. */
  isFilled?: true
  /** The system takes no condition on it, no order by it, no group by it or no sum of it. */
  not?: ReadonlySet<'filter' | 'sort' | 'group' | 'sum'>
}
export interface AppObject {
  /** `salesforce`, or the service of SAP that has it. */
  schema: string
  name: string
  about: string | null
}
export interface AppTable extends AppObject {
  fields: readonly AppField[]
  /** What tells one record from another, and by what a list is sorted so that its pages fit together. */
  key: readonly string[]
}

/**
 * A condition. Its values are as the system and the engine take them: a number without an exponent and with no more digits than its field has, `2026-12-31`,
 * `2026-12-31T23:00:00.000Z`, `2026-12-31T23:00:00` for a time without a zone, `true`. For a field without
 * a value only `empty` is true, also of `<>`: where the system sees that in another way, its `App` says it in more words, or says that it is not exact.
 */
export type Test =
  | { all: readonly Test[] }
  | { any: readonly Test[] }
  | { field: AppField; is: Comparison; value: string }
  | { field: AppField; is: 'in'; values: readonly string[] }
  | { field: AppField; is: 'begins' | 'has' | 'ends'; value: string }
  | { field: AppField; is: 'empty' | 'not_empty' }
export type Comparison = '=' | '<>' | '<' | '<=' | '>' | '>='
/** A condition in the words of the system. */
export interface Worded {
  text: string
  /** It gives exactly the records for which the condition is true. Without it, it can give more, and never fewer. */
  isExact: boolean
}

export interface Sums {
  by: readonly AppField[]
  of: ReadonlyArray<{ how: 'records' } | { how: 'filled' | 'sum' | 'least' | 'most'; field: AppField }>
}
export interface Top {
  order: ReadonlyArray<{ field: AppField; down: boolean; emptyFirst: boolean }>
  rows: number
}
/** One question to the system. */
export interface Wanted {
  table: AppTable
  fields: readonly AppField[]
  /** In its own words. */
  where: string | null
  top: Top | null
}
export type Cell = string | null

export interface App {
  title: string
  /** Every call goes through it. */
  client: Pick<Client, 'begin' | 'calls' | 'bytes'> & Partial<Pick<Client, 'notes'>>
  /** For this system "Berlin" and "BERLIN" are one text. */
  ignoresCase: boolean
  /** Where records without a value stand in an order. Without it, the system puts them where it is told. */
  empties?: 'lowest'
  /** Its own name of a place, when a name has none in front. */
  schema: string | null
  objects(signal: AbortSignal): Promise<AppObject[]>
  /** Null: there is none with this name, or none for this account. */
  object(name: { schema: string | null; name: string }, signal: AbortSignal): Promise<AppTable | null>
  /** The same for many, in fewer calls than one for each. Those that are not there are left out. Without it, each one is asked for. */
  several?(names: ReadonlyArray<{ schema: string; name: string }>, signal: AbortSignal): Promise<AppTable[]>
  /** Null: the system has no words for it. */
  worded(table: AppTable, test: Test): Worded | null
  /** Whether the system can add up like this. */
  canSum(table: AppTable, sums: Sums): boolean
  /** So many calls give these sums. Without it, one does. */
  callsToSum?(sums: Sums): number
  /** So many calls give so many rows. */
  callsFor(table: AppTable, rows: number): number
  /** What `count` says is before the rights of the account to each record, so fewer can come. Without it, fewer than it says are a part of the answer, and that is none. */
  countsHidden?: true
  /** So many records fit. Nothing of them is read. Null: this system does not say it before. */
  count(wanted: Pick<Wanted, 'table' | 'where'>, signal: AbortSignal): Promise<number | null>
  /** One page after the other. Each row has the fields of `wanted`, in their order. */
  pages(wanted: Wanted, signal: AbortSignal): AsyncIterable<Cell[][]>
  /** One row for each group, first what it is grouped by and then the sums. Without a group it is exactly one row. Null: there are more groups than the system gives. */
  sums?(wanted: Pick<Wanted, 'table' | 'where'>, sums: Sums, signal: AbortSignal): Promise<Cell[][] | null>
  /** So many keys go into one question, for records that belong to others. */
  keysAtOnce: number
  account(signal: AbortSignal, isThorough: boolean): Promise<AccountReport>
  /** The name with which it signs in there. Null: the system does not say it. */
  whoAmI?(signal: AbortSignal): Promise<string | null>
}

/** The name of a field or a table, from wherever it comes. It is written into questions and addresses, where a "/" or a space would be a part of them. */
export const NAME = /^[\p{L}_][\p{L}\p{N}_]{0,127}$/u
/** What a record has under this name. Nothing that each object of this language has. */
export const toldOf = (record: Readonly<Record<string, unknown>>, name: string): unknown => (Object.hasOwn(record, name) ? record[name] : undefined)
/** The same for a system that writes each field that it was asked for, also one without a value. One that is not there is no empty one: a sum would be too small, and nobody would know. */
export function givenIn(title: string, table: string, record: Readonly<Record<string, unknown>>, name: string): unknown {
  const value = toldOf(record, name)
  if (value === undefined) throw new SqlFailure('refused', 'no_column', `${title} did not give "${name}" of "${table}", although it was asked for. Leave it out of the question.`)
  return value
}
/** Groups of which each one stands there once. The same one again would count twice. */
export function eachOnce(title: string, table: string, groups: ReadonlyArray<Readonly<Record<string, unknown>>>, by: readonly string[]): void {
  if (new Set(groups.map((group) => JSON.stringify(by.map((name) => toldOf(group, name) ?? null)))).size < groups.length) throw new SqlFailure('refused', 'bad_answer', `${title} gives the same group of "${table}" more than once, so a sum of them would be too large.`)
}

const DAY = String.raw`\d{4}-\d\d-\d\d`
const CLOCK = String.raw`\d\d:\d\d(?::\d\d(?:\.\d{1,12})?)?`
const IN_QUESTIONS: Readonly<Record<Exclude<FieldType, 'text'>, RegExp>> = {
  whole: /^-?\d{1,38}(?:\.\d{1,38})?$/, decimal: /^-?\d{1,38}(?:\.\d{1,38})?$/, double: /^-?\d{1,38}(?:\.\d{1,38})?$/, yes_no: /^(?:true|false)$/, day: new RegExp(`^${DAY}$`), clock: new RegExp(`^${CLOCK}$`),
  moment: new RegExp(`^${DAY}T${CLOCK}(?:Z|[+-]\\d\\d:\\d\\d)$`), local: new RegExp(`^${DAY}T${CLOCK}$`),
}
const ANY_TIME = new RegExp(`^${DAY}[T ]${CLOCK}(?:Z|[+-]\\d\\d(?::?\\d\\d)?)?$`)
const NUMBER = /^-?\d{1,60}(?:\.\d{1,60})?(?:E[+-]?\d{1,3})?$/i
const MOST_WHOLE = 2n ** 63n
/** The digits before the point, without zeros that say nothing, or null for a number with an exponent. A floating number would make 10,000,000,000,000,000 of 9,999,999,999,999,999.99. */
const beforePoint = (cell: string): string | null => (/e/i.test(cell) ? null : cell.replace(/^-?0*/, '').replace(/\..*$/, ''))
function isWhole(cell: string): boolean {
  const digits = beforePoint(cell)
  if (digits === null) return Number.isSafeInteger(Number(cell))
  const size = BigInt(digits === '' ? 0 : digits)
  return /^[^.]*(?:\.0*)?$/.test(cell) && (size < MOST_WHOLE || (size === MOST_WHOLE && cell.startsWith('-')))
}
function hasRoom(cell: string, [all, behind]: readonly [number, number]): boolean {
  const most = Math.min(38, Math.max(all, behind)) - Math.min(38, behind)
  const digits = beforePoint(cell)
  return digits === null ? Math.abs(Number(cell)) < 10 ** most : digits.length <= most
}
/**
 * Whether it can be a value of this field, as it is written into a question without quotes. A value can come out of a record of another table, where anybody may have
 * written it: `1) OR (Name LIKE '%` is no number.
 */
export const hasForm = ({ type }: Pick<AppField, 'type'>, value: string): boolean => (type === 'text' ? value.isWellFormed() : IN_QUESTIONS[type].test(value))

/** A value of each type, to find out whether a system has words for a condition. */
export const ANY_VALUE: Readonly<Record<FieldType, string>> = { text: 'x', whole: '1', decimal: '1', double: '1', yes_no: 'true', day: '2000-01-01', clock: '08:00:00', moment: '2000-01-01T00:00:00Z', local: '2000-01-01T00:00:00' }

const CALLED: Readonly<Record<FieldType, string>> = { text: 'text', whole: 'whole number', decimal: 'number of the size that it describes', double: 'number', yes_no: 'yes or no', day: 'day', clock: 'time of a day', moment: 'time', local: 'time' }
/** Nobody but the engine would see it, and its words could have the value in them. */
export function hasCellForm({ type, digits }: Pick<AppField, 'type' | 'digits'>, cell: Cell): boolean {
  if (cell === null) return true
  switch (type) {
    case 'text': return true
    case 'whole': return NUMBER.test(cell) && isWhole(cell)
    case 'decimal': return NUMBER.test(cell) && (digits === undefined || hasRoom(cell, digits))
    case 'double': return NUMBER.test(cell) && Number.isFinite(Number(cell))
    case 'yes_no': case 'day': case 'clock': return IN_QUESTIONS[type].test(cell)
    case 'moment': case 'local': return ANY_TIME.test(cell)
  }
}
export const strangeCell = (title: string, { name, type }: Pick<AppField, 'name' | 'type'>): SqlFailure => new SqlFailure('refused', 'bad_answer', `${title} gave something in "${name}" that is no ${CALLED[type]}.`)

export const partsOf = (test: Test): readonly Test[] => ('all' in test ? test.all.flatMap(partsOf) : [test])
/** Conditions that all hold. */
export const both = (...tests: ReadonlyArray<Test | null>): Test | null => {
  const all = tests.flatMap((test) => (test === null ? [] : partsOf(test)))
  return all.length === 0 ? null : all.length === 1 ? all[0]! : { all }
}

/** The words for a condition that no record fulfils, or every one: for a system without words for that. `session.ts` does not ask then, or asks for all. */
export const NEVER = '\u0000never'
export const ALWAYS = '\u0000always'

/** The words for a condition out of those for its smallest parts. In an `all` a part without words is left out, and the engine looks at it. */
export function wordedBy(test: Test, { leaf, all, any, mayAny }: { /** Whether the system takes these beside each other. */ mayAny?(tests: readonly Test[]): boolean; leaf(test: Exclude<Test, { all: unknown } | { any: unknown }>): Worded | null; all(parts: string[]): string; /** Null: it would have too many words. */ any(parts: string[]): string | null }): Worded | null {
  const within = (one: Test): Worded | null => wordedBy(one, { leaf, all, any, ...(mayAny && { mayAny }) })
  if ('all' in test) {
    const parts = test.all.map(within)
    const isExact = parts.every((part) => part?.isExact === true)
    if (parts.some((part) => part?.text === NEVER)) return { text: NEVER, isExact: true }
    const said = parts.filter((part) => part !== null && part.text !== ALWAYS) as Worded[]
    if (said.length === 0 && parts.some((part) => part !== null)) return { text: ALWAYS, isExact }
    return said.length === 0 ? null : { text: said.length === 1 ? said[0]!.text : all(said.map(({ text }) => text)), isExact }
  }
  if ('any' in test) {
    if (mayAny?.(test.any) === false) return null
    const parts = test.any.map(within)
    if (parts.some((part) => part === null)) return null
    const said = (parts as Worded[]).filter(({ text }) => text !== NEVER)
    if (said.length === 0) return { text: NEVER, isExact: true }
    if (said.some(({ text }) => text === ALWAYS)) return { text: ALWAYS, isExact: said.some(({ text, isExact }) => text === ALWAYS && isExact) }
    const text = said.length === 1 ? said[0]!.text : any(said.map(({ text }) => text))
    return text === null ? null : { text, isExact: said.every(({ isExact }) => isExact) }
  }
  const values = 'values' in test ? test.values : 'value' in test ? [test.value] : []
  return values.every((value) => hasForm(test.field, value)) ? leaf(test) : null
}
