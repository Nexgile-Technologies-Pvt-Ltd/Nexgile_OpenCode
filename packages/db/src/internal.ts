/**
 * Package-internal access for the modules of packages/db (jobs, rate-limit store, audit writer, migration check):
 * a transaction as `nexgile_app` with no organisation set, for global tables and platform rows (null `org_id`,
 * which the row-level security policies accept only outside `withOrg`). Not exported from the package index.
 */
import type { Db, Tx } from './db.ts'

export const INTERNAL: unique symbol = Symbol('nexgile.db.internal')

export interface DbInternals {
  /** A transaction as the app role with neither `app.org_id` nor `app.user_id` set. */
  appTx<T>(name: string, fn: (tx: Tx) => Promise<T>): Promise<T>
  /** One question as the app role, alone (`SystemTxOptions.isOneQuestion`). */
  appOne<T>(name: string, fn: (tx: Tx) => Promise<T>): Promise<T>
  readonly env: string
}

export type DbWithInternals = Db & { [INTERNAL]: DbInternals }

export function internals(db: Db): DbInternals {
  const i = (db as Partial<DbWithInternals>)[INTERNAL]
  if (!i) throw new Error('db: this Db was not created by createDb()')
  return i
}
