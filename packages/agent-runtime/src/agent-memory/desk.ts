/**
 * What agents remember, for the people of an area (#1773): they look for it, put a wrong entry right and delete one, or everything about a
 * customer. The record of the area says who did what to which entry and why, and never the text.
 */
import { signsIn } from '../content-checks/signs.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import { spelled } from '../ledger/key.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  type AreaActor, type AreaTx, countEntriesOf, countMemory, countMemoryKinds, deleteMemory, deleteMemoryEntry, endLegalHold, getLegalHold, getMemory, type LegalHold, listAgentsWithMemory, listHeldMemory, listIdleMemory, listMemories,
  listMemoryEntries, listMemoryEntriesFor, listMemoryFields, listMemorySources, listMemoryVersions, listOpenMemoryDeletions, type MemoryDeletion, type MemoryEntryKey, type MemoryEntryListed, type MemoryEntryRow, type MemoryMonth, type MemoryOrigin, type MemoryRow, type MemorySet, type MemoryWriters, putLegalHold, setMemoryEntry,
} from '../store/index.ts'
import { callerOf, noteCalls } from './calls.ts'
import { type BegunDeletion, beginDeletion } from './deletions.ts'
import { kindsHiddenFrom, kindsOfArea, mayHave, NOBODY, type Viewer } from './kinds.ts'
import { type AgentMemoryOptions, HIDDEN, LONG, subjectOutside, subjectsOf, writeEntry } from './memory.ts'
import type { MemoryRules } from './owners.ts'
import { type Moved, moveSubject, type NotMoved } from './moves.ts'
import { memoriesLike } from './same-subject.ts'
import type { FoundEntry, OnlyWords } from './search.ts'
import { monthsBefore, yearBefore } from './times.ts'
import { type Weight, weightOf } from './weight.ts'

/** Of whom it is. `hidden`: the area hides the value. `long`: only its digest is kept. */
export type MemorySubject = { field: string; is: 'plain'; value: string } | { field: string; is: 'hidden' | 'long' }

export interface ShownMemory {
  id: string
  package: string
  agent: string
  /** Null: one memory for all cases of the area. */
  about: MemorySubject | null
}

export interface ShownEntry {
  number: number
  /** The newest first. */
  versions: MemoryEntryRow[]
  /** How much the newest one counts today. Null: this area does not weigh its entries. */
  weight: Weight | null
  /** It has to stay for a legal case. */
  isHeld: boolean
}

/** An entry in a list of several memories. */
export interface ShownListed extends ShownMemory, Pick<MemoryEntryListed, 'number' | 'version' | 'text' | 'person' | 'runId' | 'caseKey' | 'at' | 'until' | 'idleSince' | 'isHeld' | keyof MemoryOrigin> {
  /** How much it counts today. Null: this area does not weigh its entries. */
  weight: Weight | null
}


export interface FoundInMemory {
  entries: Array<ShownListed & Pick<FoundEntry, 'by' | 'likeness'>>
  /** Whether other entries fit, too. */
  more: boolean
  /** Why only words were compared. Null: the meaning was, too. */
  without: OnlyWords | null
  about: Array<ShownMemory & { entries: number; changedAt: Date }>
  /** The systems from which programs have sent something. */
  sources: string[]
  agents: Array<{ package: string; agent: string }>
}

/** How many entries of each kind there are, for whoever looks. */
export interface KindCounts {
  all: number
  /** Every kind of the area that they may see, and each one that an entry still has. */
  kinds: Array<{ kind: string; entries: number }>
  /** So many of which nobody has said what they are. */
  none: number
}

/** What another agent, or another package, remembers about the same subject. */
export interface SameSubject {
  id: string
  package: string
  agent: string
  entries: number
}

export interface MemoryGrowth {
  /** When each of the last twelve months began in the time zone of the area, the oldest first. What is older counts as `after` 0. */
  months: Date[]
  counts: MemoryMonth[]
  /** Entries that nobody has read or written for a year. */
  idle: number
}

export interface MemoryQuestion {
  /** Words of an entry, or the subject, such as the number of a customer. */
  text: string | null
  package: string | null
  agent: string | null
  /** The words are not looked for in the entries. */
  onlySubjects?: boolean
  after: { changedAt: Date; id: string } | null
  limit: number
}

/** Which entries of the area somebody asks for. What is null, or not there, makes no difference. */
export interface EntriesOfArea {
  from?: MemoryWriters | null
  /** Of this agent, or of all agents of this package. */
  package?: string | null
  agent?: string | null
  /** Where a program has it from, such as CRM. */
  source?: string | null
  /** Empty text: those of which nobody has said the kind. */
  kind?: string | null
}

/** The entry that the person had before them. */
interface SeenEntry {
  number: number
  version: number
}

/** `changed`: somebody else, or an agent, was faster. `gone`: it is not there any more. `held`: it has to stay for a legal case. */
export type MemoryDeed = 'done' | 'changed' | 'gone' | 'held'

export const shownMemory = ({ id, package: name, agent, field, subject }: MemoryRow): ShownMemory => ({
  id, package: name, agent,
  about: field === null ? null : subject.startsWith(HIDDEN) ? { field, is: 'hidden' } : subject.startsWith(LONG) ? { field, is: 'long' } : { field, is: 'plain', value: subject },
})

export class MemoryDesk {
  private readonly sealer: Sealer

  constructor(private readonly options: AgentMemoryOptions) {
    this.sealer = createSealer(options.keys)
  }

  private rulesOf(areaId: string): MemoryRules | null {
    return this.options.rulesOf?.(areaId) ?? null
  }
  /** The kinds of which this one sees no entry. */
  private hiddenFrom(areaId: string, viewer: Viewer): string[] {
    return kindsHiddenFrom(this.rulesOf(areaId), viewer)
  }
  private readonly shown = (areaId: string) => (entry: MemoryEntryListed): ShownListed => shownListed(entry, this.rulesOf(areaId), this.options.clock.now())

  /** One more than `limit` when there are more. */
  async list(areaId: string, { text, ...question }: MemoryQuestion, viewer: Viewer = NOBODY): Promise<{ memories: Array<ShownMemory & { entries: number; changedAt: Date }>; agents: Array<{ package: string; agent: string }> }> {
    const { store, clock } = this.options
    // the number of an account that the area hides is found by its digest, and by nothing else
    const subject = text === null ? null : await subjectOutside(this.options, areaId, text)
    return store.inArea(areaId, async (tx) => {
      const fields = subject?.isHidden ? await listMemoryFields(tx) : ['']
      const subjects = subject === null ? [] : fields.flatMap((field) => subjectsOf(this.sealer, areaId, field, subject))
      const rows = await listMemories(tx, clock.now(), { ...question, text, subjects, without: this.hiddenFrom(areaId, viewer), limit: question.limit + 1 })
      return { memories: rows.map((row) => ({ ...shownMemory(row), entries: row.entries, changedAt: row.changedAt })), agents: await listAgentsWithMemory(tx) }
    }, 'memory.list')
  }

  /** The entries of the whole area, what was written last first. One more than `limit` when there are more. */
  async entries(areaId: string, question: EntriesOfArea & { after: ({ at: Date } & MemoryEntryKey) | null; limit: number }, viewer: Viewer = NOBODY): Promise<{ entries: ShownListed[]; sources: string[]; agents: Array<{ package: string; agent: string }> }> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => ({
      entries: (await listMemoryEntriesFor(tx, { ...question, source: question.source ? spelled(question.source) : null, without: this.hiddenFrom(areaId, viewer), limit: question.limit + 1 }, clock.now())).map(this.shown(areaId)),
      sources: await listMemorySources(tx),
      agents: await listAgentsWithMemory(tx),
    }), 'memory.entries')
  }

  /** What an entry of this area can be, for whoever looks. */
  kindsFor(areaId: string, viewer: Viewer = NOBODY): string[] {
    const [rules, hidden] = [this.rulesOf(areaId), this.hiddenFrom(areaId, viewer)]
    return rules === null ? [] : kindsOfArea(rules).filter((kind) => !hidden.includes(kind))
  }

  /** How many entries of each kind there are, of those that somebody asks for. */
  async kinds(areaId: string, { kind: _, source = null, ...of }: EntriesOfArea, viewer: Viewer = NOBODY): Promise<KindCounts> {
    const { store, clock } = this.options
    const without = this.hiddenFrom(areaId, viewer)
    const rows = await store.inArea(areaId, (tx) => countMemoryKinds(tx, { ...of, source: source === null ? null : spelled(source), without }, clock.now()), 'memory.kinds')
    const counts = new Map(rows.map(({ kind, entries }) => [kind, entries]))
    return {
      all: rows.reduce((sum, { entries }) => sum + entries, 0), none: counts.get(null) ?? 0,
      kinds: [...new Set([...this.kindsFor(areaId, viewer), ...rows.flatMap(({ kind }) => kind ?? [])])].map((kind) => ({ kind, entries: counts.get(kind) ?? 0 })),
    }
  }

  /** The entries that these words are about, the best one first, and the memories whose subject has them in its name. `about`: one more than `most` when there are more. */
  async find(areaId: string, { text, limit, most, from = null, package: name = null, agent = null, kind = null, source = null }: EntriesOfArea & { text: string; limit: number; most: number }, viewer: Viewer = NOBODY): Promise<FoundInMemory> {
    const { search } = this.options
    const whose = from === 'programs' ? { package: name ?? '', agent: agent ?? '' } : { package: name, agent }
    const of = { ...whose, kind, source: source === null ? null : spelled(source), isOfAgents: from === 'agents', without: this.hiddenFrom(areaId, viewer) }
    const { memories: about, agents } = await this.list(areaId, { ...whose, text, onlySubjects: true, after: null, limit: most }, viewer)
    const { entries, ...rest } = search ? await search.inArea(areaId, { ...of, text, limit }) : { entries: [], more: false, without: null }
    const sources = await this.options.store.inArea(areaId, listMemorySources, 'memory.sources')
    return { ...rest, entries: entries.map(({ by, likeness, ...entry }) => ({ ...this.shown(areaId)(entry), by, likeness })), about, sources, agents }
  }

  /** Null: it is not there, or nothing stands in it any more. `without`: so many entries are of a kind that whoever looks may not see. */
  async get(areaId: string, id: string, viewer: Viewer = NOBODY): Promise<{ memory: ShownMemory; entries: ShownEntry[]; without: number; hold: LegalHold | null; others: SameSubject[] } | null> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const memory = await getMemory(tx, id)
      if (!memory) return null
      const now = clock.now()
      const versions = Map.groupBy(await listMemoryVersions(tx, id), ({ number }) => number)
      const held = new Set(await listHeldMemory(tx, id))
      // what has to stay is shown also after its time, when no agent reads it any more
      const numbers = new Set([...(await listMemoryEntries(tx, id, now)).map(({ number }) => number), ...held])
      if (numbers.size === 0) return null
      const [rules, without] = [this.rulesOf(areaId), this.hiddenFrom(areaId, viewer)]
      const hidden = new Set(without)
      const entries = [...numbers].map((number) => ({ number, versions: versions.get(number)!, isHeld: held.has(number) })).filter(({ versions: [newest] }) => newest!.kind === null || !hidden.has(newest!.kind))
        .map((entry) => ({ ...entry, weight: rules && weightOf(entry.versions[0]!, rules, now) }))
      const same = await memoriesLike(tx, memory, this.rulesOf(areaId))
      const counts = new Map((await countEntriesOf(tx, same.map((one) => one.id), now, without)).map((one) => [one.id, one.entries]))
      const others = same.flatMap((one) => (one.id === id || !counts.has(one.id) ? [] : [{ id: one.id, package: one.package, agent: one.agent, entries: counts.get(one.id)! }]))
      return { memory: shownMemory(memory), entries, without: numbers.size - entries.length, hold: await getLegalHold(tx, { kind: 'memory', target: id }), others }
    }, 'memory.get')
  }

  /** How the memory of the area has grown, by agent and month, and how much of it nobody uses. What this person may not have does not count. */
  async growth(areaId: string, timeZone: string, viewer: Viewer = NOBODY): Promise<MemoryGrowth> {
    const { store, clock } = this.options
    const now = clock.now()
    const months = monthsBefore(now, timeZone, 12)
    const { months: counts, idle } = await store.inArea(areaId, (tx) => countMemory(tx, { times: months, idleSince: yearBefore(now), now, without: this.hiddenFrom(areaId, viewer) }), 'memory.growth')
    return { months, counts, idle }
  }

  /** What nobody has read or written for a year, what lies there the longest first. `before`: the time that the first page has given. One more than `limit` when there are more. */
  async idle(areaId: string, { before, after, limit }: { before: Date | null; after: ({ since: Date } & MemoryEntryKey) | null; limit: number }, viewer: Viewer = NOBODY): Promise<{ before: Date; entries: ShownListed[] }> {
    const { store, clock } = this.options
    const now = clock.now()
    const year = yearBefore(now)
    const since = before !== null && before < year ? before : year
    const rows = await store.inArea(areaId, (tx) => listIdleMemory(tx, { before: since, now, after, without: this.hiddenFrom(areaId, viewer), limit: limit + 1 }), 'memory.idle')
    return { before: since, entries: rows.map(this.shown(areaId)) }
  }

  /** Deletes together what nobody has used, without the entries that somebody took out of the list. What an agent has read meanwhile stays. */
  deleteIdle(areaId: string, { before, without }: { before: Date; without: readonly MemoryEntryKey[] }, reason: string, actor: AreaActor & { id: string }, viewer: Viewer = NOBODY): Promise<BegunDeletion | null> {
    const year = yearBefore(this.options.clock.now())
    return beginDeletion(this.options, areaId, { idleBefore: before < year ? before : year, without, withoutKinds: this.hiddenFrom(areaId, viewer) }, { what: 'unused', reason, actor })
  }

  /** Deletes everything that any agent of the area remembers about the same subject. Null: there is nothing any more, or all of it has to stay. */
  async deleteSubject(areaId: string, id: string, reason: string, actor: AreaActor & { id: string }): Promise<BegunDeletion | 'gone'> {
    const { store } = this.options
    const memories = await store.inArea(areaId, async (tx) => {
      const memory = await getMemory(tx, id)
      return memory && (await memoriesLike(tx, memory, this.rulesOf(areaId))).map((one) => one.id)
    }, 'memory.same_subject')
    if (!memories) return 'gone'
    return (await beginDeletion(this.options, areaId, { memories }, { what: 'subject', reason, actor })) ?? 'gone'
  }

  /** Brings everything that any agent and any program remembers about the same subject to another one: two records of one customer were made one. */
  moveSubject(areaId: string, id: string, what: { to: string; reason: string }, actor: AreaActor & { id: string }): Promise<Moved | NotMoved> {
    return moveSubject(this.options, this.sealer, areaId, id, what, actor)
  }

  /** What is being deleted at this moment. */
  deletions(areaId: string): Promise<Array<MemoryDeletion & { left: number }>> {
    return this.options.store.inArea(areaId, (tx) => listOpenMemoryDeletions(tx), 'memory.deletions')
  }

  /** From now on nothing deletes what this agent remembers about this subject. */
  async hold(areaId: string, id: string, reason: string, actor: AreaActor & { id: string }): Promise<'done' | 'gone' | 'held'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const memory = await getMemory(tx, id)
      if (!memory) return 'gone'
      const hold: LegalHold = { id: `hold-${Bun.randomUUIDv7()}`, kind: 'memory', target: id, reason, person: actor.id, at: clock.now() }
      if (!(await putLegalHold(tx, hold))) return 'held'
      await addAreaEvent(tx, clock, { type: 'hold.put', v: 1, actor, details: { hold: hold.id, memory: id, package: memory.package, agent: memory.agent, reason } })
      return 'done'
    }, 'memory.hold')
  }

  async endHold(areaId: string, id: string, reason: string, actor: AreaActor & { id: string }): Promise<'done' | 'gone'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const memory = await getMemory(tx, id)
      const hold = memory && (await getLegalHold(tx, { kind: 'memory', target: id }))
      if (!hold || !(await endLegalHold(tx, hold.id, { person: actor.id, reason, at: clock.now() }))) return 'gone'
      await addAreaEvent(tx, clock, { type: 'hold.ended', v: 1, actor, details: { hold: hold.id, memory: id, package: memory.package, agent: memory.agent, reason } })
      return 'done'
    }, 'memory.end_hold')
  }

  /** Writes the next version of an entry. It holds as long as the one before was to hold. `hidden`: the area hides something in the text. `empty`: it has nothing that somebody can see. Without a `reason` it is of the person themselves. */
  async correct(areaId: string, id: string, seen: SeenEntry, { text, reason }: { text: string; reason: string | null }, actor: AreaActor & { id: string }, viewer: Viewer = NOBODY): Promise<MemoryDeed | 'hidden' | 'empty'> {
    const { clock } = this.options
    const written = await subjectOutside(this.options, areaId, text)
    if (written.isHidden || signsIn(text).length > 0) return 'hidden'
    if (spelled(written.value) === '') return 'empty'
    const deed = await this.change(areaId, id, seen, { actor, viewer }, 'memory.corrected', { reason }, async (tx, old) => {
      const at = clock.now()
      await writeEntry(tx, id, { text: written.value, by: { person: actor.id, reason }, at, until: new Date(at.getTime() + old.until.getTime() - old.at.getTime()) }, old)
      return 'done'
    })
    if (deed === 'done') this.options.onWritten?.(areaId)
    return deed
  }

  /** Deletes an entry with everything that stood in it before. Without a `reason` it is of the person themselves. */
  delete(areaId: string, id: string, seen: SeenEntry, reason: string | null, actor: AreaActor, viewer: Viewer = NOBODY): Promise<MemoryDeed> {
    return this.change(areaId, id, seen, { actor, viewer }, 'memory.entry_deleted', { reason }, async (tx) => ((await deleteMemoryEntry(tx, id, seen.number)) ? 'done' : 'held'))
  }

  /**
   * Says what an entry is, how important it is, and how fast it fades. Its text and its versions stay as they are. `seen`: what stood there before the
   * person: when somebody else has said something else meanwhile, it is `changed`. `kind`: the area does not have this one, or the person may not see such entries.
   */
  async set(areaId: string, id: string, seen: SeenEntry & Required<MemorySet>, to: MemorySet, actor: AreaActor & { id: string }, viewer: Viewer = NOBODY): Promise<MemoryDeed | 'kind'> {
    const rules = this.rulesOf(areaId)
    if (rules === null || (to.kind != null && !(kindsOfArea(rules).includes(to.kind) && (viewer === 'self' || mayHave(rules, to.kind, viewer))))) return 'kind'
    const names = (['kind', 'importance', 'fades'] as const).filter((name) => to[name] !== undefined)
    return this.change(areaId, id, seen, { actor, viewer }, 'memory.entry_set', Object.fromEntries(names.map((name) => [name, to[name] ?? null])), async (tx, old) => {
      if (names.every((name) => old[name] === to[name]) && (to.kind === undefined || old.kindBy !== null)) return 'same'
      if (names.some((name) => old[name] !== seen[name])) return 'changed'
      await setMemoryEntry(tx, { memory: id, number: seen.number }, to)
      return 'done'
    })
  }

  /** Deletes everything that this agent remembers about this subject, whatever has come since. `held`: all of it has to stay for a legal case. */
  async deleteAll(areaId: string, id: string, reason: string, actor: AreaActor): Promise<'done' | 'gone' | 'held'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const memory = await getMemory(tx, id)
      if (!memory) return 'gone'
      const { entries, held } = await deleteMemory(tx, id)
      if (entries === 0 && held > 0) return 'held'
      await noteCalls(this.options, tx, [{ ...callerOf(actor), package: memory.package, agent: memory.agent, memory: id, did: 'deleted', why: 'subject', count: entries }])
      await addAreaEvent(tx, clock, { type: 'memory.deleted', v: 1, actor, details: { memory: id, package: memory.package, agent: memory.agent, entries, ...(held > 0 && { held }), reason } })
      return 'done'
    }, 'memory.delete_all')
  }

  /** `told`: what the record of the area says beside which entry it was. */
  private change(
    areaId: string, id: string, { number, version }: SeenEntry, { actor, viewer }: { actor: AreaActor; viewer: Viewer }, type: 'memory.corrected' | 'memory.entry_set' | 'memory.entry_deleted', told: { reason: string | null } | Record<string, string | null>,
    work: (tx: AreaTx, old: MemoryEntryRow) => Promise<'done' | 'held' | 'changed' | 'same'>,
  ): Promise<MemoryDeed> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx): Promise<MemoryDeed> => {
      // it is held until the end, so no agent writes in between
      const memory = await getMemory(tx, id)
      const old = memory && (await listMemoryEntries(tx, id, clock.now())).find((entry) => entry.number === number)
      if (!old || (old.kind !== null && this.hiddenFrom(areaId, viewer).includes(old.kind))) return 'gone'
      if (old.version !== version) return 'changed'
      const became = await work(tx, old)
      if (became === 'same') return 'done'
      if (became !== 'done') return became
      const said = 'reason' in told && told.reason === null ? { own: true } : told
      const what = { 'memory.corrected': { did: 'changed', at: version + 1 }, 'memory.entry_set': { did: 'changed', why: 'set', at: version }, 'memory.entry_deleted': { did: 'deleted' } } as const
      const { at, ...did } = { at: undefined, ...what[type] }
      await noteCalls(this.options, tx, [{ ...callerOf(actor), package: memory.package, agent: memory.agent, memory: id, ...did, count: 1, entries: at === undefined ? [] : [{ memory: id, number, version: at }] }])
      await addAreaEvent(tx, clock, { type, v: 1, actor, details: { memory: id, package: memory.package, agent: memory.agent, entry: `${number}.${version}`, ...said } })
      return 'done'
    }, type)
  }
}

export const shownListed = (
  { number, version, text, person, runId, caseKey, at, until, usedAt, idleSince, isHeld, accessKey, keyName, source, saidAt, kind, kindBy, saidKind, importance, fades, ...memory }: MemoryEntryListed, rules: MemoryRules | null, now: Date,
): ShownListed => {
  const entry = { at, person, usedAt, saidAt, kind, importance, fades }
  return { ...shownMemory(memory), ...entry, number, version, text, runId, caseKey, until, idleSince, isHeld, accessKey, keyName, source, kindBy, saidKind, weight: rules && weightOf(entry, rules, now) }
}
