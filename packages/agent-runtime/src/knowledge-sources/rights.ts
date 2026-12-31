/**
 * Who may read the documents of a document system (KBS-8, docs/agents/document-systems.md): asked at the system, kept beside each document, and compared with whoever asks here.
 *
 * - What nobody knows counts as nobody. A document whose rights cannot be told is closed, with the reason for whoever looks after the source.
 * - A person here is the one there who has the same address, or who signs in there with it. The addresses themselves are not kept.
 * - What is known holds as of its oldest part: a document that was asked for now, with a group that was read half an hour ago, counts as half an hour old.
 * - A right that is taken away there holds here after the next reading, and after an hour at the latest: what is older is asked for again before an answer (`fresh.ts`).
 */
import type { ConnectorError } from '@nexgile/document-systems/connector'
import { type ClosedReason, type FileReaders, isCompany, type ReadersFound, type ReadersKnown, type SourcePrincipal } from '@nexgile/document-systems/readers'
import { aboutSystem, type OpensSystems, SystemProblem } from './document-system.ts'
import type { Clock } from '../contracts/index.ts'
import { NOBODY, THERE } from '../knowledge-bases/rights.ts'
import {
  type AreaTx, type BaseRow, filesWithoutRights, type FileToAsk, getBase, getPersonInArea, getSource, type GroupNow, groupsNow, type HeldReading, holdOpenReadings, holdReading, noteRightsChanged, peopleKnownSince, type ReaderThere, readersThere, type RightsOfFile, rightsToLookAt, saveGroupsThere,
  saveReadersThere, saveReaderSets, saveRights, type SourceRow, sourcesWithRights, type Store,
} from '../store/index.ts'
import { nodesOfSource } from './nodes.ts'
import { addressDigest, setNameOf, systemOf } from './there.ts'

/** A group is not read again for each document. This is shorter than `RIGHTS_HOLD_MS`, so that a document that is asked for now is good for a while. */
const GROUPS_KNOWN_MS = 30 * 60_000
/** An address changes seldom. */
const PEOPLE_KNOWN_MS = 24 * 3_600_000
/** Nobody gets a document by a right that is older. */
export const RIGHTS_HOLD_MS = 3_600_000
/** A group that nobody could read for so long has no members any more. */
const GROUPS_HOLD_MS = 24 * 3_600_000
/** Why a document is closed whose rights the system does not tell, while it answers for others. It is asked for with every reading. */
export const NO_ANSWER = 'no_answer'
const NEVER = new Date(0)
/** With more readers, a document names them as one set. */
const MOST_NAMED = 100

export interface RightsParts {
  store: Store
  clock: Pick<Clock, 'now'>
  systems: OpensSystems
  log: { warn(event: string, details: Record<string, string | number>): void }
}
/** Such a file with what a reading asks for. */
export interface AskedRights {
  /** Their names in the base. */
  asked: Set<string>
  /** The names of those for which the system had no good answer. */
  broken: Set<string>
  /** Why some are not `asked`. Null: none is missing. */
  stopped: ConnectorError | null
}

export class SourceRights {
  constructor(private readonly parts: RightsParts) {}

  /** What somebody is in this base, as its documents name readers: also in the systems from which they come. `reader`: as `readerOf` says it. */
  async namesOf(tx: AreaTx, base: Pick<BaseRow, 'id'>, reader: readonly string[]): Promise<readonly string[]> {
    const person = reader.find((one) => one.startsWith('person:'))?.slice('person:'.length)
    if (person === undefined) return reader
    const sources = await sourcesWithRights(tx, base.id)
    if (sources.length === 0) return reader
    const found = await getPersonInArea(tx, person)
    if (!found?.active) return reader
    const digests = sources.flatMap(({ id: source }) => ((digest) => (digest === null ? [] : [{ source, digest }]))(addressDigest(source, found.email)))
    const there = await readersThere(tx, digests, new Date(this.parts.clock.now().getTime() - GROUPS_HOLD_MS))
    return there.length === 0 ? reader : [...reader, ...there]
  }

  /** Of these documents, those of which nobody knows now who may read them there. */
  toLookAt(tx: AreaTx, base: string, names: readonly string[]) {
    return rightsToLookAt(tx, base, names, new Date(this.parts.clock.now().getTime() - RIGHTS_HOLD_MS))
  }

  /** Asks the system about these files, and keeps what it says. `held`: a reading does it. A file that the system did not answer for stays as it is. */
  async ask(areaId: string, source: Pick<SourceRow, 'id' | 'base' | 'kind' | 'settings'>, files: readonly FileToAsk[], { signal, since = null, held = null }: { signal: AbortSignal; /** What was asked before counts for nothing. */ since?: Date | null; held?: { reading: HeldReading; until: Date } | null }): Promise<AskedRights | 'taken'> {
    const { store, clock, systems, log } = this.parts
    const at = clock.now()
    const { connection, settings } = systemOf(source.settings)
    const system = await systems.open(areaId, connection, { signal, isByItself: true })
    if (system.system !== source.kind) throw new SystemProblem('places_closed', `The connection "${connection}" leads to ${aboutSystem(system.system).title}, and the source reads another system.`)
    // a new one each time: a reader keeps the groups that it has read
    const reader = system.reader(settings, nodesOfSource(store, areaId, source.id))
    if (!reader.readers) throw new TypeError(`${system.system} does not say who may read a document.`)
    const groupsFrom = new Date(Math.max(at.getTime() - GROUPS_KNOWN_MS, since?.getTime() ?? 0))
    const known: ReadersKnown = {
      groups: (ids) => store.inArea(areaId, async (tx) => new Set([...(await groupsNow(tx, source.id, ids))].flatMap(([id, { asOf }]) => (asOf !== null && asOf >= groupsFrom ? [id] : []))), 'sources.known_groups'),
      people: (ids) => store.inArea(areaId, (tx) => peopleKnownSince(tx, source.id, ids, new Date(at.getTime() - PEOPLE_KNOWN_MS)), 'sources.known_people'),
    }
    const found = await reader.readers(files.map(({ id, attachedTo }) => ({ externalId: id, attachedTo })), { signal, known, wide: true })
    for (const kind of found.unknownKinds ?? []) log.warn('source_right_unknown', { area: areaId, source: source.id, kind })
    const read = files.filter(({ id }) => found.files.has(id))
    const broken = files.filter(({ id }) => found.broken?.has(id)).map(({ address }) => address)
    const isIn = await store.inArea(areaId, async (tx) => {
      const base = await getBase(tx, source.base, { holds: true })
      if (!base || !(await getSource(tx, source.id))) return false
      if (held ? !(await holdReading(tx, held.reading, held.until)) : ((await holdOpenReadings(tx, base.id)), false)) return false
      const changed = await keep(tx, base, source.id, read, found, at)
      if (changed.rights + changed.groups > 0) await noteRightsChanged(tx, source.id, { ...changed, reading: held?.reading.number ?? null }, at)
      // the others keep what was known. That is too old from now on, so nobody gets them before the system answers
      const unknown = await filesWithoutRights(tx, source.id, broken)
      await saveRights(tx, base, source.id, unknown.map((address) => ({ address, readers: [NOBODY], why: NO_ANSWER, at: NEVER })))
      return true
    }, 'sources.rights')
    return isIn ? { asked: new Set(read.map(({ address }) => address)), broken: new Set(broken), stopped: found.stopped } : 'taken'
  }
}

/** Whoever saves a page has a new right with its text or none: all of it is one transaction. */
async function keep(tx: AreaTx, base: BaseRow, source: string, files: readonly FileToAsk[], found: ReadersFound, at: Date): Promise<{ rights: number; groups: number }> {
  if (files.length === 0) return { rights: 0, groups: 0 }
  const named = new Map<string, ReaderThere>()
  const note = (one: SourcePrincipal): void => {
    if (one.kind === 'everyone') return
    const key = `${one.kind} ${one.externalId}`
    if (one.kind === 'group') return void named.set(key, { kind: 'group', externalId: one.externalId })
    // one answer has the address of a person, another one their name for signing in, and a third one only their id: what one of them says counts
    const both = (now: string | null | undefined, before: string | null | undefined) => ((digest) => digest ?? (before === undefined ? digest : before))(now === undefined ? undefined : addressDigest(source, now))
    const before = named.get(key)
    named.set(key, { kind: 'person', externalId: one.externalId, address: both(one.address, before?.address), signIn: both(one.signIn, before?.signIn) })
  }
  const layersOf = (id: string): ReadonlyArray<readonly SourcePrincipal[]> => ((one: FileReaders) => ('reason' in one ? [] : one.layers))(found.files.get(id)!)
  for (const [externalId, group] of found.groups) {
    note({ kind: 'group', externalId, name: null })
    for (const member of group.members) note(member)
  }
  for (const { id } of files) for (const layer of layersOf(id)) for (const one of layer) note(one)
  const numberOf = await saveReadersThere(tx, source, [...named.values()], at)
  const isNamed = (one: SourcePrincipal): one is Exclude<SourcePrincipal, { kind: 'everyone' }> => one.kind !== 'everyone'
  // everybody is never written down as a member of a group: such a group would let in people whom nobody has named
  const others = await saveGroupsThere(tx, source, [...found.groups].map(([externalId, { members, readAt, problem }]) => ({ group: numberOf({ kind: 'group', externalId }), members: members.filter(isNamed).map(numberOf), askedAt: readAt, why: problem ?? null })))

  const groups = await groupsNow(tx, source, [...new Set(files.flatMap(({ id }) => layersOf(id).flat().flatMap((one) => (one.kind === 'group' ? [one.externalId] : []))))])
  const sets = new Map<string, string[][]>()
  const rights = files.map(({ address, id }): RightsOfFile => {
    const said = found.files.get(id)!
    const closed = 'reason' in said ? said.reason : closedBy(said, groups)
    if (closed !== null) return { address, readers: [NOBODY], why: closed, at }
    const oldest = Math.min(at.getTime(), ...layersOf(id).flat().flatMap((one) => (one.kind === 'group' ? [groups.get(one.externalId)?.oldest?.getTime() ?? 0] : [])))
    return { address, readers: namesOfLayers(source, layersOf(id).filter((layer) => layer.every(isNamed)).map((layer) => layer.filter(isNamed).map(numberOf)), sets), why: null, at: new Date(oldest) }
  })
  await saveReaderSets(tx, source, sets)
  return { rights: await saveRights(tx, base, source, rights), groups: others }
}

/** Why nobody can read a document with these readers. Null: somebody could. */
function closedBy({ layers, anyoneLink = false }: Extract<FileReaders, { layers: unknown }>, groups: ReadonlyMap<string, GroupNow>): ClosedReason | null {
  const groupsIn = (layer: readonly SourcePrincipal[]) => layer.flatMap((one) => (one.kind === 'group' ? [{ id: one.externalId, now: groups.get(one.externalId)! }] : []))
  const problems = new Set(layers.flatMap(groupsIn).flatMap(({ now }) => now.problems))
  for (const one of ['unknown_kind', 'group_too_large'] as const) if (problems.has(one)) return one
  for (const layer of layers) {
    const its = groupsIn(layer)
    if (layer.some(({ kind }) => kind !== 'group') || its.some(({ now }) => now.hasPeople)) continue
    const unread = its.filter(({ now }) => now.problems.includes('unread'))
    if (unread.length > 0) return unread.some(({ id }) => isCompany(id)) ? 'company_unread' : 'groups_unread'
    return anyoneLink ? 'only_anyone_link' : 'nobody_named'
  }
  return layers.length === 0 ? 'nobody_named' : null
}

/** Null: everybody who may search in the base. Whoever stands in a layer stands in each larger one too, so those say nothing. */
function namesOfLayers(source: string, layers: ReadonlyArray<readonly string[]>, sets: Map<string, string[][]>): string[] | null {
  const unique = [...new Map(layers.map((layer) => [...new Set(layer)].toSorted()).map((layer) => [layer.join(' '), layer])).values()].toSorted((a, b) => a.length - b.length || (a.join(' ') < b.join(' ') ? -1 : 1))
  const telling = unique.filter((layer, at) => !unique.slice(0, at).some((smaller) => smaller.every((one) => layer.includes(one))))
  if (telling.length === 0) return null
  if (telling.length === 1 && telling[0]!.length <= MOST_NAMED) return telling[0]!.map((number) => `${THERE}${number}`)
  const name = setNameOf(source, telling)
  sets.set(name, telling)
  return [`${THERE}${name}`]
}
