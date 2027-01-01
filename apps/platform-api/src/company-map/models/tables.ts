/**
 * Where the tables of a model are (DRF-4): each table of a connected source that has one of their names, as this person may ask it, with what the map has for it. Only what the product has read before
 * is looked at: no source is asked. A source that somebody may not ask is not among them, and nothing says that there is one.
 */
import type { OrgTx } from '@nexgile/db'
import { COMPANY_MODEL_LIMITS as L, type CompanyModelTable, type CompanyModelTables } from '@nexgile/platform-client'
import { isUntouched, type EntryContent } from '@nexgile/agent-ontology/entry'
import { memberAllows } from '../../authz/policy.ts'
import { tablesWithNames } from '../../data-connections/store.ts'
import { askerOf, openSources, type Viewer } from '../access.ts'
import { isGroup, keysIn } from '../needs.ts'
import { ofCowork, ofRuntime, readingWay, type SourceTable } from '../sources/contents.ts'
import type { SourcesEnv } from '../sources/env.ts'
import { pageOfSources, type SourceRow } from '../sources/store.ts'
import { toldTablesWithNames } from '../sources/told.ts'
import { waysFor } from '../sources/ways.ts'
import { asEntry, objectsOfSources, type MapRow } from '../store.ts'

/** Sources that are looked through. Nobody has more. */
const SOURCES = 1_000

const places = ({ schema, name }: Pick<SourceTable, 'schema' | 'name'>): string[] => [`${schema}.${name}`.toLowerCase(), name.toLowerCase()]
/** The tables that an object says it is: the keys of its source, and the name there. Where it is asked comes first, and then where it was found. */
export function placesOf({ source, table, ...content }: EntryContent): Array<{ keys: string[]; place: string }> {
  const found = (Array.isArray(source) ? source : [source]).flatMap((one: unknown) => (isGroup(one) && one.kind === 'database' && typeof one.ref === 'string' && typeof one.place === 'string' ? [{ keys: [one.ref], place: one.place }] : []))
  const asked = typeof table === 'string' ? keysIn(content) : []
  return [...(asked.length > 0 ? [{ keys: asked, place: table as string }] : []), ...found]
}

const lastFoundOf = ({ entry }: MapRow): Record<string, unknown> | null => { try { const found: unknown = entry.lastFound === undefined ? null : JSON.parse(entry.lastFound); return isGroup(found) ? found : null } catch { return null } }

export async function tablesOfModel(env: Pick<SourcesEnv, 'isDataOn' | 'now'>, tx: OrgTx, viewer: Viewer, tables: readonly CompanyModelTable[]): Promise<CompanyModelTables> {
  const asker = askerOf(viewer)
  if (!asker.manages && !memberAllows(viewer.standing, 'data.ask')) return { found: [], isCut: false, sources: 0 }
  const open = await openSources(tx, viewer)
  const sources = await pageOfSources(tx, asker, { limit: SOURCES })
  const ways = await waysFor(env, tx, asker, sources.map(({ id }) => id))
  const names = [...new Set(tables.map(({ name }) => name.toLowerCase()))]
  const reading = sources.flatMap((source) => { const way = readingWay(ways.get(source.id)!, asker); return way ? [{ source, way }] : [] })

  const ofConnections = Map.groupBy(await tablesWithNames(tx, [...new Set(reading.flatMap(({ way }) => (way.kind === 'cowork' && way.connectionId !== null ? [way.connectionId] : [])))], names, L.found + 1), ({ connectionId }) => connectionId)
  const found: Array<{ source: SourceRow; table: SourceTable }> = []
  for (const { source, way } of reading) {
    const own = way.kind === 'runtime' ? (await toldTablesWithNames(tx, way, names, L.found + 1)).map(ofRuntime) : (ofConnections.get(way.connectionId!) ?? []).map((row) => ofCowork(row, asker))
    for (const table of own) found.push({ source, table })
  }
  const shown: typeof found = []
  let columns = 0
  for (const one of found) {
    columns += one.table.columns.length
    if (shown.length === L.found || columns > L.columns) break
    shown.push(one)
  }

  // what the map has for them: by the source, under every key that leads to it, and the name of the table
  const objects = await objectsOfSources(tx, [...new Set(shown.flatMap(({ source }) => [source.key, ...source.otherKeys]))], open)
  const byPlace = new Map<string, MapRow>()
  for (const row of objects) for (const { keys, place } of placesOf(row.entry.content)) for (const key of keys) { const at = `${key}\n${place.toLowerCase()}`; if (!byPlace.has(at)) byPlace.set(at, row) }
  const objectFor = ({ source, table }: (typeof found)[number]): MapRow | undefined => {
    for (const place of places(table)) for (const key of [source.key, ...source.otherKeys]) { const row = byPlace.get(`${key}\n${place}`); if (row) return row }
    return undefined
  }
  return {
    found: shown.map((one) => {
      const { source, table } = one
      const row = objectFor(one)
      return { source: { key: source.key, name: source.name, system: source.system }, table, object: row ? { content: row.entry.content, isUntouched: isUntouched(asEntry(row.entry)), found: lastFoundOf(row) } : null }
    }),
    isCut: shown.length < found.length, sources: sources.length,
  }
}
