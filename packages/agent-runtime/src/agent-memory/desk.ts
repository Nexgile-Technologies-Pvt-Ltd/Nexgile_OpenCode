/**
 * What agents remember, for the people of an area (#1773): they look for it, put a wrong entry right and delete one, or everything about a
 * customer. The record of the area says who did what to which entry and why, and never the text.
 */
import { signsIn } from '../content-checks/signs.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import { spelled } from '../ledger/key.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addMemoryEntry, type AreaActor, type AreaTx, deleteMemory, deleteMemoryEntry, getMemory, listAgentsWithMemory, listMemories, listMemoryEntries, listMemoryFields, listMemoryVersions, type MemoryEntryRow, type MemoryRow,
} from '../store/index.ts'
import { type AgentMemoryOptions, HIDDEN, LONG, subjectOutside, subjectsOf } from './memory.ts'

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
}

export interface MemoryQuestion {
  /** Words of an entry, or the subject, such as the number of a customer. */
  text: string | null
  package: string | null
  agent: string | null
  after: { changedAt: Date; id: string } | null
  limit: number
}

/** The entry that the person had before them. */
interface SeenEntry {
  number: number
  version: number
}

/** `changed`: somebody else, or an agent, was faster. `gone`: it is not there any more. */
export type MemoryDeed = 'done' | 'changed' | 'gone'

const shown = ({ id, package: name, agent, field, subject }: MemoryRow): ShownMemory => ({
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
      return { memories: rows.map((row) => ({ ...shown(row), entries: row.entries, changedAt: row.changedAt })), agents: await listAgentsWithMemory(tx) }
    }, 'memory.list')
  }

  /** Null: it is not there, or nothing stands in it any more. */
  async get(areaId: string, id: string): Promise<{ memory: ShownMemory; entries: ShownEntry[] } | null> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const memory = await getMemory(tx, id)
      if (!memory) return null
      const versions = Map.groupBy(await listMemoryVersions(tx, id), ({ number }) => number)
      const entries = (await listMemoryEntries(tx, id, clock.now())).map(({ number }) => ({ number, versions: versions.get(number)! }))
      return entries.length === 0 ? null : { memory: shown(memory), entries }
    }, 'memory.get')
  }

  /** Writes the next version of an entry. It holds as long as the one before was to hold. `hidden`: the area hides something in the text. `empty`: it has nothing that somebody can see. */
  async correct(areaId: string, id: string, seen: SeenEntry, { text, reason }: { text: string; reason: string }, actor: AreaActor & { id: string }): Promise<MemoryDeed | 'hidden' | 'empty'> {
    const { clock } = this.options
    const written = await subjectOutside(this.options, areaId, text)
    if (written.isHidden || signsIn(text).length > 0) return 'hidden'
    if (spelled(written.value) === '') return 'empty'
    return this.change(areaId, id, seen, actor, 'memory.corrected', reason, async (tx, old) => {
      const at = clock.now()
      await addMemoryEntry(tx, id, { text: written.value, by: { person: actor.id, reason }, at, until: new Date(at.getTime() + old.until.getTime() - old.at.getTime()) }, old)
    })
  }

  /** Deletes an entry with everything that stood in it before. */
  delete(areaId: string, id: string, seen: SeenEntry, reason: string, actor: AreaActor): Promise<MemoryDeed> {
    return this.change(areaId, id, seen, actor, 'memory.entry_deleted', reason, (tx) => deleteMemoryEntry(tx, id, seen.number))
  }

  /** Deletes everything that this agent remembers about this subject, whatever has come since. */
  async deleteAll(areaId: string, id: string, reason: string, actor: AreaActor): Promise<'done' | 'gone'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const memory = await getMemory(tx, id)
      if (!memory) return 'gone'
      const entries = await deleteMemory(tx, id)
      await addAreaEvent(tx, clock, { type: 'memory.deleted', v: 1, actor, details: { memory: id, package: memory.package, agent: memory.agent, entries, reason } })
      return 'done'
    }, 'memory.delete_all')
  }

  private change(areaId: string, id: string, { number, version }: SeenEntry, actor: AreaActor, type: string, reason: string, work: (tx: AreaTx, old: MemoryEntryRow) => Promise<unknown>): Promise<MemoryDeed> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx): Promise<MemoryDeed> => {
      // it is held until the end, so no agent writes in between
      const memory = await getMemory(tx, id)
      const old = memory && (await listMemoryEntries(tx, id, clock.now())).find((entry) => entry.number === number)
      if (!old) return 'gone'
      if (old.version !== version) return 'changed'
      await work(tx, old)
      await addAreaEvent(tx, clock, { type, v: 1, actor, details: { memory: id, package: memory.package, agent: memory.agent, entry: `${number}.${version}`, reason } })
      return 'done'
    }, type)
  }
}
