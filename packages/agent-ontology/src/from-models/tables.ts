/** A table of a connected source, from what the product keeps of it: names, types as the database writes them, keys and comments. No row is asked for here. */
import type { EntryContent } from '../entry/entry.ts'
import { DATABASE_ENGINES, type ColumnDescription, type DatabaseEngine, type TableDescription } from '../from-sql/describe.ts'
import { writtenType } from '../from-sql/written.ts'
import type { KnownTable } from './draft.ts'
import { kindOfType } from './sql/column.ts'

export interface ReadTable {
  schema: string
  name: string
  kind: 'table' | 'view'
  about: string | null
  rows: number | null
  /** `shown`: `all`, or how much of it an answer has. */
  columns: readonly { name: string; type: string; about: string | null; shown: string }[]
  primaryKey: readonly string[] | null
  references: readonly { columns: readonly string[]; to: { schema: string; name: string }; toColumns: readonly string[] }[] | null
}

const isEngine = (system: string): system is DatabaseEngine => (DATABASE_ENGINES as readonly string[]).includes(system)

function columnFrom({ name, type, about }: ReadTable['columns'][number], system: string): ColumnDescription {
  const { kind, items } = isEngine(system) ? writtenType(type, system) : { kind: kindOfType(type) ?? 'other', items: undefined }
  // whether it can be empty is not kept, and "it can" is the answer that is never wrong
  return { name, type, kind, nullable: true, ...(items === undefined ? {} : { items }), ...(about ? { comment: about } : {}) }
}

/** `system`: how the source is called in its settings, such as `postgresql`. */
export const describedFrom = ({ schema, name, kind, about, rows, columns, primaryKey, references }: ReadTable, system: string): TableDescription => ({
  schema, name, kind, ...(about ? { comment: about } : {}), columns: columns.map((column) => columnFrom(column, system)), primaryKey: primaryKey === null || primaryKey.length === 0 ? null : [...primaryKey], uniqueKeys: [],
  foreignKeys: (references ?? []).map((one, at) => ({ name: `r${at}`, columns: [...one.columns], to: { ...one.to }, toColumns: [...one.toColumns] })), rows: { count: rows, how: rows === null ? 'unknown' : 'statistics' }, readable: true,
})

/** With the object that the map has for it, when it has one. */
export function knownTable({ source, system, table, object }: { source: string; system: string; table: ReadTable; object?: EntryContent }): KnownTable {
  const closed = table.columns.filter(({ shown }) => shown !== 'all').map(({ name }) => name)
  return { source, table: describedFrom(table, system), ...(object === undefined ? {} : { object }), ...(closed.length > 0 ? { closed: new Set(closed) } : {}) }
}
