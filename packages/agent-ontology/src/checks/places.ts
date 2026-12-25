/** Where the objects of a map lie: their tables in a database, as that one describes them now. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { EntryContent } from '../entry/entry.ts'
import { databaseEvidence, tableFor, type DatabaseNow } from '../evidence/database.ts'
import { placeOf, type DatabaseReader, type TableDescription } from '../from-sql/describe.ts'
import { failed, fieldsAt, namesIn, notRun, passed, type Checked } from './look.ts'
import type { RowQuestions } from './rows.ts'

export interface DatabaseToCheck {
  reader: DatabaseReader
  rows: RowQuestions
}

/** What the check of the table said, and the table when everything that the object needs is there. */
export interface TableAt {
  result: Checked
  table: TableDescription | null
}

export const sourcesIn = (content: EntryContent): { kind?: string; ref?: string; place?: string }[] => {
  const { source } = content
  return (Array.isArray(source) ? source : [source]).filter((one) => typeof one === 'object' && one !== null)
}
/** The names of the databases that an entry names as its source. */
export const databasesOf = (content: EntryContent): string[] => sourcesIn(content).flatMap(({ kind, ref }) => (kind === 'database' && ref !== undefined ? [ref] : []))
const tableOf = (object: EntryContent): string | undefined => (typeof object.table === 'string' ? object.table : sourcesIn(object).find(({ kind }) => kind === 'database')?.place)

/** Looks up every table of these objects at once, and says for each whether it is as the entry describes it. */
export async function tablesOf(reader: DatabaseReader, objects: readonly EntryContent[]): Promise<Map<string, TableAt>> {
  const tables = await reader.list()
  const wanted = new Map(objects.flatMap((object) => { const table = tableFor(tableOf(object) ?? '', tables, reader.engine); return table?.readable ? [[placeOf(table), { schema: table.schema, name: table.name }] as const] : [] }))
  const { tables: described, notRead } = wanted.size === 0 ? { tables: [], notRead: [] } : await reader.describe([...wanted.values()])
  const now: DatabaseNow = { engine: reader.engine, tables, described: new Map(described.map((table) => [placeOf(table), table])) }
  const why = new Map(notRead.map((one) => [placeOf(one.table), one.message]))
  return new Map(objects.map((object) => [object.id, tableAt(object, now, why)]))
}

function tableAt(object: EntryContent, now: DatabaseNow, why: ReadonlyMap<string, string>): TableAt {
  const written = tableOf(object)
  if (written === undefined) return { result: notRun('table', 'This object does not say in which table it lies.'), table: null }
  const shapes = (object.fields ?? {}) as Record<string, DataSchema>
  const columns = fieldsAt(object).map(({ field, column }) => ({ name: column, ...(typeof shapes[field] === 'object' ? { shape: shapes[field] } : {}) }))
  const found = tableFor(written, now.tables, now.engine)
  const table = found && (now.described.get(placeOf(found)) ?? null)
  if (found && found.readable && !table) return { result: notRun('table', why.get(placeOf(found)) ?? 'The database did not describe it.'), table: null }
  const look = databaseEvidence({ kind: 'database', ref: '', tables: [{ table: written, columns, key: namesIn(object.key) }], hasQuery: false }, now, object.title)
  if (!look.ok) return { result: notRun('table', look.why), table: null }
  const { missing, wrong } = look.evidence
  const says = [...missing.map(({ what }) => `${what[0]!.toUpperCase()}${what.slice(1)} is not there.`), ...wrong.map(({ text }) => text)]
  return says.length > 0 ? { result: failed('table', [], says.slice(0, 10).join(' ')), table: null } : { result: passed('table'), table }
}
