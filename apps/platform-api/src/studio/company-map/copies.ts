/**
 * What a project has of the company map (CMP-5, docs/agents/from-company-map.md): which of its entries are copies, how each stands beside what counts in the map today, and what the map has
 * about the sources that the project reaches.
 *
 * Everything about the map goes through its one door (`company-map/counting.ts`), by what this person may see of it. Of a copy whose text is not for them the page knows what the files of the
 * project say, and nothing else: not whether there is a newer one, and not whether it still counts.
 */
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { copyForProject, isSameHere, namesInCopies, type SharedEntry, type SourceNames } from '@nexgile/agent-spec/library'
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_COMPANY_MAP_LIMITS as L, STUDIO_SHARED_KINDS, type CompanyMapVersionMark, type StudioMapCopy, type StudioMapEntriesPage, type StudioMapEntriesQuery, type StudioMapEntryToTake, type StudioMapOffer,
  type StudioMapProject, type StudioMapProjects, type StudioProjectCompanyMap, type StudioSharedKey, type StudioSharedKind,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { allowsInProject, studioProjectGrant } from '../../authz/studio-project.ts'
import { askerOf, mayWrite, type Viewer } from '../../company-map/access.ts'
import { copiedTexts, countingForCopies, type CopiedEntry, type CopiedText } from '../../company-map/counting.ts'
import { nameOf } from '../../company-map/needs.ts'
import { facesOfKeys } from '../../company-map/sources/store.ts'
import { ApiError } from '../../http/errors.ts'
import { currentMap } from '../ontology/catch-up.ts'
import { openProject } from '../projects/service.ts'
import { readFiles, type ProjectRow } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { forProject, leftOut } from './papers.ts'
import * as db from './store.ts'

/** An entry of the map for a project. */
export type MapEntryNow = Omit<CopiedEntry, 'kind'> & { kind: StudioSharedKind }
/** What counts in the map for this person, by the names of the entries. */
export interface MapNow {
  version: CompanyMapVersionMark | null
  entries: ReadonlyMap<string, MapEntryNow>
  /** The documents that they may not open. */
  closed: ReadonlySet<string>
}
export async function mapNow(tx: OrgTx, viewer: Viewer, now: number): Promise<MapNow> {
  const { version, entries, closed } = await countingForCopies(tx, viewer, { now, kinds: STUDIO_SHARED_KINDS })
  return { version, closed, entries: new Map(entries.map((entry) => [nameOf(entry), entry as MapEntryNow])) }
}

export interface Copy extends db.ProjectEntry {
  /** Since when its text counted in the map. */
  at: string
  text: CopiedText
  /** What the map said then, as far as the project was given it. Null: it is not for this person. */
  old: EntryContent | null
  state: StudioMapCopy['state']
  changed: boolean
}
/** A project beside the map. */
export interface Beside {
  map: MapNow
  copies: ReadonlyMap<string, Copy>
  /** What the project wrote itself, and copies of another map. */
  own: ReadonlyMap<string, db.ProjectEntry>
  /** What it calls the sources of the map, as its copies say it. */
  names: SourceNames
}

/** The moment in a file, or null: nobody but a person in an editor writes another one. */
function momentIn(value: unknown): string | null {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN
  return Number.isNaN(at) ? null : new Date(at).toISOString()
}

/** How a copy stands beside what counts today. `names`: what the project calls the sources. */
function stateOf(entry: db.ProjectEntry, at: string, text: CopiedText, { entries, closed }: MapNow, names: SourceNames): Pick<Copy, 'old' | 'state' | 'changed'> {
  if (text.whole === null) return { old: null, state: 'closed', changed: false }
  const old = forProject(text.whole, leftOut(entry.content, text.whole), null).content
  const start = copyForProject(entry.kind, old as SharedEntry, at, entry.content, names)
  const changed = !text.more && !isSameHere(entry.content, start)
  const newest = entries.get(nameOf(entry))
  if (!newest) return { old, state: 'gone', changed }
  if (text.more || newest.more) return { old, state: 'part', changed }
  if (newest.digest === text.digest) return { old, state: 'same', changed }
  const { content, isLess } = forProject(newest.whole, closed, old)
  return { old, state: isLess ? 'part' : isSameHere(copyForProject(entry.kind, content as SharedEntry, newest.since, entry.content, names), start) ? 'same' : 'newer', changed }
}

/** The project as its files are now. Its map is brought to them first. */
export async function besideMap(tx: OrgTx, viewer: Viewer, project: ProjectRow, map: MapNow): Promise<Beside> {
  await currentMap(tx, project)
  const here = await db.entriesOf(tx, project.id)
  const moments = new Map(here.flatMap((entry) => { const at = momentIn(entry.content.company_map); return at === null ? [] : [[nameOf(entry), at] as const] }))
  const texts = await copiedTexts(tx, viewer, here.flatMap(({ kind, id }) => { const at = moments.get(nameOf({ kind, id })); return at === undefined ? [] : [{ kind, id, at }] }))
  const names = namesInCopies(here.flatMap(({ kind, id, content }) => { const old = texts.get(nameOf({ kind, id }))?.whole; return old ? [{ kind, here: content, old: old as SharedEntry }] : [] }))
  const copies = new Map<string, Copy>()
  const own = new Map<string, db.ProjectEntry>()
  for (const entry of here) {
    const name = nameOf(entry)
    const [at, text] = [moments.get(name), texts.get(name)]
    if (at === undefined || !text) own.set(name, entry)
    else copies.set(name, { ...entry, at, text, ...stateOf(entry, at, text, map, names) })
  }
  return { map, copies, own, names }
}

/** The last version of the map in which all of these texts counted, as far as somebody may compare them: the one that counts now, or the first after which one of them was another text. */
function copyOf(copies: Iterable<Copy>, map: MapNow): CompanyMapVersionMark | null {
  const open = [...copies].filter(({ old }) => old !== null)
  if (open.length === 0) return null
  const over = open.flatMap(({ text, state }) => (state === 'newer' || state === 'gone' ? (text.last ?? []) : []))
  return over.length === 0 ? map.version : over.reduce((first, one) => (one.at < first.at ? one : first))
}
const copyJson = ({ kind, id, title, state, changed, text }: Copy, map: MapNow): StudioMapCopy => ({ kind, id, title, state, changed, version: state === 'closed' ? null : state === 'same' ? map.version : (text.last ?? map.version) })

// ── the sources that the project reaches ─────────────────────────────────────

const CONNECTIONS = 'connections.yaml'
/** The connections of a project whose tables can be asked, by their names. */
export async function askedConnections(tx: OrgTx, project: Pick<ProjectRow, 'id' | 'version'>): Promise<Map<string, string>> {
  const files = await readFiles(tx, project.id, project.version, [CONNECTIONS])
  const [said] = await packageReading().values(files)
  const connections = (said as { connections?: unknown } | null | undefined)?.connections
  return new Map(typeof connections === 'object' && connections !== null ? Object.entries(connections).flatMap(([name, one]) => (typeof one?.kind === 'string' ? [[name, one.kind] as const] : [])) : [])
}
/** So are the tables of a database asked that the map knows. */
export const ASKED_KIND = 'sql'

/** What the map has about the sources that the project reaches and the project does not have. */
async function offersFor(tx: OrgTx, viewer: Viewer, project: ProjectRow, { map, copies, own, names }: Beside): Promise<StudioMapOffer[]> {
  const connections = await askedConnections(tx, project)
  const calls = new Map(Object.entries(names).map(([key, name]) => [name, key]))
  const keyOf = new Map([...connections].flatMap(([name, kind]) => (kind === ASKED_KIND ? [[calls.get(name) ?? name, name] as const] : [])))
  const faces = await facesOfKeys(tx, askerOf(viewer), [...keyOf.keys()])
  const reached = new Set(faces.map(({ key }) => key))
  const counts = new Map<string, number>()
  for (const [name, { sources, missing }] of map.entries) {
    if (missing.length > 0 || copies.has(name) || own.has(name) || sources.length === 0 || !sources.every((key) => reached.has(key))) continue
    for (const key of sources) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return faces.flatMap(({ key, source, name }) => (counts.has(key) ? [{ key: source, name, connection: keyOf.get(key)!, entries: counts.get(key)! }] : []))
}

// ── the pages ────────────────────────────────────────────────────────────────

const mayIn = async (tx: OrgTx, viewer: Viewer & { userId: string }, projectId: string): Promise<{ take: boolean; give: boolean }> => ({
  take: allowsInProject({ ...viewer.standing, studioProject: await studioProjectGrant(tx, projectId, viewer.userId, viewer.standing) }, 'studio.package.edit'), give: mayWrite(viewer),
})
const ownJson = ({ kind, id, title }: db.ProjectEntry, map: MapNow) => ({ kind, id, title, inMap: map.entries.has(nameOf({ kind, id })) })

export async function mapOfProject(tx: OrgTx, viewer: Viewer & { userId: string }, projectId: string, now: number): Promise<StudioProjectCompanyMap> {
  const project = await openProject(tx, projectId)
  const map = await mapNow(tx, viewer, now)
  const beside = await besideMap(tx, viewer, project, map)
  return {
    version: project.version, map: map.version, copyOf: copyOf(beside.copies.values(), map), copies: [...beside.copies.values()].map((copy) => copyJson(copy, map)), own: [...beside.own.values()].map((one) => ownJson(one, map)),
    offers: await offersFor(tx, viewer, project, beside), may: await mayIn(tx, viewer, projectId),
  }
}

const small = (text: string): string => text.toLocaleLowerCase('en').normalize('NFKC')
const wordsOf = ({ id, title, content }: MapEntryNow): string => lookedFor([title, id, content.description, ...[content.also].flat()].filter((one) => typeof one === 'string').join(' '))
/** The keys of the sources, with the names that they have for this person. */
export async function sourceNames(tx: OrgTx, viewer: Viewer, keys: Iterable<string>): Promise<Map<string, { key: string; name: string }>> {
  return new Map((await facesOfKeys(tx, askerOf(viewer), [...new Set(keys)])).map(({ key, name }) => [key, { key, name }]))
}

/** What the map has for a project, a page of it. */
export async function entriesForProject(tx: OrgTx, viewer: Viewer, projectId: string, query: z.output<typeof StudioMapEntriesQuery>, now: number): Promise<StudioMapEntriesPage> {
  const project = await openProject(tx, projectId)
  const map = await mapNow(tx, viewer, now)
  const beside = await besideMap(tx, viewer, project, map)
  const words = lookedFor(query.search).split(/\s+/).filter(Boolean)
  // somebody can know a source by another key of it
  const faces = query.source === undefined ? null : await facesOfKeys(tx, askerOf(viewer), [...new Set([...map.entries.values()].flatMap(({ sources }) => sources))])
  const keys = faces && new Set(faces.filter(({ key, source }) => key === query.source || source === query.source).map(({ key }) => key))
  const placeOf = ({ kind, id, title }: MapEntryNow): string => `${small(title)}\u0000${nameOf({ kind, id })}`
  const found = [...map.entries.values()]
    .filter((entry) => entry.missing.length === 0 && (query.kind === undefined || entry.kind === query.kind) && (keys === null || entry.sources.some((key) => keys.has(key))))
    .filter((entry) => { const all = wordsOf(entry); return words.every((word) => all.includes(word)) })
    .map((entry) => ({ entry, place: placeOf(entry) }))
    .sort((one, other) => (one.place < other.place ? -1 : 1))
  const after = query.after === undefined ? null : map.entries.get(query.after)
  if (after === undefined) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.after', message: 'The list has changed. Begin again at its first page.' }] })
  const rest = after === null ? found : found.filter(({ place }) => place > placeOf(after))
  const page = rest.slice(0, L.page).map(({ entry }) => entry)
  const names = await sourceNames(tx, viewer, page.flatMap(({ sources }) => sources))
  return {
    map: map.version, total: found.length, next: rest.length > page.length ? nameOf(page.at(-1)!) : null,
    entries: page.map(({ kind, id, title, content, sources }): StudioMapEntryToTake => {
      const name = nameOf({ kind, id })
      return { kind, id, title, about: typeof content.description === 'string' ? content.description : '', sources: sources.flatMap((key) => names.get(key) ?? []), here: beside.copies.has(name) ? 'copy' : beside.own.has(name) ? 'own' : 'no' }
    }),
  }
}

/** The projects with copies that this person may open, for the page "Versions" of the map. */
export async function projectsOfMap(tx: OrgTx, viewer: Viewer & { userId: string }, now: number): Promise<StudioMapProjects> {
  const { projects, more } = await db.projectsWithCopies(tx, L.projects)
  const map = await mapNow(tx, viewer, now)
  const shown: StudioMapProject[] = []
  for (const { id, title } of projects) {
    const project = await openProject(tx, id)
    const { copies, own } = await besideMap(tx, viewer, project, map)
    const newer = Map.groupBy([...copies.values()].filter(({ state }) => state === 'newer'), ({ kind }) => kind)
    const mine = [...own.values()].map((one) => ownJson(one, map)).sort((one, other) => Number(other.inMap) - Number(one.inMap))
    shown.push({
      project: { id, title }, version: project.version, copyOf: copyOf(copies.values(), map), copies: copies.size, newer: Object.fromEntries(STUDIO_SHARED_KINDS.map((kind) => [kind, newer.get(kind)?.length ?? 0])) as StudioMapProject['newer'],
      own: mine.slice(0, 3), ownCount: mine.length, may: await mayIn(tx, viewer, id),
    })
  }
  return { map: map.version, projects: shown, more }
}

export type { StudioSharedKey }
