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

/** A tagged template that is not run: a condition or clause to interpolate into another query (`tx.fragment`). */
export interface FragmentTag {
  (strings: TemplateStringsArray, ...values: unknown[]): SqlFragment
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

/** Told of each query that is sent and of each that ended (`SilenceWatch`). */
export interface QueryWatch {
  asked(): void
  answered(): void
}

const isPlain = (value: object) => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Whether a text in it holds half of an emoji. Only what Bun sends as JSON is looked through: lists and plain objects. */
function hasHalf(value: unknown): boolean {
  if (typeof value === 'string') return !value.isWellFormed()
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some(hasHalf)
  if (!isPlain(value)) return false
  for (const key in value) if (!key.isWellFormed() || hasHalf((value as Row)[key])) return true
  return false
}

function whole(value: unknown): unknown {
  if (typeof value === 'string') return value.toWellFormed()
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(whole)
  return isPlain(value) ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key.toWellFormed(), whole(inner)])) : value
}

/**
 * Half of an emoji becomes U+FFFD. A text that was cut to a length ends with one (`title.slice(0, 200)`), and so do
 * texts of other programs. PostgreSQL's `text` gets U+FFFD for it anyway, but its `jsonb` refuses the whole value, and
 * with it everything that the transaction did.
 */
const storable = (value: unknown): unknown => (hasHalf(value) ? whole(value) : value)

const TO_JSON = /^::(?:text::)?jsonb?\b/
const HALF_IN_JSON = /\\u[dD][89a-fA-F]/
/** Each escape of a JSON text, so that `\\ud83d` (a backslash and five letters) is not taken for one; a whole pair is one. */
const JSON_ESCAPES = /\\(?:u[dD][89abAB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|[^])/g
const LONE_HALF = /^\\u[dD][89a-fA-F][0-9a-fA-F]{2}$/

/**
 * The same for a value that the query's author made a JSON text of (`${JSON.stringify(v)}::text::jsonb`):
 * `JSON.stringify` writes the half as an escape, so the text itself is whole, and only the cast refuses it.
 */
function storableAt(strings: TemplateStringsArray, i: number, value: unknown): unknown {
  if (typeof value !== 'string' || !HALF_IN_JSON.test(value) || !TO_JSON.test(strings[i + 1] as string)) return storable(value)
  return value.toWellFormed().replace(JSON_ESCAPES, (escape) => (LONE_HALF.test(escape) ? '\ufffd' : escape))
}

/** Wrap a Bun connection or transaction in a named tag. */
export function createSqlTag(raw: SQL, name: string, observer?: QueryObserver, watch?: QueryWatch): SqlTag {
  if (!QUERY_NAME.test(name)) throw new TypeError(`db: query name must match ${QUERY_NAME}: ${JSON.stringify(name)}`)
  const tag = (first: unknown, ...rest: unknown[]): unknown => {
    if (isTemplateStrings(first)) {
      const started = performance.now()
      const query = (raw as unknown as (s: TemplateStringsArray, ...v: unknown[]) => Promise<QueryResult>)(first, ...rest.map((value, i) => storableAt(first, i, value)))
      watch?.asked()
      return Promise.resolve(query).then(
        (rows) => {
          watch?.answered()
          observer?.onQuery?.(name, performance.now() - started, false)
          return rows
        },
        (err: unknown) => {
          watch?.answered()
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
    return (raw as unknown as (h: object, ...c: string[]) => SqlFragment)(storable(first) as object, ...(rest as string[]))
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
