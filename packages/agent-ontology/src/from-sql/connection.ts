/** What a reader needs of a connection. The driver, the address and the password lie with whoever opens it. */
import { ConnectionLost, tableKey, type NotRead, type TableDescription, type TableName } from './describe.ts'

/**
 * Runs one query, in a transaction that can only read and that the database itself ends after a time.
 *
 * It throws `SqlFailed` with the code of the database, and `ConnectionLost` when there is no connection any more.
 */
export interface SqlConnection {
  query(text: string, values: readonly (string | number)[]): Promise<Record<string, unknown>[]>
  /** Of a system that says at addresses of its own what is in it, and not in tables alone. */
  service?: ServiceOf
}

/** One question at an address: `/datasets/sales/tables/orders`. With a `body` it is sent there. */
export interface Asked {
  path: string
  query?: Record<string, string>
  body?: object
}
export interface ServiceOf {
  /** Where a table without the name of its schema is looked for. */
  place(): Promise<{ database: string; schema: string | null }>
  /** The answer, or null when nothing is there. It throws as `query` does. */
  ask(asked: Asked): Promise<unknown>
}

export class SqlFailed extends Error {
  override name = 'SqlFailed'
  constructor(
    /** The code of the database: `42501` on PostgreSQL, `229` on SQL Server. */
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** Why a query was refused, when that says something about its tables. Null: the query itself is wrong, or the server is in trouble. */
export type WhyOf = (error: SqlFailed) => NotRead['why'] | null

/** The answer of a query, or null when the database refused it for a reason that concerns only this query. */
export async function orNull<T>(work: () => Promise<T>, why: WhyOf): Promise<T | null> {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof SqlFailed) || why(error) === null) throw error
    return null
  }
}

/** What makes a description better and that not every version has, or not for every account. Refused, it says nothing. */
export async function orNothing(work: () => Promise<Record<string, unknown>[]>): Promise<Record<string, unknown>[]> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof SqlFailed) return []
    throw error
  }
}

/**
 * Takes out the views that the database itself cannot read, such as one that divides by zero: in old databases a view breaks when a table
 * under it changes. `look` reads one row of a view with all its columns.
 */
export async function withoutBroken(
  { tables, notRead }: { tables: TableDescription[]; notRead: NotRead[] },
  isView: (table: TableDescription) => boolean,
  look: (view: TableName) => Promise<unknown>,
  says: (error: SqlFailed) => string | null,
): Promise<{ tables: TableDescription[]; notRead: NotRead[] }> {
  const broken: NotRead[] = []
  for (const table of tables) {
    if (!table.readable || !isView(table)) continue
    try {
      await look(table)
    } catch (error) {
      const message = error instanceof SqlFailed ? says(error) : null
      // Nothing is wrong with a view that is slow, or of which the account may read only some columns
      if (error instanceof SqlFailed && message === null) continue
      if (message === null) throw error
      broken.push({ table: { schema: table.schema, name: table.name }, why: 'failed', message })
    }
  }
  if (broken.length === 0) return { tables, notRead }
  const gone = new Set(broken.map((one) => tableKey(one.table)))
  return { tables: tables.filter((table) => !gone.has(tableKey(table))), notRead: [...notRead, ...broken] }
}

export const asNumber = (value: unknown): number => Number(value ?? 0)
export const asText = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)
/** A list that came as JSON, as text or already read. */
export function asList<T = string>(value: unknown): T[] {
  const list: unknown = typeof value === 'string' ? JSON.parse(value) : value
  return Array.isArray(list) ? (list as T[]) : []
}
