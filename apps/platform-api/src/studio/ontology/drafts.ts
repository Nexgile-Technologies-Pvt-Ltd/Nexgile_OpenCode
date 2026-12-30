/**
 * Drafts of a program in the map of a project (ONT-6): what `draft-map` found in a database or in the file of a service (ONT-2, ONT-3), or
 * what was read in documents. They wait outside the package until a person decides about them. What a person wrote or approved is never
 * overwritten: another find waits beside it (`mergeDrafts` of `@nexgile/agent-ontology/entry`). Before that a person can ask what the drafts
 * would change (`compareWith`), and take over one after the other (CNX-12).
 */
import type { OrgTx } from '@nexgile/db'
import { compareDrafts, diffContents, mergeDrafts, originOf, type BusinessMap, type EntryContent, type Find, type MapEntry, type RemovedEntry, type Standing } from '@nexgile/agent-ontology/entry'
import { idProblem, type Source } from '@nexgile/agent-spec/schema'
import { STUDIO_MAP_LIMITS as L, type StudioMapCompared, type StudioMapDrafted, type StudioMapSourceEntries } from '@nexgile/platform-client'
import { refuseChange } from '../branches/check.ts'
import { holdProject, openProject, type StudioEnv } from '../projects/service.ts'
import { currentMap, fileOf, holdMap } from './catch-up.ts'
import { checkOwner, mapIsFull, record, type MapActor } from './service.ts'
import { digestOf, entriesOfSource, readEntries, stateOf, writeEntries, type MapRow, type NewRow } from './store.ts'
import { changesJson } from './view.ts'
import { writersAfterFind } from './writers.ts'

export interface Drafts {
  /** The program that found them: `from-sql`. */
  from: string
  finds: readonly Find[]
  /** Documents that are kept here: from the `ref` of a source to the file in Knowledge. The caller has asked whether the person may read them. */
  documents?: Readonly<Record<string, string>>
  /** Who answers for them and when they hold, said once by a person. It fills what a find does not say itself. */
  standing?: Standing
  /** Places in `finds`, when a person takes over only these. */
  only?: readonly number[]
}

/** What came in with a file of the package has no `origin`, but it may name the same place as its source. */
const placeOf = ({ entry }: MapRow): Pick<RemovedEntry, 'origin'> => {
  const origin = entry.origin ?? originOf(entry.kind, entry.content as { source?: Source | Source[] })
  return origin === null ? {} : { origin }
}
const removedOf = (row: MapRow): RemovedEntry => ({
  kind: row.entry.kind, id: row.entry.content.id, title: row.entry.content.title, at: row.removed!.at, by: row.removed!.by,
  ...placeOf(row), ...(row.entry.lastFound !== undefined && { lastFound: row.entry.lastFound }), ...(row.removed!.foundAgain && { foundAgain: row.removed!.foundAgain }),
})

/** The map as `@nexgile/agent-ontology` has it. */
export const mapOf = (rows: readonly MapRow[]): BusinessMap => ({ entries: rows.filter((row) => !row.removed).map(({ entry }) => entry), removed: rows.filter((row) => row.removed).map(removedOf) })

const sourcesOf = ({ source }: EntryContent): Source[] => (Array.isArray(source) ? source : source ? [source] : []).filter((one) => typeof one === 'object' && one !== null)
const refsOf = (entry: MapEntry): string[] => [entry.content, ...(entry.proposals ?? []).map((one) => one.content)].flatMap(sourcesOf).flatMap((source) => (source.kind === 'document' ? [source.ref] : []))

/** The documents that this entry names, with those that it knew before. */
function documentsOf(entry: MapEntry, before: MapRow | undefined, documents: Drafts['documents']): Pick<NewRow, 'documents'> {
  const known = { ...before?.documents }
  for (const ref of refsOf(entry)) if (documents && Object.hasOwn(documents, ref)) known[ref] = documents[ref]!
  return Object.keys(known).length > 0 ? { documents: known } : {}
}

/** Bytes of a find that is taken in: `studio_map_entries.content` holds 4 MB, and the map adds an owner, dates and an id to it. */
const FIND_BYTES = L.entryBytes - 64 * 1024

/** The finds that can be an entry, with a wish for an id only where an entry can have it. Only a person approves, whatever a file says. */
async function readable(finds: readonly Find[]): Promise<{ finds: Find[]; /** For each of them, its place in the list that came in. */ places: number[] }> {
  const kept: Find[] = []
  const places: number[] = []
  for (const [place, find] of finds.entries()) {
    const { id, state: _state, approved: _approved, ...words } = find.content
    const content = { ...(id !== undefined && idProblem(id) === null && { id }), ...words }
    // one that is too large is left out and counted like them, so that the others come in
    if (Buffer.byteLength(JSON.stringify(content)) > FIND_BYTES || !(await digestOf({ kind: find.kind, content: { ...content, id: 'x' } }))) continue
    kept.push({ ...find, content })
    places.push(place)
  }
  return { finds: kept, places }
}

/** What `putDrafts` would do with each of them. Nothing changes. */
export async function compareWith(env: StudioEnv, tx: OrgTx, projectId: string, { from, finds }: Pick<Drafts, 'from' | 'finds'>): Promise<StudioMapCompared> {
  await currentMap(tx, await openProject(tx, projectId))
  const rows = await readEntries(tx, projectId)
  const states = new Map(rows.map((row) => [fileOf(row.entry.kind, row.entry.content.id), stateOf(row)]))
  const taken = await readable(finds)
  const compared = await compareDrafts(mapOf(rows), taken.finds, { kind: 'program', name: from }, new Date(env.now()).toISOString())
  return {
    entries: compared.flatMap((one, index) => {
      if (!one) return []
      const { kind, content } = taken.finds[index]!
      const { becomes, id, before } = one
      // where it was found is no part of what the entry says
      const changes = before && becomes !== 'unchanged' ? diffContents(before.content, one.content).filter(({ path }) => path[0] !== 'source') : []
      return [{ kind, id, at: taken.places[index]!, title: before?.content.title || content.title, becomes, state: becomes === 'added' ? null : states.get(fileOf(kind, id))!, changes: changesJson(changes), brings: one.with.map((other) => taken.places[other]!) }]
    }),
  }
}

/** What came from one service, for a newer file of it. */
export async function entriesOfService(tx: OrgTx, projectId: string, ref: string): Promise<StudioMapSourceEntries> {
  await currentMap(tx, await openProject(tx, projectId))
  return { entries: await entriesOfSource(tx, projectId, { kind: 'service', ref }) }
}

export async function putDrafts(env: StudioEnv, tx: OrgTx, actor: MapActor, projectId: string, { from, finds, documents, standing, only }: Drafts): Promise<StudioMapDrafted> {
  const project = await holdProject(tx, projectId)
  await holdMap(tx, project)
  // what is found for an entry whose file alone is locked waits beside it, as for any other entry
  await refuseChange(env, tx, actor, projectId, 'project')
  if (standing?.owner !== undefined) await checkOwner(tx, projectId, standing.owner)
  const rows = await readEntries(tx, projectId)
  const at = new Date(env.now())
  const taken = await readable(finds)
  const chosen = only && new Set(only)
  const { map, report } = await mergeDrafts(mapOf(rows), taken.finds, { kind: 'program', name: from }, at.toISOString(), standing, chosen && new Set(taken.places.flatMap((place, index) => (chosen.has(place) ? [index] : []))))
  // finds for entries that are there already need no room: a map that is full is checked and kept up to date as before
  if (report.added.length > 0 && map.entries.length > L.entries) throw mapIsFull()

  const known = new Map(rows.map((row) => [fileOf(row.entry.kind, row.entry.content.id), row]))
  const written: NewRow[] = []
  for (const entry of map.entries) {
    const row = known.get(fileOf(entry.kind, entry.content.id))
    const read = documentsOf(entry, row, documents)
    // the same find again changes nothing, so nobody who has this entry open is told that it changed
    if (row && (row.entry === entry || JSON.stringify(row.entry) === JSON.stringify(entry)) && Bun.deepEquals(read.documents, row.documents)) continue
    const { removed: _removed, ...rest } = row ?? { inPackage: false }
    const isNews = (await digestOf(entry)) !== row?.digest
    written.push({ ...rest, ...read, entry, ...(await writersAfterFind(tx, projectId, row, entry, isNews, actor.userId)), ...(isNews && { restart: true as const }) })
  }
  for (const gone of map.removed) {
    const row = known.get(fileOf(gone.kind, gone.id))!
    if (gone.foundAgain === row.removed?.foundAgain && gone.lastFound === row.entry.lastFound) continue
    written.push({ ...row, entry: { ...row.entry, ...(gone.lastFound !== undefined && { lastFound: gone.lastFound }) }, removed: { ...row.removed!, ...(gone.foundAgain && { foundAgain: gone.foundAgain }) } })
  }
  await writeEntries(tx, projectId, written, at)

  const { added, updated, proposed, unchanged, stayRemoved, withoutSource } = report
  const counts = { added: added.length, updated: updated.length, proposed: proposed.length, unchanged: unchanged.length, stayRemoved: stayRemoved.length }
  await record(env, tx, actor, 'studio.map.drafts_put', projectId, { from, ...counts })
  return { ...counts, withoutSource, notReadable: finds.length - taken.finds.length, sameNames: report.sameNames.slice(0, 50).map(({ ids, ...same }) => ({ ...same, ids: ids.slice(0, 20) })) }
}
