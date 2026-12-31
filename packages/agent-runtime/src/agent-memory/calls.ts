/**
 * What was done with the memory of an area lately (REM-3, #2167; docs/agents/memory.md, "What was done lately"): how often agents, programs and people have
 * kept, read, changed and deleted something, and what was refused. Whoever does it writes it down in the same transaction, so the numbers and the memory never
 * say two things. An area without the part `memory` has no such list.
 */
import { dayOf, startOfDay } from '../ledger/index.ts'
import {
  type AreaActor, type AreaTx, countMemoryCalls, listMemoryCalls, type MemoryCall, type MemoryCallsOf, MEMORY_COUNTED, type MemoryDid, type NewMemoryCall, noteMemoryCalls, readEntriesOfCalls,
} from '../store/index.ts'
import { shownMemory, type ShownMemory } from './desk.ts'
import { kindsHiddenFrom, NOBODY, type Viewer } from './kinds.ts'
import type { AgentMemoryOptions } from './memory.ts'

const HOUR_MS = 3_600_000
/** The list goes back a month, whichever one it is. */
export const KEEP_CALLS_DAYS = 35

export const PERIODS = ['day', 'week', 'month'] as const
export type Period = (typeof PERIODS)[number]
export type MemoryCounts = Record<(typeof MEMORY_COUNTED)[number], number>

export interface MemoryActivity {
  /** Each hour of a day, or each day of a week and of thirty days, with when it began. */
  times: Array<{ at: Date; counts: MemoryCounts }>
  all: MemoryCounts
  /** By whose memory it was. Of programs, both are empty. */
  agents: Array<{ package: string; agent: string; counts: MemoryCounts }>
}

/** An entry of a call: as it stood there then, or why nobody can see it. */
export type EntryInCall = { is: 'there'; memory: ShownMemory; number: number; version: number; text: string; kind: string | null } | { is: 'gone' | 'not_yours' }
export interface ShownCall extends Omit<MemoryCall, 'entries'> {
  entries: EntryInCall[]
}

type Options = Pick<AgentMemoryOptions, 'store' | 'clock' | 'rulesOf'>

/** Writes it down where the area has the part `memory`. */
export async function noteCalls({ clock, rulesOf }: Pick<AgentMemoryOptions, 'clock' | 'rulesOf'>, tx: AreaTx, calls: readonly NewMemoryCall[]): Promise<void> {
  if ((rulesOf?.(tx.area) ?? null) !== null) await noteMemoryCalls(tx, calls, clock.now())
}

/** Who has done it. */
export const callerOf = (actor: AreaActor): Pick<NewMemoryCall, 'by' | 'who'> => (actor.kind === 'person' ? { by: 'person', who: actor.id } : actor.kind === 'access_key' ? { by: 'program', who: actor.id } : { by: 'runtime' })

/** What became of several entries at once, one call for each thing that became of them. */
export function callsOf<T extends Pick<NewMemoryCall, 'did' | 'why'> & { entry?: NonNullable<NewMemoryCall['entries']>[number] }>(done: readonly T[], of: Omit<NewMemoryCall, 'did' | 'why' | 'count' | 'entries'>): NewMemoryCall[] {
  return [...Map.groupBy(done, ({ did, why = '' }) => `${did} ${why}`).values()].map((some) => {
    const entries = some.flatMap(({ entry }) => entry ?? [])
    const memories = new Set(entries.map(({ memory }) => memory))
    return { ...of, did: some[0]!.did, why: some[0]!.why ?? '', count: some.length, entries, memory: memories.size === 1 ? entries[0]!.memory : (of.memory ?? null) }
  })
}

const nothing = (): MemoryCounts => ({ kept: 0, read: 0, changed: 0, deleted: 0, refused: 0 })

/** When each part of the period began, the oldest first. The days are those of the area, also when the clock changes. */
export function timesOf(period: Period, now: Date, timeZone: string): Date[] {
  if (period === 'day') {
    const hour = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS
    return Array.from({ length: 24 }, (_, at) => new Date(hour - (23 - at) * HOUR_MS))
  }
  const [year, month, day] = dayOf(now, timeZone).split('-').map(Number) as [number, number, number]
  const days = period === 'week' ? 7 : 30
  return Array.from({ length: days }, (_, at) => {
    const one = new Date(Date.UTC(year, month - 1, day - (days - 1 - at)))
    return startOfDay(one.getUTCFullYear(), one.getUTCMonth() + 1, one.getUTCDate(), timeZone)
  })
}

export class MemoryCalls {
  constructor(private readonly options: Options) {}

  /** What was done in this time. A look counts once, however much it has given, and everything else by its entries. */
  async activity(areaId: string, period: Period, timeZone: string): Promise<MemoryActivity> {
    const { store, clock } = this.options
    const now = clock.now()
    const times = timesOf(period, now, timeZone)
    const rows = await store.inArea(areaId, (tx) => countMemoryCalls(tx, { times, now }), 'memory.activity')
    const found: MemoryActivity = { times: times.map((at) => ({ at, counts: nothing() })), all: nothing(), agents: [] }
    const agents = new Map<string, MemoryActivity['agents'][number]>()
    for (const { after, package: name, agent, did, calls, entries } of rows) {
      const what = did as keyof MemoryCounts
      const count = what === 'read' ? calls : entries
      if (after !== null) {
        found.times[after - 1]!.counts[what] += count
        found.all[what] += count
        continue
      }
      const key = `${name}/${agent}`
      if (!agents.has(key)) agents.set(key, { package: name!, agent: agent!, counts: nothing() })
      agents.get(key)!.counts[what] += count
    }
    return { ...found, agents: [...agents.values()] }
  }

  /** The last calls, the newest first, with the entries as they stood there then. One more than `limit` when there are more. */
  async list(areaId: string, of: MemoryCallsOf, { after, limit }: { after: { at: Date; id: string } | null; limit: number }, viewer: Viewer = NOBODY): Promise<ShownCall[]> {
    const { store, clock, rulesOf } = this.options
    const hidden = new Set(kindsHiddenFrom(rulesOf?.(areaId) ?? null, viewer))
    return store.inArea(areaId, async (tx) => {
      const now = clock.now()
      const calls = await listMemoryCalls(tx, of, { since: new Date(now.getTime() - KEEP_CALLS_DAYS * 24 * HOUR_MS), after, limit: limit + 1 })
      const keyOf = (memory: string, number: number, version: number): string => `${memory} ${number}.${version}`
      const known = new Map((await readEntriesOfCalls(tx, calls.flatMap(({ entries }) => entries), now)).map((one) => [keyOf(one.id, one.number, one.version), one]))
      return calls.map((call) => ({
        ...call,
        entries: call.entries.map((entry): EntryInCall => {
          const found = known.get(keyOf(...entry))
          if (!found) return { is: 'gone' }
          const { number, version, text, kind, ...memory } = found
          return kind !== null && hidden.has(kind) ? { is: 'not_yours' } : { is: 'there', memory: shownMemory(memory), number, version, text, kind }
        }),
      }))
    }, 'memory.calls')
  }
}

export type { MemoryDid }
