/**
 * WIS-4 (#2366): what is in a database, read there and kept here, with what follows for each table from what somebody chose (seen.ts). A question looks here
 * what it may touch, and the warehouse is not asked for it.
 */
import { type ContentTable, type Contents, contentsOf } from '@nexgile/agent-runtime/connectors/sql/alone'
import type { OrgTx } from '@nexgile/db'
import { DATA_LIMITS } from '@nexgile/platform-client'
import { keyOf, type KnownTable, markOf, whatIsSeen } from './seen.ts'
import type { DataSessions, Turned } from './sessions.ts'
import type { SystemKind } from './statement/systems.ts'
import { type Uses, usesOf } from './statement/uses.ts'
import { type CataloguePlace, type ConnectionRow, type KeptTable, allTables, putStandings, putTables, putTrusted } from './store.ts'

const cut = (text: string | null, most: number): string | null => (text === null || text === '' ? null : text.replaceAll('\0', '').slice(0, most))
const NAME = 300
const DEFINITION = 20_000
/** With the print of the whole one at its end, so that a change behind the cut is a change too. */
const definitionOf = (text: string | null): string | null => (text !== null && text.length > DEFINITION ? `${cut(text, DEFINITION - 80)}\n… ${new Bun.CryptoHasher('sha256').update(text).digest('hex')}` : cut(text, DEFINITION))
/** It was too long to keep, so nobody can read from it how the view is made. */
export const isCutShort = (definition: string | null): boolean => definition !== null && /\n… [0-9a-f]{64}$/.test(definition)
/** A longer one is unclear, so where something is hidden, the column is too. */
const madeOfOf = (text: string | null): string | null => (text !== null && text.length > 5_000 ? '' : text)

export interface ReadContents extends Pick<Contents, 'database' | 'schema' | 'schemas' | 'isCut'> {
  tables: Array<Omit<KeptTable, 'state' | 'hidden' | 'lost'>>
}

/** What a view takes its rows from: by the database itself where it keeps that, and else by the statement that made it. */
async function usesIn(system: SystemKind, { kind, uses, definition }: ContentTable): Promise<Uses | null> {
  if (kind !== 'view') return null
  if (uses && !uses.hasFunctions) return { tables: uses.tables.map(({ schema, name }) => [schema, name]), own: [] }
  const read = definition === null ? null : await usesOf(system, definition)
  // a function that everybody has is no way to a table, and the parser knows them. What the database counts is right all the same
  return uses && read ? { tables: uses.tables.map(({ schema, name }) => [schema, name]), own: [] } : read
}

export async function readContents(sessions: Pick<DataSessions, 'asking'>, open: Turned, signal: AbortSignal): Promise<ReadContents> {
  const { system } = open.place
  const found = await contentsOf(system, sessions.asking(open, signal), { mostTables: DATA_LIMITS.tablesKept, mostColumns: DATA_LIMITS.columns })
  const tables: ReadContents['tables'] = []
  for (const table of found.tables) {
    // no name of a database is so long; one that is cut would be another one
    if (table.schema.length > NAME || table.name.length > NAME || table.schema === '' || table.name === '') continue
    tables.push({
      schema: table.schema, name: table.name, kind: table.kind, about: cut(table.about, 2_000), rows: table.rows !== null && table.rows >= 0 ? table.rows : null,
      columns: table.columns.map(({ name, type, named, about, madeOf }) => ({ name, type: type.slice(0, 300), ...(named !== undefined && { named: named.slice(0, 300) }), about: cut(about, 2_000), madeOf: madeOfOf(madeOf) })),
      others: table.others, definition: definitionOf(table.definition), uses: await usesIn(system, table), isPartOf: table.isPartOf,
      // CMP-3: none at all, where the database did not say its keys. That is not the same as a table without one
      primaryKey: found.hasKeys ? table.primaryKey : null, references: found.hasKeys ? table.references.slice(0, 200) : null,
    })
  }
  return { ...found, tables }
}

type Chosen = Pick<ConnectionRow, 'seen' | 'hidden' | 'trustedViews' | 'rowRules'>
const withStandings = (tables: ReadContents['tables'], chosen: Chosen): KeptTable[] => {
  const standings = whatIsSeen(tables, chosen)
  return tables.map((table) => ({ ...table, ...standings.get(keyOf(table))! }))
}

/** Views that are not what they were when somebody looked at them: that word does not count for them any more. */
const stillTrusted = (tables: readonly KnownTable[], views: ConnectionRow['trustedViews']): ConnectionRow['trustedViews'] => {
  const marks = new Map(tables.filter(({ kind }) => kind === 'view').map((table) => [keyOf(table), markOf(table)]))
  return views.filter((view) => marks.get(keyOf(view)) === view.mark)
}

/** Keeps what was read. The caller has locked the connection, and `chosen` is what stands there now. */
export async function keepContents(tx: OrgTx, connectionId: string, { tables, database, schema, schemas, isCut }: ReadContents, chosen: Chosen, at: Date): Promise<void> {
  const place: CataloguePlace = { database, schema, schemas: schemas.slice(0, 2_000) }
  const trustedViews = stillTrusted(tables, chosen.trustedViews)
  await putTables(tx, connectionId, withStandings(tables, { ...chosen, trustedViews }), { at, isCut, place })
  if (trustedViews.length < chosen.trustedViews.length) await putTrusted(tx, connectionId, trustedViews)
}

/** Somebody chose anew: the same tables, with other states. */
export async function chooseAgain(tx: OrgTx, connectionId: string, chosen: Chosen): Promise<void> {
  const tables = await allTables(tx, connectionId)
  const standings = whatIsSeen(tables, chosen)
  await putStandings(tx, connectionId, tables.map(({ schema, name }) => ({ schema, name, ...standings.get(keyOf({ schema, name }))! })))
}
