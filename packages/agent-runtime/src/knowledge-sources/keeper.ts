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
import { filesWithOldRights, getArea, getSource, holdReading, isDown, letGoReadings, listOtherTimeZones, newHolder, openReading, type ReadingRow, restReading, setNextReading, setOldRights, type SourceRow, type Store, takeDueSources, takeOldRights, takeReading } from '../store/index.ts'
import { nextTime } from '../triggers/schedule.ts'
import { HeldIn, type WhereWaits, whereWaits } from '../waiting/index.ts'
import { type Ended, restOrEnd, RESTS_MS } from './ending.ts'
import { failReading, type Finished, finishReading, madeBySource } from './finish.ts'
import { Gates } from './gates.ts'
import type { BrowsersForPages } from './in-browser.ts'
import { createPageReader, type PageReader } from './page-reader.ts'
import { SourceNews } from './news.ts'
import type { SourceRights } from './rights.ts'
import { addressesOf, websiteOf } from './settings.ts'
import type { SiteParts, SiteSignIn } from './site.ts'
import { readSystem, type SystemParts, waitOf } from './system.ts'
import { isSystem } from './there.ts'
import { readWebsite } from './website.ts'

/** Without a bell, so often somebody looks for sources whose time has come, and for what another Runtime has left behind. */
const LOOK_EVERY_MS = 5_000
const HELD_MS = 60_000
/** Readings of one program at the same time. */
const AT_ONCE = 4
/** Who may read a document is asked for once more after this time, a few at a time beside the readings: whoever got a right there finds the document here without a question about it. */
const RIGHTS_RENEWED_MS = 18 * 3_600_000
const RIGHTS_AT_ONCE = 100
const NEXT_RIGHTS_MS = 60_000
/** Until somebody looks again whether there are old ones, or whether the system answers now. */
const LATER_RIGHTS_MS = 30 * 60_000
const RIGHTS_WITHIN_MS = 5 * 60_000

export interface SourceKeeperParts {
  store: Store
  clock: Clock
  files: Pick<Files, 'begin' | 'receive' | 'drop' | 'mostOf'>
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
  /** The document systems from which sources read, and who may read there. Null: there are none. */
  documents?: (Pick<SystemParts, 'systems' | 'rights' | 'sealer' | 'mostFiles'> & { /** Under which address people and systems reach this Runtime. Left out: nobody asks a system whether something is new until the time of the source has come. */ origin?: string }) | null
  /** For websites that show their text only after their scripts have run. Null: there are none. */
  browsers?: BrowsersForPages | null
  /** The line in front of each site, when somebody else asks sites too. */
  gates?: Gates
  /** Tests: shorter times than the usual ones. */
  site?: Pick<SiteParts, 'gates' | 'answerWithinMs' | 'onceMoreAfterMs'>
  heldMs?: number
}

/** When a source is read the next time. Null: only when somebody asks for it. */
export const nextReading = ({ repeats, pausedAt }: Pick<SourceRow, 'repeats' | 'pausedAt'>, timeZone: string, after: Date): Date | null => (repeats === null || pausedAt !== null ? null : nextTime({ cron: repeats, timeZone }, after))

/** One program at a time asks a site. A document system has many answers at once, and says itself when it wants a rest. */
export const hostsToAsk = ({ id, kind, settings }: Pick<SourceRow, 'id' | 'kind' | 'settings'>): string[] => (isSystem(kind) ? [`source:${id}`] : [...addressesOf(websiteOf(settings).start).hosts])

export class SourceKeeper {
  /** Names this program among those that share the database. */
  private readonly holder = newHolder()
  /** Where it has to give something back at its end. */
  private readonly had = new HeldIn()
  private readonly heldMs: number
  private readonly reader: PageReader
  private readonly site: Pick<SiteParts, 'gates' | 'answerWithinMs' | 'onceMoreAfterMs'>
  private readonly going = new Set<Promise<void>>()
  /** The readings in which this program has failed. */
  private readonly failed = new Set<string>()
  private renewing: Promise<unknown> | null = null
  private readonly news: SourceNews | null
  /** The areas in which somebody asks now whether something is new. */
  private readonly asking = new Map<string, Promise<unknown>>()
  private bell = Promise.withResolvers<void>()
  private readonly where: WhereWaits

  constructor(private readonly parts: SourceKeeperParts) {
    this.heldMs = parts.heldMs ?? HELD_MS
    this.reader = parts.reader ?? createPageReader()
    const { store, clock, log, documents } = parts
    this.where = whereWaits(parts, 'sources.where', ['sources', 'readings', 'news', 'oldRights'])
    this.news = documents?.origin === undefined ? null : new SourceNews({ store, clock, log, systems: documents.systems, sealer: documents.sealer, origin: documents.origin })
    this.site = parts.site ?? { gates: parts.gates ?? new Gates(parts.clock) }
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
      for (const areaId of await this.where.among(areas())) await this.look(areaId, signal).catch((err: unknown) => this.said(areaId, err, signal))
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, Math.min(LOOK_EVERY_MS, this.heldMs), AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await Promise.all([...this.going, this.renewing, ...this.asking.values()])
    await this.had.letGo((areaId) => store.inArea(areaId, (tx) => letGoReadings(tx, this.holder), 'sources.let_go'))
  }

  private said(areaId: string, err: unknown, signal: AbortSignal): void {
    if (!signal.aborted) this.parts.log.warn('source_reading_failed', { area: areaId, problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })
  }

  /** Begins what is due, and takes as many readings as there is room for. The program goes on with them beside this. */
  private async look(areaId: string, signal: AbortSignal): Promise<void> {
    if (await this.parts.isStopped(areaId)) return
    if (this.news && !this.asking.has(areaId)) {
      const work = this.news.round(areaId, signal).then((isNew) => void (isNew && this.ring()), (err: unknown) => this.said(areaId, err, signal)).finally(() => this.asking.delete(areaId))
      this.asking.set(areaId, work)
    }
    await this.begin(areaId)
    while (this.going.size < AT_ONCE && !signal.aborted) {
      const reading = await this.take(areaId)
      if (!reading) return
      // when it has ended there is room again, and its site is free. One that has failed waits for the next look, so that nobody asks a site again and again without a pause
      const work = this.read(areaId, reading, signal).then(() => this.ring(), (err: unknown) => this.said(areaId, err, signal)).finally(() => this.going.delete(work))
      this.going.add(work)
    }
    this.renewing ??= this.renewRights(areaId, signal).catch((err: unknown) => this.said(areaId, err, signal)).finally(() => (this.renewing = null))
  }

  /** Asks once more who may read the documents of one source whose rights are from yesterday. So many it has asked for. Null: there is no such source now. */
  async renewRights(areaId: string, signal: AbortSignal): Promise<number | null> {
    const { store, clock, documents } = this.parts
    if (!documents) return null
    const at = (ms: number) => new Date(clock.now().getTime() + ms)
    const found = await store.inArea(areaId, async (tx) => {
      const id = await takeOldRights(tx, at(0), at(LATER_RIGHTS_MS))
      const source = id === null ? null : await getSource(tx, id)
      return source && { source, files: await filesWithOldRights(tx, source.id, at(-RIGHTS_RENEWED_MS), RIGHTS_AT_ONCE) }
    }, 'sources.old_rights')
    if (!found) return null
    const { source, files } = found
    if (files.length === 0) return 0
    const answer = await documents.rights.ask(areaId, source, files, { signal: AbortSignal.any([signal, AbortSignal.timeout(RIGHTS_WITHIN_MS)]) })
    if (answer === 'taken') return 0
    // what stops it is said by the next reading. Until then each document is closed after an hour, unless the system answers a question about it
    const wait = answer.stopped ? Math.max(LATER_RIGHTS_MS, waitOf(answer.stopped.retryAfter, clock.now()) ?? 0) : files.length < RIGHTS_AT_ONCE ? LATER_RIGHTS_MS : NEXT_RIGHTS_MS
    await store.inArea(areaId, (tx) => setOldRights(tx, source.id, at(wait)), 'sources.next_rights')
    return answer.asked.size
  }

  /** All the work that is there for an area now, one reading after the other. For tests, and for whoever has no program that goes on. */
  async round(areaId: string, signal: AbortSignal): Promise<void> {
    if (await this.parts.isStopped(areaId)) return
    await this.news?.round(areaId, signal)
    await this.begin(areaId)
    while (!signal.aborted && !(await this.parts.isStopped(areaId))) {
      const reading = await this.take(areaId)
      if (!reading) return
      await this.read(areaId, reading, signal)
    }
  }

  private take(areaId: string): Promise<ReadingRow | null> {
    const now = this.parts.clock.now()
    return this.had.take(areaId, this.parts.store.inArea(areaId, (tx) => takeReading(tx, this.holder, now, new Date(now.getTime() + this.heldMs)), 'sources.take'))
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
      const parts = { store, clock, files, fetch, insideOf, signInOf, reader: this.reader, browsers: this.parts.browsers ?? null, ...this.site }
      const work = { areaId, reading, held, signal, until, isStopped: () => isStopped(areaId) }
      const run = async (): Promise<Ended> => (!isSystem(reading.kind) ? readWebsite(parts, work) : this.parts.documents ? readSystem({ ...parts, ...this.parts.documents }, work) : { kind: 'given_up', why: 'connection', aboutWhy: null })
      // once can be an accident, and the next look goes on. What fails again would do so every five seconds, and ask the site for the same page each time
      const failed = async (err: unknown): Promise<Ended> => {
        signal.throwIfAborted()
        if (!this.failed.has(reading.source)) {
          this.failed.add(reading.source)
          throw err
        }
        this.said(areaId, err, signal)
        // the disk of the database is full, or it is away: that says nothing about this reading, so none of its rests is used up
        if (isDown(err)) {
          const until = new Date(clock.now().getTime() + RESTS_MS[0])
          await store.inArea(areaId, (tx) => restReading(tx, held, until, [], false), 'sources.rest')
          return { kind: 'rest', until }
        }
        return restOrEnd({ store, clock }, work, { why: 'program', aboutWhy: null, ms: null, again: [] })
      }
      let ended = await run().catch(failed)
      let finished: Finished | null = null
      if (ended.kind === 'read' || ended.kind === 'given_up') {
        const whole = ended
        ended = await finishReading({ store, clock }, areaId, held, whole).then((one) => ((finished = one), whole), failed)
        // nor can what it has read be brought in
        if (ended !== whole && ended.kind === 'given_up') finished = await failReading({ store, clock }, areaId, held, ended.why)
      }
      if (ended.kind === 'taken') return void (await letGo())
      if (ended.kind === 'rest') return log.info('source_rests', { area: areaId, source: reading.source, reading: reading.number, until: ended.until.toISOString() })
      this.failed.delete(reading.source)
      if (!finished) return
      const { state, change, counts } = finished
      if (change !== null) onChange(areaId)
      log.info('source_read', { area: areaId, source: reading.source, reading: reading.number, state, ...(ended.kind === 'given_up' && { why: ended.why }), change: change ?? 0, ...counts, ms: Math.round(performance.now() - begun) })
    })
  }
}
