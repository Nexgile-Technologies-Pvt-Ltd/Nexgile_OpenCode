/**
 * What people delete together (#2082): what nobody has used for a year, everything about one subject, or what is kept about whoever asks. The
 * entries are gone for everybody at once. Their rows go one part after the other, so that nobody waits for it, and also when the program was
 * stopped in the middle: `deleteOnward` goes on with it.
 */
import { addAreaEvent } from '../record/index.ts'
import { type AreaActor, beginMemoryDeletion, countEntriesOf, type DeletedMemory, deleteMemoryProposals, deleteSomeMemory, listOpenMemoryDeletions, type MemoryDeletion, noteMemoryDeletion } from '../store/index.ts'
import type { AgentMemoryOptions } from './memory.ts'

/** So many rows go in one transaction. */
const PART = 500

type Options = Pick<AgentMemoryOptions, 'store' | 'clock' | 'rulesOf'>

export interface BegunDeletion {
  id: string
  /** How many entries go. */
  entries: number
  /** How many have to stay for a legal case. */
  held: number
  /** How many proposals went that nobody had answered. */
  proposals: number
}

/** Null: there is nothing to delete. */
export async function beginDeletion({ store, clock, rulesOf }: Options, areaId: string, which: DeletedMemory, { what, reason, actor }: Pick<MemoryDeletion, 'what' | 'reason'> & { actor: AreaActor & { id: string } }): Promise<BegunDeletion | null> {
  return store.inArea(areaId, async (tx) => {
    const now = clock.now()
    const id = `memory-deletion-${Bun.randomUUIDv7()}`
    const held = 'memories' in which ? (await countEntriesOf(tx, which.memories, now)).reduce((sum, one) => sum + one.held, 0) : 0
    // what waits for an answer goes at once: there are few of them
    const proposals = 'memories' in which ? await deleteMemoryProposals(tx, which.memories) : 0
    const entries = await beginMemoryDeletion(tx, which, { id, what, person: actor.id, reason, at: now }, now)
    if (entries + proposals === 0) return held === 0 ? null : { id, entries, held, proposals }
    if ((rulesOf?.(areaId) ?? null) !== null) await noteMemoryDeletion(tx, { id, what, person: actor.id, at: now })
    await addAreaEvent(tx, clock, { type: 'memory.deleted_together', v: 1, actor, details: { deletion: id, what, entries, ...(held > 0 && { held }), ...(proposals > 0 && { proposals }), ...('memories' in which && { memories: [...which.memories] }), ...(reason !== '' && { reason }) } })
    return { id, entries, held, proposals }
  }, 'memory.begin_deletion')
}

/** Goes on with what is being deleted in this area. `isOver` stops it between two parts. Gives how many entries are left. */
export async function deleteOnward({ store, clock }: Options, areaId: string, isOver: () => boolean = () => false): Promise<number> {
  let all = 0
  for (const { id, left: before } of await store.inArea(areaId, (tx) => listOpenMemoryDeletions(tx), 'memory.deletions')) {
    // also of one with nothing left: then it only has to be said that it is over
    let left = before
    do {
      if (isOver()) break
      left = await store.inArea(areaId, (tx) => deleteSomeMemory(tx, id, { most: PART, now: clock.now() }), 'memory.delete_some')
    } while (left > 0)
    all += left
  }
  return all
}
