/**
 * Every agent of an organisation with what is noted about it and how it does (LIB-1, docs/agents/agents-list.md). The agents are those of
 * `../agents/service.ts`, so nobody sees one here, and no number counts one, whose project they may not see. The agents of other platforms stand
 * beside them.
 *
 * A Runtime tells how an agent does by the name of its package, because it knows no projects. The line belongs to the project whose release is
 * active there now, and else to the one from which the package was released last.
 */
import type { OrgTx } from '@nexgile/db'
import {
  ownerKey, registryKeyOf, STATES_AT_WORK, STUDIO_AGENT_DOES, STUDIO_AGENT_STATES, STUDIO_REGISTRY_KINDS, STUDIO_REGISTRY_LIMITS as L, type StudioAgentSign, type StudioAgentState, type StudioAgentUse,
  type StudioOwner, type StudioRegistryFilters, type StudioRegistryItem, type StudioRegistryList, type StudioRegistryOutside, type StudioRegistryOwn, type StudioRegistryQuery,
} from '@nexgile/platform-client'
import { findAgents, folded, holdsWords, ORDER, type ActivePlace, type AgentFound } from '../agents/service.ts'
import { listRuntimes, stateOf, type RuntimeRow } from '../runtimes/store.ts'
import * as db from './store.ts'

const DAY_MS = 86_400_000
export const daysAgo = (now: number, days: number): string => new Date(now - days * DAY_MS).toISOString().slice(0, 10)

/** One agent in one area of a Runtime. */
export const placeKey = ({ runtimeId, area, package: named, agent }: Pick<db.WorkRow, 'runtimeId' | 'area' | 'package' | 'agent'>): string => `${runtimeId} ${area} ${named} ${agent}`
const placeOfAgent = ({ runtime, area, package: named }: ActivePlace, agent: string): string => placeKey({ runtimeId: runtime.id, area, package: named, agent })

export const signJson = (row: { askedAt: Date | null; answers: boolean | null; tookMs: number | null; since: Date | null; problem: string | null }): StudioAgentSign | null =>
  row.askedAt && row.since && row.answers !== null
    ? { answers: row.answers, askedAt: row.askedAt.toISOString(), since: row.since.toISOString(), tookMs: row.tookMs ?? 0, problem: row.problem }
    : null

const NOTHING: StudioAgentUse = { runs: 0, failed: 0, costUsd: '0' }
/** Money is counted in millionths, as the database keeps it. */
export const micro = (usd: string): bigint => {
  const [whole, part = ''] = usd.split('.')
  return BigInt(whole!) * 1_000_000n + BigInt(part.padEnd(6, '0').slice(0, 6))
}
export const usd = (micros: bigint): string => {
  const part = (micros % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '')
  return `${micros / 1_000_000n}${part && `.${part}`}`
}
export const sumOf = (uses: ReadonlyArray<Pick<StudioAgentUse, 'runs' | 'failed' | 'costUsd'>>): StudioAgentUse =>
  uses.length === 0 ? NOTHING : { runs: uses.reduce((n, { runs }) => n + runs, 0), failed: uses.reduce((n, { failed }) => n + failed, 0), costUsd: usd(uses.reduce((n, { costUsd }) => n + micro(costUsd), 0n)) }

/** What the Runtimes told, by place, with the project to which each line belongs. */
export interface Told {
  runtimes: Map<string, RuntimeRow>
  works: Map<string, db.WorkRow>
  heard: Map<string, db.HeardRow>
  /** The places of areas with real work of the agent `<projectId> <id>`, also those where it no longer is. */
  placesOf: Map<string, string[]>
}

export function toldOf(agents: readonly AgentFound[], packages: ReadonlyArray<{ package: string; projectId: string }>, rows: { runtimes: readonly RuntimeRow[]; works: readonly db.WorkRow[]; heard: readonly db.HeardRow[] }): Told {
  const projectOf = new Map(packages.map((one) => [one.package, one.projectId]))
  const tests = new Set(rows.runtimes.flatMap(({ id, said }) => ('areas' in said ? said.areas.filter(({ isTest }) => isTest).map((area) => `${id} ${area.id}`) : [])))
  const activeFor = new Map(agents.flatMap(({ item, at }) => at.map((place): [string, string] => [placeOfAgent(place, item.id), `${item.project.id} ${item.id}`])))
  const placesOf = new Map<string, string[]>()
  const [works, heard] = [new Map(rows.works.map((row) => [placeKey(row), row])), new Map(rows.heard.map((row) => [placeKey(row), row]))]
  for (const [place, row] of [...works, ...heard]) {
    if (tests.has(`${row.runtimeId} ${row.area}`)) continue
    const project = projectOf.get(row.package)
    const agent = activeFor.get(place) ?? (project && `${project} ${row.agent}`)
    if (!agent) continue
    const places = placesOf.get(agent)
    if (!places) placesOf.set(agent, [place])
    else if (!places.includes(place)) places.push(place)
  }
  return { runtimes: new Map(rows.runtimes.map((row) => [row.id, row])), works, heard, placesOf }
}

/** How an agent is where it does real work: the worst that is known of one of its places, with the word of that place. */
function atWork(places: readonly ActivePlace[], agent: string, told: Told, now: number): Pick<StudioRegistryOwn, 'state' | 'sign' | 'heardAt'> {
  const all = places.map((place) => {
    const runtime = told.runtimes.get(place.runtime.id)!
    const row = told.heard.get(placeOfAgent(place, agent))
    const sign = row ? signJson(row) : null
    const state: StudioAgentState = stateOf(runtime, now) === 'silent' ? 'not_heard' : !sign ? 'works' : sign.answers ? 'answers' : 'no_answer'
    return { state, sign, heardAt: state === 'not_heard' ? ((runtime.lastSeenAt ?? runtime.pairedAt)?.toISOString() ?? null) : null }
  })
  return STATES_AT_WORK.map((state) => all.find((one) => one.state === state)).find((one) => one !== undefined)!
}

export const ownerOf = ({ ownerId, ownerName, ownerRole }: Pick<db.Noted, 'ownerId' | 'ownerName' | 'ownerRole'>): StudioOwner | null =>
  ownerId ? { kind: 'person', id: ownerId, name: ownerName?.slice(0, 200) ?? null } : ownerRole ? { kind: 'role', name: ownerRole } : null

type FolderNames = ReadonlyMap<string, string>
const notedJson = (row: db.Noted | undefined, folders: FolderNames) => ({
  owner: row ? ownerOf(row) : null, folder: row?.folderId ? { id: row.folderId, name: folders.get(row.folderId) ?? '' } : null, tags: row?.tags ?? [], revision: row?.revision ?? 0,
})

const HOW = { tried: 'tried', released: 'released', draft: 'draft' } as const

export function ownItem({ item, at }: AgentFound, note: db.Noted | undefined, folders: FolderNames, told: Told, looked: ReadonlySet<string>, now: number): StudioRegistryOwn {
  const places = told.placesOf.get(`${item.project.id} ${item.id}`) ?? []
  const works = places.flatMap((place) => told.works.get(place) ?? [])
  const heard = places.flatMap((place) => told.heard.get(place) ?? [])
  const lastUsedAt = heard.reduce<Date | null>((last, one) => (one.lastUsedAt && (!last || one.lastUsedAt > last) ? one.lastUsedAt : last), null)
  const knownSince = heard.reduce<Date | null>((first, one) => (!first || one.knownSince < first ? one.knownSince : first), null)
  const isUnused = item.stage === 'works' && knownSince !== null && (lastUsedAt ?? knownSince).getTime() < now - L.unusedDays * DAY_MS
  return {
    kind: 'own', agent: item, ...notedJson(note, folders),
    ...(item.stage === 'works' ? atWork(at.filter(({ isTest }) => !isTest), item.id, told, now) : { state: HOW[item.stage], sign: null, heardAt: null }),
    use: places.length > 0 ? sumOf(works) : null, lastUsedAt: lastUsedAt?.toISOString() ?? null, isUnused, onlyLooks: looked.has(item.project.id),
  }
}

export function outsideItem(row: db.OutsideRow, folders: FolderNames): StudioRegistryOutside {
  const { id, name, platform, address, purpose, does, sees, contractUntil, cardAddress } = row
  const sign = signJson(row)
  return {
    kind: 'outside', outside: { id, name, platform, address, purpose, does, sees, contractUntil, cardAddress }, ...notedJson(row, folders),
    state: !sign ? 'not_asked' : sign.answers ? 'answers' : 'no_answer', sign, heardAt: null, use: null, lastUsedAt: null, isUnused: false, onlyLooks: false,
  }
}

interface Row {
  item: StudioRegistryItem
  name: string
  /** Its name, and everything that a search looks at, `folded`. */
  title: string
  all: string
  model: string | null
  tools: Array<{ kind: 'read' | 'action' | 'rule'; id: string }>
  runtimes: Array<{ id: string; name: string }>
  tagKeys: string[]
  owner: string
}

const ownerName = (owner: StudioOwner | null): string => owner?.name ?? ''

function rowOf(item: StudioRegistryItem, found?: AgentFound): Row {
  const notes = [...item.tags, item.folder?.name ?? '', ownerName(item.owner)].join('\n')
  const more = { item, tagKeys: item.tags.map(registryKeyOf), owner: ownerKey(item.owner) }
  if (item.kind === 'outside') {
    const { name, platform, purpose, sees, address } = item.outside
    const title = folded(name)
    return { ...more, name, title, all: `${title}\n${folded([platform, purpose, sees, address, notes].join('\n'))}`, model: null, tools: [], runtimes: [] }
  }
  const { agent } = item
  return {
    ...more, name: agent.title ?? agent.id, title: found!.title, all: `${found!.all}\n${folded(notes)}`, model: agent.model, tools: agent.tools,
    runtimes: [...new Map(found!.at.map(({ runtime }) => [runtime.id, runtime])).values()],
  }
}

export interface Everything {
  rows: Row[]
  folders: db.FolderRow[]
  waiting: number
  isCut: boolean
}

export async function everything(tx: OrgTx, now: number): Promise<Everything> {
  const runtimes = await listRuntimes(tx)
  const { agents, waiting, isCut } = await findAgents(tx, runtimes)
  const folders = await db.listFolders(tx)
  const names = new Map(folders.map(({ id, name }) => [id, name]))
  const notes = new Map((await db.listNotes(tx)).map((note) => [`${note.projectId} ${note.agent}`, note]))
  const told = toldOf(agents, await db.projectsOfPackages(tx), { runtimes, works: await db.worksSince(tx, daysAgo(now, L.days)), heard: await db.heardOfAgents(tx) })
  const looked = await db.lookedAt(tx)
  const own = agents.map((found) => rowOf(ownItem(found, notes.get(`${found.item.project.id} ${found.item.id}`), names, told, looked, now), found))
  const outside = (await db.listOutside(tx)).map((row) => rowOf(outsideItem(row, names)))
  return { rows: [...own, ...outside], folders, waiting, isCut }
}

// ── filters ──────────────────────────────────────────────────────────────────

type Filter = Exclude<keyof StudioRegistryFilters, 'sort'>
const FILTERS = ['search', 'does', 'state', 'kind', 'folder', 'tag', 'owner', 'model', 'tool', 'runtime', 'project', 'unused'] as const satisfies readonly Filter[]

const doesOf = (item: StudioRegistryItem) => (item.kind === 'own' ? item.agent.does : item.outside.does)
const isAtWork = ({ state, kind }: StudioRegistryItem): boolean => kind === 'own' && STATES_AT_WORK.includes(state)
/** `works` leaves everything that is active in an area with real work, also when the question got an answer, or none. */
const hasState = (item: StudioRegistryItem, state: StudioAgentState): boolean => (state === 'works' ? isAtWork(item) : item.state === state)
const toolKey = ({ kind, id }: { kind: string; id: string }): string => `${kind}:${id}`

/** For each filter, whether a row passes it. */
function testsFor(query: StudioRegistryFilters): Record<Filter, (row: Row) => boolean> {
  const { does, state, kind, folder, tag, owner, model, tool, runtime, project, unused } = query
  const [holds, tagKey, yes] = [holdsWords(query.search), tag === undefined ? '' : registryKeyOf(tag), () => true]
  return {
    search: query.search === '' ? yes : ({ all }) => holds(all),
    does: does ? ({ item }) => doesOf(item) === does : yes,
    state: state ? ({ item }) => hasState(item, state) : yes,
    kind: kind ? ({ item }) => item.kind === kind : yes,
    folder: folder ? ({ item }) => (item.folder?.id ?? 'none') === folder : yes,
    tag: tag ? ({ tagKeys }) => tagKeys.includes(tagKey) : yes,
    owner: owner ? (row) => row.owner === owner : yes,
    model: model ? (row) => row.model === model : yes,
    tool: tool ? ({ tools }) => tools.some((one) => toolKey(one) === tool) : yes,
    runtime: runtime ? ({ runtimes }) => runtimes.some(({ id }) => id === runtime) : yes,
    project: project ? ({ item }) => item.kind === 'own' && item.agent.project.id === project : yes,
    unused: unused ? ({ item }) => item.isUnused : yes,
  }
}

const byName = (a: Row, b: Row): number =>
  ORDER.compare(a.name, b.name) || ORDER.compare(inOf(a), inOf(b)) || (idOfItem(a.item) < idOfItem(b.item) ? -1 : 1)
const inOf = ({ item }: Row): string => (item.kind === 'own' ? item.agent.project.title : item.outside.platform)
const idOfItem = (item: StudioRegistryItem): string => (item.kind === 'own' ? `${item.agent.project.id} ${item.agent.id}` : item.outside.id)

/** What nobody knows comes after a zero. */
const most = (of: (row: Row) => number | null) => (a: Row, b: Row): number => (of(b) ?? -1) - (of(a) ?? -1)
const SORTS: Record<Exclude<StudioRegistryFilters['sort'], 'name'>, (a: Row, b: Row) => number> = {
  used: most(({ item }) => (item.lastUsedAt ? Date.parse(item.lastUsedAt) : null)),
  runs: most(({ item }) => item.use?.runs ?? null),
  failed: most(({ item }) => item.use?.failed ?? null),
  cost: most(({ item }) => (item.use ? Number(item.use.costUsd) : null)),
  // those for which nobody answers are at the end: the filter `nobody` leaves them alone
  owner: (a, b) => Number(a.item.owner === null) - Number(b.item.owner === null) || ORDER.compare(ownerName(a.item.owner), ownerName(b.item.owner)),
}

/** Those that the words and the filters leave, in their order. */
export function choose(rows: readonly Row[], query: StudioRegistryFilters): Row[] {
  const tests = testsFor(query)
  const left = rows.filter((row) => FILTERS.every((filter) => tests[filter](row)))
  const holds = holdsWords(query.search)
  if (query.sort !== 'name') return left.toSorted((a, b) => SORTS[query.sort as keyof typeof SORTS](a, b) || byName(a, b))
  return query.search === '' ? left.toSorted(byName) : left.toSorted((a, b) => Number(holds(b.title)) - Number(holds(a.title)) || byName(a, b))
}

/** What each filter offers: how many it leaves beside the words and the other filters. What is chosen now is always offered, also with none. */
function choicesOf({ rows, folders }: Everything, query: StudioRegistryFilters): StudioRegistryList['choices'] {
  const tests = testsFor(query)
  // of each row, the one filter that it does not pass: null for none, and a row that fails two is offered by nobody
  const near = rows.flatMap((row): Array<{ row: Row; fails: Filter | null }> => {
    let fails: Filter | null = null
    for (const filter of FILTERS) {
      if (tests[filter](row)) continue
      if (fails !== null) return []
      fails = filter
    }
    return [{ row, fails }]
  })
  const beside = (filter: Filter): Row[] => near.flatMap(({ row, fails }) => (fails === null || fails === filter ? [row] : []))
  const count = <K extends string>(keys: readonly K[], filter: Filter, has: (row: Row, key: K) => boolean) => {
    const left = beside(filter)
    return Object.fromEntries(keys.map((key) => [key, left.filter((row) => has(row, key)).length])) as Record<K, number>
  }
  /** The most used first, then by name. */
  const offer = <T>(filter: Filter, of: (row: Row) => ReadonlyArray<readonly [key: string, name: string, value: T]>, chosen: string | undefined): Array<T & { count: number }> => {
    const found = new Map<string, { name: string; value: T; count: number }>()
    for (const row of rows) for (const [key, name, value] of of(row)) if (key === chosen && !found.has(key)) found.set(key, { name, value, count: 0 })
    for (const row of beside(filter)) {
      for (const [key, name, value] of of(row)) {
        const one = found.get(key)
        if (one) one.count += 1
        else found.set(key, { name, value, count: 1 })
      }
    }
    return [...found.entries()].toSorted(([a, x], [b, y]) => Number(b === chosen) - Number(a === chosen) || y.count - x.count || ORDER.compare(x.name, y.name)).slice(0, L.choices)
      .map(([, { value, count: n }]) => ({ ...value, count: n }))
  }
  const lying = beside('folder')
  const inFolder = Map.groupBy(lying, ({ item }) => item.folder?.id ?? 'none')
  const inNoFolder = inFolder.get('none')?.length ?? 0
  return {
    folders: folders.map(({ id, name }) => ({ id, name, count: inFolder.get(id)?.length ?? 0 })).toSorted((a, b) => ORDER.compare(a.name, b.name)),
    inNoFolder, inAnyFolder: lying.length - inNoFolder,
    tags: offer('tag', ({ item, tagKeys }) => item.tags.map((tag, nth) => [tagKeys[nth]!, tag, { tag }] as const), query.tag && registryKeyOf(query.tag)),
    owners: offer('owner', ({ item, owner }) => (item.owner ? [[owner, ownerName(item.owner), { owner: item.owner }] as const] : []), query.owner),
    nobody: beside('owner').filter(({ item }) => item.owner === null).length,
    models: offer('model', ({ model }) => (model ? [[model, model, { model }] as const] : []), query.model),
    tools: offer('tool', ({ tools }) => tools.map((tool) => [toolKey(tool), tool.id, tool] as const), query.tool),
    runtimes: offer('runtime', ({ runtimes }) => runtimes.map((runtime) => [runtime.id, runtime.name, runtime] as const), query.runtime),
    projects: offer('project', ({ item }) => (item.kind === 'own' ? [[item.agent.project.id, item.agent.project.title, { id: item.agent.project.id, title: item.agent.project.title }] as const] : []), query.project),
    states: count(STUDIO_AGENT_STATES, 'state', ({ item }, state) => hasState(item, state)),
    does: count(STUDIO_AGENT_DOES, 'does', ({ item }, does) => doesOf(item) === does),
    kinds: count(STUDIO_REGISTRY_KINDS, 'kind', ({ item }, kind) => item.kind === kind),
  }
}

export async function listRegistry(tx: OrgTx, { after, ...query }: StudioRegistryQuery, now: number): Promise<StudioRegistryList> {
  const all = await everything(tx, now)
  const wanted = choose(all.rows, query)
  return {
    items: wanted.slice(after, after + L.page).map(({ item }) => item),
    next: after + L.page < wanted.length ? after + L.page : null,
    total: wanted.length, all: all.rows.length, choices: choicesOf(all, query),
    named: { nobody: all.rows.filter(({ item }) => item.owner === null).length, unused: all.rows.filter(({ item }) => item.isUnused).length },
    waiting: all.waiting, isCut: all.isCut, ownersNeeded: await db.ownersNeeded(tx), at: new Date(now).toISOString(),
  }
}
