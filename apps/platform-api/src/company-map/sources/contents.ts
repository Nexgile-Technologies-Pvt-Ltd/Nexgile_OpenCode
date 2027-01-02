/**
 * CMP-3 (#2435): what is in a source: its tables and columns with their types, keys and comments, as Cowork read them, or else as a Runtime told them. Names and
 * counts only: nobody is asked here, and no row is kept.
 *
 * Who looks after the databases sees all. Everybody else sees what Cowork lets a question see; a table that is hidden or not chosen is not named to them, and
 * neither is it as the end of a reference.
 */
import type { OrgTx } from '@nexgile/db'
import type { CompanySourceReference, DataShown } from '@nexgile/platform-client'
import { isAskedState, type TableState } from '../../data-connections/seen.ts'
import { allTables, pageOfTables, schemasOf, tableByName, type TableEntryRow, type TableRow } from '../../data-connections/store.ts'
import { unsaidColumns } from '../unsaid-clocks.ts'
import type { SourcesEnv } from './env.ts'
import type { Asker } from './store.ts'
import { pageOfToldTables, toldSchemas, type ToldTable, toldTables } from './told.ts'
import { type SourceWay, waysTo } from './ways.ts'

export interface SourceTable {
  schema: string
  name: string
  kind: 'table' | 'view'
  about: string | null
  /** So many rows, as the database believes. */
  rows: number | null
  columns: Array<{ name: string; type: string; about: string | null; shown: DataShown | 'all' }>
  /** Null: nobody has read the keys there yet, or the database does not say them. */
  primaryKey: string[] | null
  references: CompanySourceReference[] | null
  state: TableState
  unsaidClock?: string[]
}
export interface TableName {
  schema: string
  name: string
}
export const tableKey = ({ schema, name }: TableName): string => `${schema}\0${name}`

/**
 * The ways whose tables somebody may hear of. Where Cowork has one, it says what may be seen there, also while it has not read the database yet: what a Runtime tells of
 * the same one would name the tables that Cowork keeps to itself, and their number. Who looks after the databases sees all.
 */
export const toldWays = (ways: readonly SourceWay[], { manages }: Pick<Asker, 'manages'>): SourceWay[] => ways.filter(({ kind }) => manages || kind === 'cowork' || !ways.some((way) => way.kind === 'cowork'))
/** Where the tables of a source were read: at a database of Cowork that this person may ask, or else at a Runtime. Of several the one that was read last. */
export function readingWay(ways: readonly SourceWay[], asker: Pick<Asker, 'manages'>): SourceWay | null {
  const read = toldWays(ways, asker).filter(({ readAt }) => readAt !== null)
  const newest = (some: readonly SourceWay[]) => some.toSorted((one, other) => other.readAt!.getTime() - one.readAt!.getTime())[0] ?? null
  return newest(read.filter(({ kind }) => kind === 'cowork')) ?? newest(read)
}

/** Of a table of which each person sees only their own rows (ACR-5), only who looks after the databases hears how many there are. */
export const ofCowork = (row: TableRow, { manages }: Asker): SourceTable => ({
  schema: row.schema, name: row.name, kind: row.kind, about: row.about, rows: manages || row.state !== 'own_rows' ? row.rows : null, columns: row.columns.map(({ name, type, about }) => ({ name, type, about, shown: row.hidden[name] ?? 'all' })), primaryKey: row.primaryKey, references: row.references, state: row.state,
})
export const ofRuntime = (row: ToldTable): SourceTable => ({ ...row, columns: row.columns.map(({ name, type, about }) => ({ name, type, about, shown: 'all' })), state: 'seen' })
/** Without the ends that this person may not see. */
const without = (table: SourceTable, isSeen: (name: TableName) => boolean): SourceTable => ({ ...table, references: table.references && table.references.filter(({ to }) => isSeen(to)) })

/** All tables of a source, or those of these names. Null: no such source for this person. An empty list with `readAt` null: nobody has read it yet. */
export async function tablesOf(env: Pick<SourcesEnv, 'isDataOn' | 'now'>, tx: OrgTx, key: string, asker: Asker, names: readonly TableName[] | null = null): Promise<{ readAt: Date | null; way: SourceWay | null; system: string; tables: SourceTable[] } | null> {
  const found = await waysTo(env, tx, key, asker)
  if (!found) return null
  const way = readingWay(found.ways, asker)
  const { system } = found.source
  if (!way) return { readAt: null, way: null, system, tables: [] }
  if (way.kind === 'runtime') return { readAt: way.readAt, way, system, tables: (await toldTables(tx, way, names)).map(ofRuntime) }
  const all = (await allTables(tx, way.connectionId!)).filter(({ state }) => asker.manages || isAskedState(state))
  const seen = new Set(all.map(tableKey))
  const wanted = names && new Set(names.map(tableKey))
  return { readAt: way.readAt, way, system, tables: all.filter((row) => wanted?.has(tableKey(row)) ?? true).map((row) => without(ofCowork(row, asker), (to) => asker.manages || seen.has(tableKey(to)))) }
}

export async function tableOf(env: Pick<SourcesEnv, 'isDataOn' | 'now'>, tx: OrgTx, key: string, asker: Asker, name: TableName): Promise<SourceTable | null> {
  const found = await waysTo(env, tx, key, asker)
  const way = found && readingWay(found.ways, asker)
  if (!way) return null
  if (way.kind === 'runtime') return (await toldTables(tx, way, [name])).map(ofRuntime)[0] ?? null
  const row = await tableByName(tx, way.connectionId!, name)
  if (!row || (!asker.manages && !isAskedState(row.state))) return null
  const unsaid = await unsaidColumns(tx, way.connectionId!, row.columns)
  const table = { ...ofCowork(row, asker), ...(unsaid.length > 0 && { unsaidClock: unsaid }) }
  if (asker.manages || !table.references?.length) return table
  const ends = new Set<string>()
  for (const { to } of table.references) {
    const end = await tableByName(tx, way.connectionId!, to)
    if (end && isAskedState(end.state)) ends.add(tableKey(to))
  }
  return without(table, (to) => ends.has(tableKey(to)))
}

export interface TablesPage {
  items: TableEntryRow[]
  schemas: Array<{ name: string; tables: number }>
  readAt: Date | null
}
/** `limit`: one more than the page has, so that it is known whether there is another one. */
export async function pageOfSourceTables(tx: OrgTx, ways: readonly SourceWay[], asker: Asker, page: { query?: string; schema?: string; after?: TableName; limit: number }): Promise<TablesPage> {
  const way = readingWay(ways, asker)
  if (!way) return { items: [], schemas: [], readAt: null }
  if (way.kind === 'runtime') return { items: (await pageOfToldTables(tx, way, page)).map((row) => ({ ...row, hidden: 0, state: 'seen' as const })), schemas: await toldSchemas(tx, way), readAt: way.readAt }
  return { items: await pageOfTables(tx, way.connectionId!, { ...page, isAsked: !asker.manages }), schemas: await schemasOf(tx, way.connectionId!, !asker.manages), readAt: way.readAt }
}
