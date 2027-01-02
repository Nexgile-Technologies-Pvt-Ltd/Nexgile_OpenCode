/**
 * Gives entries of a project to the company map (CMP-5). What the map does not have yet becomes a draft there, and what it says otherwise becomes a proposal beside it; somebody who may approve
 * in the map decides, and nobody who wrote it in the project does (`company-map/given.ts`). The project stays as it is.
 *
 * An entry brings along what it names and what the map does not have, such as the table of a number. What the map has already stays out unless somebody chose it: another formula for the same
 * number is something to say on purpose.
 */
import { diffContents, withKnown, type EntryContent } from '@nexgile/agent-ontology/entry'
import { databasesIn, pathOfShared } from '@nexgile/agent-spec/library'
import type { OrgTx } from '@nexgile/db'
import {
  COMPANY_SOURCE_LIMITS, STUDIO_COMPANY_MAP_LIMITS as L, type StudioGiveEffect, type StudioGiven, type StudioGivenEntry, type StudioMapGive, type StudioSharedKey,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { askerOf, type Viewer } from '../../company-map/access.ts'
import { lookAtGiven, putGiven, type Looked, type SourceKeys } from '../../company-map/given.ts'
import { asNodes, matchesOf, nameOf, namesIn } from '../../company-map/needs.ts'
import type { Decider, MapEnv } from '../../company-map/service.ts'
import { facesOfKeys, pageOfSources } from '../../company-map/sources/store.ts'
import { ApiError } from '../../http/errors.ts'
import { changesJson } from '../ontology/view.ts'
import { openProject } from '../projects/service.ts'
import type { ProjectRow } from '../projects/store.ts'
import { besideMap, mapNow } from './copies.ts'
import { forProject } from './papers.ts'
import * as db from './store.ts'
import { linksOfNumbers } from './take.ts'

type Asked = Pick<z.output<typeof StudioMapGive>, 'entries' | 'sources'>

/** What is given with these entries: each of them, and everything that it names, however far that goes. In the order in which somebody reads it: the chosen ones first. */
function reachedFrom(entries: readonly db.ProjectEntry[], chosen: readonly StudioSharedKey[]): db.ProjectEntry[] {
  const all = new Map(entries.map((entry) => [nameOf(entry), entry]))
  const nodes = asNodes(entries.map(({ kind, id, content }) => ({ kind, content: { ...content, id, title: '' } })))
  const linksOf = linksOfNumbers(() => entries.map((entry) => ({ ...entry, content: { ...entry.content, id: entry.id, title: entry.title }, digest: '', approvedAt: '', area: null, sources: [], more: true, missing: [] })))
  const matches = entries.flatMap(({ kind, id, title, content }) => (kind === 'match' ? [{ ...content, id, title }] : []))
  const reached = new Map<string, db.ProjectEntry>()
  for (const key of chosen) {
    const entry = all.get(nameOf(key))
    if (!entry) throw new ApiError('not_found', `The project has no ${key.kind} "${key.id}".`, { details: { reason: 'no_such_entry', kind: key.kind, id: key.id } })
    reached.set(nameOf(key), entry)
  }
  for (const { kind, id, title, content } of reached.values()) {
    const names = [...[...namesIn(kind, { ...content, id, title }, nodes), ...(kind === 'thing' ? matchesOf({ ...content, id, title }, matches) : [])].map(nameOf), ...(kind === 'number' && content.thing !== undefined ? linksOf(id) : [])]
    for (const name of names) { const other = all.get(name); if (other && !reached.has(name)) reached.set(name, other) }
  }
  return [...reached.values()]
}

interface Ready {
  entries: db.ProjectEntry[]
  /** Those of them that somebody chose, by their names. */
  chosen: ReadonlySet<string>
  /** Each connection of them, with the source that it is. */
  connections: StudioGiveEffect['connections']
  sources: SourceKeys
}
async function readyTo(tx: OrgTx, viewer: Viewer, project: ProjectRow, asked: Asked, now: number): Promise<Ready> {
  const { copies, own, names } = await besideMap(tx, viewer, project, await mapNow(tx, viewer, now))
  const entries = reachedFrom([...own.values(), ...copies.values()], asked.entries)
  // a person said it, or a copy does, or the connection is called like the source
  const byCopy = new Map(Object.entries(names).map(([key, name]) => [name, key]))
  const used = [...new Set(entries.flatMap(({ kind, content }) => databasesIn(kind, content)))].sort()
  const keys = new Map(used.map((name) => [name, (Object.hasOwn(asked.sources, name) ? asked.sources[name] : undefined) ?? byCopy.get(name) ?? name]))
  const faces = new Map((await facesOfKeys(tx, askerOf(viewer), [...new Set(keys.values())])).map(({ key, name }) => [key, { key, name }]))
  return {
    entries, chosen: new Set(asked.entries.map(nameOf)), connections: used.map((name) => ({ name, source: faces.get(keys.get(name)!) ?? null })),
    // one that nobody knows gets a name that no source can have, so it is never taken for a source that happens to be called like it
    sources: Object.fromEntries([...keys].map(([name, key]) => [name, faces.has(key) ? key : `?${name}`])),
  }
}
const toGive = (entries: readonly db.ProjectEntry[]) => entries.map(({ kind, id, title, content, documents }) => ({ kind, content: { ...content, id, title }, documents }))

/** What is given of them: what somebody chose, and of the rest what the map does not have. */
const isPart = ({ chosen }: Ready, { key, becomes }: Looked): boolean => chosen.has(nameOf(key)) || (becomes !== 'same' && becomes !== 'beside')

/** What would become of them in the map. Nothing changes. */
export async function givenOf(tx: OrgTx, viewer: Viewer, projectId: string, body: Asked, now: number): Promise<StudioGiveEffect> {
  const project = await openProject(tx, projectId)
  const ready = await readyTo(tx, viewer, project, body, now)
  const looked = (await lookAtGiven(tx, viewer, toGive(ready.entries), ready.sources)).filter((one) => isPart(ready, one))
  const sources = await pageOfSources(tx, askerOf(viewer), { limit: COMPANY_SOURCE_LIMITS.sources })
  return {
    projectVersion: project.version, connections: ready.connections, sources: sources.map(({ key, name }) => ({ key, name })),
    entries: looked.map(({ key, becomes, content, there, closed }): StudioGivenEntry => {
      const shown = (text: EntryContent) => forProject(text, closed, null).content
      const changes = becomes === 'beside' ? diffContents(shown(there!.entry.content), shown(withKnown(content, there!.entry.content))) : []
      return {
        ...key, title: content.title, becomes, chosen: ready.chosen.has(nameOf(key)),
        changes: changesJson(changes).slice(0, L.changes), ...(changes.length > L.changes && { moreChanges: changes.length - L.changes }),
      }
    }),
  }
}

/** Gives them. All of them or none: one that cannot come in says why, and the person looks at the list again. */
export async function giveToMap(env: MapEnv, tx: OrgTx, by: Decider, projectId: string, body: z.output<typeof StudioMapGive>): Promise<StudioGiven> {
  const project = await openProject(tx, projectId)
  if (body.base !== project.version) throw new ApiError('conflict', 'Somebody saved a newer version.', { details: { reason: 'newer_version', base: body.base, currentVersion: project.version } })
  const ready = await readyTo(tx, by.viewer, project, body, env.now())
  const files = await db.writersOfFiles(tx, projectId, ready.entries.map(pathOfShared))
  const writers = new Map(ready.entries.map((entry) => [nameOf(entry), files.get(pathOfShared(entry)) ?? []]))
  const looked = await putGiven(env, tx, by, toGive(ready.entries), ready.sources, { project: projectId, writers, note: body.note, isPart: (one) => isPart(ready, one) })
  return { entries: looked.map(({ key, becomes, content }) => ({ ...key, title: content.title, becomes: becomes as StudioGiven['entries'][number]['becomes'] })) }
}
