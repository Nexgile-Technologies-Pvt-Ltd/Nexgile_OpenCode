/**
 * Deletes an organisation, or one project of it, that has more than one statement can delete (#1717). The row of an organisation takes
 * everything along through its foreign keys, and a statement has 15 seconds: with a few hundred thousand rows it is cancelled, and with it
 * all that it did, at the next try again.
 *
 * So each table that has a lot is emptied first, some rows in each transaction, and the last statement takes what is left. A stop in the
 * middle loses the transaction it stopped in and nothing more: whoever begins again finds less. The tables and their order come from the
 * catalogue of the database, so a new table needs nothing here. What has little goes with the last statement alone.
 */
import { DbStatementTimeoutError, sqlState, type Tx } from '@nexgile/db'

/** So many rows of one table go in a transaction, and a table with no more than that waits for the last statement. */
export const ROWS_IN_A_PART = 1_000

export interface Reference {
  child: string
  parent: string
  /** The row goes with the one that it names (`on delete cascade`). */
  goes: boolean
  columns: readonly string[]
}

/** `table` and all tables whose rows can go along with one of its rows, also through a third table. */
function goAlong(references: readonly Reference[], table: string): Set<string> {
  const along = new Set([table])
  // A set also reads what is added to it meanwhile
  for (const next of along) for (const r of references) if (r.goes && r.parent === next) along.add(r.child)
  return along
}

/** All that has a row of an organisation goes with it. `privacy-schema.integration.ts` finds a table that would not. */
export function tablesOfOrg(references: readonly Reference[]): Set<string> {
  const along = goAlong(references, 'organizations')
  return new Set(references.filter((r) => r.columns.includes('org_id') && along.has(r.child)).map((r) => r.child))
}

/** Of a project only what names it and goes with it by that name: another table may keep its row and lose the name. */
export function tablesOfProject(references: readonly Reference[]): Set<string> {
  return new Set(references.filter((r) => r.goes && r.parent === 'spec_projects' && r.columns.includes('project_id')).map((r) => r.child))
}

/**
 * These tables, each after those whose rows name one of its rows: then a statement takes few rows along that it was not asked for. Where two
 * tables name each other, the one that goes with the other is first.
 */
export function childrenFirst(references: readonly Reference[], tables: ReadonlySet<string>): string[] {
  const naming = new Map<string, string[]>()
  for (const [parent, all] of Map.groupBy(references, (r) => r.parent)) {
    naming.set(parent, [...new Set(all.filter((r) => r.goes || !goAlong(references, r.child).has(parent)).map((r) => r.child))])
  }
  const order: string[] = []
  const seen = new Set<string>()
  const visit = (table: string): void => {
    if (seen.has(table)) return
    seen.add(table)
    for (const child of naming.get(table) ?? []) visit(child)
    if (tables.has(table)) order.push(table)
  }
  for (const table of [...tables].sort()) visit(table)
  return order
}

/** What goes: all of an organisation, or one project of it. */
export interface WhatGoes {
  orgId: string
  projectId?: string
  /** Tables that wait for the last statement, however much they have. */
  notInParts?: readonly string[]
}

/** The tables that go with it, in the order in which their rows go. */
export async function tablesOf(tx: Tx, { projectId }: Pick<WhatGoes, 'projectId'>): Promise<string[]> {
  const references = await tx.named('deletion.references')<Reference>`
    select child.relname::text as child, parent.relname::text as parent, c.confdeltype = 'c' as goes,
      array(select a.attname::text from pg_attribute a where a.attrelid = c.conrelid and a.attnum = any(c.conkey)) as columns
    from pg_constraint c join pg_class child on child.oid = c.conrelid join pg_class parent on parent.oid = c.confrelid
    where c.contype = 'f' and c.connamespace = 'public'::regnamespace order by child.relname, parent.relname, c.conname`
  // The row itself goes last, whatever it names
  const root = projectId ? 'spec_projects' : 'organizations'
  return childrenFirst(references.filter((r) => r.child !== root), (projectId ? tablesOfProject : tablesOfOrg)(references))
}

/** Runs `fn` in a transaction of its own. */
export type InTx<X extends Tx> = <R>(fn: (tx: X) => Promise<R>) => Promise<R>

/** The database does not let this row go by itself (a trigger, a check or a right), or not before another. */
const refused = (err: unknown): boolean => /^(23|42501|P0001|NX)/.test(sqlState(err) ?? '')

/**
 * Empties what has a lot and then runs `last`, which deletes the row of the organisation or of the project. `inTx` opens a transaction, and
 * begins it by asking whether this may still go: it throws when somebody brought it back.
 */
export async function deleteInParts<T, X extends Tx>(inTx: InTx<X>, what: WhatGoes, last: (tx: X) => Promise<T>, rows = ROWS_IN_A_PART): Promise<T> {
  const { orgId, projectId = null, notInParts = [] } = what
  // First the tables that have a lot. Should the last statement still take too long, all that have anything
  for (const more of [rows, 0]) {
    const tables = await inTx(async (tx) => {
      const order = (await tablesOf(tx, what)).filter((table) => !notInParts.includes(table))
      const full = await tx.named('deletion.full_tables')<{ name: string }>`select tables_with_more_rows(${`{${order.join(',')}}`}::text[], ${orgId}, ${projectId}::uuid, ${more}) as name`
      const names = new Set(full.map((row) => row.name))
      return order.filter((table) => names.has(table))
    })
    for (const table of tables) await empty(inTx, table, orgId, projectId, rows)
    try {
      return await inTx(last)
    } catch (err) {
      if (more === 0 || !(err instanceof DbStatementTimeoutError)) throw err
    }
  }
  throw new Error('unreachable')
}

async function empty<X extends Tx>(inTx: InTx<X>, table: string, orgId: string, projectId: string | null, rows: number): Promise<void> {
  for (let most = rows; ; ) {
    try {
      const gone = await inTx(async (tx) => (await tx.named('deletion.part')<{ gone: number }>`select delete_rows_in_part(${table}, ${orgId}, ${projectId}::uuid, ${most}) as gone`)[0]!.gone)
      if (gone < most) return
    } catch (err) {
      // Rows that are very large, or that take many others along: fewer of them at once
      if (err instanceof DbStatementTimeoutError && most > 1) most = Math.ceil(most / 10)
      else if (err instanceof DbStatementTimeoutError || refused(err)) return
      else throw err
    }
  }
}
