/**
 * An object out of a table of the list of sources (CMP-4, docs/cloud/company-map.md): what the form of an entry proposes when somebody chooses a table. The list
 * has names, written types, comments and keys, and never a row, so it proposes what the draft of a whole database proposes of these, and nothing that only the rows say.
 *
 * It runs in a browser too, so it takes nothing of the readers of databases.
 */
import type { EntryContent } from '../entry/entry.ts'
import { DATABASE_ENGINES, placeOf, tableKey, type ColumnDescription, type DatabaseEngine, type TableDescription } from '../from-sql/describe.ts'
import { Names } from '../from-sql/names.ts'
import { objectDraft } from '../from-sql/objects.ts'
import { wordsOfType, writtenType } from '../from-sql/written.ts'

/** A table as the list of sources has it. */
export interface ListedTable {
  schema: string
  name: string
  kind: 'table' | 'view'
  about: string | null
  /** `isClosed`: no answer ever has anything of it. */
  columns: readonly { name: string; type: string; about: string | null; isClosed?: boolean }[]
  /** Null: nobody knows it. */
  primaryKey: readonly string[] | null
  references: readonly { columns: readonly string[]; to: { schema: string; name: string }; toColumns: readonly string[] }[] | null
}
export interface ObjectOfTable {
  /** As an entry says it, without who answers for it, where it comes from and how long it holds. */
  content: EntryContent
  /** From the name of a column to the name of its field. */
  fields: Record<string, string>
  /** Columns that hold what nobody can read as a text, such as a picture, and those of a table that has more than an object may have. */
  leftOut: string[]
}

/** The list names more systems than there are readers of databases. They write the same words for the common types. */
const engineOf = (system: string): DatabaseEngine => (DATABASE_ENGINES as readonly string[]).includes(system) ? (system as DatabaseEngine) : 'postgresql'

/** `system`: what the source is, such as `sqlserver`. */
export function objectOfTable(table: ListedTable, { key, system }: { key: string; system: string }): ObjectOfTable {
  const engine = engineOf(system)
  const ofKey = new Set(table.primaryKey)
  const columns = table.columns.map(({ name, type, about }): ColumnDescription => {
    const { kind, items } = writtenType(type, engine)
    const choices = wordsOfType(type)
    // A type that somebody made themselves, such as the states of an order, is read as its text. The list does not say whether a column can be empty, so each can be, except of the key
    return { name, kind: kind === 'other' ? 'text' : kind, type, nullable: !ofKey.has(name), ...(items && { items }), ...(choices && { choices }), ...(about !== null && { comment: about }) }
  })
  const described: TableDescription = {
    schema: table.schema, name: table.name, kind: table.kind, ...(table.about !== null && { comment: table.about }), columns,
    primaryKey: table.primaryKey === null ? null : [...table.primaryKey], uniqueKeys: [],
    foreignKeys: (table.references ?? []).map(({ columns: from, to, toColumns }) => ({ name: '', columns: [...from], to, toColumns: [...toColumns] })),
    rows: { count: null, how: 'unknown' }, readable: true,
  }
  // the words of a name are taken apart by what the tables are called that it stands beside
  const names = new Names([described, ...described.foreignKeys.map(({ to }) => to)])
  const { content } = objectDraft({ name: key }, names, described, {
    key: table.primaryKey?.length ? { columns: [...table.primaryKey], by: 'key' } : null, linked: new Set(described.foreignKeys.flatMap((one) => one.columns)), at: '', ask: key,
  })
  const { id: _id, source: _source, ...said } = content as EntryContent
  const drafts = said.fields as Record<string, { column?: string; agents_may?: unknown }>
  const fields = Object.fromEntries(Object.entries(drafts).map(([name, { column }]) => [column ?? name, name]))
  for (const { name, isClosed } of table.columns) if (isClosed && Object.hasOwn(fields, name)) drafts[fields[name]!]!.agents_may = 'never'
  return { content: said as EntryContent, fields, leftOut: columns.filter(({ name }) => !Object.hasOwn(fields, name)).map(({ name }) => name) }
}

/** How an entry names this table. */
export const tablePlace = (table: { schema: string; name: string }): string => placeOf(table)
export const sameTable = (one: { schema: string; name: string }, other: { schema: string; name: string }): boolean => tableKey(one) === tableKey(other)
