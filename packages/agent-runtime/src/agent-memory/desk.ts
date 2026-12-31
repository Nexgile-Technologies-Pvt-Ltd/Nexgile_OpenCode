/**
 * What agents remember, for the people of an area (#1773): they look for it, put a wrong entry right and delete one, or everything about a
 * customer. The record of the area says who did what to which entry and why, and never the text.
 */
import { signsIn } from '../content-checks/signs.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import { spelled } from '../ledger/key.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  type AreaActor, type AreaTx, countEntriesOf, countMemory, deleteMemory, deleteMemoryEntry, endLegalHold, getLegalHold, getMemory, type LegalHold, listAgentsWithMemory, listHeldMemory, listIdleMemory, listMemories, listMemoriesAbout,
  listMemoryEntries, listMemoryEntriesFor, listMemoryFields, listMemorySources, listMemoryVersions, listOpenMemoryDeletions, type MemoryDeletion, type MemoryEntryKey, type MemoryEntryListed, type MemoryEntryRow, type MemoryMonth, type MemoryOrigin, type MemoryRow, type MemoryWriters, ownerField, putLegalHold, sameHiddenOwner,
} from '../store/index.ts'
import { type BegunDeletion, beginDeletion } from './deletions.ts'
import { type AgentMemoryOptions, HIDDEN, LONG, subjectOutside, subjectsOf, writeEntry } from './memory.ts'
import { fieldsLike } from './owners.ts'
import type { FoundEntry, OnlyWords } from './search.ts'
import { monthsBefore, yearBefore } from './times.ts'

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
  /** It has to stay for a legal case. */
  isHeld: boolean
}

/** An entry in a list of several memories. */
export interface ShownListed extends ShownMemory, Pick<MemoryEntryListed, 'number' | 'version' | 'text' | 'person' | 'runId' | 'caseKey' | 'at' | 'until' | 'usedAt' | 'idleSince' | 'isHeld' | keyof MemoryOrigin> {}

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

  /** One more than `limit` when there are more. */
  async list(areaId: string, { text, ...question }: MemoryQuestion): Promise<{ memories: Array<ShownMemory & { entries: number; changedAt: Date }>; agents: Array<{ package: string; agent: string }> }> {
    const { store, clock } = this.options
    // the number of an account that the area hides is found by its digest, and by nothing else
    const subject = text === null ? null : await subjectOutside(this.options, areaId, text)
    return store.inArea(areaId, async (tx) => {
      const fields = subject?.isHidden ? await listMemoryFields(tx) : ['']
      const subjects = subject === null ? [] : fields.flatMap((field) => subjectsOf(this.sealer, areaId, field, subject))
      const rows = await listMemories(tx, clock.now(), { ...question, text, subjects, limit: question.limit + 1 })
      return { memories: rows.map((row) => ({ ...shownMemory(row), entries: row.entries, changedAt: row.changedAt })), agents: await listAgentsWithMemory(tx) }
    }, 'memory.list')
  }

  /** The entries of the whole area, what was written last first. One more than `limit` when there are more. */
  async entries(areaId: string, question: EntriesOfArea & { after: ({ at: Date } & MemoryEntryKey) | null; limit: number }): Promise<{ entries: ShownListed[]; sources: string[]; agents: Array<{ package: string; agent: string }> }> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => ({
      entries: (await listMemoryEntriesFor(tx, { ...question, source: question.source ? spelled(question.source) : null, limit: question.limit + 1 }, clock.now())).map(shownListed),
      sources: await listMemorySources(tx),
      agents: await listAgentsWithMemory(tx),
    }), 'memory.entries')
  }

  /** The entries that these words are about, the best one first, and the memories whose subject has them in its name. `about`: one more than `most` when there are more. */
  async find(areaId: string, { text, limit, most, from = null, package: name = null, agent = null, kind = null, source = null }: EntriesOfArea & { text: string; limit: number; most: number }): Promise<FoundInMemory> {
    const { search } = this.options
    const whose = from === 'programs' ? { package: name ?? '', agent: agent ?? '' } : { package: name, agent }
    const of = { ...whose, kind, source: source === null ? null : spelled(source), isOfAgents: from === 'agents' }
    const { memories: about, agents } = await this.list(areaId, { ...whose, text, onlySubjects: true, after: null, limit: most })
    const { entries, ...rest } = search ? await search.inArea(areaId, { ...of, text, limit }) : { entries: [], more: false, without: null }
    const sources = await this.options.store.inArea(areaId, listMemorySources, 'memory.sources')
    return { ...rest, entries: entries.map(({ by, likeness, ...entry }) => ({ ...shownListed(entry), by, likeness })), about, sources, agents }
  }

  /** Null: it is not there, or nothing stands in it any more. */
  async get(areaId: string, id: string): Promise<{ memory: ShownMemory; entries: ShownEntry[]; hold: LegalHold | null; others: SameSubject[] } | null> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const memory = await getMemory(tx, id)
      if (!memory) return null
      const now = clock.now()
      const versions = Map.groupBy(await listMemoryVersions(tx, id), ({ number }) => number)
      const held = new Set(await listHeldMemory(tx, id))
      // what has to stay is shown also after its time, when no agent reads it any more
      const numbers = new Set([...(await listMemoryEntries(tx, id, now)).map(({ number }) => number), ...held])
      const entries = [...numbers].map((number) => ({ number, versions: versions.get(number)!, isHeld: held.has(number) }))
      if (entries.length === 0) return null
      const same = await this.sameSubject(tx, memory)
      const counts = new Map((await countEntriesOf(tx, same.map((one) => one.id), now)).map((one) => [one.id, one.entries]))
      const others = same.flatMap((one) => (one.id === id || !counts.has(one.id) ? [] : [{ id: one.id, package: one.package, agent: one.agent, entries: counts.get(one.id)! }]))
      return { memory: shownMemory(memory), entries, hold: await getLegalHold(tx, { kind: 'memory', target: id }), others }
    }, 'memory.get')
  }

  /** How the memory of the area has grown, by agent and month, and how much of it nobody uses. */
  async growth(areaId: string, timeZone: string): Promise<MemoryGrowth> {
    const { store, clock } = this.options
    const now = clock.now()
    const months = monthsBefore(now, timeZone, 12)
    const { months: counts, idle } = await store.inArea(areaId, (tx) => countMemory(tx, { times: months, idleSince: yearBefore(now), now }), 'memory.growth')
    return { months, counts, idle }
  }

  /** What nobody has read or written for a year, what lies there the longest first. `before`: the time that the first page has given. One more than `limit` when there are more. */
  async idle(areaId: string, { before, after, limit }: { before: Date | null; after: ({ since: Date } & MemoryEntryKey) | null; limit: number }): Promise<{ before: Date; entries: ShownListed[] }> {
    const { store, clock } = this.options
    const now = clock.now()
    const year = yearBefore(now)
    const since = before !== null && before < year ? before : year
    const rows = await store.inArea(areaId, (tx) => listIdleMemory(tx, { before: since, now, after, limit: limit + 1 }), 'memory.idle')
    return { before: since, entries: rows.map(shownListed) }
  }

  /** Deletes together what nobody has used, without the entries that somebody took out of the list. What an agent has read meanwhile stays. */
  deleteIdle(areaId: string, { before, without }: { before: Date; without: readonly MemoryEntryKey[] }, reason: string, actor: AreaActor & { id: string }): Promise<BegunDeletion | null> {
    const year = yearBefore(this.options.clock.now())
    return beginDeletion(this.options, areaId, { idleBefore: before < year ? before : year, without }, { what: 'unused', reason, actor })
  }

  /** Deletes everything that any agent of the area remembers about the same subject. Null: there is nothing any more, or all of it has to stay. */
  async deleteSubject(areaId: string, id: string, reason: string, actor: AreaActor & { id: string }): Promise<BegunDeletion | 'gone'> {
    const { store } = this.options
    const memories = await store.inArea(areaId, async (tx) => {
      const memory = await getMemory(tx, id)
      return memory && (await this.sameSubject(tx, memory)).map((one) => one.id)
    }, 'memory.same_subject')
    if (!memories) return 'gone'
    return (await beginDeletion(this.options, areaId, { memories }, { what: 'subject', reason, actor })) ?? 'gone'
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
  async correct(areaId: string, id: string, seen: SeenEntry, { text, reason }: { text: string; reason: string | null }, actor: AreaActor & { id: string }): Promise<MemoryDeed | 'hidden' | 'empty'> {
    const { clock } = this.options
    const written = await subjectOutside(this.options, areaId, text)
    if (written.isHidden || signsIn(text).length > 0) return 'hidden'
    if (spelled(written.value) === '') return 'empty'
    const deed = await this.change(areaId, id, seen, actor, 'memory.corrected', reason, async (tx, old) => {
      const at = clock.now()
      await writeEntry(tx, id, { text: written.value, by: { person: actor.id, reason }, at, until: new Date(at.getTime() + old.until.getTime() - old.at.getTime()) }, old)
      return 'done'
    })
    if (deed === 'done') this.options.onWritten?.(areaId)
    return deed
  }

  /** Deletes an entry with everything that stood in it before. Without a `reason` it is of the person themselves. */
  delete(areaId: string, id: string, seen: SeenEntry, reason: string | null, actor: AreaActor): Promise<MemoryDeed> {
    return this.change(areaId, id, seen, actor, 'memory.entry_deleted', reason, async (tx) => ((await deleteMemoryEntry(tx, id, seen.number)) ? 'done' : 'held'))
  }

  /** Deletes everything that this agent remembers about this subject, whatever has come since. `held`: all of it has to stay for a legal case. */
  async deleteAll(areaId: string, id: string, reason: string, actor: AreaActor): Promise<'done' | 'gone' | 'held'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const memory = await getMemory(tx, id)
      if (!memory) return 'gone'
      const { entries, held } = await deleteMemory(tx, id)
      if (entries === 0 && held > 0) return 'held'
      await addAreaEvent(tx, clock, { type: 'memory.deleted', v: 1, actor, details: { memory: id, package: memory.package, agent: memory.agent, entries, ...(held > 0 && { held }), reason } })
      return 'done'
    }, 'memory.delete_all')
  }

  /** The memories of every agent and of programs about whom this one is, itself among them. One for all cases of the area is about nobody. */
  private async sameSubject(tx: AreaTx, memory: MemoryRow): Promise<MemoryRow[]> {
    const { field, subject } = memory
    if (field === null || field === ownerField('area')) return [memory]
    if (subject.startsWith(HIDDEN)) return sameHiddenOwner(tx, memory)
    const rules = this.options.rulesOf?.(tx.area) ?? null
    // `customer` of one package is `customer_id` of another, as the settings say, and an address has any letters
    return listMemoriesAbout(tx, (rules ? fieldsLike(rules, field) : [field]).map((one) => ({ field: one, subject, anyCase: one === ownerField('person') || field === ownerField('person') })))
  }

  private change(areaId: string, id: string, { number, version }: SeenEntry, actor: AreaActor, type: string, reason: string | null, work: (tx: AreaTx, old: MemoryEntryRow) => Promise<'done' | 'held'>): Promise<MemoryDeed> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx): Promise<MemoryDeed> => {
      // it is held until the end, so no agent writes in between
      const memory = await getMemory(tx, id)
      const old = memory && (await listMemoryEntries(tx, id, clock.now())).find((entry) => entry.number === number)
      if (!old) return 'gone'
      if (old.version !== version) return 'changed'
      if ((await work(tx, old)) === 'held') return 'held'
      await addAreaEvent(tx, clock, { type, v: 1, actor, details: { memory: id, package: memory.package, agent: memory.agent, entry: `${number}.${version}`, ...(reason === null ? { own: true } : { reason }) } })
      return 'done'
    }, type)
  }
}

export const shownListed = ({ number, version, text, person, runId, caseKey, at, until, usedAt, idleSince, isHeld, accessKey, keyName, source, saidAt, kind, ...memory }: MemoryEntryListed): ShownListed =>
  ({ ...shownMemory(memory), number, version, text, person, runId, caseKey, at, until, usedAt, idleSince, isHeld, accessKey, keyName, source, saidAt, kind })
