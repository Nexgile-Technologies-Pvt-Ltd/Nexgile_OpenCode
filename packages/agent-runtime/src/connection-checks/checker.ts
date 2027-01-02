/**
 * Works on the checks of ready connections in the background (RDY-3, docs/agents/check-a-connection.md). Each call goes out through the gateway
 * (`Gateway.forCheck`).
 *
 * - Several Runtimes with one database share the work. What one of them holds is given to nobody else until it says nothing any more.
 * - Restart: what a check has made stands in its row before the change goes out. Whoever goes on takes it away first, and begins the check anew.
 * - Stop for the area or the connection: nothing goes out. What the check has made is taken away as soon as the stop is over.
 * - Database away: no call goes out without it, because the gateway asks it before each one.
 */
import { Check, type CheckOptions, type CheckReport, copyOf, countsOf, type Copy, type Made, type PersonDoes, type Round, type Said, waitsFor } from '@nexgile/agent-connectors/proof'
import { COPY_RECORDS } from '@nexgile/agent-connectors/proof/copies'
import { ROUNDS } from '@nexgile/agent-connectors/proof/rounds'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { randomInt } from 'node:crypto'
import { Ones, pause } from '../clock/index.ts'
import type { Clock, JsonObject, Stops } from '../contracts/index.ts'
import type { CheckHeld, Gateway } from '../gateway/index.ts'
import { keyNotHere } from '../keys/not-here.ts'
import { untilItAnswers } from '../ledger/index.ts'
import { addAreaEvent, type RuntimeKeys } from '../record/index.ts'
import { type AreaTx, type CheckHolder, type ConnectionCheckRow, endConnectionCheck, holdArea, letGoConnectionCheck, listConnectionChecksToTake, saveConnectionCheck, type Store, takeConnectionCheck } from '../store/index.ts'
import { type CheckNow, endOf, type KeptOfCheck, type Left, type MadeByOne, openKept, type Question, sealKept, type WhyEnded } from './kept.ts'

/** What a check has to know of the connection: `ReadyConnections.toCheck`. */
export interface ToCheck {
  app: AppDescription
  of: string
  way: string
  isProgram: boolean
  fields: Readonly<Record<string, string>>
  mailbox: string | null
  forTests: boolean
  isMadeUp: boolean
  account: { id: string; name: string } | null
}

export interface CheckerParts {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  gateway: Pick<Gateway, 'forCheck'>
  stops: Pick<Stops, 'covering'>
  toCheck(areaId: string, connection: string): Promise<ToCheck | null>
  /** The areas in which ready connections are switched on. */
  areas(): readonly string[]
  /** By the settings of the installation. */
  isAreaForTests(areaId: string): boolean
  log: { info(event: string, details: Record<string, string | number>): void; warn(event: string, details: Record<string, string | number>): void }
  /** Tests: other times, and answers of a copy that are not as they stand there. */
  heldMs?: number
  copyOf?(app: string): Promise<Copy>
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
/** Each one waits most of the time for its system. */
const MOST_AT_ONCE = 8
/** So many refused sign-ins mean that the account is not let in any more. */
const MOST_WITHOUT_SIGN_IN = 3
/** So long somebody has to say whether they do what the check asks them. */
const ANSWER_WITHIN_MS = 10 * 60_000
/** All numbers are equally long, so none is the beginning of another one. */
const [FIRST, LAST] = [100_000, 999_999]

export class Checker {
  /** Names this program among those that share the database. */
  private readonly holder = Bun.randomUUIDv7()
  private bell = Promise.withResolvers<void>()
  private going = 0
  /** What this program works on, by its id. */
  private readonly works = new Map<string, Work>()

  constructor(private readonly parts: CheckerParts) {}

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
      const open = free <= 0 ? [] : await store.asAdministrator((tx) => listConnectionChecksToTake(tx, areas(), clock.now(), free), 'connection_checks.open').catch((err: unknown) => (said(log, 'connection_checks_not_looked', {}, err), []))
      for (const { areaId, connection } of open) {
        this.going++
        void works.run(JSON.stringify([areaId, connection]), () => this.workOn(areaId, connection, signal)).finally(() => { this.going--; this.ring() })
      }
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, LOOK_EVERY_MS, AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await works.all()
  }

  /** The check of this connection, when nobody else has it. */
  async workOn(areaId: string, connection: string, signal: AbortSignal): Promise<void> {
    const { store, clock, log, heldMs = HELD_MS } = this.parts
    try {
      const now = clock.now()
      const row = await store.inArea(areaId, (tx) => takeConnectionCheck(tx, connection, this.holder, { now, until: new Date(now.getTime() + heldMs) }), 'connection_checks.take')
      if (row) await this.workWith(areaId, row, signal)
    } catch (err) {
      if (!signal.aborted) said(log, 'connection_check_failed', { area: areaId, connection }, err)
    }
  }

  private async workWith(areaId: string, row: ConnectionCheckRow, signal: AbortSignal): Promise<void> {
    const { store, clock, keys, log, heldMs = HELD_MS } = this.parts
    let work: Work
    try {
      work = new Work(this.parts, areaId, row, this.holder, heldMs)
    } catch (err) {
      // a program beside this one may have the key. When nobody has it any more, nobody can say either what is left
      if (!keyNotHere(err)?.isLost) throw err
      const nothing = sealKept(keys, areaId, row.connection, { account: { id: '', name: '' }, way: '', isMadeUp: false, given: {}, made: [], left: [] })
      await store.inArea(areaId, (tx) => endConnectionCheck(tx, { connection: row.connection, id: row.id, holder: this.holder }, { state: endOf('key_lost'), why: 'key_lost', report: row.report, ...nothing, isTried: false }, clock.now()), 'connection_checks.lost')
      return log.warn('connection_check_lost', { area: areaId, connection: row.connection })
    }
    this.works.set(row.id, work)
    try {
      await work.run(signal)
    } finally {
      this.works.delete(row.id)
    }
  }
}
const said = (log: CheckerParts['log'], event: string, about: Record<string, string>, err: unknown): void => log.warn(event, { ...about, problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })

/** Another program has it now, or it is gone, or this program is told to end. */
class Lost extends Error {}

/** One check, from the moment in which this program takes it. */
class Work {
  private readonly by: CheckHolder
  private readonly kept: KeptOfCheck
  private now: CheckNow | null
  private question: Question | null = null
  private asked = 0
  private answered: (does: boolean) => void = () => {}
  /** Ends it after the call that runs. What it has made is taken away. */
  private readonly stop = new AbortController()
  /** Ends it at once. What it has made stays, and stands in the row. */
  private readonly over = new AbortController()
  private held: CheckHeld | null = null
  private isLost = false
  private saving: Promise<void> = Promise.resolve()
  private isDirty = false
  private savedAt = 0

  constructor(private readonly parts: CheckerParts, private readonly areaId: string, private readonly row: ConnectionCheckRow, holder: string, private readonly heldMs: number) {
    this.by = { connection: row.connection, id: row.id, holder }
    this.kept = openKept(parts.keys, areaId, row)
    this.now = row.report as unknown as CheckNow | null
  }

  async run(signal: AbortSignal): Promise<void> {
    const { clock } = this.parts
    const ends = () => this.over.abort()
    signal.addEventListener('abort', ends, { once: true })
    const beat = setInterval(() => void this.save().catch(() => {}), Math.min(BEAT_MS, this.heldMs / 3))
    try {
      if (await this.isStopped()) return await this.letGo(new Date(clock.now().getTime() + STOPPED_MS))
      const why = await this.work()
      if (signal.aborted && this.held === null) return await this.letGo(null)
      await this.end(why)
    } catch (err) {
      if (this.isLost) return
      if (signal.aborted) return await this.letGo(null).catch(() => {})
      // it was an attempt, so somebody ends it when it goes on like this
      await this.inArea((tx) => letGoConnectionCheck(tx, this.by, new Date(clock.now().getTime() + AFTER_TROUBLE_MS), true), 'connection_checks.let_go').catch(() => {})
      throw err
    } finally {
      clearInterval(beat)
      signal.removeEventListener('abort', ends)
      await this.saving.catch(() => {})
    }
  }

  /** Why it has ended before its time, or null. */
  private async work(): Promise<WhyEnded | null> {
    const { row, kept } = this
    if (row.takes > MOST_TAKES + 1) {
      // each program has ended while it took these away
      kept.left = kept.made.flatMap(({ account, made }) => leftOf(made).map((one) => ({ ...one, account: account.name })))
      return 'tries'
    }
    kept.left = await this.takesAway()
    if (row.state === 'leaving') return row.why as WhyEnded | null
    if (row.takes > MOST_TAKES) return 'tries'
    if (this.over.signal.aborted) return this.held
    const to = await this.parts.toCheck(this.areaId, row.connection)
    if (!to) return 'gone'
    if (to.of !== row.of) return 'changed'
    const { report, why } = await this.round(to)
    if (why !== null) return why
    kept.left.push(...report!.left.map((one) => ({ ...one, account: kept.account.name })))
    if (this.held !== null) return this.held
    if (this.stop.signal.aborted) return 'asked'
    // the check gives up after some of them, and says it of all that it did not come to
    return report!.results.filter(({ why }) => why === 'sign_in').length >= MOST_WITHOUT_SIGN_IN ? 'sign_in' : null
  }

  /** The round itself. */
  private async round(to: ToCheck): Promise<{ report: CheckReport | null; why: WhyEnded | null }> {
    const { row: { app, what, lasts, by }, kept } = this
    const [round, copy] = [await ROUNDS[app]!(), await (this.parts.copyOf?.(app) ?? COPY_RECORDS[app]!().then(copyOf))]
    let number = randomInt(FIRST, LAST)
    while (kept.made.some((one) => one.number === number)) number = randomInt(FIRST, LAST)
    const of: MadeByOne = { number, account: kept.account, forPerson: to.way === 'person' ? by : null, made: [] }
    const check = this.checkWith(of, { by, round, copy, app: to.app, of: to.of, may: { changes: what === 'changes', lasts }, given: { ...(to.mailbox !== null && { mailbox: to.mailbox }), ...kept.given }, person: (does) => this.asks(does) })
    const account = await check.account({ isPatient: true })
    if (this.held !== null) return { report: null, why: this.held }
    if (this.over.signal.aborted) throw new Lost()
    if (this.stop.signal.aborted) return { report: null, why: 'asked' }
    if (!account.ok) return { report: null, why: waitsFor(account.code) === null ? 'sign_in' : 'away' }
    if (account.id !== kept.account.id) return { report: null, why: 'other_account' }
    kept.made.push(of)
    const isWithin = this.now
    this.now = null
    this.toReport = () => check.report()
    this.doing = { number, name: null, waits: null }
    try {
      const report = await check.run(account, { isProgram: to.isProgram, settings: to.fields })
      this.now = nowOf(report, { number, name: null, waits: null })
      this.forget(of, report.left)
      return { report, why: null }
    } catch (err) {
      this.now ??= isWithin
      throw err
    } finally {
      this.toReport = null
    }
  }
  private toReport: (() => CheckReport) | null = null
  private doing: { number: number; name: string | null; waits: CheckNow['waits'] } = { number: 0, name: null, waits: null }

  /** What earlier checks have made goes first, the oldest first: also of a program that ended in the middle of this one. Gives what stays. */
  private async takesAway(): Promise<Left[]> {
    const all: Left[] = []
    const to = this.kept.made.length === 0 ? null : await this.parts.toCheck(this.areaId, this.row.connection)
    for (const of of [...this.kept.made]) {
      if (this.over.signal.aborted) break
      if (of.made.length === 0) {
        this.forget(of, [])
        continue
      }
      let left = leftOf(of.made)
      if (to && to.app.id === this.row.app) {
        const check = this.checkWith(of, { by: null, round: await ROUNDS[to.app.id]!(), copy: null, app: to.app, of: to.of, may: { changes: true, lasts: false } })
        const account = await check.account({ isPatient: true })
        // in another account, nothing of it is there
        if (account.ok && account.id === of.account.id) left = (await check.takenAway(of.made)).left
      }
      if (this.over.signal.aborted) break
      this.forget(of, left)
      all.push(...left.map((one) => ({ ...one, account: of.account.name })))
    }
    return all
  }
  /** What nobody can take away has been told, and nobody tries it again. */
  private forget(of: MadeByOne, left: readonly { isForGood: boolean }[]): void {
    if (!this.over.signal.aborted && left.every(({ isForGood }) => isForGood)) this.kept.made = this.kept.made.filter((one) => one !== of)
  }

  private checkWith(of: MadeByOne, { by, of: digest, ...options }: { by: string | null; of: string; round: Round; app: AppDescription } & Pick<CheckOptions, 'copy' | 'may' | 'given' | 'person'>): Check {
    const { gateway, clock, isAreaForTests } = this.parts
    const held = (why: CheckHeld): void => {
      this.held ??= why
      this.over.abort()
    }
    return new Check({
      ...options, number: of.number, now: () => clock.now(), signal: this.stop.signal, now_or_never: this.over.signal, tell: (one) => this.tells(one),
      doors: gateway.forCheck({ areaId: this.areaId, connection: this.row.connection, of: digest, by, forPerson: of.forPerson, isAreaForTests: isAreaForTests(this.areaId), signal: this.over.signal, held }),
      journal: {
        write: async (made: readonly Made[]) => {
          of.made = [...made]
          // the change goes out only when it stands in the row, and only as long as this program has it
          await this.save(true)
          if (this.isLost) throw new Lost()
        },
      },
    })
  }

  // --- What people see and say ----------------------------------------------------------------------------------------------------------------

  private tells(one: Said): void {
    // what a system says about a no can hold anything, so nobody keeps it
    if (one.kind === 'no') return
    const { doing } = this
    if (one.kind === 'looked_for') this.question = null
    else if (one.kind === 'waits') doing.waits = one.why
    else Object.assign(doing, { name: one.kind === 'begins' ? one.name : null, waits: null })
    this.isDirty = true
    if (Date.now() - this.savedAt >= SAVED_WITHIN_MS) void this.save().catch(() => {})
  }

  /** True: somebody does it. What they do stays on the page until it is there. */
  private async asks({ words, link }: PersonDoes): Promise<boolean> {
    const question: Question = { number: ++this.asked, words: { ...words }, link: link ?? null, isAgreed: false }
    this.question = question
    const { promise, resolve } = Promise.withResolvers<boolean>()
    this.answered = resolve
    const timer = setTimeout(resolve, ANSWER_WITHIN_MS, false)
    const no = () => resolve(false)
    const ended = AbortSignal.any([this.stop.signal, this.over.signal])
    ended.addEventListener('abort', no, { once: true })
    try {
      await this.save(true)
      question.isAgreed = !ended.aborted && (await promise)
    } finally {
      clearTimeout(timer)
      ended.removeEventListener('abort', no)
      if (!question.isAgreed) this.question = null
    }
    await this.save(true)
    return question.isAgreed
  }

  // --- The row --------------------------------------------------------------------------------------------------------------------------------

  private readonly inArea = <T>(work: (tx: AreaTx) => Promise<T>, name: string): Promise<T> => this.parts.store.inArea(this.areaId, work, name)
  private readonly sealed = () => sealKept(this.parts.keys, this.areaId, this.row.connection, this.kept)
  private readonly reported = (): JsonObject | null => (this.toReport ? (nowOf(this.toReport(), this.doing) as unknown as JsonObject) : (this.now as unknown as JsonObject | null))

  /** One after the other, so no older state comes after a newer one. */
  save(isNews = false): Promise<void> {
    this.isDirty ||= isNews
    this.saving = this.saving.catch(() => {}).then(async () => {
      if (this.isLost || this.isEnded) return
      const news = this.isDirty ? { report: this.reported(), question: this.question as unknown as JsonObject | null, ...this.sealed() } : null
      this.isDirty = false
      this.savedAt = Date.now()
      const { clock } = this.parts
      const said = await untilItAnswers({ clock, signal: this.over.signal }, () => this.inArea((tx) => saveConnectionCheck(tx, this.by, news, new Date(clock.now().getTime() + this.heldMs)), 'connection_checks.save')).catch((err: unknown) => {
        this.isDirty ||= news !== null
        throw err
      })
      if (!said) {
        this.isLost = true
        this.over.abort()
        return
      }
      if (said.isStopAsked) this.stop.abort()
      if (said.answer && said.answer.question === this.question?.number) this.answered(said.answer.does === true)
    })
    return this.saving
  }
  private isEnded = false

  private async letGo(until: Date | null): Promise<void> {
    await this.saving.catch(() => {})
    this.isEnded = true
    await this.inArea((tx) => letGoConnectionCheck(tx, this.by, until), 'connection_checks.let_go')
  }

  private async end(why: WhyEnded | null): Promise<void> {
    const { kept, row, areaId, parts: { clock, log } } = this
    await this.saving.catch(() => {})
    this.isEnded = true
    // the gateway holds it, and something is left: it goes as soon as nothing holds it any more
    const isToLeave = this.held !== null && this.held !== 'gone' && kept.made.some(({ made }) => made.length > 0)
    const isFirst = row.state === 'open'
    const report = this.now
    const counts = countsOf(report?.results ?? [])
    const isTried = isFirst && why === null && isWithAccount(report)
    const state = isToLeave ? 'leaving' : endOf(why)
    if (!isToLeave) Object.assign(kept, { given: {} })
    const isMine = await untilItAnswers({ clock, signal: this.over.signal }, () => this.inArea(async (tx) => {
      // before the row of the check: it goes with its connection, and whoever takes that away holds the area
      await holdArea(tx)
      const at = clock.now()
      if (!(await endConnectionCheck(tx, this.by, { state, why, report: report as unknown as JsonObject | null, ...this.sealed(), isTried }, at, isToLeave ? new Date(at.getTime() + STOPPED_MS) : null))) return false
      if (!isToLeave) {
        await addAreaEvent(tx, clock, { type: 'connection.checked', v: 1, actor: { kind: 'system' }, details: { connection: row.connection, system: row.app, check: row.id, state, why, changes: row.what === 'changes', works: counts.works, refused: counts.refused, differs: counts.differs, notTried: counts.not_tried, made: report?.made ?? 0, left: kept.left.length } })
      }
      return true
    }, 'connection_checks.end'))
    if (isMine) log.info('connection_checked', { area: areaId, connection: row.connection, state, why: why ?? '', differs: counts.differs, left: kept.left.length })
  }

  private async isStopped(): Promise<boolean> {
    return (await this.parts.stops.covering({ areaId: this.areaId, connection: this.row.connection })) !== null
  }
}

const nowOf = ({ left: _left, ...report }: CheckReport, { number, name, waits }: { number: number; name: string | null; waits: CheckNow['waits'] }): CheckNow => ({ ...report, number, doing: name, waits })
/** The newest goes first. */
const leftOf = (made: readonly Made[]) => made.toReversed().map(({ action, name, at }) => ({ action, name, at, isForGood: false }))
/** It was let in to the end, and something of it was tried. */
const isWithAccount = (report: CheckNow | null): boolean => report !== null && report.results.some(({ kind, state }) => kind !== 'account' && state !== 'not_tried') && !report.results.some(({ why }) => why === 'sign_in')
