/**
 * The query tag behind a transaction of the store. Only the files of `src/store` import this (a test holds it): everybody
 * else has functions, so that every query of the Runtime can be read in one folder and none is made from a text.
 */
import type { FragmentTag, SqlTag } from '@nexgile/db/src/sql-tag.ts'
import type { SetConnections } from './connections.ts'

/** A transaction in one area. Whoever has it can only read and write rows of this area: PostgreSQL holds it to them. */
export interface AreaTx {
  readonly area: string
}

/** A transaction over all areas, for the functions of `admin.ts`. */
export interface AdminTx {
  readonly area: '*'
}

/** What a transaction of the store works with. */
interface Tools {
  sql: SqlTag
  part: FragmentTag
  /** What the settings of the program say about connections (`connections.ts`). */
  setBy: SetConnections | null
}

const tags = new WeakMap<object, Tools>()

export function bindSql<T extends AreaTx | AdminTx>(tx: T, tools: Tools): T {
  tags.set(tx, tools)
  return tx
}

export function unbindSql(tx: AreaTx | AdminTx): void {
  tags.delete(tx)
}

function tagsOf(tx: AreaTx | AdminTx): Tools {
  const found = tags.get(tx)
  if (!found) throw new TypeError('this transaction of the store is over, or was not made by the store')
  return found
}

export const sqlOf = (tx: AreaTx | AdminTx): SqlTag => tagsOf(tx).sql
/** The tag for a piece that several queries of the same transaction have in common, such as a list of columns. Alone it is not sent. */
export const partOf = (tx: AreaTx | AdminTx): FragmentTag => tagsOf(tx).part
export const setByOf = (tx: AreaTx): SetConnections | null => tagsOf(tx).setBy

/** The rows alone, as a plain list: a driver's result carries the statement's name and count beside them. */
export function all<T>(rows: readonly T[]): T[] {
  return Array.from(rows)
}

/** The one row of a result, or null. */
export function one<T>(rows: readonly T[]): T | null {
  return rows[0] ?? null
}

/** How many rows a page has: `asked` between 1 and `most`. A list has at most 200 on a page, and asks for one more to see whether it goes on. */
export function pageSize(asked: number | undefined, most = 201, usual = 50): number {
  if (asked === undefined) return usual
  if (!Number.isInteger(asked) || asked < 1) throw new TypeError('the size of a page is a whole number of at least 1')
  return Math.min(asked, most)
}

/**
 * One page out of what was found, when the question asked for one more than the page has. `last`: the entry behind which the next page goes on.
 * Undefined: there is none. So a list that ends with its page says so, and does not lead to an empty one.
 */
export function pageOf<T>(found: readonly T[], limit: number): { page: T[]; last: T | undefined } {
  const page = found.slice(0, limit)
  return { page, last: found.length > limit ? page.at(-1) : undefined }
}

/** The rows of each run, or of whatever else `of` names, in their order. One without any is not in it. */
export function rowsOfEach<Row extends { of: string }>(rows: readonly Row[]): Map<string, Array<Omit<Row, 'of'>>> {
  const found = new Map<string, Array<Omit<Row, 'of'>>>()
  for (const { of, ...row } of rows) {
    const those = found.get(of)
    if (those) those.push(row)
    else found.set(of, [row])
  }
  return found
}
