/** Where the memory of an area is kept, for its people (#2083): how far it is on its way, what somebody has changed in the service, and what holds then. */
import type { Clock } from '../../contracts/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import {
  type AreaActor, type AreaTx, beginMemoryService, type CarriedCounts, clearMemoryOutside, countLeftOutside, countMemoryOutside, countOpenMemory, deleteMemoryEntry, endMemoryService, getMemory, getMemoryService, leaveMemoryService, listMemoryDifferences,
  type MemoryEntryKey, type MemoryServiceRow, sendMemoryAgain, setMemoryService, settleTroubles, type Store,
} from '../../store/index.ts'
import { type ShownMemory, shownMemory } from '../desk.ts'
import { MEMORY_SERVICE_TROUBLES } from './carrier.ts'
import { dropServiceKey, serviceKeyGivenAt } from './keys.ts'
import { memoryServiceKind } from './kinds.ts'
import type { MemoryServiceSettings } from './settings.ts'

export interface ShownService {
  /** Null: this area has never had one. */
  row: MemoryServiceRow | null
  /** How many entries this database has that agents may read. */
  here: number
  counts: CarriedCounts | null
  /** How many entries stand in the service, or can stand there. */
  left: number
  keyGivenAt: Date | null
}

export interface ShownDifference extends ShownMemory {
  number: number
  /** What stands here. */
  text: string
  is: 'changed' | 'deleted'
}

/** `write`: what stands here is written there once more. `delete`: it is deleted here too. */
export type Settled = 'write' | 'delete'

const CLEAR_AT_ONCE = 20_000

/** In the transaction of the change that says where it is: from now on the entries go there. `setting`: the number of this change. */
export async function beginService(tx: AreaTx, { kind, setting, at }: { kind: string; setting: number; at: Date }): Promise<void> {
  await beginMemoryService(tx, { id: `memory-service-${Bun.randomUUIDv7()}`, kind, setting, space: `nexgile-${Bun.randomUUIDv7()}`, at })
}
/** In the transaction of the change that takes it away: agents read from this database, and the service deletes. */
export const leaveService = leaveMemoryService
/** In the transaction of a change that says where its key lies now. */
export const setService = setMemoryService
/** Why nobody can set this up now. Null: nothing speaks against it. `before`: what the setting said until now. */
export async function whyNotService(tx: AreaTx, kind: string, before: MemoryServiceSettings | undefined, after: MemoryServiceSettings): Promise<string | null> {
  const row = await getMemoryService(tx)
  if (!row || row.state === 'over') return null
  if (row.state === 'leaving') return 'The service that this area had before is still deleting what stood there. Connect another one when that is over.'
  if (row.kind !== kind || before === undefined) return 'This area keeps its memory in another service. Bring it back into this database first.'
  return before.address === after.address ? null : 'The entries of this area stand at the address of before. Bring them back into this database first, and then connect the other address.'
}

export class MemoryServiceDesk {
  constructor(private readonly parts: { store: Store; clock: Pick<Clock, 'now'>; ring(areaId: string): void }) {}

  state(areaId: string): Promise<ShownService> {
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      const row = await getMemoryService(tx)
      const isOpen = row !== null && row.state !== 'over'
      return { row, here: await countOpenMemory(tx, clock.now()), counts: isOpen ? await countMemoryOutside(tx, row.id) : null, left: isOpen ? await countLeftOutside(tx, row.id) : 0, keyGivenAt: isOpen ? await serviceKeyGivenAt(tx, row.kind) : null }
    }, 'memory_service.state')
  }

  /** The other company that has the entries of this area too, by the name of its service. Null: nobody has. */
  async keptAt(areaId: string): Promise<string | null> {
    const row = await this.parts.store.inArea(areaId, (tx) => getMemoryService(tx), 'memory_service.kept_at')
    return row === null || row.state === 'over' ? null : memoryServiceKind(row.kind)?.title ?? row.kind
  }

  /** What somebody has changed or deleted in the service. One more than `limit` when there are more. */
  differences(areaId: string, after: MemoryEntryKey | null, limit: number): Promise<ShownDifference[]> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const row = await getMemoryService(tx)
      if (!row || row.state === 'over') return []
      const rows = await listMemoryDifferences(tx, row.id, { after, limit: limit + 1 })
      return rows.map(({ memory, number, text, state, ...of }) => ({ ...shownMemory({ id: memory, ...of }), number, text, is: state === 'missing' ? 'deleted' : 'changed' }))
    }, 'memory_service.differences')
  }

  /** Somebody decides what holds. Gives how many it was done for, and how many have to stay for a legal case. */
  async settle(areaId: string, entries: readonly MemoryEntryKey[], how: Settled, reason: string, actor: AreaActor & { id: string }): Promise<{ done: number; held: number }> {
    const { store, clock, ring } = this.parts
    const answer = await store.inArea(areaId, async (tx) => {
      const row = await getMemoryService(tx)
      if (!row || row.state === 'over') return { done: 0, held: 0 }
      // each of them in one order, as everybody who works in several memories
      const sorted = entries.toSorted((one, other) => (one.memory < other.memory ? -1 : one.memory > other.memory ? 1 : one.number - other.number))
      if (how === 'write') {
        const again = await sendMemoryAgain(tx, row.id, sorted)
        if (again.length > 0) await addAreaEvent(tx, clock, { type: 'memory.sent_again', v: 1, actor, details: { service: row.kind, entries: again.length, reason } })
        return { done: again.length, held: 0 }
      }
      let [done, held] = [0, 0]
      const known = new Set((await listMemoryDifferences(tx, row.id, { limit: 10_000 })).map(({ memory, number }) => `${memory}/${number}`))
      for (const { memory: id, number } of sorted.filter((one) => known.has(`${one.memory}/${one.number}`))) {
        const memory = await getMemory(tx, id)
        if (!memory) continue
        if (!(await deleteMemoryEntry(tx, id, number))) held++
        else {
          done++
          await addAreaEvent(tx, clock, { type: 'memory.entry_deleted', v: 1, actor, details: { memory: id, package: memory.package, agent: memory.agent, entry: String(number), reason } })
        }
      }
      return { done, held }
    }, 'memory_service.settle')
    if (answer.done > 0) ring(areaId)
    return answer
  }

  /** Nobody asks the service any more to delete what stands there still. Null: nothing is being deleted there. */
  async giveUp(areaId: string, reason: string, actor: AreaActor & { id: string }): Promise<{ left: number } | null> {
    const { store, clock } = this.parts
    const over = await store.inArea(areaId, async (tx) => {
      const row = await getMemoryService(tx)
      if (row?.state !== 'leaving') return null
      const left = await countLeftOutside(tx, row.id)
      if (!(await endMemoryService(tx, row.id, { at: clock.now(), deleted: 0, givenUp: left }))) return null
      await dropServiceKey(tx, clock, row.kind, actor)
      await addAreaEvent(tx, clock, { type: 'memory.service_given_up', v: 1, actor, details: { service: row.kind, left, reason } })
      for (const code of Object.values(MEMORY_SERVICE_TROUBLES)) await settleTroubles(tx, code, [], clock.now())
      return { left, id: row.id }
    }, 'memory_service.give_up')
    if (!over) return null
    while ((await store.inArea(areaId, (tx) => clearMemoryOutside(tx, over.id, CLEAR_AT_ONCE), 'memory_service.clear')) > 0);
    return { left: over.left }
  }
}
