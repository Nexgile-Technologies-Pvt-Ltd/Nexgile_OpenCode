/**
 * ONE-5 (#2445): a thing of the map as it counts today for one person, with the tables of its parts as they see them: each one whole, or not at all. A number about the rows of others, or a pair of
 * values out of them, is for nobody who gets only some of the rows (ACR-5), and nobody hears that there is another system.
 */
import { canonicalText, type EntryContent, textDigest } from '@nexgile/agent-ontology/entry'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import type { AskableTable } from '@nexgile/agent-spec/asked'
import { columnIn, type ColumnsOf } from '@nexgile/data-across/differ'
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapKey } from '@nexgile/platform-client'
import type { DataEnv } from '../../data-connections/env.ts'
import type { TableRow } from '../../data-connections/store.ts'
import { EVERYTHING, type Viewer } from '../access.ts'
import { placeFor } from '../across/ask.ts'
import { mapOf } from '../across/map.ts'
import type { Place } from '../across/parts.ts'
import { describeTable, type Reader } from '../across/source.ts'
import { countingEntries } from '../counting.ts'
import { closedFor, tableOf } from '../matches/lists.ts'
import { isGroup, partsIn } from '../needs.ts'
import { readTexts, type TextRow } from '../store.ts'
import { timesWithoutZone } from '../unsaid-clocks.ts'

/** Whose rights count. `readers`: everybody who will read what comes out. */
export type Looker = Viewer & { userId: string; manages: boolean }
export const readerOf = (tx: Pick<OrgTx, 'orgId'>, { userId, manages }: Looker): Reader => ({ orgId: tx.orgId, userId, manages })

/** Its tables, as far as this person may read them as a whole. */
export interface Readable {
  /** By the connection of the map. */
  places: ReadonlyMap<string, Place>
  /** How many rows the database itself says that there are. Null: it does not. */
  rowsOf(object: string): number | null
  columnsOf: ColumnsOf
}
export interface ThingHere extends Readable {
  table: AskableTable
  digest: string
}
type Env = Pick<DataEnv, 'db' | 'isOn' | 'now'>

/** `isForOthers`: what comes out is read by others than this person, such as in a channel. Then a table is open only when everybody gets all of its rows. */
export async function readableIn(env: Env, tx: OrgTx, who: Looker, { thing }: AskableTable, { isForOthers = false }: { isForOthers?: boolean } = {}): Promise<Readable> {
  const places = new Map<string, { row: Place['row']; tables: Map<string, TableDescription> }>()
  const known = new Map<string, { columns: TableDescription['columns']; rows: TableRow['rows'] }>()
  const readers = who.readers?.map((userId) => ({ orgId: tx.orgId, userId, manages: false })) ?? [{ ...readerOf(tx, who), ...(isForOthers && { manages: false }) }]
  for (const { table: { id: object, connection, place } } of thing?.parts ?? []) {
    if (known.has(object)) continue
    const { row } = await placeFor(env as DataEnv, tx, connection, who)
    const found = row && (await tableOf(tx, row, { table: place }))
    if (!row || !found) continue
    const closed: unknown[] = []
    for (const reader of readers) closed.push(await closedFor(tx, reader, { connectionId: row.id, table: place }))
    const described = closed.every((one) => one === null) ? describeTable(found, row.system) : null
    if (!described) continue
    const here = places.get(connection) ?? { row, tables: new Map() }
    places.set(connection, here)
    here.tables.set(object, described)
    known.set(object, { columns: described.columns, rows: found.rows })
  }
  return { places, rowsOf: (object) => known.get(object)?.rows ?? null, columnsOf: (object) => known.get(object)?.columns ?? null }
}
/** Whether they may read this field in each of these parts: only then a number about all of them is for them. */
export function readsField({ thing }: AskableTable, { columnsOf }: Pick<Readable, 'columnsOf'>, field: string, parts: readonly string[]): boolean {
  return parts.every((name) => {
    const [part, place] = [thing?.parts.find((one) => one.name === name), thing?.shared[field]?.find((one) => one.part === name)]
    const has = new Set(part && columnsOf(part.table.id)?.map((column) => column.name.toLowerCase()))
    return part !== undefined && place !== undefined && [place.field, ...part.key.fields].every((one) => has.has(columnIn(part.table.fields[one], one).toLowerCase()))
  })
}

/** Null: no such thing counts, or not for them. */
export async function thingFor(env: Env, tx: OrgTx, who: Looker, id: string): Promise<ThingHere | null> {
  const key: CompanyMapKey = { kind: 'thing', id }
  const now = env.now()
  const [own] = (await countingEntries(tx, who, { now, keys: [key] })).entries
  if (!own) return null
  const { version, entries } = await countingEntries(tx, who, { now, keys: [key, ...objectsIn(own.content)] })
  const table = mapOf(who, { version, entries }).askable.tables.find((one) => one.id === id && one.thing)
  return table ? { table, digest: own.digest, ...(await readableIn(env, tx, who, table)) } : null
}
/** Whether what this person was shown a moment ago is still theirs: the same rows of each of these systems, and no column of them was hidden since. */
export function isStillTheirs(then: ThingHere, now: ThingHere | null, parts: readonly string[]): boolean {
  return now !== null && parts.every((name) => {
    const [before, after] = [then, now].map(({ table }) => table.thing!.parts.find((one) => one.name === name))
    const has = new Set(after && now.columnsOf(after.table.id)?.map((column) => column.name))
    return before !== undefined && after?.table.connection === before.table.connection && canonicalText(after.table.seen ?? null) === canonicalText(before.table.seen ?? null)
      && (then.columnsOf(before.table.id) ?? []).every((column) => has.has(column.name))
  })
}
export const objectsIn = (content: EntryContent): CompanyMapKey[] => partsIn(content).map(({ object }) => ({ kind: 'object', id: object }))

/** Counts up when something else is counted: what was kept before is counted again, and until then nothing is said of it. */
const COUNTED = 2
/**
 * What the numbers of a thing hang on: its systems, its key and its tables, and by which clock a source writes their times, when somebody has said it: the values that are times, and when a row was
 * changed last. Who leads for a field is not in it, because that changes no number of two systems.
 */
export const shapeOf = async (tx: OrgTx, thing: Pick<TextRow, 'content'>): Promise<string> => (await shapesOf(tx, [thing])).get(String(thing.content.id))!
/** By the ids of the things. */
export async function shapesOf(tx: OrgTx, things: ReadonlyArray<Pick<TextRow, 'content'>>): Promise<Map<string, string>> {
  const keys = new Map(things.flatMap(({ content }) => objectsIn(content)).map((key) => [key.id, key]))
  const objects = new Map((await readTexts(tx, EVERYTHING, { keys: [...keys.values()] })).map(({ content: { id, table, questions }, digest }) => [
    id, { said: `${id} ${digest}`, table: typeof table === 'string' && isGroup(questions) && typeof questions.connection === 'string' ? { source: questions.connection, table } : null },
  ]))
  const placeIn = ({ source, table }: { source: string; table: string }) => `${source} ${table}`
  const tables = new Map([...objects.values()].flatMap(({ table }) => (table ? [[placeIn(table), table] as const] : [])))
  const clocks = Map.groupBy((await timesWithoutZone(tx, [...tables.values()])).filter(({ clock }) => clock !== null), placeIn)
  return new Map(await Promise.all(things.map(async ({ content }): Promise<[string, string]> => {
    const own = [...new Set(objectsIn(content).map(({ id }) => id))].flatMap((id) => objects.get(id) ?? [])
    const said = own.flatMap(({ table }) => (table ? (clocks.get(placeIn(table)) ?? []).map(({ clock }) => `${placeIn(table)} ${clock}`) : [])).toSorted()
    return [String(content.id), await textDigest(canonicalText([COUNTED, content.key ?? null, content.leading ?? null, content.in ?? null, own.map((one) => one.said).toSorted(), ...(said.length > 0 ? [said] : [])]))]
  })))
}
