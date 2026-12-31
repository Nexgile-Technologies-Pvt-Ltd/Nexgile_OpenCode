/**
 * Works on the checks of databases, indexes, models and services that look at texts in the background (RDY-4, docs/agents/check-a-connection.md). Each
 * question goes out through the gateway (`Gateway.forProof`).
 *
 * - Several Runtimes with one database share the work. What one of them holds is given to nobody else until it says nothing any more.
 * - Restart: the name of what a check makes stands in its row before it is made. Whoever goes on takes it away first, and begins the check anew.
 * - Stop for the area or the connection: nothing goes out. What the check has made is taken away as soon as the stop is over.
 * - Database away: no question goes out without it, because the gateway asks it before each one.
 */
import { Ones, pause } from '../clock/index.ts'
import type { Clock, JsonObject, Stops } from '../contracts/index.ts'
import type { CheckHeld, Gateway, ProofGate } from '../gateway/index.ts'
import { untilItAnswers } from '../ledger/index.ts'
import { countsOf, Proof, type ProofOptions, type ProofReport, type ProofSaid } from '../proof/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  type AreaTx, type ConnectionProofRow, endConnectionProof, letGoConnectionProof, listConnectionProofsToTake, type ProofHolder, type ProofPlace, saveConnectionProof, type Store, takeConnectionProof,
} from '../store/index.ts'
import { endOfProof, type ProofEnded, type ProofNow } from './now.ts'
import type { GivenToProof, ProofKind, ToProve } from './to-prove.ts'

export interface ProverParts {
  store: Store
  clock: Clock
  gateway: Pick<Gateway, 'forProof'>
  stops: Pick<Stops, 'covering'>
  /** Null: the area has none of this name, or its part is switched off. */
  toProve(areaId: string, place: ProofPlace): Promise<ToProve | null>
  /** The areas in which a check of one of the kinds can run. */
  areas(): readonly string[]
  /** By the settings of the installation. */
  isAreaForTests(areaId: string): boolean
  log: { info(event: string, details: Record<string, string | number>): void; warn(event: string, details: Record<string, string | number>): void }
  /** Tests: how long one is held, and how long somebody waits for a system that is away. */
  heldMs?: number
  patienceMs?: number
}

/** Without a bell, so often somebody looks for what another Runtime has begun, or has left behind. */
const LOOK_EVERY_MS = 5_000
const HELD_MS = 30_000
/** So often whoever works on one says so, and hears whether somebody wants it to stop. */
const BEAT_MS = 2_000
/** What a check has found stands on the page after this at the latest. */
const SAVED_WITHIN_MS = 1_000
/** While a stop holds, somebody looks again after this. */
const STOPPED_MS = 10_000
const AFTER_TROUBLE_MS = 5_000
/** So many programs have ended while they worked on it. The next one would, too. */
const MOST_TAKES = 4
/** One of them reads 100,000 rows or writes 10,000 parts, and there is other work. */
const MOST_AT_ONCE = 4

export class Prover {
  /** Names this program among those that share the database. */
  private readonly holder = Bun.randomUUIDv7()
  private bell = Promise.withResolvers<void>()
  private going = 0
  /** What this program works on, by its id. */
  private readonly works = new Map<string, Work>()

  constructor(private readonly parts: ProverParts) {}

  /** There is one to take. */
  ring(): void {
    this.bell.resolve()
  }
  /** Somebody has said something about this one. Another program hears it a little later. */
  hears(id: string): void {
    void this.works.get(id)?.save().catch(() => {})
  }

  /** Goes on until the signal ends it. What it holds goes to the next program at once. */
  async run(signal: AbortSignal): Promise<void> {
    const { clock, store, areas, log } = this.parts
    const works = new Ones(signal)
    while (!signal.aborted) {
      this.bell = Promise.withResolvers()
      const free = MOST_AT_ONCE - this.going
      const open = free <= 0 ? [] : await store.asAdministrator((tx) => listConnectionProofsToTake(tx, areas(), clock.now(), free), 'connection_proofs.open').catch((err: unknown) => (said(log, 'connection_proofs_not_looked', {}, err), []))
      for (const { areaId, kind, name } of open) {
        this.going++
        void works.run(JSON.stringify([areaId, kind, name]), () => this.workOn(areaId, { kind, name }, signal)).finally(() => { this.going--; this.ring() })
      }
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, LOOK_EVERY_MS, AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await works.all()
  }

  /** The check of this one, when nobody else has it. */
  async workOn(areaId: string, place: ProofPlace, signal: AbortSignal): Promise<void> {
    const { store, clock, log, heldMs = HELD_MS } = this.parts
    try {
      const now = clock.now()
      const row = await store.inArea(areaId, (tx) => takeConnectionProof(tx, place, this.holder, { now, until: new Date(now.getTime() + heldMs) }), 'connection_proofs.take')
      if (!row) return
      const work = new Work(this.parts, areaId, row, this.holder, heldMs)
      this.works.set(row.id, work)
      try {
        await work.run(signal)
      } finally {
        this.works.delete(row.id)
      }
    } catch (err) {
      if (!signal.aborted) said(log, 'connection_proof_failed', { area: areaId, kind: place.kind, name: place.name }, err)
    }
  }
}
const said = (log: ProverParts['log'], event: string, about: Record<string, string>, err: unknown): void => log.warn(event, { ...about, problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })

/** Another program has it now, or it is gone. */
class Lost extends Error {}

/** One check, from the moment in which this program takes it. */
class Work {
  private readonly by: ProofHolder
  private readonly place: ProofPlace
  private now: ProofNow | null
  /** The names of what is there: of this check, and of the ones before. */
  private made: string[]
  /** Ends it after the question that runs. What it has made is taken away. */
  private readonly stop = new AbortController()
  /** Ends it at once. What it has made stays, and stands in the row. */
  private readonly over = new AbortController()
  private held: CheckHeld | null = null
  private isLost = false
  private isEnded = false
  private saving: Promise<void> = Promise.resolve()
  private isDirty = false
  private savedAt = 0
  private toReport: (() => ProofReport) | null = null
  private doing: Pick<ProofNow, 'doing' | 'waits'> = NOTHING

  constructor(private readonly parts: ProverParts, private readonly areaId: string, private readonly row: ConnectionProofRow, holder: string, private readonly heldMs: number) {
    this.place = { kind: row.kind, name: row.name }
    this.by = { ...this.place, id: row.id, holder }
    this.made = [...row.made]
    this.now = row.report as unknown as ProofNow | null
  }

  async run(signal: AbortSignal): Promise<void> {
    const { clock } = this.parts
    const ends = () => this.over.abort()
    signal.addEventListener('abort', ends, { once: true })
    const beat = setInterval(() => void this.save().catch(() => {}), Math.min(BEAT_MS, this.heldMs / 3))
    try {
      const why = await this.work()
      if (why === 'waits') return await this.letGo(new Date(clock.now().getTime() + STOPPED_MS))
      if (signal.aborted && this.held === null) return await this.letGo(null)
      await this.end(why)
    } catch (err) {
      if (this.isLost) return
      if (signal.aborted) return await this.letGo(null).catch(() => {})
      // it was an attempt, so somebody ends it when it goes on like this
      await this.inArea((tx) => letGoConnectionProof(tx, this.by, new Date(clock.now().getTime() + AFTER_TROUBLE_MS), true), 'connection_proofs.let_go').catch(() => {})
      throw err
    } finally {
      clearInterval(beat)
      signal.removeEventListener('abort', ends)
      await this.saving.catch(() => {})
    }
  }

  /** Why it has ended before its time, or null. `waits`: a stop holds, and nothing goes out before it is over. */
  private async work(): Promise<ProofEnded | 'waits' | null> {
    const { row, areaId } = this
    // each program has ended while it took these away
    if (row.takes > MOST_TAKES + 1) return 'tries'
    const to = await this.parts.toProve(areaId, this.place)
    if (await this.parts.stops.covering({ areaId, ...(to?.connection != null && { connection: to.connection }) })) return 'waits'
    if (to && this.made.length > 0) await this.takesAway(to)
    if (this.over.signal.aborted) return this.held
    if (row.state === 'leaving') return row.why as ProofEnded | null
    if (row.takes > MOST_TAKES) return 'tries'
    if (!to) return 'gone'
    if (to.of !== row.of) return 'changed'
    const report = await this.proved(to)
    if (this.held !== null) return this.held
    if (this.stop.signal.aborted) return 'asked'
    const whys = new Set(report.results.map(({ why }) => why))
    // after it was not let in, or when nothing answers from the beginning, nothing more is tried
    return whys.has('sign_in') ? 'sign_in' : report.results[0]?.why === 'away' ? 'away' : null
  }

  private async proved(to: ToProve): Promise<ProofReport> {
    // what an earlier one has left and nobody could take away stays in the row
    const before = [...this.made]
    const proof = await this.proofOf(to, this.row.given as unknown as GivenToProof, this.row.by, { signal: this.stop.signal, tell: (one) => this.tells(one), journal: (made) => this.writes([...before, ...made]) })
    const isWithin = this.now
    this.now = null
    this.toReport = () => proof.report()
    try {
      const report = await proof.run()
      this.now = nowOf(report, NOTHING)
      return report
    } catch (err) {
      this.now ??= isWithin
      throw err
    } finally {
      this.toReport = null
    }
  }

  /** What earlier checks have made goes first: also of a program that ended in the middle of this one. */
  private async takesAway(to: ToProve): Promise<void> {
    const proof = await this.proofOf(to, { makes: true, costs: false, schema: null }, null, { journal: (made) => this.writes([...made]) })
    const names = this.made
    this.made = []
    const left = await proof.takesAway(names).catch((err: unknown) => {
      this.made = names
      throw err
    })
    if (!this.over.signal.aborted) this.made = left
  }

  /** `by` null: it only takes away. */
  private async proofOf(to: ToProve, given: GivenToProof, by: string | null, options: Pick<ProofOptions, 'signal' | 'tell' | 'journal'>): Promise<Proof> {
    const { gateway, clock, isAreaForTests, toProve, patienceMs } = this.parts
    const gate: ProofGate = gateway.forProof({
      areaId: this.areaId, connection: to.connection, by, isAreaForTests: isAreaForTests(this.areaId), of: to.of, ofNow: async () => (await toProve(this.areaId, this.place))?.of ?? null, signal: this.over.signal,
      held: (why) => {
        this.held ??= why
        this.over.abort()
      },
    })
    const plan = await to.plan(given, { gate, makes: (name) => proof.makes(name), isGone: (name) => proof.isGone(name) })
    const proof: Proof = new Proof(plan, { ...options, now: () => clock.now(), atOnce: this.over.signal, ...(patienceMs !== undefined && { patienceMs }) })
    return proof
  }

  // --- What people see ------------------------------------------------------------------------------------------------------------------------

  /** What a system says about a no can hold anything, so nobody keeps those words. */
  private tells(one: ProofSaid): void {
    this.doing = one.kind === 'begins' ? { doing: { step: one.step, about: one.about }, waits: null } : one.kind === 'waits' ? { ...this.doing, waits: one.why === 'busy' ? 'busy' : 'away' } : NOTHING
    this.isDirty = true
    if (Date.now() - this.savedAt >= SAVED_WITHIN_MS) void this.save().catch(() => {})
  }

  // --- The row --------------------------------------------------------------------------------------------------------------------------------

  private readonly inArea = <T>(work: (tx: AreaTx) => Promise<T>, name: string): Promise<T> => this.parts.store.inArea(this.areaId, work, name)
  private readonly reported = (): JsonObject | null => (this.toReport ? nowOf(this.toReport(), this.doing) : this.now) as unknown as JsonObject | null

  /** Nothing is made before its name stands in the row, and only as long as this program has it. */
  private async writes(made: string[]): Promise<void> {
    this.made = made
    await this.save(true)
    if (this.isLost) throw new Lost()
  }

  /** One after the other, so no older state comes after a newer one. */
  save(isNews = false): Promise<void> {
    this.isDirty ||= isNews
    this.saving = this.saving.catch(() => {}).then(async () => {
      if (this.isLost || this.isEnded) return
      const news = this.isDirty ? { report: this.reported(), made: this.made } : null
      this.isDirty = false
      this.savedAt = Date.now()
      const { clock } = this.parts
      const heard = await untilItAnswers({ clock, signal: this.over.signal }, () => this.inArea((tx) => saveConnectionProof(tx, this.by, news, new Date(clock.now().getTime() + this.heldMs)), 'connection_proofs.save')).catch((err: unknown) => {
        this.isDirty ||= news !== null
        throw err
      })
      if (!heard) {
        this.isLost = true
        this.over.abort()
      } else if (heard.isStopAsked) this.stop.abort()
    })
    return this.saving
  }

  private async letGo(until: Date | null): Promise<void> {
    await this.saving.catch(() => {})
    this.isEnded = true
    await this.inArea((tx) => letGoConnectionProof(tx, this.by, until), 'connection_proofs.let_go')
  }

  private async end(why: ProofEnded | null): Promise<void> {
    const { row, areaId, made, now: report, parts: { clock, log } } = this
    await this.saving.catch(() => {})
    this.isEnded = true
    // something holds it, and something is left: it goes as soon as nothing holds it any more
    const isToLeave = this.held !== null && this.held !== 'gone' && made.length > 0
    const state = isToLeave ? 'leaving' : endOfProof(why)
    const counts = countsOf(report?.results ?? [])
    const isTried = row.state === 'open' && why === null
    const isMine = await untilItAnswers({ clock, signal: AbortSignal.timeout(this.heldMs) }, () => this.inArea(async (tx) => {
      const at = clock.now()
      if (!(await endConnectionProof(tx, this.by, { state, why, report: report as unknown as JsonObject | null, made, isTried }, at, isToLeave ? new Date(at.getTime() + STOPPED_MS) : null))) return false
      if (!isToLeave) {
        await addAreaEvent(tx, clock, {
          type: 'connection.checked', v: 1, actor: { kind: 'system' },
          details: { ...eventOf(this.place), system: row.system, check: row.id, state, why, changes: (row.given as unknown as GivenToProof).makes, works: counts.works, refused: counts.refused, differs: counts.differs, notTried: counts.not_tried, made: report?.made ?? 0, left: made.length },
        })
      }
      return true
    }, 'connection_proofs.end'))
    if (isMine) log.info('connection_proved', { area: areaId, kind: row.kind, name: row.name, state, why: why ?? '', differs: counts.differs, left: made.length })
  }
}

const NOTHING: Pick<ProofNow, 'doing' | 'waits'> = { doing: null, waits: null }
const nowOf = ({ left: _left, ...report }: ProofReport, doing: Pick<ProofNow, 'doing' | 'waits'>): ProofNow => ({ ...report, ...doing })
const NAMED_AS = { database: 'connection', index: 'connection', model: 'model', 'cloud-check': 'service' } as const satisfies Record<ProofKind, string>
/** What the record of the area names it by. A model and a service can have the name of a connection, whose page shows only its own changes. */
export const eventOf = ({ kind, name }: ProofPlace): Record<string, string> => ({ [NAMED_AS[kind]]: name, kind })
