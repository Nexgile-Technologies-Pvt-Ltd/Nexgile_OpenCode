/**
 * The only way to run a query: a tagged template whose interpolated values are always sent as bound parameters.
 * There is no API that takes an SQL string, so a value can never be concatenated into a statement. Bun's helper form
 * (`sql(rows)` for INSERT, `sql(object)` for UPDATE sets, `sql(list)` for IN) passes through; a plain string is
 * refused, because Bun would read it as an identifier and that is the one door to building SQL from text.
 */
import type { SQL } from 'bun'
import { mapDbError } from './errors.ts'
import { wholeJson, wholeValue } from './whole-text.ts'

export type Row = Record<string, unknown>

/** Rows of a query, with Bun's `count` and `command`. */
export type QueryResult<T = Row> = T[] & { count?: number; command?: string }

/** A value Bun's helper form returns, to interpolate into a template. */
export interface SqlFragment {
  readonly __nexgileSqlFragment?: never
}

export interface SqlTag {
  <T = Row>(strings: TemplateStringsArray, ...values: unknown[]): Promise<QueryResult<T>>
  (helper: object, ...columns: string[]): SqlFragment
}

/** A tagged template that is not run: a condition or clause to interpolate into another query (`tx.fragment`). */
export interface FragmentTag {
  (strings: TemplateStringsArray, ...values: unknown[]): SqlFragment
}

export interface QueryObserver {
  /** Called after each query with its name, duration and whether it failed. */
  onQuery?(name: string, durationMs: number, failed: boolean): void
}

/** The ones that were looked at: a program has one for each query in its code, and asks this again at each run of the query. */
const KNOWN_STRINGS = new WeakSet<object>()

/** True for the frozen strings array a template literal produces (a hand-built array is not frozen). */
export function isTemplateStrings(value: unknown): value is TemplateStringsArray {
  if (!Array.isArray(value)) return false
  if (KNOWN_STRINGS.has(value)) return true
  const { raw } = value as unknown as { raw?: unknown }
  // both are frozen, so what is true of them once stays true
  if (!Object.isFrozen(value) || !Array.isArray(raw) || !Object.isFrozen(raw) || !value.every((s) => typeof s === 'string')) return false
  KNOWN_STRINGS.add(value)
  return true
}

export const QUERY_NAME = /^[a-z][a-zA-Z0-9_.:-]{0,99}$/

/** Told of each query that is sent and of each that ended (`SilenceWatch`). */
export interface QueryWatch {
  asked(): void
  answered(): void
}

/** Asked before each statement goes out, whether it is planned for its values (kept-plans.ts). */
export interface QueryPlans {
  asks(statement: object): AskedPlan
}
export interface AskedPlan {
  /** The statement is on its way: what goes out from here on is another one. */
  sent(): void
  answered(name: string, failed: boolean): void
}

const TO_JSON = /^::(?:text::)?jsonb?\b/

/** A value as it is bound: no text in it ends with half of an emoji (whole-text.ts), also in a JSON text that the query casts (`${JSON.stringify(v)}::text::jsonb`). */
const storableAt = (strings: TemplateStringsArray, i: number, value: unknown): unknown =>
  typeof value === 'string' && TO_JSON.test(strings[i + 1] as string) ? wholeJson(value) : wholeValue(value)

/** Wrap a Bun connection or transaction in a named tag. */
export function createSqlTag(raw: SQL, name: string, observer?: QueryObserver, watch?: QueryWatch, plans?: QueryPlans): SqlTag {
  if (!QUERY_NAME.test(name)) throw new TypeError(`db: query name must match ${QUERY_NAME}: ${JSON.stringify(name)}`)
  const tag = (first: unknown, ...rest: unknown[]): unknown => {
    if (isTemplateStrings(first)) {
      const started = performance.now()
      const query = (raw as unknown as (s: TemplateStringsArray, ...v: unknown[]) => Promise<QueryResult>)(first, ...rest.map((value, i) => storableAt(first, i, value)))
      const plan = plans?.asks(first)
      watch?.asked()
      const answer = Promise.resolve(query).then(
        (rows) => {
          watch?.answered()
          plan?.answered(name, false)
          observer?.onQuery?.(name, performance.now() - started, false)
          return rows
        },
        (err: unknown) => {
          watch?.answered()
          plan?.answered(name, true)
          observer?.onQuery?.(name, performance.now() - started, true)
          throw mapDbError(err, name)
        },
      )
      plan?.sent()
      return answer
    }
    if (typeof first === 'string' || first instanceof String) {
      throw new TypeError('db: SQL text is not accepted; write the query as a tagged template (tx.sql`...`)')
    }
    if (first === null || typeof first !== 'object') throw new TypeError('db: the helper form takes an object, an array of rows or a list')
    for (const c of rest) if (typeof c !== 'string') throw new TypeError('db: helper column names must be strings')
    return (raw as unknown as (h: object, ...c: string[]) => SqlFragment)(wholeValue(first) as object, ...(rest as string[]))
  }
  return tag as SqlTag
}

/**
 * `tx.fragment`: a piece of SQL to put inside another query of the same transaction, for conditions that other
 * modules supply (PLT-10's activity visibility rules). Bun 1.3.10 nests the fragment into the query that interpolates
 * it and its values stay bound parameters, whatever they hold; a fragment is never run on its own. Only a template
 * literal is accepted, as for queries, so a fragment cannot be built from text either.
 */
export function createFragmentTag(raw: SQL): FragmentTag {
  return ((first: unknown, ...values: unknown[]) => {
    if (!isTemplateStrings(first)) throw new TypeError('db: a fragment is a tagged template (tx.fragment`...`)')
    return (raw as unknown as (s: TemplateStringsArray, ...v: unknown[]) => SqlFragment)(first, ...values.map((value, i) => storableAt(first, i, value)))
  }) as FragmentTag
}
