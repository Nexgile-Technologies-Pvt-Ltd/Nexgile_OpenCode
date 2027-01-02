/** Where the memory of an area is kept, for its people (#2083): how far it is on its way, what somebody has changed in the service, and what holds then. */
import { takeSettingAway } from '../../area-settings/taken.ts'
import { addAreaEvent } from '../../record/index.ts'
import {
  type AreaActor, type AreaTx, beginMemoryService, beginTalksOutside, type CarriedCounts, clearMemoryOutside, clearTalksOutside, countLeftOutside, countMemoryOutside, countOpenMemory, countTalksOutside, deleteMemoryEntry, deleteTrouble, endMemoryService, getMemory, getMemoryService, getMemoryServices, holdSettings, getNewestSetting, leaveMemoryService, leaveTalksOutside, listMemoryDifferences, replacedMemoryService,
  type MemoryEntryKey, type MemoryRow, type MemoryServiceRow, sendMemoryAgain, type TalksCounts, setMemoryService, type Store,
} from '../../store/index.ts'
import { callerOf, callsOf, noteCalls } from '../calls.ts'
import { type ShownMemory, shownMemory } from '../desk.ts'
import type { AgentMemoryOptions } from '../memory.ts'
import { MEMORY_SERVICE_TROUBLES } from './carrier.ts'
import { dropServiceKey, serviceKeyGivenAt } from './keys.ts'
import { memoryServiceKind } from './kinds.ts'
import { settingOfService } from './services.ts'
import { isSamePlace, type MemoryServiceSettings } from './settings.ts'

/** One service, and what of the area stands there. */
export interface ServiceStands {
  row: MemoryServiceRow
  counts: CarriedCounts
  /** How many entries stand in the service, or can stand there. */
  left: number
  /** The conversations of the area. Null: they are not kept there. */
  talks: TalksCounts | null
  keyGivenAt: Date | null
}

export interface ShownService {
  /** The one that agents read from. When there is none, the one that the entries go to, or one that is left, or else the last one. Null: this area has never had one. */
  row: MemoryServiceRow | null
  /** How many entries this database has that agents may read. */
  here: number
  /** Null: the last one is over. */
  now: ServiceStands | null
  /** The others that have something of the area: the one that it moves to while agents read from the first, and those that delete. */
  others: ServiceStands[]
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
/** In the transaction of a change that says whether the conversations of the area are kept there too. */
export const setTalks = (tx: AreaTx, kind: string, { talks }: Pick<MemoryServiceSettings, 'talks'>, at: Date): Promise<void> => (talks === true ? beginTalksOutside(tx, kind, at) : leaveTalksOutside(tx, kind))
/** Why nobody can set this up now. Null: nothing speaks against it. `before`: what the setting said until now. */
export async function whyNotService(tx: AreaTx, kind: string, before: MemoryServiceSettings | undefined, after: MemoryServiceSettings): Promise<string | null> {
  const open = await getMemoryServices(tx)
  const same = open.find((row) => row.kind === kind)
  if (same?.state === 'leaving') return 'This service is still deleting what stood there before. Connect it again when that is over.'
  if (same && before !== undefined && !isSamePlace(memoryServiceKind(kind)!, before, after)) return 'The entries of this area stand at the place of before. Bring them back into this database first, and then connect the other place.'
  if (!same && open.some(({ state }) => state === 'moving')) return 'The memory of this area is moving to another service at this moment. Wait until everything is there, or stop it first.'
  return null
}
/** The service that agents read from, for whoever connects another one: that one deletes everything then. `null`: this database. */
export const readFrom = async (tx: AreaTx, except: string): Promise<string | null> => (await getMemoryServices(tx)).find(({ kind, state }) => kind !== except && state === 'used')?.kind ?? null
/**
 * What somebody should know before the service goes. Whoever stops a move expects that agents go on with the service of before, and that is not so when
 * everything has moved in the meantime, or while a second administrator has thought about it. Null: nothing.
 */
export async function movedMeanwhile(tx: AreaTx, kind: string): Promise<string | null> {
  const from = await replacedMemoryService(tx, kind)
  if (from === null) return null
  const [now, before] = [kind, from].map((one) => memoryServiceKind(one)?.title ?? one)
  return `Everything has moved from ${before} to ${now}, and agents read there. Without ${now} the memory comes back into the database of the Runtime, and not to ${before}.`
}

/**
 * In the transaction that says that agents read from the service `to`: the setting of the one of before goes, by whoever has asked for the move. So
 * the settings of the area name one service again, and it is not connected once more when somebody saves them.
 */
export async function takeServiceSettingAway(tx: AreaTx, parts: Parameters<typeof takeSettingAway>[1], { from, to }: { from: string; to: string }): Promise<void> {
  const asked = await getNewestSetting(tx, settingOfService(to))
  if (!asked) throw new Error('The memory of an area has moved to a service that no setting names')
  await takeSettingAway(tx, parts, { name: settingOfService(from), by: asked.by, approvedBy: asked.approvedBy, reason: `Everything has moved to ${memoryServiceKind(to)?.title ?? to}.` })
}

export class MemoryServiceDesk {
  constructor(private readonly parts: Pick<AgentMemoryOptions, 'store' | 'clock' | 'rulesOf'> & { ring(areaId: string): void }) {}

  state(areaId: string): Promise<ShownService> {
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      const all: ServiceStands[] = []
      for (const row of await getMemoryServices(tx)) all.push({ row, counts: await countMemoryOutside(tx, row.id), left: await countLeftOutside(tx, row.id), talks: row.talks === null ? null : await countTalksOutside(tx, row.id), keyGivenAt: await serviceKeyGivenAt(tx, row.kind) })
      const [now = null, ...others] = all
      return { row: now ? now.row : await getMemoryService(tx), here: await countOpenMemory(tx, clock.now()), now, others }
    }, 'memory_service.state')
  }

  /** The other companies that have entries of this area too, by the names of their services. */
  async keptAt(areaId: string): Promise<Array<{ kind: string; title: string }>> {
    const rows = await this.parts.store.inArea(areaId, (tx) => getMemoryServices(tx), 'memory_service.kept_at')
    return rows.map(({ kind }) => ({ kind, title: memoryServiceKind(kind)?.title ?? kind }))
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
      const gone: Array<{ did: 'deleted'; why: string; memory: MemoryRow; number: number }> = []
      const known = new Set((await listMemoryDifferences(tx, row.id, { among: sorted, limit: sorted.length })).map(({ memory, number }) => `${memory}/${number}`))
      for (const { memory: id, number } of sorted.filter((one) => known.has(`${one.memory}/${one.number}`))) {
        const memory = await getMemory(tx, id)
        if (!memory) continue
        if (!(await deleteMemoryEntry(tx, id, number))) held++
        else {
          done++
          gone.push({ did: 'deleted', why: 'service', memory, number })
        }
      }
      // after the last memory: whoever works in one of them writes into the record of the area too, and holds the memory first
      for (const { memory, number } of gone) await addAreaEvent(tx, clock, { type: 'memory.entry_deleted', v: 1, actor, details: { memory: memory.id, package: memory.package, agent: memory.agent, entry: String(number), reason } })
      const calls = [...Map.groupBy(gone, ({ memory }) => `${memory.package}/${memory.agent}`).values()].flatMap((some) => callsOf(some, { ...callerOf(actor), package: some[0]!.memory.package, agent: some[0]!.memory.agent }))
      await noteCalls(this.parts, tx, calls)
      return { done, held }
    }, 'memory_service.settle')
    if (answer.done > 0) ring(areaId)
    return answer
  }

  /** Nobody asks a service any more to delete what stands there still. `kind`: null for the only one. Null: nothing is being deleted there. */
  async giveUp(areaId: string, kind: string | null, reason: string, actor: AreaActor & { id: string }): Promise<{ left: number; conversations: number } | null> {
    const { store, clock } = this.parts
    const over = await store.inArea(areaId, async (tx) => {
      // before the service and its key, as whoever changes the setting of it
      await holdSettings(tx)
      const [row, ...more] = (await getMemoryServices(tx)).filter((one) => one.state === 'leaving' && (kind === null || one.kind === kind))
      if (!row || more.length > 0) return null
      const left = await countLeftOutside(tx, row.id)
      const conversations = await clearTalksOutside(tx, row.id)
      if (!(await endMemoryService(tx, row.id, { at: clock.now(), deleted: 0, givenUp: left }))) return null
      await dropServiceKey(tx, clock, row.kind, actor)
      await addAreaEvent(tx, clock, { type: 'memory.service_given_up', v: 1, actor, details: { service: row.kind, left, ...(conversations > 0 && { conversations }), reason } })
      for (const code of Object.values(MEMORY_SERVICE_TROUBLES)) for (const about of [{ service: row.kind }, { service: row.kind, of: 'conversations' }] as Array<Record<string, string>>) await deleteTrouble(tx, { code, about })
      return { left, conversations, id: row.id }
    }, 'memory_service.give_up')
    if (!over) return null
    while ((await store.inArea(areaId, (tx) => clearMemoryOutside(tx, over.id, CLEAR_AT_ONCE), 'memory_service.clear')) > 0);
    return { left: over.left, conversations: over.conversations }
  }
}
