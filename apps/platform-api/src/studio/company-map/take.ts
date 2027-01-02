/**
 * Takes entries of the company map into a project, or their newer texts (CMP-5). What somebody takes brings along what it names, because a number without its table answers nothing. Before
 * anything is written the person sees what becomes of every file, and decides each place that the project and the map have both changed.
 *
 * The map's own rules hold on the way: only what counts today, and only what this person may ask there. What comes in is a draft of the project, which somebody approves who may do so there, and
 * whoever wrote it in the map counts as one of its writers.
 */
import { checkQuestion, queryName } from '@nexgile/agent-spec/asked'
import { pathOfShared, SHARED_PARTS, sourcesIn, type EntryToTake, type SharedEntry, type SourceNames } from '@nexgile/agent-spec/library'
import type { Decision } from '@nexgile/agent-spec/merge'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_COMPANY_MAP_LIMITS as L, type StudioMapTake, type StudioSaved, type StudioSharedKey, type StudioSharedKind, type StudioTakeEffect, type StudioTakeEffectBody, type StudioTakenEntry,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { askableFrom, behindNumbers } from '../../company-map/across/map.ts'
import type { Viewer } from '../../company-map/access.ts'
import type { CountingEntry } from '../../company-map/counting.ts'
import { asNodes, matchesOf, nameOf, namesIn } from '../../company-map/needs.ts'
import { papersIn } from '../../company-map/papers/hide.ts'
import { closedPapers } from '../../company-map/papers/store.ts'
import { personIdIn } from '../../company-map/people.ts'
import { tableOf } from '../../company-map/matches/lists.ts'
import { facesOfKeys, sourceByKey, waysOf } from '../../company-map/sources/store.ts'
import { seesWhole } from '../../data-connections/rows-of-person.ts'
import { connectionFor } from '../../data-connections/store.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseChange } from '../branches/check.ts'
import { conflictJson, holdProject, openProject, saveVersion, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { filesOf, readFiles, type ProjectRow } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { ASKED_KIND, askedConnections, besideMap, mapNow, sourceNames, type Beside, type MapEntryNow } from './copies.ts'
import type { TakeFromMapTask } from './reading.ts'
import { forProject } from './papers.ts'
import * as db from './store.ts'

const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const tooLong = () => new ApiError('validation_failed', 'Reading this package takes too long. Make its largest files smaller.', { details: { reason: 'too_long' } })

type Asked = Pick<z.output<typeof StudioTakeEffectBody>, 'connections' | 'decisions' | 'rowsFor'> & { entries: readonly StudioSharedKey[] }
type Refused = StudioTakeEffect['refused'][number]

interface Chosen {
  /** What is taken, by its name. `true`: somebody chose it. */
  taken: Map<string, { entry: MapEntryNow; isChosen: boolean }>
  /** Those of them that another one names. */
  named: Set<string>
  refused: Refused[]
}

/** The links over which a number over a thing finds the rows of another one: no file names them, and without them the project would not find the same rows. */
export function linksOfNumbers(entries: () => Iterable<CountingEntry>): (id: string) => string[] {
  let found: ReturnType<typeof askableFrom> | null = null
  return (id) => {
    found ??= askableFrom([...entries()])
    const question = checkQuestion(`select ${queryName(id)}`, found.askable, { today: '2000-01-01', limit: 1 })
    return question.ok ? [...question.question.used.links.map((link) => `link/${link}`), ...behindNumbers(question.question).filter(({ kind }) => kind === 'link').map(nameOf)] : []
  }
}

/** What is taken with these entries: every one that they name and that the project does not have as it is today. */
function chosenIn(beside: Beside, keys: readonly StudioSharedKey[]): Chosen {
  const { map: { entries }, copies, own } = beside
  const nodes = asNodes([...entries.values()])
  const linksOf = linksOfNumbers(() => entries.values())
  const matches = [...entries.values()].flatMap(({ kind, content }) => (kind === 'match' ? [content] : []))
  const around = new Map<string, string[]>()
  const namedBy = (name: string, { kind, id, content }: MapEntryNow): string[] => {
    const known = around.get(name)
    if (known) return known
    const names = [...[...namesIn(kind, content, nodes), ...(kind === 'thing' ? matchesOf(content, matches) : [])].map(nameOf), ...(kind === 'number' && content.thing !== undefined ? linksOf(id) : [])]
    around.set(name, names)
    return names
  }
  const taken: Chosen['taken'] = new Map()
  const named = new Set<string>()
  const refused: Refused[] = []
  for (const key of keys) {
    const name = nameOf(key)
    const entry = entries.get(name)
    const copy = copies.get(name)
    const no = (why: Refused['why']) => refused.push({ ...key, title: entry?.title ?? copy?.title ?? own.get(name)?.title ?? null, why })
    if (!entry) { no('gone'); continue }
    // whoever sees a part of it would take the other part out of the project
    if (copy?.state === 'part' || copy?.state === 'closed' || (entry.more && own.has(name))) { no('part'); continue }
    const reached = new Map([[name, entry]])
    let isWhole = true
    for (const [at, one] of reached) {
      if (one.missing.length > 0) { isWhole = false; break }
      for (const other of namedBy(at, one)) {
        const next = entries.get(other)
        if (other !== at) named.add(other)
        if (!next) isWhole = false
        else if (!reached.has(other)) reached.set(other, next)
      }
    }
    if (!isWhole) { no('missing'); continue }
    for (const [at, one] of reached) {
      if (at === name) { taken.set(at, { entry: one, isChosen: true }); continue }
      const state = copies.get(at)?.state
      if (taken.has(at) || (state !== undefined && state !== 'newer' && state !== 'gone')) continue
      taken.set(at, { entry: one, isChosen: false })
    }
  }
  return { taken, named, refused }
}

/** What the project calls each source of the map, and the connections that it does not have yet. */
interface Connected {
  names: SourceNames
  add: TakeFromMapTask['add']
  sources: StudioTakeEffect['sources']
}
async function connected(tx: OrgTx, viewer: Viewer, project: ProjectRow, beside: Beside, taken: Chosen['taken'], said: SourceNames): Promise<Connected> {
  const has = await askedConnections(tx, project)
  const keys = [...new Set([...taken.values()].flatMap(({ entry: { kind, content } }) => sourcesIn(kind, content as SharedEntry)))].sort()
  const titles = await sourceNames(tx, viewer, keys)
  const names: Record<string, string> = {}
  const sources: Connected['sources'] = []
  for (const key of keys) {
    let name = (Object.hasOwn(said, key) ? said[key] : undefined) ?? (Object.hasOwn(beside.names, key) ? beside.names[key] : undefined) ?? key
    // another system with this name, such as one that is reached over its service
    if (!Object.hasOwn(said, key)) for (let n = 1; has.has(name) && has.get(name) !== ASKED_KIND && has.get(name) !== 'tables'; n++) name = `${key}-data${n === 1 ? '' : `-${n}`}`
    if (name !== key) names[key] = name
    sources.push({ key, name: titles.get(key)?.name ?? key, connection: name, is: has.has(name) ? 'there' : 'new' })
  }
  const add = [...new Map(sources.flatMap(({ is, connection, name }) => (is === 'new' ? [[connection, { name: connection, title: name }] as const] : []))).values()]
  return { names: { ...beside.names, ...names }, add, sources }
}

/** Who is responsible and who said it, as a package names a person: the map has their id, and a project the name with which they sign in. */
async function inPackageWords(tx: OrgTx, entries: readonly MapEntryNow[]): Promise<(content: SharedEntry) => SharedEntry> {
  const sayers = ({ source }: { source?: unknown }): unknown[] => (Array.isArray(source) ? source : [source]).flatMap((one) => (isSayer(one) ? [one.ref] : []))
  const addresses = await db.addressesOf(tx, [...new Set(entries.flatMap(({ content }) => [content.owner, ...sayers(content)].flatMap((name) => personIdIn(name) ?? [])))])
  const said = (name: unknown): unknown => {
    const address = addresses.get(personIdIn(name) ?? '')
    return address === undefined || !/^[A-Za-z0-9][A-Za-z0-9._%+@-]{0,253}$/.test(address) ? name : `person:${address.toLowerCase()}`
  }
  const from = (one: unknown): unknown => (isSayer(one) ? { ...one, ref: said(one.ref) } : one)
  return ({ owner, source, ...content }) => ({ ...content, ...(source !== undefined && { source: Array.isArray(source) ? source.map(from) : from(source) }), ...(owner !== undefined && { owner: said(owner) }) }) as SharedEntry
}
const isSayer = (one: unknown): one is { kind: 'person'; ref: unknown } => typeof one === 'object' && one !== null && (one as { kind?: unknown }).kind === 'person'

interface Ready extends Chosen, Connected {
  beside: Beside
  /** So many of them rest on a document that is left out. */
  withoutPaper: number
  task: Omit<TakeFromMapTask, 'files'>
}
async function readyTo(tx: OrgTx, viewer: Viewer, project: ProjectRow, asked: Asked, now: number): Promise<Ready> {
  const beside = await besideMap(tx, viewer, project, await mapNow(tx, viewer, now))
  const keys = asked.entries.length > 0 ? asked.entries : [...beside.copies.values()].filter(({ state }) => state === 'newer').map(({ kind, id }) => ({ kind, id }))
  const chosen = chosenIn(beside, [...new Map(keys.map(({ kind, id }) => [nameOf({ kind, id }), { kind, id }])).values()])
  const connections = await connected(tx, viewer, project, beside, chosen.taken, asked.connections)
  const all = [...chosen.taken.values()].map(({ entry }) => entry)
  const words = await inPackageWords(tx, all)
  // the files are for everybody who can open the project: a document that one of them may not open stays in the map
  const papers = new Set(all.flatMap(({ whole }) => papersIn(whole)))
  const closed = new Set([...beside.map.closed, ...(papers.size === 0 ? [] : await closedPapers(tx, await db.readersOf(tx, project.id), papers))])
  let withoutPaper = 0
  const entries = all.map((entry): Omit<EntryToTake, 'here'> => {
    const old = beside.copies.get(nameOf(entry))?.old ?? null
    const { content, isWithout } = forProject(entry.whole, closed, old)
    if (isWithout) withoutPaper++
    return { kind: entry.kind, id: entry.id, newest: words(content as SharedEntry), at: entry.since, old: old as SharedEntry | null }
  })
  const decisions = asked.decisions.map(({ take, nth, ...place }): Decision => ({ ...place, ...(nth !== undefined && { nth }), take: take === 'here' ? 'theirs' : 'mine' }))
  return { ...chosen, ...connections, beside, withoutPaper, task: { entries, names: connections.names, decisions, add: connections.add, ...(asked.rowsFor !== undefined && { rowsFor: asked.rowsFor }) } }
}

/** An object that agents may ask, and the map gives all its rows to everybody who may ask the source: which role sees them is for the project to say. */
function isOpenInMap({ kind, content: { questions } }: MapEntryNow): boolean {
  const { rows } = (typeof questions === 'object' && questions !== null ? questions : { rows: null }) as { rows?: unknown }
  return kind === 'object' && rows !== null && !(Array.isArray(rows) && rows.length > 0)
}

const EVERYTHING = { userId: null, manages: true }
/** The sources that show each person only their own rows of one of these tables. The rule stands on the connection of the platform (docs/cloud/data-rows.md): no entry says it, so no project gets it. */
async function withOwnRows(tx: OrgTx, open: readonly MapEntryNow[]): Promise<Set<string>> {
  const found = new Set<string>()
  const tables = new Map<string, string[]>()
  for (const { kind, content } of open) for (const key of sourcesIn(kind, content as SharedEntry)) if (typeof content.table === 'string') tables.set(key, [...(tables.get(key) ?? []), content.table])
  for (const [key, places] of tables) {
    const source = await sourceByKey(tx, key, EVERYTHING)
    for (const { connectionId } of source ? await waysOf(tx, [source.id], EVERYTHING) : []) {
      const row = connectionId === null ? null : await connectionFor(tx, connectionId, EVERYTHING)
      if (row === null || row.rowRules.by === 'everyone') continue
      for (const table of places) if (!seesWhole(row.rowRules, await tableOf(tx, row, { table }), { manages: false })) { found.add(key); break }
    }
  }
  return found
}

// ── before ───────────────────────────────────────────────────────────────────

/** What would become of the project. Nothing changes. */
export async function effectOf(tx: OrgTx, viewer: Viewer, projectId: string, body: z.output<typeof StudioTakeEffectBody>, now: number): Promise<StudioTakeEffect> {
  const project = await openProject(tx, projectId)
  const { taken, refused, sources, beside, withoutPaper, task } = await readyTo(tx, viewer, project, body, now)
  const people = await db.readersOf(tx, projectId)
  // also what they rest on and do not name themselves: the word for a number that the project has already is about the source of this number
  const about = await sourceNames(tx, viewer, [...new Set([...taken.values()].flatMap(({ entry }) => entry.sources))].sort())
  const open = people.length === 0 || about.size === 0 ? null : new Set((await facesOfKeys(tx, { userId: null, manages: false, readers: people }, [...about.keys()])).map(({ key }) => key))
  const files = (await readFiles(tx, projectId, project.version)).map(({ path, content }): [string, string] => [path, content])
  const effect = await packageReading().mapEffect({ ...task, files, today: new Date(now).toISOString().slice(0, 10), named: L.named, changes: L.changes })
  if (!effect) throw tooLong()
  const broken = new Set(effect.broken)
  const opened = effect.taken.flatMap(({ kind, id, becomes }) => { const { entry } = taken.get(nameOf({ kind, id }))!; return becomes === 'new' && isOpenInMap(entry) ? [entry] : [] })
  const ownRows = await withOwnRows(tx, opened)
  return {
    map: beside.map.version, projectVersion: project.version,
    entries: effect.taken.map(({ kind, id, becomes, changes, moreChanges, approveAgain }): StudioTakenEntry => {
      const { entry, isChosen } = taken.get(nameOf({ kind, id }))!
      return { kind, id, title: entry.title, becomes, chosen: isChosen, at: entry.since, changes, moreChanges, approveAgain, ...(entry.more && { inPart: true }) }
    }),
    conflicts: effect.conflicts.slice(0, L.decisions).map(({ nth, ...one }) => ({ ...conflictJson(one), ...(nth !== undefined && { nth }) })),
    refused: [...refused, ...[...taken.values()].flatMap(({ entry: { kind, id, title } }) => (broken.has(pathOfShared({ kind, id })) ? [{ kind, id, title, why: 'broken' as const }] : []))],
    sources: sources.map((one) => (effect.added.includes(one.connection) || one.is === 'there' ? one : { ...one, is: 'there' as const })),
    rows: { tables: opened.length, roles: effect.roles, own: sources.flatMap(({ key, name }) => (ownRows.has(key) ? [name] : [])) },
    readers: { people: people.length, closed: open === null ? [] : [...new Set([...about].flatMap(([key, { name }]) => (open.has(key) ? [] : [name])))] },
    withoutPaper, tests: effect.tests, findings: effect.findings, moreFindings: effect.moreFindings,
  }
}

// ── taking ───────────────────────────────────────────────────────────────────

const counted = <T extends string>(all: readonly T[]): Record<T, number> => Object.fromEntries([...new Set(all)].map((one) => [one, all.filter((other) => other === one).length])) as Record<T, number>

export async function takeFromMap(env: StudioEnv, tx: OrgTx, by: StudioActor & { userId: string }, viewer: Viewer, projectId: string, body: z.output<typeof StudioMapTake>): Promise<StudioSaved> {
  const project = await holdProject(tx, projectId)
  await refuseChange(env, tx, by, projectId, 'project')
  if (body.base !== project.version) throw conflict('newer_version', 'Somebody saved a newer version.', { base: body.base, currentVersion: project.version, conflicts: [], total: 0 })
  const { taken, named, refused, beside, task } = await readyTo(tx, viewer, project, body, env.now())
  // what the person saw is what they take: the same entries with the same texts, and no thing of which a part is not for them since
  const seen = new Map(body.entries.map((entry) => [nameOf(entry), entry]))
  if (refused.length > 0 || [...taken].some(([name, { entry }]) => seen.get(name)?.at !== entry.since || (seen.get(name)?.inPart ?? false) !== entry.more)) throw conflict('newer_map', 'The company map has changed. Look at it again.', { at: beside.map.version?.at ?? null })
  await refuseFull(tx, project, [...taken.values()].map(({ entry }) => entry), beside)

  const files = (await readFiles(tx, projectId, project.version, [...task.entries.map(pathOfShared), 'connections.yaml'])).map(({ path, content }): [string, string] => [path, content])
  const result = await packageReading().takeFromMap({ ...task, files })
  if (!result) throw tooLong()
  if (result.broken.length > 0) throw conflict('broken_file', 'Nobody can read what is written in one of the files. Repair it first.', { files: result.broken.slice(0, L.named) })
  if (result.conflicts.length > 0) {
    throw conflict('same_place_changed', 'The project and the company map both changed the same place.', { base: body.base, currentVersion: project.version, conflicts: result.conflicts.slice(0, L.named).map(conflictJson), total: result.conflicts.length })
  }
  const message = body.message !== '' ? body.message : messageOf([...taken].flatMap(([name, { entry }]) => (named.has(name) ? [] : [entry.title])))
  const brings = new Set(result.entries.flatMap(({ kind, id, becomes }) => (becomes === 'same' || becomes === 'kept' ? [] : [nameOf({ kind, id })])))
  const writers = [...new Set([...taken].flatMap(([name, { entry }]) => (brings.has(name) ? entry.writers : [])))].filter((id) => id !== by.userId)
  const saved = await saveVersion(env, tx, by, projectId, { base: body.base, message, named: body.message !== '', files: result.files.map(([path, content]) => ({ path, content })), deleted: [] }, 'person', writers)
  if (saved.saved) {
    await env.audit.record({
      orgId: tx.orgId, actor: by.audit, action: 'studio.company_map.taken', target: { type: 'studio_project', id: projectId }, outcome: 'success', ...by.meta,
      details: { version: saved.version.version, map: beside.map.version!.at, entries: result.entries.slice(0, L.named).map(nameOf), ...became(result.entries), connections: result.added },
    }, tx)
  }
  return saved
}
/** What the version is called when the person says nothing: after what they took, and not after what came along. */
const messageOf = (titles: readonly string[]): string => `From the company map: ${titles.slice(0, 3).join(', ')}${titles.length > 3 ? ` and ${titles.length - 3} more` : ''}`.slice(0, 400)
const became = (entries: ReadonlyArray<Pick<StudioTakenEntry, 'becomes'>>) => {
  const count = counted(entries.map(({ becomes }) => becomes))
  return { new: count.new ?? 0, newer: (count.newer ?? 0) + (count.replaced ?? 0), joined: count.joined ?? 0, same: (count.same ?? 0) + (count.kept ?? 0) }
}

/** A package has so many entries of each kind at the most. */
async function refuseFull(tx: OrgTx, project: ProjectRow, taken: readonly MapEntryNow[], { copies, own }: Beside): Promise<void> {
  const more = Map.groupBy(taken.filter((entry) => !copies.has(nameOf(entry)) && !own.has(nameOf(entry))), ({ kind }) => kind)
  if (more.size === 0) return
  const paths = (await filesOf(tx, project.id, project.version)).map(({ path }) => path)
  for (const [kind, entries] of more as Map<StudioSharedKind, MapEntryNow[]>) {
    const has = paths.filter((path) => path.startsWith(`ontology/${SHARED_PARTS[kind]}/`)).length
    if (has + entries.length > PACKAGE_LIMITS.entries) throw new ApiError('limit_reached', `A package can have at most ${PACKAGE_LIMITS.entries} files in ontology/${SHARED_PARTS[kind]}.`, { details: { limit: 'studio_package_entries', max: PACKAGE_LIMITS.entries } })
  }
}
