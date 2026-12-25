/** What a reader needs of a connection. The driver, the address and the password lie with whoever opens it. */
import { ConnectionLost, type NotRead } from './describe.ts'

/**
 * Runs one query, in a transaction that can only read and that the database itself ends after a time.
 *
 * It throws `SqlFailed` with the code of the database, and `ConnectionLost` when there is no connection any more.
 */
export interface SqlConnection {
  query(text: string, values: readonly (string | number)[]): Promise<Record<string, unknown>[]>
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

/** The answer of a query, or null when the database refused it for a reason that concerns only this query. */
export async function orNull<T>(work: () => Promise<T>, why: (error: SqlFailed) => NotRead['why']): Promise<T | null> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof ConnectionLost || !(error instanceof SqlFailed) || why(error) === 'failed') throw error
    return null
  }
}

export const asNumber = (value: unknown): number => Number(value ?? 0)
export const asText = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)
/** A list that came as JSON, as text or already read. */
export function asList<T = string>(value: unknown): T[] {
  const list: unknown = typeof value === 'string' ? JSON.parse(value) : value
  return Array.isArray(list) ? (list as T[]) : []
}
