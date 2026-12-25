/**
 * The query tag behind a transaction of the store. Only the files of `src/store` import this (a test holds it): everybody
 * else has functions, so that every query of the Runtime can be read in one folder and none is made from a text.
 */
import type { SqlTag } from '@nexgile/db/src/sql-tag.ts'

/** A transaction in one area. Whoever has it can only read and write rows of this area: PostgreSQL holds it to them. */
export interface AreaTx {
  readonly area: string
}

/** A transaction over all areas, for the functions of `admin.ts`. */
export interface AdminTx {
  readonly area: '*'
}

const tags = new WeakMap<object, SqlTag>()

export function bindSql<T extends AreaTx | AdminTx>(tx: T, tag: SqlTag): T {
  tags.set(tx, tag)
  return tx
}

export function unbindSql(tx: AreaTx | AdminTx): void {
  tags.delete(tx)
}

export function sqlOf(tx: AreaTx | AdminTx): SqlTag {
  const tag = tags.get(tx)
  if (!tag) throw new TypeError('this transaction of the store is over, or was not made by the store')
  return tag
}

/** The rows alone, as a plain list: a driver's result carries the statement's name and count beside them. */
export function all<T>(rows: readonly T[]): T[] {
  return Array.from(rows)
}

/** The one row of a result, or null. */
export function one<T>(rows: readonly T[]): T | null {
  return rows[0] ?? null
}

/** How many rows a page has: `asked` between 1 and `most`. */
export function pageSize(asked: number | undefined, most = 200, usual = 50): number {
  if (asked === undefined) return usual
  if (!Number.isInteger(asked) || asked < 1) throw new TypeError('the size of a page is a whole number of at least 1')
  return Math.min(asked, most)
}
