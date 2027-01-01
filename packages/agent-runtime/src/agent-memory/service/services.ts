/**
 * The memory service of an area, for whoever reads (#2083). This database has the book and a copy of each text in any case. As long as an area uses a
 * service, its agents get what stands there: an entry that somebody has deleted in the service is not given to anybody, and the service says which
 * entries a question is about.
 *
 * It never costs a step more than two seconds. Then the step goes on with the copy, compared by words, and the next ones do not ask for a while.
 */
import { checkSeal } from '../../area-settings/index.ts'
import type { Clock } from '../../contracts/index.ts'
import { timeLimit } from '../../engine/time-limit.ts'
import type { Fetch } from '../../http/index.ts'
import type { RuntimeKeys } from '../../record/case-keys.ts'
import {
  type AreaTx, doubtMemoryOutside, getMemoryService, getMemoryServices, getSetting, memoryByOutside, type MemoryServiceRow, type MemoryOfAgent, type NearMemory, outsideOfMemory, type Store,
} from '../../store/index.ts'
import type { Meanings } from '../choose.ts'
import { ServiceIdentities } from './identities.ts'
import { type MemoryServiceKind, memoryServiceKind, promisesOf, type ServicePromises, titleOf } from './kinds.ts'
import { type MemoryService, ServiceProblem, type StandingEntry, type Within } from './service.ts'
import { memoryServiceSchema, type MemoryServiceSettings } from './settings.ts'
import type { TalkService } from './talks.ts'

/** The most that a slow service costs a step, a search or a page, where the area says nothing else. */
export const SERVICE_WITHIN_MS = 2_000
/** After an answer that did not come, so long nobody who waits asks again. */
const LEFT_ALONE_MS = 30_000
/** What the service has shown a moment ago, and does not list now: some services list an entry only after a while. */
const JUST_SEEN_MS = 5 * 60_000
const MOST_FOUND = 200
const MOST_LISTED = 1_000

export const settingOfService = (kind: string): string => `memoryServices.${kind}`

export interface MemoryServicesParts {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  fetch: Fetch
  /** Who the Runtime is in the clouds. Without it, one of its own. */
  identities?: ServiceIdentities
  /** Whether the area has this part switched on. Without it, its agents read from this database alone. */
  isOn(areaId: string): boolean
  /** Whether the settings of this program still allow this service here. Without it: yes. One that is left is asked to delete in any case, where it can be. */
  mayUse?(areaId: string, row: Pick<MemoryServiceRow, 'kind' | 'state'>, settings: MemoryServiceSettings): boolean
  /** So long a step waits for it, as the area says. Without it: `SERVICE_WITHIN_MS`. */
  withinMs?(areaId: string): number
  /** The key of the service. Rejects with `ServiceProblem` when there is none, or nobody can read it (`keys.ts`). */
  key(areaId: string, kind: string, settings: MemoryServiceSettings): Promise<string>
  /** What of a text may leave the network, by the rules of the area. Null: nothing. `to`: the kind of the service, for the rules about classes such as PROTECTED. */
  forOutside(areaId: string, text: string, about: { to: string; release?: string | undefined }): Promise<string | null>
  /** Hears why a question went without the service, for the log. Never a word of the question. */
  onAway?(areaId: string, why: string): void
  /** An entry was not found there: somebody looks at it now. */
  onDoubt?(areaId: string): void
}

/** A service that is ready to be asked. */
export interface OpenService {
  row: MemoryServiceRow
  kind: MemoryServiceKind
  /** For people: its name, or for a service of the company its host. */
  title: string
  settings: MemoryServiceSettings
  promises: ServicePromises
  service: MemoryService
  /** Its part for conversations. Null: it has none. Whether the area uses it says `row.talks`. */
  talks: TalkService | null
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
  private readonly alone = new Map<string, { since: number; until: number }>()

  private readonly identities: ServiceIdentities

  constructor(private readonly parts: MemoryServicesParts) {
    this.identities = parts.identities ?? new ServiceIdentities(parts)
  }

  isOn(areaId: string): boolean {
    return this.parts.isOn(areaId)
  }

  /** The service that the area uses, or else the one that it moves to or leaves. Null: its memory is in this database, or the setting was not written by this Runtime. */
  async open(tx: AreaTx, areaId: string): Promise<OpenService | null> {
    const row = await getMemoryService(tx)
    return row && row.state !== 'over' ? this.opened(tx, areaId, row) : null
  }

  /** Every service that has something of the area, or is to have it: while it moves from one to another there are two, and one that is left goes on deleting. */
  async all(tx: AreaTx, areaId: string): Promise<OpenService[]> {
    const found: OpenService[] = []
    for (const row of await getMemoryServices(tx)) {
      const open = await this.opened(tx, areaId, row)
      if (open) found.push(open)
    }
    return found
  }

  private async opened(tx: AreaTx, areaId: string, row: MemoryServiceRow): Promise<OpenService | null> {
    const kind = memoryServiceKind(row.kind)
    if (!kind) return null
    // whoever can write into the database alone sends the key and the texts nowhere else
    const setting = await getSetting(tx, row.setting)
    if (!setting || setting.name !== settingOfService(row.kind) || checkSeal(this.parts.keys, areaId, setting) !== 'right') return null
    const read = memoryServiceSchema(kind).safeParse(setting.value)
    if (!read.success || this.parts.mayUse?.(areaId, row, read.data) === false) return null
    const options = { settings: read.data, key: () => this.parts.key(areaId, row.kind, read.data), fetch: this.parts.fetch, identities: this.identities, now: () => this.parts.clock.now().getTime() }
    return { row, kind, title: titleOf(kind, read.data), settings: read.data, promises: promisesOf(kind, read.data), service: kind.open(options), talks: kind.talks?.open(options) ?? null }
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
      // one that cannot find is not asked, and this database compares
      const isAsked = words !== null && open.service.find !== undefined
      const question = isAsked ? await this.parts.forOutside(areaId, words, { to: open.row.kind, release }) : null
      const [listed, found] = await Promise.allSettled([this.listed(areaId, open, within, over), question === null ? null : open.service.find!(within, question, MOST_FOUND, over)])
      if (listed.status === 'rejected') throw listed.reason
      const near = found.status === 'fulfilled' ? found.value : null
      return { open, standing: listed.value, question: near && new Map(near.map(({ id, likeness }) => [id, likeness])), without: !isAsked || near ? null : question === null ? 'kept' : 'service_away' }
    })
  }

  /** The entries of one memory, as they stand there now. */
  private async listed(areaId: string, { row, service }: OpenService, within: Required<Within>, signal: AbortSignal): Promise<StandingEntry[]> {
    if (service.standing) {
      const known = await this.parts.store.inArea(areaId, (tx) => outsideOfMemory(tx, row.id, within.memory), 'memory_service.known_of_memory')
      const ids = known.flatMap(({ there }) => there ?? [])
      return ids.length === 0 ? [] : service.standing(within, ids, signal)
    }
    const all: StandingEntry[] = []
    for (let after: string | null = null; ; ) {
      const { entries, next }: Awaited<ReturnType<NonNullable<MemoryService['list']>>> = await service.list!(within, after, signal)
      all.push(...entries)
      // one memory has 200 entries at most. Whoever fills it over there with others does not hold up an agent
      if (next === null || all.length >= MOST_LISTED) return all
      after = next
    }
  }

  /** What it said, beside what stands here now. `texts`: those of this database, by their numbers. Holds the memory. */
  async standing(tx: AreaTx, memory: string, looked: Looked | 'service_away' | null, texts: ReadonlyMap<number, string> = new Map()): Promise<Standing> {
    if (looked === null) return { not: new Set(), meanings: null }
    const [now, service] = [this.parts.clock.now(), looked === 'service_away' ? await getMemoryService(tx) : looked.open.row]
    const rows = service ? await outsideOfMemory(tx, service.id, memory) : []
    // nobody has decided yet about what is missing there: as long as that is so, no agent gets it
    const not = new Set(rows.filter(({ state }) => state === 'missing').map(({ number }) => number))
    if (looked === 'service_away') return { not, meanings: { without: 'service_away' } }
    // null: it is still reading the text that it was given
    const listed = new Map(looked.standing.map(({ id, text, still }) => [id, still ? null : text]))
    const gone = rows.filter(({ state, there, seenAt }) => (state === 'there' || state === 'doubt') && there !== null && !listed.has(there) && now.getTime() - (seenAt?.getTime() ?? 0) > JUST_SEEN_MS)
    for (const { number } of gone) not.add(number)
    // agents get the text of this database in any case, and somebody looks at it now
    const other = rows.filter(({ number, state, there }) => state === 'there' && there !== null && listed.get(there) != null && texts.has(number) && listed.get(there) !== texts.get(number))
    if (gone.length + other.length > 0) {
      await doubtMemoryOutside(tx, looked.open.row.id, memory, [...gone, ...other].map(({ number }) => number))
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
    // one that finds in one person alone, or not at all, leaves the whole area to this database, which has a copy of every text
    if (!open || open.promises.area === 'here') return null
    const got = await this.within(areaId, signal, async (over) => {
      const question = await this.parts.forOutside(areaId, words, { to: open.row.kind })
      return question === null ? ('kept' as const) : { open, found: await open.service.find!({ space: open.row.space }, question, most, over) }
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

  /** The service that has the conversations of the area too. Null: none has them. */
  async withTalks(areaId: string): Promise<(OpenService & { talks: TalkService }) | null> {
    if (!this.parts.isOn(areaId)) return null
    const found = await this.parts.store.inArea(areaId, (tx) => this.all(tx, areaId), 'memory_service.talks')
    return (found.find(({ row, talks }) => row.talks === 'on' && talks !== null) as (OpenService & { talks: TalkService }) | undefined) ?? null
  }

  /** Asks a service about something else than the memory. It costs whoever waits no more than a question about that. */
  ask<T>(areaId: string, ask: (over: AbortSignal) => Promise<T>): Promise<T | 'service_away'> {
    return this.within(areaId, undefined, ask)
  }

  /** The service answers: whoever waits may ask it. `askedAt`: when it was asked. An answer from before it fell silent says nothing of now. */
  answers(areaId: string, askedAt: Date): void {
    if ((this.alone.get(areaId)?.since ?? 0) <= askedAt.getTime()) this.alone.delete(areaId)
  }

  private async within<T>(areaId: string, signal: AbortSignal | undefined, ask: (over: AbortSignal) => Promise<T>): Promise<T | 'service_away'> {
    const { clock, onAway } = this.parts
    if ((this.alone.get(areaId)?.until ?? 0) > clock.now().getTime()) return 'service_away'
    const over = new AbortController()
    const either = signal ? AbortSignal.any([signal, over.signal]) : over.signal
    try {
      const withinMs = this.parts.withinMs?.(areaId) ?? SERVICE_WITHIN_MS
      const late = timeLimit(clock, withinMs, either).then(() => {
        throw new ServiceProblem('away', `It did not answer within ${withinMs / 1000} seconds.`)
      })
      return await Promise.race([ask(either), late])
    } catch (error) {
      signal?.throwIfAborted()
      if (!(error instanceof ServiceProblem)) throw error
      const since = clock.now().getTime()
      this.alone.set(areaId, { since, until: since + Math.max(LEFT_ALONE_MS, error.waitMs ?? 0) })
      onAway?.(areaId, error.message)
      return 'service_away'
    } finally {
      over.abort()
    }
  }
}
