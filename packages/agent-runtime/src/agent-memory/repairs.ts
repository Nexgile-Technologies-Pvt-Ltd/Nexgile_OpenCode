/**
 * What people do about what the nightly look has found in the memory of an area (REM-3, #2167): of two entries that say the same one stays, of two that
 * contradict each other the right one, and an entry by itself is deleted, or stays as it is. A person says it for each finding, and the record of the area
 * says who did what to which entry, and never the text.
 */
import { addAreaEvent } from '../record/index.ts'
import {
  type AreaActor, type AreaTx, countMemoryFindings, countNotRead, countPairsToAsk, deleteMemoryEntry, getMemory, getMemoryFinding, getMemoryLook, joinMemoryEntry, keepMemoryFinding, listMemoryFindings, type MemoryEntryKey, type MemoryEntryListed, type MemoryFinding, type MemoryFindingKind,
  type NotAskedAll, askForMemoryLook, readMemoryEntries, type SingleFinding,
} from '../store/index.ts'
import { callerOf, noteCalls } from './calls.ts'
import { type BegunDeletion, beginDeletion } from './deletions.ts'
import { type ShownListed, shownListed } from './desk.ts'
import { type HealthRules, nextLook } from './health.ts'
import { kindsHiddenFrom, NOBODY, type Viewer } from './kinds.ts'
import type { AgentMemoryOptions } from './memory.ts'

export interface MemoryHealthNow {
  /** So many findings wait for a person, of those that this one may see. */
  open: Record<MemoryFindingKind, number>
  /** So many pairs of entries are alike, and nobody has said yet whether they say the same. */
  undecided: number
  /** So many entries were not compared yet, because the model that compares meanings has not read them. The next look goes on with them. */
  notRead: number
  /** When the last look came to its end. Null: there was none. */
  lookedAt: Date | null
  /** Why the last one did not ask the model about all pairs. */
  why: NotAskedAll | null
  isLooking: boolean
  /** The model has not answered, and the look goes on then. */
  restsUntil: Date | null
  /** Somebody has stopped the area: nobody looks while that holds. */
  isStopped: boolean
  /** Null: nobody looks in this area. */
  nextAt: Date | null
  /** What the settings of the area say. Null: nobody looks. */
  rules: HealthRules | null
}

export interface ShownFinding extends Pick<MemoryFinding, 'id' | 'what' | 'likeness' | 'byModel' | 'foundAt'> {
  /** One entry, or the two of a pair. */
  entries: ShownListed[]
  /** Of a pair that says the same: which one stays when somebody joins them. Null: neither can go, or it is no such pair. */
  stays: MemoryEntryKey | null
}

/** `gone`: the finding is over, or somebody else has answered it. `held`: what would go has to stay for a legal case. `wrong`: this cannot be done to such a finding. */
export type RepairDeed = 'done' | 'gone' | 'held' | 'wrong'
export type Repair = { does: 'keep' } | { does: 'delete' } | { does: 'join' | 'choose'; stays: MemoryEntryKey }

const keyOf = ({ memory, number }: MemoryEntryKey): string => `${memory} ${number}`
const keyOfRow = ({ id, number }: Pick<MemoryEntryListed, 'id' | 'number'>): MemoryEntryKey => ({ memory: id, number })
const isSame = (one: MemoryEntryKey, other: MemoryEntryKey): boolean => keyOf(one) === keyOf(other)

/** Which of two that say the same stays: one that may not go, one of a program, which every agent reads, what a person has written, and then the one that is kept longer. */
export function whichStays(one: MemoryEntryListed, other: MemoryEntryListed): MemoryEntryListed {
  const worth = (row: MemoryEntryListed): number[] => [Number(row.isHeld), Number(row.package === ''), Number(row.person !== null), row.until.getTime(), row.at.getTime(), -row.number]
  const [a, b] = [worth(one), worth(other)]
  const at = a.findIndex((value, index) => value !== b[index])
  return at === -1 || a[at]! > b[at]! ? one : other
}

export class MemoryRepairs {
  /** `ring`: somebody wants a look now. */
  constructor(private readonly options: Pick<AgentMemoryOptions, 'store' | 'clock' | 'rulesOf'> & { healthOf(areaId: string): HealthRules | null; timeZoneOf(areaId: string): string; modelOf(areaId: string): { name: string } | null; isStopped(areaId: string): Promise<boolean>; ring(areaId: string): void }) {}

  private hiddenFrom(areaId: string, viewer: Viewer): string[] {
    return kindsHiddenFrom(this.options.rulesOf?.(areaId) ?? null, viewer)
  }

  async now(areaId: string, viewer: Viewer = NOBODY): Promise<MemoryHealthNow> {
    const { store, clock, healthOf, modelOf } = this.options
    const [health, model] = [healthOf(areaId), modelOf(areaId)]
    const isStopped = await this.options.isStopped(areaId)
    return store.inArea(areaId, async (tx) => {
      const now = clock.now()
      const look = await getMemoryLook(tx)
      return {
        open: await countMemoryFindings(tx, { without: this.hiddenFrom(areaId, viewer), now }), undecided: await countPairsToAsk(tx, now),
        notRead: model === null ? 0 : await countNotRead(tx, model.name, now),
        lookedAt: look?.lastEndedAt ?? null, why: look?.lastWhy ?? null, isLooking: look?.beganAt != null, restsUntil: look?.restsUntil ?? null, isStopped, nextAt: health === null ? null : (look?.nextAt ?? null), rules: health,
      }
    }, 'memory.health')
  }

  /** What waits for a person, what was found last first. One more than `limit` when there are more. */
  async list(areaId: string, { what, after, limit }: { what: MemoryFindingKind; after: { at: Date; id: string } | null; limit: number }, viewer: Viewer = NOBODY): Promise<ShownFinding[]> {
    const { store, clock } = this.options
    const rules = this.options.rulesOf?.(areaId) ?? null
    return store.inArea(areaId, async (tx) => {
      const now = clock.now()
      const found = await listMemoryFindings(tx, { what, after, limit: limit + 1, without: this.hiddenFrom(areaId, viewer), now })
      const rows = new Map((await readMemoryEntries(tx, found.flatMap(({ one, other }) => (other ? [one, other] : [one])), now)).map((row) => [keyOf(keyOfRow(row)), row]))
      return found.flatMap(({ one, other, ...finding }): ShownFinding[] => {
        const entries = [one, ...(other ? [other] : [])].flatMap((key) => rows.get(keyOf(key)) ?? [])
        if (entries.length !== (other ? 2 : 1)) return []
        const stays = finding.what === 'same' && !entries.every(({ isHeld }) => isHeld) ? keyOfRow(whichStays(entries[0]!, entries[1]!)) : null
        return [{ ...finding, entries: entries.map((row) => shownListed(row, rules, now)), stays }]
      })
    }, 'memory.findings')
  }

  /** Does what a person has said about one finding. */
  async repair(areaId: string, id: string, repair: Repair, actor: AreaActor & { id: string }, viewer: Viewer = NOBODY): Promise<RepairDeed> {
    const { store, clock } = this.options
    const without = this.hiddenFrom(areaId, viewer)
    return store.inArea(areaId, async (tx): Promise<RepairDeed> => {
      const now = clock.now()
      const known = await getMemoryFinding(tx, id, { without, now })
      if (!known) return 'gone'
      const keys = known.other ? [known.one, known.other] : [known.one]
      // in one order, as everybody who writes in several memories; and no agent writes in between
      const memories = new Map<string, Awaited<ReturnType<typeof getMemory>>>()
      for (const memory of [...new Set(keys.map((key) => key.memory))].sort()) memories.set(memory, await getMemory(tx, memory))
      const finding = await getMemoryFinding(tx, id, { without, now })
      if (!finding) return 'gone'
      const about = (key: MemoryEntryKey & { version: number }) => ({ memory: key.memory, package: memories.get(key.memory)!.package, agent: memories.get(key.memory)!.agent, entry: `${key.number}.${key.version}` })
      const nameOf = (key: MemoryEntryKey & { version: number }): string => `${key.memory}/${key.number}.${key.version}`
      if (repair.does === 'keep') {
        await keepMemoryFinding(tx, id, { person: actor.id, at: now })
        await addAreaEvent(tx, clock, { type: 'memory.finding_kept', v: 1, actor, details: { ...about(finding.one), found: finding.what, ...(finding.other && { other: nameOf(finding.other) }) } })
        return 'done'
      }
      if (repair.does === 'delete') return finding.other ? 'wrong' : this.goes(tx, finding.one, { ...about(finding.one), found: finding.what }, actor)
      if (!finding.other || (repair.does === 'join') !== (finding.what === 'same')) return 'wrong'
      const [stays, goes] = isSame(finding.one, repair.stays) ? [finding.one, finding.other] : isSame(finding.other, repair.stays) ? [finding.other, finding.one] : []
      if (!stays || !goes) return 'wrong'
      if (repair.does === 'join') await joinMemoryEntry(tx, stays, goes)
      const deed = await this.goes(tx, goes, { ...about(goes), found: finding.what, stays: nameOf(stays) }, actor)
      // a hold has come just now: what was joined for it is taken back with it
      if (deed !== 'done') throw new Held()
      return deed
    }, 'memory.repair').catch((err: unknown) => {
      if (err instanceof Held) return 'held' as const
      throw err
    })
  }

  private async goes(tx: AreaTx, { memory, number }: MemoryEntryKey, details: { package: string; agent: string; found: MemoryFindingKind; entry: string; stays?: string }, actor: AreaActor): Promise<RepairDeed> {
    if (!(await deleteMemoryEntry(tx, memory, number))) return 'held'
    await noteCalls(this.options, tx, [{ ...callerOf(actor), package: details.package, agent: details.agent, memory, did: 'deleted', why: details.found, count: 1 }])
    await addAreaEvent(tx, this.options.clock, { type: 'memory.entry_deleted', v: 1, actor, details })
    return 'done'
  }

  /** Deletes every entry of which this was found, without those that have to stay and those that the person does not see. Null: there is none. */
  deleteAll(areaId: string, what: SingleFinding, reason: string, actor: AreaActor & { id: string }, viewer: Viewer = NOBODY): Promise<BegunDeletion | null> {
    return beginDeletion(this.options, areaId, { found: what, withoutKinds: this.hiddenFrom(areaId, viewer) }, { what: 'found', reason, actor })
  }

  /** Does not wait for the night. `looking`: a look is under way. `off`: nobody looks in this area. */
  async lookNow(areaId: string): Promise<'done' | 'looking' | 'off'> {
    const { store, clock, healthOf, timeZoneOf, ring } = this.options
    const health = healthOf(areaId)
    if (health === null) return 'off'
    const now = clock.now()
    const isAsked = await store.inArea(areaId, (tx) => askForMemoryLook(tx, { now, saidBy: nextLook(health, timeZoneOf(areaId), now).saidBy }), 'memory.look_now')
    ring(areaId)
    return isAsked ? 'done' : 'looking'
  }
}

class Held extends Error {}
