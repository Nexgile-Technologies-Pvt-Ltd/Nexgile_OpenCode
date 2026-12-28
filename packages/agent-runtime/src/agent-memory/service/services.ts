/**
 * The memory service of an area, for whoever reads (#2083). This database has the book and a copy of each text in any case. As long as an area uses a
 * service, its agents get what stands there: an entry that somebody has deleted in the service is not given to anybody, and the service says which
 * entries a question is about.
 *
 * It never costs a step more than two seconds. Then the step goes on with the copy, compared by words, and the next ones do not ask for a while.
 */
import { checkSeal } from '../../area-settings/index.ts'
import { pause } from '../../clock/index.ts'
import type { Clock } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import type { RuntimeKeys } from '../../record/case-keys.ts'
import {
  type AreaTx, doubtMemoryOutside, getMemoryService, getSetting, memoryByOutside, type MemoryServiceRow, type MemoryOfAgent, type NearMemory, outsideOfMemory, type Store,
} from '../../store/index.ts'
import type { Meanings } from '../choose.ts'
import { memoryServiceKind } from './kinds.ts'
import { type MemoryService, ServiceProblem, type StandingEntry } from './service.ts'
import { memoryServiceSchema, type MemoryServiceSettings } from './settings.ts'

/** The most that a slow service costs a step, a search or a page. */
export const SERVICE_WITHIN_MS = 2_000
/** After an answer that did not come, so long nobody who waits asks again. */
const LEFT_ALONE_MS = 30_000
/** What the service has shown a moment ago, and does not list now: some services list an entry only after a while. */
const JUST_SEEN_MS = 5 * 60_000
const MOST_FOUND = 200

export const settingOfService = (kind: string): string => `memoryServices.${kind}`

export interface MemoryServicesParts {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  fetch: Fetch
  /** Whether the area has this part switched on. Without it, its agents read from this database alone. */
  isOn(areaId: string): boolean
  /** The key of the service. Rejects with `ServiceProblem` when there is none, or nobody can read it (`keys.ts`). */
  key(areaId: string, kind: string, settings: MemoryServiceSettings): Promise<string>
  /** What of a text may leave the network, by the rules of the area. Null: nothing. */
  forOutside(areaId: string, text: string, release?: string): Promise<string | null>
  /** Hears why a question went without the service, for the log. Never a word of the question. */
  onAway?(areaId: string, why: string): void
  /** An entry was not found there: somebody looks at it now. */
  onDoubt?(areaId: string): void
}

/** A service that is ready to be asked. */
export interface OpenService {
  row: MemoryServiceRow
  title: string
  settings: MemoryServiceSettings
  service: MemoryService
}

/** What the service has said about one memory. `question`: null when it was not asked one, or did not answer it. */
export type Looked = { open: OpenService; standing: readonly StandingEntry[]; question: ReadonlyMap<string, number> | null; without: 'service_away' | 'kept' | null }
/** How entries stand there: those that agents do not get, and how near each other one is to the question. */
export interface Standing {
  not: ReadonlySet<number>
  meanings: Meanings | { without: 'service_away' | 'kept' } | null
}

export class MemoryServices {
  /** When somebody who waits may ask again, by area. */
  private readonly alone = new Map<string, number>()

  constructor(private readonly parts: MemoryServicesParts) {}

  isOn(areaId: string): boolean {
    return this.parts.isOn(areaId)
  }

  /** The service that the area uses, moves to or leaves. Null: its memory is in this database, or the setting was not written by this Runtime. */
  async open(tx: AreaTx, areaId: string): Promise<OpenService | null> {
    const row = await getMemoryService(tx)
    const kind = row && row.state !== 'over' ? memoryServiceKind(row.kind) : null
    if (!row || !kind) return null
    // whoever can write into the database alone sends the key and the texts nowhere else
    const setting = await getSetting(tx, row.setting)
    if (!setting || setting.name !== settingOfService(row.kind) || checkSeal(this.parts.keys, areaId, setting) !== 'right') return null
    const read = memoryServiceSchema(kind).safeParse(setting.value)
    if (!read.success) return null
    const { address } = read.data
    return { row, title: kind.title, settings: read.data, service: kind.open({ address, key: () => this.parts.key(areaId, row.kind, read.data), fetch: this.parts.fetch }) }
  }

  /** The same, only when agents read from it. */
  async used(tx: AreaTx, areaId: string): Promise<OpenService | null> {
    if (!this.parts.isOn(areaId)) return null
    const open = await this.open(tx, areaId)
    return open?.row.state === 'used' ? open : null
  }

  /** Asks the service about one memory, before anybody holds it. `words`: null when nobody has asked for something. */
  async look(areaId: string, open: OpenService, { memory, about }: { memory: string; about: string }, words: string | null, { release, signal }: { release?: string; signal?: AbortSignal } = {}): Promise<Looked | 'service_away'> {
    return this.within(areaId, signal, async (over) => {
      const within = { space: open.row.space, about, memory }
      const question = words === null ? null : await this.parts.forOutside(areaId, words, release)
      const [listed, found] = await Promise.allSettled([open.service.list(within, 1, over), question === null ? null : open.service.find(within, question, MOST_FOUND, over)])
      if (listed.status === 'rejected') throw listed.reason
      const near = found.status === 'fulfilled' ? found.value : null
      return { open, standing: listed.value.entries, question: near && new Map(near.map(({ id, likeness }) => [id, likeness])), without: words === null || near ? null : question === null ? 'kept' : 'service_away' }
    })
  }

  /** What it said, beside what stands here now. Holds the memory. */
  async standing(tx: AreaTx, memory: string, looked: Looked | 'service_away' | null): Promise<Standing> {
    if (looked === null) return { not: new Set(), meanings: null }
    const [now, service] = [this.parts.clock.now(), looked === 'service_away' ? await getMemoryService(tx) : looked.open.row]
    const rows = service ? await outsideOfMemory(tx, service.id, memory) : []
    // nobody has decided yet about what is missing there: as long as that is so, no agent gets it
    const not = new Set(rows.filter(({ state }) => state === 'missing').map(({ number }) => number))
    if (looked === 'service_away') return { not, meanings: { without: 'service_away' } }
    const listed = new Set(looked.standing.map(({ id }) => id))
    const gone = rows.filter(({ state, there, seenAt }) => (state === 'there' || state === 'doubt') && there !== null && !listed.has(there) && now.getTime() - (seenAt?.getTime() ?? 0) > JUST_SEEN_MS)
    for (const { number } of gone) not.add(number)
    if (gone.length > 0) {
      await doubtMemoryOutside(tx, looked.open.row.id, memory, gone.map(({ number }) => number))
      this.parts.onDoubt?.(tx.area)
    }
    if (looked.without !== null) return { not, meanings: { without: looked.without } }
    if (looked.question === null) return { not, meanings: null }
    const likeness = new Map(rows.flatMap(({ number, there }) => (there !== null && looked.question!.has(there) ? [[number, looked.question!.get(there)!] as const] : [])))
    return { not, meanings: { likeness, least: Math.max(Math.max(0, ...likeness.values()) / 2, Number.MIN_VALUE) } }
  }

  /** The entries of the whole area that a question is about. Null: the area keeps its memory in this database. */
  async near(areaId: string, words: string, most: number, signal?: AbortSignal): Promise<{ open: OpenService; found: ReadonlyArray<{ id: string; likeness: number }> } | { without: 'service_away' | 'kept' } | null> {
    const open = await this.parts.store.inArea(areaId, (tx) => this.used(tx, areaId), 'memory.service')
    if (!open) return null
    const got = await this.within(areaId, signal, async (over) => {
      const question = await this.parts.forOutside(areaId, words)
      return question === null ? ('kept' as const) : { open, found: await open.service.find({ space: open.row.space }, question, most, over) }
    })
    return typeof got === 'string' ? { without: got } : got
  }

  /** Those of them that agents may read, as this database knows them, the nearest first. */
  async nearHere(tx: AreaTx, { open, found }: { open: OpenService; found: ReadonlyArray<{ id: string; likeness: number }> }, of: Partial<MemoryOfAgent> = {}): Promise<NearMemory[]> {
    const known = new Map((await memoryByOutside(tx, open.row.id, found.map(({ id }) => id), { ...of, now: this.parts.clock.now() })).map((one) => [one.there, one]))
    const near = found.flatMap(({ id, likeness }) => {
      const one = known.get(id)
      return one ? [{ memory: one.memory, number: one.number, likeness }] : []
    })
    return near.filter(({ likeness }) => likeness > 0 && likeness >= near[0]!.likeness / 2)
  }

  /** The service answers again: whoever waits may ask it. */
  answers(areaId: string): void {
    this.alone.delete(areaId)
  }

  private async within<T>(areaId: string, signal: AbortSignal | undefined, ask: (over: AbortSignal) => Promise<T>): Promise<T | 'service_away'> {
    const { clock, onAway } = this.parts
    if ((this.alone.get(areaId) ?? 0) > clock.now().getTime()) return 'service_away'
    const over = new AbortController()
    const either = signal ? AbortSignal.any([signal, over.signal]) : over.signal
    try {
      const late = pause(clock, SERVICE_WITHIN_MS, either).then(() => {
        throw new ServiceProblem('away', `It did not answer within ${SERVICE_WITHIN_MS / 1000} seconds.`)
      })
      return await Promise.race([ask(either), late])
    } catch (error) {
      signal?.throwIfAborted()
      if (!(error instanceof ServiceProblem)) throw error
      this.alone.set(areaId, clock.now().getTime() + Math.max(LEFT_ALONE_MS, error.waitMs ?? 0))
      onAway?.(areaId, error.message)
      return 'service_away'
    } finally {
      over.abort()
    }
  }
}
