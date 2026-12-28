/**
 * Reads the sources of the knowledge bases in the background: when their time has come, and when somebody asks for it.
 *
 * - Several Runtimes with one database share the work, reading by reading. One of them has a site at a time, so nobody asks it from two sides.
 * - Restart: each page is saved by itself. Whoever goes on asks for the next one, and nothing stands in the base before the end.
 * - A site that is away keeps the texts of before. When it is away for the second time, the owner of the base hears it (`finish.ts`).
 * - Stop for the area: nothing is asked while it holds, and then the reading goes on.
 */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import type { Files } from '../files/index.ts'
import type { Fetch, InsideRules } from '../http/index.ts'
import { whileHeld } from '../knowledge-bases/held.ts'
import { getArea, holdReading, letGoReadings, listOtherTimeZones, openReading, type ReadingRow, setNextReading, type SourceRow, type Store, takeDueSources, takeReading } from '../store/index.ts'
import { nextTime } from '../triggers/schedule.ts'
import { finishReading, madeBySource } from './finish.ts'
import { Gates } from './gates.ts'
import { createPageReader, type PageReader } from './page-reader.ts'
import { addressesOf, websiteOf } from './settings.ts'
import type { SiteParts, SiteSignIn } from './site.ts'
import { readWebsite } from './website.ts'

/** Without a bell, so often somebody looks for sources whose time has come, and for what another Runtime has left behind. */
const LOOK_EVERY_MS = 5_000
const HELD_MS = 60_000
/** Readings of one program at the same time. */
const AT_ONCE = 4

export interface SourceKeeperParts {
  store: Store
  clock: Clock
  files: Pick<Files, 'begin' | 'receive' | 'drop'>
  /** `Network.fetch` of the program: with its proxy and the company's certificates. */
  fetch: Fetch
  /** The hosts of the own network that sources of this area may read. */
  insideOf(areaId: string): InsideRules
  signInOf(areaId: string, connection: string): Promise<SiteSignIn | null>
  /** The areas in which knowledge bases are switched on. */
  areas(): readonly string[]
  isStopped(areaId: string): Promise<boolean>
  log: { info(event: string, details: Record<string, string | number>): void; warn(event: string, details: Record<string, string | number>): void }
  /** There is a change to be read. */
  onChange(areaId: string): void
  reader?: PageReader
  /** Tests: shorter times than the usual ones. */
  site?: Pick<SiteParts, 'gates' | 'answerWithinMs' | 'onceMoreAfterMs'>
  heldMs?: number
}

/** When a source is read the next time. Null: only when somebody asks for it. */
export const nextReading = ({ repeats, pausedAt }: Pick<SourceRow, 'repeats' | 'pausedAt'>, timeZone: string, after: Date): Date | null => (repeats === null || pausedAt !== null ? null : nextTime({ cron: repeats, timeZone }, after))

export const hostsToAsk = ({ settings }: Pick<SourceRow, 'settings'>): string[] => [...addressesOf(websiteOf(settings).start).hosts]

export class SourceKeeper {
  /** Names this program among those that share the database. */
  private readonly holder = Bun.randomUUIDv7()
  private readonly heldMs: number
  private readonly reader: PageReader
  private readonly site: Pick<SiteParts, 'gates' | 'answerWithinMs' | 'onceMoreAfterMs'>
  private readonly going = new Set<Promise<void>>()
  private bell = Promise.withResolvers<void>()

  constructor(private readonly parts: SourceKeeperParts) {
    this.heldMs = parts.heldMs ?? HELD_MS
    this.reader = parts.reader ?? createPageReader()
    this.site = parts.site ?? { gates: new Gates(parts.clock) }
  }

  /** Somebody wants a reading: look now. */
  ring(): void {
    this.bell.resolve()
  }

  /** Goes on until the signal ends it, and gives back what it held. */
  async run(signal: AbortSignal): Promise<void> {
    const { areas, clock, store } = this.parts
    while (!signal.aborted) {
      this.bell = Promise.withResolvers()
      for (const areaId of areas()) await this.look(areaId, signal).catch((err: unknown) => this.said(areaId, err, signal))
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, Math.min(LOOK_EVERY_MS, this.heldMs), AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await Promise.all(this.going)
    for (const areaId of areas()) await store.inArea(areaId, (tx) => letGoReadings(tx, this.holder), 'sources.let_go').catch(() => {})
  }

  private said(areaId: string, err: unknown, signal: AbortSignal): void {
    if (!signal.aborted) this.parts.log.warn('source_reading_failed', { area: areaId, problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })
  }

  /** Begins what is due, and takes as many readings as there is room for. The program goes on with them beside this. */
  private async look(areaId: string, signal: AbortSignal): Promise<void> {
    if (await this.parts.isStopped(areaId)) return
    await this.begin(areaId)
    while (this.going.size < AT_ONCE && !signal.aborted) {
      const reading = await this.take(areaId)
      if (!reading) return
      // when it has ended there is room again, and its site is free. One that has failed waits for the next look, so that nobody asks a site again and again without a pause
      const work = this.read(areaId, reading, signal).then(() => this.ring(), (err: unknown) => this.said(areaId, err, signal)).finally(() => this.going.delete(work))
      this.going.add(work)
    }
  }

  /** All the work that is there for an area now, one reading after the other. For tests, and for whoever has no program that goes on. */
  async round(areaId: string, signal: AbortSignal): Promise<void> {
    if (await this.parts.isStopped(areaId)) return
    await this.begin(areaId)
    while (!signal.aborted && !(await this.parts.isStopped(areaId))) {
      const reading = await this.take(areaId)
      if (!reading) return
      await this.read(areaId, reading, signal)
    }
  }

  private take(areaId: string): Promise<ReadingRow | null> {
    const now = this.parts.clock.now()
    return this.parts.store.inArea(areaId, (tx) => takeReading(tx, this.holder, now, new Date(now.getTime() + this.heldMs)), 'sources.take')
  }

  /** Opens the readings whose time has come. What was missed while no program was there is read once. */
  private async begin(areaId: string): Promise<void> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      const now = clock.now()
      const { timeZone } = (await getArea(tx))!
      for (const source of await listOtherTimeZones(tx, timeZone)) await setNextReading(tx, source.id, { nextAt: nextReading(source, timeZone, now), timeZone })
      for (const source of await takeDueSources(tx, now)) {
        await openReading(tx, source, { askedBy: madeBySource(source.id), hosts: hostsToAsk(source) }, now)
        await setNextReading(tx, source.id, { nextAt: nextReading(source, timeZone, now), timeZone })
      }
    }, 'sources.due')
  }

  private read(areaId: string, reading: ReadingRow, outer: AbortSignal): Promise<void> {
    const { store, clock, log, isStopped, onChange, files, fetch, insideOf, signInOf } = this.parts
    const begun = performance.now()
    const held = { source: reading.source, number: reading.number, holder: this.holder }
    const hold = (until: Date) => store.inArea(areaId, (tx) => holdReading(tx, held, until), 'sources.hold')
    const letGo = () => store.inArea(areaId, (tx) => letGoReadings(tx, this.holder, held), 'sources.let_go')
    return whileHeld({ clock, heldMs: this.heldMs }, outer, { hold, letGo }, async (signal, until) => {
      const parts = { store, clock, files, fetch, insideOf, signInOf, reader: this.reader, ...this.site }
      const ended = await readWebsite(parts, { areaId, reading, held, signal, until, isStopped: () => isStopped(areaId) })
      if (ended.kind === 'taken') return void (await letGo())
      if (ended.kind === 'rest') return log.info('source_rests', { area: areaId, source: reading.source, reading: reading.number, until: ended.until.toISOString() })
      const finished = await finishReading({ store, clock }, areaId, held, ended)
      if (!finished) return
      const { state, change, counts } = finished
      if (change !== null) onChange(areaId)
      log.info('source_read', { area: areaId, source: reading.source, reading: reading.number, state, ...(ended.kind === 'given_up' && { why: ended.why }), change: change ?? 0, ...counts, ms: Math.round(performance.now() - begun) })
    })
  }
}
