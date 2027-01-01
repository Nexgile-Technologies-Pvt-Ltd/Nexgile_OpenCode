/** Where the objects of a map lie: their tables in a database, as that one describes them now. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { EntryContent } from '../entry/entry.ts'
import { rowsNote } from '../entry/rows-note.ts'
import { databaseEvidence, findNeeded, tablesNeeded, type DatabaseNow } from '../evidence/database.ts'
import { columnOf, placeOf, type DatabaseReader, type TableDescription } from '../from-sql/describe.ts'
import { failed, fieldsAt, namesIn, notRun, passed, type Checked, type Finding, type FindingCode } from './look.ts'
import type { RowQuestions } from './rows.ts'
import { listed } from './say.ts'

export interface DatabaseToCheck {
  reader: DatabaseReader
  rows: RowQuestions
  /** By which clock it writes a time without a zone: `Europe/Berlin`. UTC when nobody says it. */
  zone?: string
}

/** What the check of the table said, and the table when everything that the object needs is there. */
export interface TableAt {
  result: Checked
  table: TableDescription | null
  /**
   * Of documents, only some were looked at. When nothing else is wrong, this is the table with the fields that none of them has: a rare one, or one that was renamed. A
   * check of the map stops at it, and a question of a person goes on and says so.
   */
  unseen?: { table: TableDescription; columns: string[] }
}

export const sourcesIn = (content: EntryContent): { kind?: string; ref?: string; place?: string }[] => {
  const { source } = content
  return (Array.isArray(source) ? source : [source]).filter((one) => typeof one === 'object' && one !== null)
}
/** The names of the databases that an entry names as its source, and the connection by which agents may ask for its rows. */
export function databasesOf(content: EntryContent): string[] {
  const { connection } = (typeof content.questions === 'object' && content.questions !== null ? content.questions : {}) as { connection?: unknown }
  return [...new Set([...sourcesIn(content).flatMap(({ kind, ref }) => (kind === 'database' && ref !== undefined ? [ref] : [])), ...(typeof connection === 'string' ? [connection] : [])])]
}
const tableOf = (object: EntryContent): string | undefined => (typeof object.table === 'string' ? object.table : sourcesIn(object).find(({ kind }) => kind === 'database')?.place)

/** Looks up every table of these objects at once, and says for each whether it is as the entry describes it. */
export async function tablesOf(reader: DatabaseReader, objects: readonly EntryContent[]): Promise<Map<string, TableAt>> {
  const needs = objects.flatMap((object) => { const table = tableOf(object); return table === undefined ? [] : [{ kind: 'database' as const, ref: '', tables: [{ table, columns: [] }], query: null }] })
  const found = await findNeeded(reader, needs)
  // the whole list of a warehouse is long, and it helps only with a name that leads nowhere by itself
  const isAllFound = [...found.values()].every((one) => one !== null && one !== 'elsewhere')
  const now: DatabaseNow = { engine: reader.engine, tables: isAllFound ? [] : await reader.list(), found, described: new Map() }
  const wanted = tablesNeeded(needs, now)
  const { tables: described, notRead } = wanted.length === 0 ? { tables: [], notRead: [] } : await reader.describe(wanted)
  now.described = new Map(described.map((table) => [placeOf(table), table]))
  const why = new Map(notRead.map((one) => [placeOf(one.table), one.message]))
  return new Map(objects.map((object) => [object.id, tableAt(object, now, why)]))
}

/** Who lets agents ask a table wants to know how much there is to ask. */
const rowsIn = ({ questions }: EntryContent, table: TableDescription | null): string | undefined =>
  typeof questions === 'object' && questions !== null && table !== null && table.rows.count !== null ? rowsNote(table.rows.count, table.rows.how === 'statistics') : undefined

function tableAt(object: EntryContent, now: DatabaseNow, why: ReadonlyMap<string, string>): TableAt {
  const written = tableOf(object)
  if (written === undefined) return { result: notRun('table', 'This object does not say in which table it lies.'), table: null }
  const shapes = (object.fields ?? {}) as Record<string, DataSchema>
  const columns = fieldsAt(object).map(({ field, column }) => ({ name: column, ...(typeof shapes[field] === 'object' ? { shape: shapes[field] } : {}) }))
  const need = { kind: 'database' as const, ref: '', tables: [{ table: written, columns, key: namesIn(object.key) }], query: null }
  const [found] = tablesNeeded([need], now)
  const table = (found && now.described.get(placeOf(found))) ?? null
  if (found && !table) return { result: notRun('table', why.get(placeOf(found)) ?? 'The database did not describe it.'), table: null }
  const look = databaseEvidence(need, now, object.title)
  if (!look.ok) return { result: notRun('table', look.why), table: null }
  const { missing, wrong } = look.evidence
  const says = [...missing.map(({ what }) => `${what[0]!.toUpperCase()}${what.slice(1)} is not there.`), ...wrong.map(({ text }) => text)]
  if (says.length > 0) {
    const result = failed('table', [], says.slice(0, 10).join(' '))
    // a name that leads nowhere can end in one that does: then it is the table itself that is not there, and no field of it
    const unseen = table === null ? [] : missing.map(({ place }) => columns.find(({ name }) => place === `${placeOf(table)}.${name}`)?.name)
    const isRare = look.evidence.isOfSome === true && wrong.length === 0 && unseen.length > 0 && !unseen.includes(undefined)
    return { result, table: null, ...(isRare && { unseen: { table: table!, columns: unseen as string[] } }) }
  }
  const { findings, isWrong } = table === null ? { findings: [], isWrong: false } : hiddenOf(object, table)
  // an answer needs the table also then: the query says itself what of it nobody can ask
  return { result: (isWrong ? failed : passed)('table', findings, rowsIn(object, table)), table }
}

/** What the database hides from the account. `isWrong`: agents may use a field whose real value the account never gets, so a wrong number or a wrong record would come of it. */
function hiddenOf(object: EntryContent, table: TableDescription): { findings: Finding[]; isWrong: boolean } {
  const key = new Set(namesIn(object.key))
  const shapes = (object.fields ?? {}) as Record<string, { agents_may?: unknown } | null>
  const used = fieldsAt(object).flatMap(({ field, column }) => {
    const { masked, kind } = columnOf(table, column) ?? {}
    const may = shapes[field]?.agents_may
    if (masked === undefined || (may === 'never' && !key.has(field))) return []
    const counted = Array.isArray(may) && (may.includes('group') || (masked === 'everywhere' && may.includes('join')))
    return [{ field, masked, isWrong: masked !== 'maybe' && (kind !== 'text' || key.has(field) || counted) }]
  })
  const finding = (code: FindingCode, fields: string[], text: string): Finding[] => (code !== 'some_rows' && fields.length === 0 ? [] : [{ code, fields, count: 0, of: 0, text }])
  const of = (is: (one: (typeof used)[number]) => boolean): string[] => used.filter(is).map(({ field }) => field)
  const [wrong, shown, maybe] = [of((one) => one.isWrong), of((one) => !one.isWrong && one.masked !== 'maybe'), of(({ masked }) => masked === 'maybe')]
  return {
    findings: [
      ...(table.someRowsOnly ? finding('some_rows', [], `"${placeOf(table)}" has rules for its rows, and the database shows this account only those that they let through. Every number of it is about those rows alone.`) : []),
      ...finding('masked', wrong, `The database does not show this account what stands in ${listed(wrong)}: it gives something else in its place, such as 0 or "xxxx" (a mask). Give the account the right to see it, or say that agents never use it.`),
      ...finding('mask_there', shown, `The database does not show this account what stands in ${listed(shown)}: it gives something else in its place, such as "xxxx" (a mask).`),
      ...finding('mask_there', maybe, `The database has a mask for ${listed(maybe)}, and does not say whether this account gets the real value. Look at a few rows with this account.`),
    ],
    isWrong: wrong.length > 0,
  }
}
