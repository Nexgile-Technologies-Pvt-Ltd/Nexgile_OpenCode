/**
 * Every agent of an organisation (#1770, docs/agents/agents-list.md). The files stay where they are: nothing about agents is stored apart, so
 * the list cannot say something else than the projects do. What one file says never changes, so this process remembers it by the digest of the
 * file. Only a file that nobody has read yet is read, and one answer does not read longer than `readingMs`.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_AGENT_DOES, STUDIO_AGENT_STAGES, STUDIO_AGENTS_LIMITS as L, type StudioAgentItem, type StudioAgentList, type StudioAgentPlace, type StudioAgentQuery } from '@nexgile/platform-client'
import { packageReading } from '../reading/index.ts'
import { listRuntimes, type RuntimeRow } from '../runtimes/store.ts'
import type { AgentSays } from './says.ts'
import { Remembered } from './remembered.ts'
import * as db from './store.ts'

/** More than one answer looks at, so that an organisation with that many does not read its own files again and again. */
const REMEMBERED = 4 * L.looked
/** By the SHA-256 of the file: whoever has a file with it has its words. */
const known = new Remembered<AgentSays | null>(REMEMBERED)
/** For tests: as in a process that has just begun. */
export const forgetAgents = (): void => known.clear()

/** So many files with together at most `LOT_BYTES`: a lot is read on one thread in a small part of a second. */
const LOT_BYTES = 256 * 1024
/** Lots that are read side by side. The service has two threads for it. */
const SIDE_BY_SIDE = 2

function* lotsOf(files: Iterable<db.OneFile>): Generator<db.OneFile[]> {
  let lot: db.OneFile[] = []
  let bytes = 0
  for (const file of files) {
    if (lot.length > 0 && bytes + file.sizeBytes > LOT_BYTES) {
      yield lot
      lot = []
      bytes = 0
    }
    lot.push(file)
    bytes += file.sizeBytes
  }
  if (lot.length > 0) yield lot
}

/**
 * Reads these files, a lot after the other, and tells what each of them says: null for one that nobody can read, `isKnown: false` for one that took
 * too long this time. After `until` it ends with the lots that it has begun, so that a person sees something soon.
 */
export async function readInLots<T>(
  tx: OrgTx, files: Iterable<db.OneFile>, until: number, read: (texts: Array<{ path: string; content: string }>) => Promise<Array<T | null | undefined>>, tell: (sha256: string, says: T | null, isKnown: boolean) => void,
): Promise<void> {
  const lots = [...lotsOf(files)]
  while (lots.length > 0) {
    const now = lots.splice(0, SIDE_BY_SIDE)
    const contents = await db.contentsOf(tx, now.flat())
    const bySha = new Map(contents.map((one) => [one.sha256, one]))
    await Promise.all(now.map(async (lot) => {
      const texts = lot.flatMap(({ sha256 }) => bySha.get(sha256) ?? [])
      const says = await read(texts)
      texts.forEach(({ sha256 }, index) => tell(sha256, says[index] ?? null, says[index] !== undefined))
    }))
    if (performance.now() > until) break
  }
}

/** When an answer that begins to read now has read enough. */
export const readingUntil = (): number => performance.now() + L.readingMs

/** What each file of an agent says, by its SHA-256: null for one that nobody can read. Those that are missing are read for the next answer. */
export async function readAll(tx: OrgTx, files: readonly db.OneFile[], until = readingUntil()): Promise<Map<string, AgentSays | null>> {
  const said = new Map<string, AgentSays | null>()
  const unread = new Map<string, db.OneFile>()
  for (const file of files) {
    if (said.has(file.sha256) || unread.has(file.sha256)) continue
    const says = known.get(file.sha256)
    if (says !== undefined) said.set(file.sha256, says)
    else unread.set(file.sha256, file)
  }
  await readInLots<AgentSays>(tx, unread.values(), until, (texts) => packageReading().agents(texts), (sha256, says, isKnown) => {
    said.set(sha256, says)
    // one that took too long this time can be read the next time
    if (isKnown) known.set(sha256, says)
  })
  return said
}

/** The marks that people and keyboards write for an apostrophe, as in apps/web/src/shell/find-words.ts. */
const APOSTROPHES = /['’‘ʼʹʻ`´′]/g
export const folded = (text: string): string => text.replace(APOSTROPHES, '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

export const idOf = (path: string): string => path.slice('agents/'.length, -'.yaml'.length)
export const ORDER = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** A place where a release is active, with the name of its package: by that name a Runtime tells how it does there. */
export interface ActivePlace extends StudioAgentPlace {
  package: string
}
export const placeOf = ({ package: _, ...place }: ActivePlace): StudioAgentPlace => place

/** The places where a release is active, by the digest of its files. A Runtime whose key was taken back is not heard any more. */
export async function activePlaces(tx: OrgTx, runtimes?: readonly RuntimeRow[]): Promise<Map<string, ActivePlace[]>> {
  const places = new Map<string, ActivePlace[]>()
  for (const { id, name, said, takenBackAt } of runtimes ?? (await listRuntimes(tx))) {
    if (takenBackAt || !('areas' in said)) continue
    for (const { id: area, isTest, active } of said.areas) {
      for (const { digest, version, package: named } of active) places.set(digest, [...(places.get(digest) ?? []), { runtime: { id, name }, area, isTest, version, package: named }])
    }
  }
  return places
}

interface Found {
  file: db.AgentFile
  project: db.ProjectOfAgents
  inNewest: boolean
  /** The version of its project in which it was found. */
  version: number
}

export interface AgentFound {
  item: StudioAgentItem
  /** Its name and its id, and everything that a search looks at, `folded`. */
  title: string
  all: string
  /** Every place, also those that `item.places` has no room for. Real work comes first. */
  at: ActivePlace[]
  /** Where its file stands, with everything beside it. */
  from: { projectId: string; mainId: string; version: number }
  /** The versions that are active where it does real work, or else in tests, or else the last release; and that one, when one of these is older (BLD-3). */
  versions: string[]
  newer: string | null
  hasQuestion: boolean
  knows: AgentSays['knows']
}

/** Every agent that stands in the newest version of a project, or in a release that is active somewhere. `waiting`: files that were not read yet. */
export async function findAgents(tx: OrgTx, runtimes?: readonly RuntimeRow[]): Promise<{ agents: AgentFound[]; waiting: number; isCut: boolean }> {
  const projects = new Map((await db.listOfProjects(tx)).map((project) => [project.id, project]))
  const newest = await db.newestAgents(tx, L.looked + 1)
  const places = await activePlaces(tx, runtimes)
  const releases = await db.releasesOf(tx, [...places.keys()])
  const versions = [...new Map(releases.map(({ projectId, mainId, projectVersion: version }) => [`${projectId} ${version}`, { projectId, mainId, version }])).values()]
  const released = await db.agentsIn(tx, versions)

  const keyOf = (projectId: string, path: string): string => `${projectId} ${path}`
  const found = new Map<string, Found>()
  const put = (file: db.AgentFile, inNewest: boolean, version?: number): void => {
    // somebody can make a project between two looks into the database: it stands in the next answer
    const project = projects.get(file.mainId)
    if (project) found.set(keyOf(file.mainId, file.path), { file, project, inNewest, version: version ?? project.version })
  }
  for (const file of newest.slice(0, L.looked)) put(file, true)
  /** The versions with a release in which an agent stands. */
  const standsIn = new Set(released.map(({ projectId, mainId, version, path }) => `${keyOf(mainId, path)} ${projectId} ${version}`))
  const activeVersions = new Set(releases.filter(({ digest }) => places.has(digest)).map(({ projectId, projectVersion }) => `${projectId} ${projectVersion}`))
  for (const file of released.toSorted((a, b) => b.version - a.version)) {
    const key = keyOf(file.mainId, file.path)
    // somebody took it out of the project, and it works all the same
    if (!found.has(key) && found.size < L.looked && activeVersions.has(`${file.projectId} ${file.version}`)) put(file, false, file.version)
  }
  const releasesBy = Map.groupBy(releases, ({ mainId }) => mainId)
  const said = await readAll(tx, [...found.values()].map(({ file }) => file))

  const agents = [...found.entries()].flatMap(([key, { file, project, inNewest, version }]): AgentFound[] => {
    if (!said.has(file.sha256)) return []
    const says = said.get(file.sha256)!
    const having = (releasesBy.get(project.id) ?? []).filter(({ projectId, projectVersion }) => standsIn.has(`${key} ${projectId} ${projectVersion}`))
    const last = having.find(({ isLast }) => isLast)
    const at = [...new Map(having.flatMap(({ digest }) => places.get(digest) ?? []).map((place) => [`${place.runtime.id} ${place.area}`, place])).values()].sort((a, b) => Number(a.isTest) - Number(b.isTest))
    const id = idOf(file.path)
    const item: StudioAgentItem = {
      project: { id: project.id, title: project.title, version: project.version, updatedAt: project.updatedAt.toISOString() },
      id, title: says?.title ?? null, description: says?.description ?? '', isBroken: says === null, inNewest,
      model: says?.model ?? null, does: says?.does ?? 'answers', tools: says?.tools ?? [], helpers: says?.helpers ?? [],
      stage: at.some(({ isTest }) => !isTest) ? 'works' : at.length > 0 ? 'tried' : last ? 'released' : 'draft',
      release: last ? { version: last.version, at: last.publishedAt.toISOString() } : null, places: at.slice(0, L.places).map(placeOf),
    }
    const title = folded(`${item.title ?? ''} ${id}`)
    const isMeant = item.stage === 'works' ? ({ isTest }: ActivePlace) => !isTest : () => true
    const atWork = having.filter(({ digest }) => places.get(digest)?.some(isMeant))
    const isOlder = last !== undefined && atWork.some(({ publishedAt, digest }) => digest !== last.digest && publishedAt < last.publishedAt)
    return [{
      item, title, at, from: { projectId: file.projectId, mainId: file.mainId, version },
      versions: [...new Set(atWork.length > 0 ? atWork.map((release) => release.version) : last ? [last.version] : [])].sort(ORDER.compare).slice(0, L.places), newer: isOlder ? last.version : null,
      hasQuestion: says?.hasQuestion ?? false, knows: says?.knows ?? [], all: folded([title, item.description, project.title, project.description, ...item.tools.map(({ id }) => `${id} ${id.replaceAll('-', ' ')}`)].join('\n')),
    }]
  })
  return { agents, waiting: found.size - agents.length, isCut: newest.length > L.looked }
}

/** Whether a text, `folded`, has all of these words, in any order. */
export const holdsWords = (search: string): ((text: string) => boolean) => {
  const words = folded(search).split(/\s+/).filter(Boolean)
  return (text) => words.every((word) => text.includes(word))
}

export async function listAgents(tx: OrgTx, { search, does, stage, after }: StudioAgentQuery): Promise<StudioAgentList> {
  const { agents: items, waiting, isCut } = await findAgents(tx)
  const holds = holdsWords(search)
  const matching = items.filter(({ all }) => holds(all))
  const isDoing = ({ item }: (typeof items)[number]): boolean => !does || item.does === does
  const isAt = ({ item }: (typeof items)[number]): boolean => !stage || item.stage === stage
  const wanted = matching.filter((one) => isDoing(one) && isAt(one)).map((one) => ({ ...one, rank: holds(one.title) ? 0 : 1 }))
  // what has the words in its name comes first; the rest as in a book
  wanted.sort((a, b) => a.rank - b.rank || ORDER.compare(a.item.title ?? a.item.id, b.item.title ?? b.item.id) || ORDER.compare(a.item.project.title, b.item.project.title) || (a.item.project.id < b.item.project.id ? -1 : 1))
  const count = <K extends string>(keys: readonly K[], of: typeof items, say: (item: StudioAgentItem) => K) => Object.fromEntries(keys.map((key) => [key, of.filter(({ item }) => say(item) === key).length])) as Record<K, number>
  return {
    agents: wanted.slice(after, after + L.page).map(({ item }) => item),
    next: after + L.page < wanted.length ? after + L.page : null,
    total: wanted.length, all: items.length, projects: new Set(items.map(({ item }) => item.project.id)).size,
    counts: { does: count(STUDIO_AGENT_DOES, matching.filter(isAt), (item) => item.does), stage: count(STUDIO_AGENT_STAGES, matching.filter(isDoing), (item) => item.stage) },
    waiting, isCut,
  }
}
