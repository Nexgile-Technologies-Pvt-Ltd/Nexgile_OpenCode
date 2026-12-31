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
  manyOf, ownerKey, registryKeyOf, STATES_AT_WORK, STUDIO_AGENT_ANSWERS, STUDIO_AGENT_CAN, STUDIO_AGENT_DOES, STUDIO_AGENT_STARTS, STUDIO_AGENT_STATES, STUDIO_AGENT_USED, STUDIO_REGISTRY_KINDS,
  STUDIO_REGISTRY_LIMITS as L, STUDIO_VALUES_LIMITS as V, type StudioAgentFacts, type StudioAgentSign, type StudioAgentState, type StudioAgentUse, type StudioField, type StudioNoteOffer, type StudioOwner,
  type StudioRegistryFilters, type StudioRegistryItem, type StudioRegistryList, type StudioRegistryOutside, type StudioRegistryOwn, type StudioRegistryQuery,
} from '@nexgile/platform-client'
import { factsInPackages, factsJson, type FactsInPackage } from '../agents/facts.ts'
import { findAgents, folded, holdsWords, ORDER, readingUntil, type ActivePlace, type AgentFound } from '../agents/service.ts'
import { listRuntimes, stateOf, type RuntimeRow } from '../runtimes/store.ts'
import { fieldJson } from './fields.ts'
import { askedNotes, betweenDays, betweenMoney, chosenNotes, daysIn, notesFilter, usedLike, yes } from './filters.ts'
import { isEmpty } from './note-kinds.ts'
import * as db from './store.ts'
import { listFields, listValues, refOfRow, type FieldRow } from './values-store.ts'
import { emptyNote, mayChangeField, mayEdit, membersFor, noteNow, rowNoteJson, type NoteNow, type Reader } from './values.ts'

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

export function ownItem(found: AgentFound, facts: FactsInPackage | undefined, note: db.Noted | undefined, folders: FolderNames, told: Told, looked: ReadonlySet<string>, now: number): StudioRegistryOwn {
  const { item, at } = found
  const places = told.placesOf.get(`${item.project.id} ${item.id}`) ?? []
  const works = places.flatMap((place) => told.works.get(place) ?? [])
  const heard = places.flatMap((place) => told.heard.get(place) ?? [])
  const lastUsedAt = heard.reduce<Date | null>((last, one) => (one.lastUsedAt && (!last || one.lastUsedAt > last) ? one.lastUsedAt : last), null)
  const knownSince = heard.reduce<Date | null>((first, one) => (!first || one.knownSince < first ? one.knownSince : first), null)
  const isUnused = item.stage === 'works' && knownSince !== null && (lastUsedAt ?? knownSince).getTime() < now - L.unusedDays * DAY_MS
  return {
    kind: 'own', agent: item, ...notedJson(note, folders), notes: [],
    facts: facts ? factsJson(facts, found, new Set(heard.flatMap(({ doors }) => doors ?? []))) : null, madeAt: facts?.madeAt?.toISOString() ?? null, changedAt: facts?.changedAt?.toISOString() ?? null,
    ...(item.stage === 'works' ? atWork(at.filter(({ isTest }) => !isTest), item.id, told, now) : { state: HOW[item.stage], sign: null, heardAt: null }),
    use: places.length > 0 ? sumOf(works) : null, lastUsedAt: lastUsedAt?.toISOString() ?? null, isUnused, onlyLooks: looked.has(item.project.id),
  }
}

export function outsideItem(row: db.OutsideRow, folders: FolderNames): StudioRegistryOutside {
  const { id, name, platform, address, purpose, does, sees, contractUntil, cardAddress } = row
  const sign = signJson(row)
  return {
    kind: 'outside', outside: { id, name, platform, address, purpose, does, sees, contractUntil, cardAddress }, ...notedJson(row, folders),
    facts: null, madeAt: row.createdAt.toISOString(), changedAt: row.changedAt.toISOString(), notes: [],
    state: !sign ? 'not_asked' : sign.answers ? 'answers' : 'no_answer', sign, heardAt: null, use: null, lastUsedAt: null, isUnused: false, onlyLooks: false,
  }
}

export interface Row {
  item: StudioRegistryItem
  /** Its notes by their names (`registryKeyOf`), without those that somebody took away. */
  notes: ReadonlyMap<string, NoteNow>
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

const NO_NOTES: ReadonlyMap<string, NoteNow> = new Map()

function rowOf(item: StudioRegistryItem, ownNotes: ReadonlyMap<string, NoteNow> = NO_NOTES, found?: AgentFound): Row {
  const notes = [...item.tags, item.folder?.name ?? '', ownerName(item.owner)].join('\n')
  const more = { item, notes: ownNotes, tagKeys: item.tags.map(registryKeyOf), owner: ownerKey(item.owner) }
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
  fields: FieldRow[]
  waiting: number
  isCut: boolean
}

export async function everything(tx: OrgTx, now: number): Promise<Everything> {
  const runtimes = await listRuntimes(tx)
  const { agents, waiting, isCut } = await findAgents(tx, runtimes)
  const facts = await factsInPackages(tx, agents, readingUntil())
  const fields = await listFields(tx)
  const members = await membersFor(tx, fields)
  const byName = new Map(fields.map((field) => [field.nameKey, field]))
  const values = new Map<string, Map<string, NoteNow>>()
  for (const row of await listValues(tx)) {
    const note = noteNow(row, byName.get(row.nameKey) ?? null, (id) => members.has(id))
    if (isEmpty(note.kept)) continue
    const of = refOfRow(row)
    values.set(of, (values.get(of) ?? new Map<string, NoteNow>()).set(row.nameKey, note))
  }
  const folders = await db.listFolders(tx)
  const names = new Map(folders.map(({ id, name }) => [id, name]))
  const notes = new Map((await db.listNotes(tx)).map((note) => [`${note.projectId} ${note.agent}`, note]))
  const told = toldOf(agents, await db.projectsOfPackages(tx), { runtimes, works: await db.worksSince(tx, daysAgo(now, L.days)), heard: await db.heardOfAgents(tx) })
  const looked = await db.lookedAt(tx)
  const own = agents.map((found) => {
    const key = `${found.item.project.id} ${found.item.id}`
    return rowOf(ownItem(found, facts.get(key), notes.get(key), names, told, looked, now), values.get(key), found)
  })
  const outside = (await db.listOutside(tx)).map((row) => rowOf(outsideItem(row, names), values.get(row.id)))
  return { rows: [...own, ...outside], folders, fields, waiting: waiting + agents.length - facts.size, isCut }
}

// ── filters ──────────────────────────────────────────────────────────────────

type Filter = Exclude<keyof StudioRegistryFilters, 'sort' | 'columns'>
/** `timeZone`: of whoever asks, for the filters with days. */
export type Asked = StudioRegistryFilters & { timeZone?: string }
const FILTERS = [
  'search', 'does', 'state', 'kind', 'folder', 'tag', 'owner', 'model', 'tool', 'runtime', 'project', 'unused', 'version', 'starts', 'answer', 'can', 'language', 'made', 'changed', 'used', 'cost', 'incomplete', 'note',
] as const satisfies readonly Filter[]

const doesOf = (item: StudioRegistryItem) => (item.kind === 'own' ? item.agent.does : item.outside.does)
const isAtWork = ({ state, kind }: StudioRegistryItem): boolean => kind === 'own' && STATES_AT_WORK.includes(state)
/** `works` leaves everything that is active in an area with real work, also when the question got an answer, or none. */
const hasState = (item: StudioRegistryItem, state: StudioAgentState): boolean => (state === 'works' ? isAtWork(item) : item.state === state)
const toolKey = ({ kind, id }: { kind: string; id: string }): string => `${kind}:${id}`

/** `newest`: no place has an older one than the last release. `older`: one has. */
const hasVersion = (facts: StudioAgentFacts | null, asked: string): boolean =>
  facts !== null && (asked === 'newest' ? facts.versions.length > 0 && facts.newer === null : asked === 'older' ? facts.newer !== null : facts.versions.includes(asked))
const NO_LANGUAGE = 'none'
const languageKey = (facts: StudioAgentFacts | null): string | null => facts && (facts.language ?? NO_LANGUAGE)

const isIncomplete = (row: Row, required: readonly FieldRow[]): boolean => required.some(({ nameKey }) => !row.notes.has(nameKey))
const requiredOf = (fields: readonly FieldRow[]): FieldRow[] => fields.filter(({ isRequired }) => isRequired)

/** Of a filter with several values, an agent has to have one. */
const oneOf = <T>(asked: T | readonly T[] | undefined, has: (row: Row, value: T) => boolean): ((row: Row) => boolean) => {
  const values = manyOf(asked)
  return values.length === 0 ? yes : (row) => values.some((value) => has(row, value))
}

/** For each filter, whether a row passes it. */
function testsFor(query: Asked, fields: readonly FieldRow[], now: number): Record<Filter, (row: Row) => boolean> {
  const holds = holdsWords(query.search)
  const required = requiredOf(fields)
  const dayAt = daysIn(query.timeZone ?? 'UTC')
  return {
    search: query.search === '' ? yes : ({ all }) => holds(all),
    does: oneOf(query.does, ({ item }, does) => doesOf(item) === does),
    state: oneOf(query.state, ({ item }, state) => hasState(item, state)),
    kind: oneOf(query.kind, ({ item }, kind) => item.kind === kind),
    folder: oneOf(query.folder, ({ item }, folder) => (item.folder?.id ?? 'none') === folder),
    tag: oneOf(query.tag && manyOf(query.tag).map(registryKeyOf), ({ tagKeys }, tag) => tagKeys.includes(tag)),
    owner: oneOf<string>(query.owner, (row, owner) => row.owner === owner),
    model: oneOf(query.model, (row, model) => row.model === model),
    tool: oneOf(query.tool, ({ tools }, tool) => tools.some((one) => toolKey(one) === tool)),
    runtime: oneOf(query.runtime, ({ runtimes }, runtime) => runtimes.some(({ id }) => id === runtime)),
    project: oneOf(query.project, ({ item }, project) => item.kind === 'own' && item.agent.project.id === project),
    unused: query.unused ? ({ item }) => item.isUnused : yes,
    version: oneOf(query.version, ({ item }, version) => hasVersion(item.facts, version)),
    starts: oneOf(query.starts, ({ item }, start) => item.facts?.starts.includes(start) ?? false),
    answer: oneOf(query.answer, ({ item }, answer) => item.facts?.answer.includes(answer) ?? false),
    can: oneOf(query.can, ({ item }, can) => item.facts?.can.includes(can) ?? false),
    language: oneOf(query.language, ({ item }, language) => languageKey(item.facts) === language),
    made: betweenDays(query.made, ({ item }) => item.madeAt, dayAt),
    changed: betweenDays(query.changed, ({ item }) => item.changedAt, dayAt),
    used: oneOf(query.used, ({ item }, used) => usedLike(item.lastUsedAt, used, now)),
    cost: betweenMoney(query.cost, ({ item }) => item.use?.costUsd ?? null),
    incomplete: query.incomplete ? (row) => isIncomplete(row, required) : yes,
    note: notesFilter(query.note, fields),
  }
}

const byName = (a: Row, b: Row): number =>
  ORDER.compare(a.name, b.name) || ORDER.compare(inOf(a), inOf(b)) || (idOfItem(a.item) < idOfItem(b.item) ? -1 : 1)
const inOf = ({ item }: Row): string => (item.kind === 'own' ? item.agent.project.title : item.outside.platform)
const idOfItem = (item: StudioRegistryItem): string => (item.kind === 'own' ? `${item.agent.project.id} ${item.agent.id}` : item.outside.id)

/** What nobody knows comes after a zero. */
const most = (of: (row: Row) => number | null) => (a: Row, b: Row): number => (of(b) ?? -1) - (of(a) ?? -1)
const day = (of: (item: StudioRegistryItem) => string | null) => most(({ item }) => { const at = of(item); return at === null ? null : Date.parse(at) })
const versionOf = ({ item }: Row): string | null => item.facts?.versions.at(-1) ?? null
type Order = (a: Row, b: Row) => number
const SORTS: Record<Exclude<StudioRegistryFilters['sort'], 'name' | `note:${string}`>, Order> = {
  used: day(({ lastUsedAt }) => lastUsedAt),
  runs: most(({ item }) => item.use?.runs ?? null),
  failed: most(({ item }) => item.use?.failed ?? null),
  cost: most(({ item }) => (item.use ? Number(item.use.costUsd) : null)),
  // those for which nobody answers are at the end: the filter `nobody` leaves them alone
  owner: (a, b) => Number(a.item.owner === null) - Number(b.item.owner === null) || ORDER.compare(ownerName(a.item.owner), ownerName(b.item.owner)),
  made: day(({ madeAt }) => madeAt),
  changed: day(({ changedAt }) => changedAt),
  version: (a, b) => Number(versionOf(a) === null) - Number(versionOf(b) === null) || ORDER.compare(versionOf(b) ?? '', versionOf(a) ?? ''),
}

/** What a note says, for the order: what does not fit its field comes after all that does, and nothing at the end. */
function byNote(key: string): Order {
  const place = (note: NoteNow | undefined): number => (!note ? 2 : note.problem ? 1 : 0)
  const said = ({ kept, row }: NoteNow): string => (kept.personId === null ? kept.vals.join(', ') : (row?.personName ?? ''))
  return (one, other) => {
    const [a, b] = [one.notes.get(key), other.notes.get(key)]
    if (place(a) !== place(b) || !a || !b) return place(a) - place(b)
    return a.kind === 'number' && !a.problem ? Number(a.kept.vals[0]) - Number(b.kept.vals[0]) : ORDER.compare(said(a), said(b))
  }
}
const orderOf = (sort: Exclude<StudioRegistryFilters['sort'], 'name'>, fields: readonly FieldRow[]): Order => (sort.startsWith('note:') ? byNote(chosenNotes([sort], fields)[0]!) : SORTS[sort as keyof typeof SORTS])

/** Those that the words and the filters leave, in their order. */
export function choose({ rows, fields }: Pick<Everything, 'rows' | 'fields'>, query: Asked, now: number): Row[] {
  const tests = testsFor(query, fields, now)
  const asked = FILTERS.filter((filter) => tests[filter] !== yes)
  const left = rows.filter((row) => asked.every((filter) => tests[filter](row)))
  const holds = holdsWords(query.search)
  if (query.sort !== 'name') {
    const order = orderOf(query.sort, fields)
    return left.toSorted((a, b) => order(a, b) || byName(a, b))
  }
  return query.search === '' ? left.toSorted(byName) : left.toSorted((a, b) => Number(holds(b.title)) - Number(holds(a.title)) || byName(a, b))
}

/** With the notes that a row shows: every field, also an empty one, and those that are columns. */
export function shownItem({ item, notes }: Row, fields: readonly FieldRow[], columns: readonly string[]): StudioRegistryItem {
  const own = columns.filter((key) => !fields.some(({ nameKey }) => nameKey === key))
  return { ...item, notes: [...fields.map((field) => notes.get(field.nameKey) ?? emptyNote(field)), ...own.flatMap((key) => notes.get(key) ?? [])].map(rowNoteJson) }
}

/** The notes that these agents have, with how many have one: every field, and then the names that only single agents have, the most used first. */
export function offeredNotes(rows: readonly Row[], fields: readonly FieldRow[], chosen: ReadonlySet<string> = new Set()): StudioNoteOffer[] {
  const found = new Map<string, { note: NoteNow; filled: number; misfits: number }>(fields.map((field) => [field.nameKey, { note: emptyNote(field), filled: 0, misfits: 0 }]))
  for (const row of rows) {
    for (const [key, note] of row.notes) {
      const one = found.get(key) ?? { note, filled: 0, misfits: 0 }
      one.filled += 1
      if (note.problem) one.misfits += 1
      found.set(key, one)
    }
  }
  const all = [...found.entries()].map(([key, { note, filled, misfits }]) => ({ key, offer: { note: note.field?.id ?? note.name, field: note.field?.id ?? null, name: note.name, kind: note.kind, filled, empty: rows.length - filled, misfits } }))
  const own = all.slice(fields.length).toSorted((a, b) => Number(chosen.has(b.key)) - Number(chosen.has(a.key)) || b.offer.filled - a.offer.filled || ORDER.compare(a.offer.name, b.offer.name))
  return [...all.slice(0, fields.length), ...own].slice(0, V.names).map(({ offer }) => offer)
}

export const fieldsWithCounts = (rows: readonly Row[], fields: readonly FieldRow[]): StudioField[] =>
  offeredNotes(rows, fields).slice(0, fields.length).map(({ filled, empty, misfits }, nth) => ({ ...fieldJson(fields[nth]!), filled, empty, misfits }))

/** What each filter offers: how many it leaves beside the words and the other filters. What is chosen now is always offered, also with none. */
function choicesOf({ rows, folders, fields }: Everything, query: Asked, now: number): StudioRegistryList['choices'] {
  const tests = testsFor(query, fields, now)
  const asked = FILTERS.filter((filter) => tests[filter] !== yes)
  // of each row, the one filter that it does not pass: null for none, and a row that fails two is offered by nobody
  const near = rows.flatMap((row): Array<{ row: Row; fails: Filter | null }> => {
    let fails: Filter | null = null
    for (const filter of asked) {
      if (tests[filter](row)) continue
      if (fails !== null) return []
      fails = filter
    }
    return [{ row, fails }]
  })
  const passing = near.flatMap(({ row, fails }) => (fails === null ? [row] : []))
  const beside = (filter: Filter): Row[] => (asked.includes(filter) ? near.flatMap(({ row, fails }) => (fails === null || fails === filter ? [row] : [])) : passing)
  const count = <K extends string>(keys: readonly K[], filter: Filter, has: (row: Row, key: K) => boolean) => {
    const left = beside(filter)
    return Object.fromEntries(keys.map((key) => [key, left.filter((row) => has(row, key)).length])) as Record<K, number>
  }
  /** The most used first, then by name. */
  const offer = <T>(filter: Filter, of: (row: Row) => ReadonlyArray<readonly [key: string, name: string, value: T]>, asked: string | readonly string[] | undefined): Array<T & { count: number }> => {
    const chosen = new Set(manyOf(asked))
    const found = new Map<string, { name: string; value: T; count: number }>()
    if (chosen.size > 0) for (const row of rows) for (const [key, name, value] of of(row)) if (chosen.has(key) && !found.has(key)) found.set(key, { name, value, count: 0 })
    for (const row of beside(filter)) {
      for (const [key, name, value] of of(row)) {
        const one = found.get(key)
        if (one) one.count += 1
        else found.set(key, { name, value, count: 1 })
      }
    }
    return [...found.entries()].toSorted(([a, x], [b, y]) => Number(chosen.has(b)) - Number(chosen.has(a)) || y.count - x.count || ORDER.compare(x.name, y.name)).slice(0, L.choices)
      .map(([, { value, count: n }]) => ({ ...value, count: n }))
  }
  const lying = beside('folder')
  const inFolder = Map.groupBy(lying, ({ item }) => item.folder?.id ?? 'none')
  const inNoFolder = inFolder.get('none')?.length ?? 0
  const versions = count(['newest', 'older'], 'version', ({ item }, version) => hasVersion(item.facts, version))
  return {
    folders: folders.map(({ id, name }) => ({ id, name, count: inFolder.get(id)?.length ?? 0 })).toSorted((a, b) => ORDER.compare(a.name, b.name)),
    inNoFolder, inAnyFolder: lying.length - inNoFolder,
    tags: offer('tag', ({ item, tagKeys }) => item.tags.map((tag, nth) => [tagKeys[nth]!, tag, { tag }] as const), manyOf(query.tag).map(registryKeyOf)),
    owners: offer('owner', ({ item, owner }) => (item.owner ? [[owner, ownerName(item.owner), { owner: item.owner }] as const] : []), query.owner),
    nobody: beside('owner').filter(({ item }) => item.owner === null).length,
    models: offer('model', ({ model }) => (model ? [[model, model, { model }] as const] : []), query.model),
    tools: offer('tool', ({ tools }) => tools.map((tool) => [toolKey(tool), tool.id, tool] as const), query.tool),
    runtimes: offer('runtime', ({ runtimes }) => runtimes.map((runtime) => [runtime.id, runtime.name, runtime] as const), query.runtime),
    projects: offer('project', ({ item }) => (item.kind === 'own' ? [[item.agent.project.id, item.agent.project.title, { id: item.agent.project.id, title: item.agent.project.title }] as const] : []), query.project),
    states: count(STUDIO_AGENT_STATES, 'state', ({ item }, state) => hasState(item, state)),
    does: count(STUDIO_AGENT_DOES, 'does', ({ item }, does) => doesOf(item) === does),
    kinds: count(STUDIO_REGISTRY_KINDS, 'kind', ({ item }, kind) => item.kind === kind),
    ...versions, versions: offer('version', ({ item }) => (item.facts?.versions ?? []).map((version) => [version, version, { version }] as const), query.version),
    starts: count(STUDIO_AGENT_STARTS, 'starts', ({ item }, start) => item.facts?.starts.includes(start) ?? false),
    answers: count(STUDIO_AGENT_ANSWERS, 'answer', ({ item }, answer) => item.facts?.answer.includes(answer) ?? false),
    can: count(STUDIO_AGENT_CAN, 'can', ({ item }, can) => item.facts?.can.includes(can) ?? false),
    used: count(STUDIO_AGENT_USED, 'used', ({ item }, used) => usedLike(item.lastUsedAt, used, now)),
    languages: offer('language', ({ item }) => { const language = languageKey(item.facts); return language === null ? [] : [[language, language, { language }] as const] }, query.language),
    notes: offeredNotes(beside('note'), fields, new Set([...askedNotes(query.note, fields), ...chosenNotes([...manyOf(query.columns), query.sort], fields)])),
  }
}

/** The agents for which this person answers, with the fields that must be there and are empty. */
function todoOf({ rows, fields }: Everything, by: Reader): StudioRegistryList['todo'] {
  const required = requiredOf(fields)
  const theirs = required.length === 0 ? [] : rows.filter((row) => row.item.owner?.kind === 'person' && row.item.owner.id === by.userId && isIncomplete(row, required)).toSorted(byName)
  return {
    total: theirs.length,
    agents: theirs.slice(0, 20).map(({ item, name, notes }) => ({
      of: item.kind === 'own' ? { projectId: item.agent.project.id, agent: item.agent.id } : { outsideId: item.outside.id }, name, project: item.kind === 'own' ? item.agent.project.title : null,
      fields: required.filter(({ nameKey }) => !notes.has(nameKey)).map((field) => ({ id: field.id, name: field.name, kind: field.kind, mayChange: mayEdit(by) && !item.onlyLooks && mayChangeField(field.changedBy, by.userId, by) })),
    })),
  }
}

/** The names of the people in the filters for notes. */
function peopleIn({ rows }: Everything, { note }: StudioRegistryFilters): StudioRegistryList['people'] {
  const asked = manyOf(note).map((said) => said.slice(said.indexOf(':') + 1))
  if (asked.length === 0) return []
  const names = new Map(rows.flatMap(({ notes }) => [...notes.values()].flatMap(({ kept, row }) => (kept.personId && row?.personName ? [[kept.personId, row.personName] as const] : []))))
  return [...new Set(asked)].flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : []))
}

export async function listRegistry(tx: OrgTx, { after, ...query }: StudioRegistryQuery, by: Reader, now: number): Promise<StudioRegistryList> {
  const all = await everything(tx, now)
  const { rows, fields } = all
  const wanted = choose(all, query, now)
  const required = requiredOf(fields)
  const columns = chosenNotes(manyOf(query.columns), fields)
  return {
    items: wanted.slice(after, after + L.page).map((row) => shownItem(row, fields, columns)),
    next: after + L.page < wanted.length ? after + L.page : null,
    total: wanted.length, all: rows.length, choices: choicesOf(all, query, now), people: peopleIn(all, query), fields: fieldsWithCounts(rows, fields),
    named: { nobody: rows.filter(({ item }) => item.owner === null).length, unused: rows.filter(({ item }) => item.isUnused).length, incomplete: required.length === 0 ? 0 : rows.filter((row) => isIncomplete(row, required)).length },
    todo: todoOf(all, by),
    waiting: all.waiting, isCut: all.isCut, ownersNeeded: await db.ownersNeeded(tx), at: new Date(now).toISOString(),
  }
}
