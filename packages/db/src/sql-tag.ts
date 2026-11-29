/**
 * The only way to run a query: a tagged template whose interpolated values are always sent as bound parameters.
 * There is no API that takes an SQL string, so a value can never be concatenated into a statement. Bun's helper form
 * (`sql(rows)` for INSERT, `sql(object)` for UPDATE sets, `sql(list)` for IN) passes through; a plain string is
 * refused, because Bun would read it as an identifier and that is the one door to building SQL from text.
 */
import type { SQL } from 'bun'
import { mapDbError } from './errors.ts'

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

export interface QueryObserver {
  /** Called after each query with its name, duration and whether it failed. */
  onQuery?(name: string, durationMs: number, failed: boolean): void
}

/** True for the frozen strings array a template literal produces (a hand-built array is not frozen). */
export function isTemplateStrings(value: unknown): value is TemplateStringsArray {
  return (
    Array.isArray(value) &&
    Object.isFrozen(value) &&
    Array.isArray((value as unknown as { raw?: unknown }).raw) &&
    Object.isFrozen((value as unknown as { raw: unknown }).raw) &&
    value.every((s) => typeof s === 'string')
  )
}

export const QUERY_NAME = /^[a-z][a-zA-Z0-9_.:-]{0,99}$/

/** Wrap a Bun connection or transaction in a named tag. */
export function createSqlTag(raw: SQL, name: string, observer?: QueryObserver): SqlTag {
  if (!QUERY_NAME.test(name)) throw new TypeError(`db: query name must match ${QUERY_NAME}: ${JSON.stringify(name)}`)
  const tag = (first: unknown, ...rest: unknown[]): unknown => {
    if (isTemplateStrings(first)) {
      const started = performance.now()
      const query = (raw as unknown as (s: TemplateStringsArray, ...v: unknown[]) => Promise<QueryResult>)(first, ...rest)
      return Promise.resolve(query).then(
        (rows) => {
          observer?.onQuery?.(name, performance.now() - started, false)
          return rows
        },
        (err: unknown) => {
          observer?.onQuery?.(name, performance.now() - started, true)
          throw mapDbError(err, name)
        },
      )
    }
    if (typeof first === 'string' || first instanceof String) {
      throw new TypeError('db: SQL text is not accepted; write the query as a tagged template (tx.sql`...`)')
    }
    if (first === null || typeof first !== 'object') throw new TypeError('db: the helper form takes an object, an array of rows or a list')
    for (const c of rest) if (typeof c !== 'string') throw new TypeError('db: helper column names must be strings')
    return (raw as unknown as (h: object, ...c: string[]) => SqlFragment)(first as object, ...(rest as string[]))
  }
  return tag as SqlTag
}
