/**
 * What a system that is no database says and does, so that it can be asked like one (ACR-8): Salesforce, SAP, ServiceNow and Dynamics. Each of them has a file with its
 * `App`; `reading.ts` finds out of a statement what goes there, and `session.ts` asks for it and works out the rest.
 *
 * Nothing here can write: an `App` has no method for it, and `__tests__/only-reads.test.ts` looks for one.
 */
import type { AccountReport } from '../driver.ts'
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
  /** Null: the system has no words for it. */
  worded(table: AppTable, test: Test): Worded | null
  /** Whether the system can add up like this. */
  canSum(table: AppTable, sums: Sums): boolean
  /** So many calls give these sums. Without it, one does. */
  callsToSum?(sums: Sums): number
  /** So many calls give so many rows. */
  callsFor(table: AppTable, rows: number): number
  /** So many records fit. Nothing of them is read. Null: this system does not say it before. */
  count(wanted: Pick<Wanted, 'table' | 'where'>, signal: AbortSignal): Promise<number | null>
  /** One page after the other. Each row has the fields of `wanted`, in their order. */
  pages(wanted: Wanted, signal: AbortSignal): AsyncIterable<Cell[][]>
  /** One row for each group, first what it is grouped by and then the sums. Without a group it is exactly one row. Null: there are more groups than the system gives. */
  sums?(wanted: Pick<Wanted, 'table' | 'where'>, sums: Sums, signal: AbortSignal): Promise<Cell[][] | null>
  /** So many keys go into one question, for records that belong to others. */
  keysAtOnce: number
  account(signal: AbortSignal, isThorough: boolean): Promise<AccountReport>
}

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
  return leaf(test)
}
