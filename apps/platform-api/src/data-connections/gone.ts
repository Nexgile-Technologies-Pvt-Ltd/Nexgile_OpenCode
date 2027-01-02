/**
 * CMP-8 (#2440): a database does not know something that it knew when it was read last. The question waits until it was read again, and says itself what has changed. Nothing is asked with another
 * name by itself: that the new one means the same is for a person to say.
 */
import { DATABASE_ENGINES, type TableName } from '@nexgile/agent-ontology/from-sql'
import { type SourceTable, sourceChanges } from '@nexgile/agent-ontology/evidence'
import type { TableRow } from './store.ts'

const MARKS = /[.*+?^${}()|[\]\\/-]/g
/** Whether the text names it: "total" does not stand in "subtotal". */
const names = (text: string, name: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}_$])${name.replace(MARKS, '\\$&')}(?![\\p{L}\\p{N}_$])`, 'iu').test(text)

/** The names that the database refused stand in the list of its tables, so the database is another one than when it was read. Any other name is a mistake in the statement. */
export const wasThere = (message: string, tables: readonly TableRow[]): boolean => {
  const said = message.slice(message.indexOf(':') + 1)
  return tables.some(({ name, columns }) => names(said, name) || columns.some((column) => names(said, column.name)))
}

const asSource = ({ schema, name, kind, columns, others }: TableRow): SourceTable => ({ schema, name, kind, columns: columns.map(({ name: column, type, named }) => ({ name: column, type, ...(named !== undefined && { named }) })), others })

/** What of these tables, as they were, is not there any more, or is of another sort: one sentence each. Columns that the statement does not name are left out. Null: nothing. */
export function whatChanged(system: string, statement: string, before: readonly TableRow[], now: readonly TableRow[]): string | null {
  const engine = DATABASE_ENGINES.find((one) => one === system) ?? 'postgresql'
  const tables = before.map(({ schema, name, columns }) => ({ table: `${schema}.${name}`, columns: columns.filter((column) => names(statement, column.name)).map((column) => ({ name: column.name })) }))
  const changes = sourceChanges({ kind: 'database', ref: '', tables, query: null }, { engine, tables: before.map(asSource) }, { engine, tables: now.map(asSource) }, '')
  // a new name that may not be seen is not said, and neither is one that can be that of a hidden column
  const mayBeSaid = ({ schema, name }: TableName, column: string | null): boolean =>
    now.some((table) => table.schema === schema && table.name === name && table.state !== 'not_chosen' && table.state !== 'lost_rule' && (column === null || !Object.hasOwn(table.hidden, column)))
  const said = changes.map(({ fact, text, fits }) => (fits.every(({ table, column }) => mayBeSaid(table, column)) ? text : fact))
  return said.length === 0 ? null : [...new Set(said)].join(' ').slice(0, 1_900)
}
