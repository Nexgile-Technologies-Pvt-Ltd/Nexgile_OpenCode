/** One execution of one run in this process: the `DurableContext` that a program works with. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { DBOS, DBOSWorkflowConflictError } from '@dbos-inc/dbos-sdk'
import { requireOwnerXid } from '@dbos-inc/dbos-sdk/internal/context'
import { pause } from '../clock/index.ts'
import { notJson, NothingHappened, NotNow, notNowPauseMs, RunCanceled, StepFailed, type DurableContext, type Json, type StandsFor, type StepFailure, type StepOptions, type StepWork } from '../contracts/index.ts'
import { isKeyAway } from '../keys/not-here.ts'
import { isDown } from '../store/index.ts'
import type { AtWork } from './at-work.ts'
import type { History, Kept } from './history.ts'
import { NoRoom, waitForRoom } from './large.ts'
import { refusedCode, type Patiently } from './outage.ts'
import { LONGEST_TIMER_MS, type CompleteSettings } from './settings.ts'
import { asStep, Attempt } from './step-at-work.ts'
import type { EngineTables } from './tables.ts'
import { type KeptValue, sizeOf, type Values } from './values.ts'
import type { Waits } from './waits.ts'

/** The part of a program that runs one after the other: the program itself, or one branch of `all`. */
interface Branch {
  execution: Execution
  path: string
  time: number
  /** How many `all`, and how many waits of each name, this branch had. */
  alls: number
  waits: Map<string, number>
}

export interface ExecutionTools {
  settings: CompleteSettings
  tables: EngineTables
  waits: Waits
  values: Values
  patiently: Patiently
  /** Aborts when the engine closes: no new step begins. */
  closing: AbortSignal
  /** Attempts of steps, each from its begin until the library has its result. */
  atWork: AtWork
  /** The reason for which a run was canceled, or null when it is not. */
  canceled(runId: string): Promise<string | null>
  /** A run holds so many bytes more. */
  onGrown(runId: string, bytes: number): void
  /** A step answered after its time, or after its run was canceled. */
  onLetGo(runId: string, code: string): void
  /** This program cannot go on with a run. */
  onStands(runId: string, needs: StandsFor, says: string): void
  onLate(late: { runId: string; step: string; attempt: number; lateByMs: number; ended: 'with_a_result' | 'with_an_error' }): void
}

/** The signal of a wait. `as`: others may wait for it too, and each of them gets it. */
interface Wanted {
  name: string
  as: string | null
}

const branches = new AsyncLocalStorage<Branch>()
const LONGEST_BACKOFF_MS = 3_600_000
/** A run that has done nothing for so long only waits. */
const RESTS_AFTER_MS = 1_000
const never = <T>(): Promise<T> => new Promise<T>(() => {})

/** `isAway`: what it needs is away for now. With `nothingHappened`, that is no failure. */
type Tried = { ok: true; value: Json } | { ok: false; code: StepFailure; message: string; nothingHappened: boolean; isAway?: boolean; hasNoRoom?: boolean }

/** The run only waits, or the database did not take what it did, and no program holds it any more: this execution is over without an end of the run. */
export class LeftTheMemory extends Error {
  override readonly name = 'LeftTheMemory'
}

/** The memory is too full for the run (`room.ts`). It is still a run of this program, which goes on with it when there is room. */
export class MadeRoom extends LeftTheMemory {}

/** What an execution does now. */
export interface Activity {
  /** Another text as soon as something began or ended. */
  state: string
  /** The steps that are at work, by their keys. */
  steps: string[]
  waits: Array<{ signal: string | null; until: Date | null }>
}

/** The name under which the library keeps a step. Waits have other first words. */
export const stepName = (key: string): string => `step ${key}`
/** The key of a step by its name, or null for the name of a wait. */
export const stepKeyOf = (name: string): string | null => (name.startsWith('step ') ? name.slice(5) : null)

export class Execution implements DurableContext {
  /**
   * Rejects when this execution was ended from outside: with the error of the library when the run was canceled or another worker has it
   * now, and with `LeftTheMemory`. It never resolves.
   */
  readonly ended: Promise<never>
  private end!: (err: unknown) => void
  private canceled: RunCanceled | undefined
  /** Another worker has the run, or nobody for now. */
  private handedOver = false
  /** Aborts when the run leaves the memory. */
  private readonly left = new AbortController()
  /** No new step begins, and the run leaves when nothing of it is at work. */
  private makesRoom = false
  /** Attempts of steps, each from its begin until the library has its result. */
  private busy = 0
  private readonly local = new AbortController()
  private readonly steps = new Map<string, Promise<Kept>>()
  private readonly waiting = new Set<string>()
  /** The keys of the waits of each one who waits for a signal together with others. */
  private readonly together = new Map<string, string[]>()
  private readonly root: Branch
  /** What the program is waiting for from this execution: a step by its key, and null for a wait until it waits, and once it is over. */
  private readonly doing = new Set<{ step: string | null }>()
  private moves = 0
  private movedAt = performance.now()

  constructor(
    readonly runId: string,
    readonly retries: number,
    startedAt: number,
    private readonly history: History,
    private readonly tools: ExecutionTools,
    /** It stood still, and the program has not said yet that it goes on. */
    private stands = false,
  ) {
    this.root = { execution: this, path: '', time: startedAt, alls: 0, waits: new Map() }
    this.ended = new Promise((_, reject) => {
      this.end = reject
    })
    this.ended.catch(() => {})
  }

  private get branch(): Branch {
    const branch = branches.getStore()
    return branch?.execution === this ? branch : this.root
  }

  /** True once `ended` is rejected. */
  get isOver(): boolean {
    return this.handedOver || this.canceled !== undefined
  }

  /** The run is canceled in the database: ends the execution now, without waiting for the next look at it. */
  cancel(): void {
    this.local.abort()
  }

  /** The run has left the memory: whatever the program holds of it can go. */
  leave(why = new LeftTheMemory()): void {
    this.handedOver = true
    this.left.abort()
    this.end(why)
  }

  makeRoom(): void {
    this.makesRoom = true
    this.leaveWhenDone()
  }

  rests(): boolean {
    return this.busy === 0 && performance.now() - this.movedAt >= RESTS_AFTER_MS
  }

  private leaveWhenDone(): void {
    if (!this.makesRoom || this.busy > 0 || this.isOver) return
    this.leave(new MadeRoom())
    this.tools.waits.leave(this.runId)
  }

  /** An attempt of a step is at work until its end is called. */
  private works(): Attempt {
    const attempt = new Attempt()
    this.busy++
    attempt.whenOver(this.tools.atWork.begin())
    attempt.whenOver(() => {
      this.busy--
      this.leaveWhenDone()
    })
    return attempt
  }

  isUndone(key: string): boolean {
    return this.history.isUndone(stepName(key))
  }

  now(): Date {
    return new Date(this.branch.time)
  }

  /** Null as long as it is not known what comes next: it computes, or a signal or a deadline has just come. */
  activity(): Activity | null {
    const waits = this.tools.waits.of(this.runId)
    const steps = [...this.doing].map(({ step }) => step)
    if (waits === null || steps.includes(null) || steps.length + waits.length === 0) return null
    return { state: [this.moves, ...waits.map(({ looks }) => looks)].join(), steps: steps as string[], waits: waits.map(({ signal, until }) => ({ signal, until })) }
  }

  /**
   * True when nothing began and nothing ended for `ms`, and nothing is at work. A program that computes for so long beside a wait cannot be told
   * from one that waits: a program computes for moments only, and does everything else in steps.
   */
  isStill(ms: number): boolean {
    return this.doing.size === 0 && !this.isOver && performance.now() - this.movedAt >= ms
  }

  /** Notes that something is at work, until the answer is called. */
  private begins(step: string | null): () => void {
    const one = { step }
    this.moved()
    this.doing.add(one)
    return () => {
      this.moved()
      this.doing.delete(one)
    }
  }

  private moved(): void {
    this.moves++
    this.movedAt = performance.now()
  }

  async step<T extends Json>(key: string, work: StepWork<T>, options: StepOptions): Promise<T> {
    const over = this.begins(key)
    try {
      return await this.stepOnce(key, work, options)
    } finally {
      over()
    }
  }

  private async stepOnce<T extends Json>(key: string, work: StepWork<T>, options: StepOptions): Promise<T> {
    const { branch } = this
    let step = this.steps.get(key)
    if (!step) {
      let atWork: Attempt | undefined
      const attempts = () => this.attempts(key, work, options, () => (atWork = this.works()))
      step = this.record(stepName(key), attempts, () => atWork?.end())
      this.steps.set(key, step)
    }
    const kept = await step
    branch.time = Math.max(branch.time, kept.t)
    if ('error' in kept) throw new StepFailed(key, kept.error.code, kept.error.reason, kept.error.attempts)
    if (this.handedOver) return never()
    return (await this.tools.values.load(this.runId, kept)) as T
  }

  async waitFor<T extends Json>(name: string, options: { until?: Date; as?: string }): Promise<{ kind: 'signal'; value: T } | { kind: 'deadline' }> {
    const signal = await this.decided({ name, as: options.as ?? null }, options.until ?? null)
    if (signal === null) return { kind: 'deadline' }
    const over = this.begins(null)
    try {
      return { kind: 'signal', value: (await this.tools.values.load(this.runId, signal)) as T }
    } finally {
      over()
    }
  }

  async sleepUntil(time: Date): Promise<void> {
    await this.decided(null, time)
  }

  async standStill(needs: StandsFor, says: string): Promise<never> {
    const { tables, settings } = this.tools
    try {
      if (await tables.standStill(this.runId, settings.workerId, { needs, says, now: settings.clock.now() })) this.tools.onStands(this.runId, needs, says)
    } catch (err) {
      return this.letGo(err)
    }
    this.leave()
    return never()
  }

  async goesOn(): Promise<void> {
    if (!this.stands) return
    await this.tools.tables.goesOn(this.runId).catch((err: unknown) => this.letGo(err))
    this.stands = false
  }

  async all<T>(work: ReadonlyArray<() => Promise<T>>, options: { atOnce: number }): Promise<T[]> {
    if (!Number.isInteger(options.atOnce) || options.atOnce < 1) throw new Error('atOnce must be a whole number of at least 1')
    const parent = this.branch
    const number = parent.alls++
    const results = new Array<T>(work.length)
    const failed = new Map<number, unknown>()
    const times: number[] = []
    let next = 0
    const runner = async () => {
      while (next < work.length && !this.canceled) {
        const index = next++
        const branch: Branch = { execution: this, path: `${parent.path}/${number}.${index}`, time: parent.time, alls: 0, waits: new Map() }
        try {
          results[index] = await branches.run(branch, work[index]!)
        } catch (err) {
          failed.set(index, err)
        }
        times.push(branch.time)
      }
    }
    await Promise.all(Array.from({ length: Math.min(options.atOnce, work.length) }, runner))
    parent.time = Math.max(parent.time, ...times)
    if (this.canceled) throw this.canceled
    if (failed.size > 0) throw failed.get(Math.min(...failed.keys()))
    return results
  }

  /** The kept result of a name, or that of `body`, which the library writes down before anybody sees it. */
  private async record(name: string, body: () => Promise<Kept>, written: () => void = () => {}): Promise<Kept> {
    if (this.canceled) throw this.canceled
    // The process ends, or another one has the run: whoever goes on with it does this step
    if (this.handedOver || this.makesRoom) return never()
    const found = this.history.find(name)
    if (found) return found
    if (this.tools.closing.aborted) return never()
    let made: Kept | undefined
    const make = async (): Promise<Kept> => {
      try {
        return (made ??= await body())
      } catch (err) {
        // What the database answers to our own tables, while the process ends or because it refuses the engine something for now, is no end of a
        // step: the library, which may be able to write, would keep it as one
        const isClosing = this.tools.closing.aborted
        if (!isClosing && refusedCode(err) === null) throw err
        written()
        return isClosing ? never() : this.letGo(err)
      }
    }
    try {
      // The library waits by itself while the database is away. It gives up when a database is there and does not let it write: then once more,
      // with the result that there is already
      const kept = await this.tools.patiently(() => DBOS.runStep(make, { name }))
      if (!('error' in kept)) this.tools.onGrown(this.runId, sizeOf(kept))
      return kept
    } catch (err) {
      // Only the library throws here, or our own tables: what a step throws is a kept result. The library stops an execution that
      // may not write any more. The run was canceled, or another worker has it: only the database knows which
      if (this.tools.closing.aborted || this.handedOver || this.makesRoom) return never()
      let reason: string | null
      try {
        reason = await this.tools.canceled(this.runId)
      } catch (second) {
        return this.letGo(second)
      }
      if (reason === null) {
        if ((err as Error | null)?.name !== 'DBOSWorkflowConflictError') return this.letGo(err)
        this.handedOver = true
        this.end(err)
        return never()
      }
      this.canceled ??= new RunCanceled(this.runId, reason)
      this.end(err)
      throw this.canceled
    } finally {
      written()
    }
  }

  /**
   * The database refuses what the engine writes down, and may take it in a moment: the program must not hear of that, because it did nothing
   * wrong and could not write its end either. Somebody goes on with the run later, with what is written.
   */
  private letGo(err: unknown): Promise<never> {
    const code = refusedCode(err)
    if (code === null) throw err
    if (!this.handedOver) this.tools.onLetGo(this.runId, code)
    this.leave()
    return never()
  }

  private keptAt(): { t: number; p: string } {
    return { t: this.tools.settings.clock.now().getTime(), p: this.branch.path }
  }

  private failure(code: StepFailure, reason: string, attempts: number): Kept {
    return { ...this.keptAt(), error: { code, reason, attempts } }
  }

  /** The signal that ended a wait, or null for its deadline. */
  private async decided(signal: Wanted | null, until: Date | null): Promise<KeptValue | null> {
    let over = this.begins(null)
    try {
      return await this.decide(signal, until, (waits) => {
        if (waits) over()
        else over = this.begins(null)
      })
    } finally {
      over()
    }
  }

  /** `now`: told when it begins to wait, and when that is over. */
  private async decide(signal: Wanted | null, until: Date | null, now: (waits: boolean) => void): Promise<KeptValue | null> {
    if (until !== null && Number.isNaN(until.getTime())) throw new Error('A wait needs a time that exists')
    const { branch } = this
    const what = signal === null ? 'sleep' : `wait ${signal.name}`
    const count = branch.waits.get(what) ?? 0
    branch.waits.set(what, count + 1)
    // The place in the program is the name: the same after a restart
    const waitKey = `${what} ${branch.path}#${count}`
    const alone = signal === null || signal.as !== null ? null : signal.name
    const waits = signal === null || signal.as === null ? null : this.waitsOf(signal.name, signal.as)
    const hadBy = waits && [...waits]
    waits?.push(waitKey)
    const second = alone !== null && this.waiting.has(alone)
    if (alone !== null && !second) this.waiting.add(alone)
    try {
      const kept = await this.record(waitKey, async () => {
        // Kept too: after a restart the first wait may be over when the second begins
        if (second) return this.failure('error', `Two branches of the program wait for ${JSON.stringify(alone)} at the same time`, 1)
        now(true)
        const decision = await this.tools.waits.wait({ runId: this.runId, waitKey, signalName: signal?.name ?? null, hadBy, until }, this.cancelSignal()).finally(() => now(false))
        // The library writes nothing for this error, and lets go of the step
        if (decision.kind === 'elsewhere') throw new DBOSWorkflowConflictError(this.runId)
        // The text of a signal is a kept value already
        return { ...this.keptAt(), v: decision.kind === 'deadline' ? null : (JSON.parse(decision.value) as Json) }
      })
      branch.time = Math.max(branch.time, kept.t)
      if ('error' in kept) throw new Error(kept.error.reason)
      return 'v' in kept ? (kept.v as KeptValue | null) : null
    } finally {
      if (alone !== null && !second) this.waiting.delete(alone)
    }
  }

  private waitsOf(signalName: string, as: string): string[] {
    const who = JSON.stringify([signalName, as])
    const waits = this.together.get(who) ?? []
    this.together.set(who, waits)
    return waits
  }

  /** Aborts when the run is canceled, here or by another process. */
  private cancelSignal(): AbortSignal {
    const watched = DBOS.stepStatus?.cancelSignal
    return watched ? AbortSignal.any([watched, this.local.signal]) : this.local.signal
  }

  private async attempts(key: string, work: StepWork<Json>, options: StepOptions, begin: () => Attempt): Promise<Kept> {
    const { tables, settings } = this.tools
    const canceled = this.cancelSignal()
    const holder = requireOwnerXid(this.runId)
    let awayInARow = 0
    let next: Attempt | undefined
    for (;;) {
      canceled.throwIfAborted()
      // Between two attempts, the next worker can go on as well
      if (this.tools.closing.aborted) {
        next?.end()
        return never()
      }
      // The library writes nothing for this error, and lets go of the step
      if (this.handedOver || this.makesRoom) throw new DBOSWorkflowConflictError(this.runId)
      const now = next ?? begin()
      next = undefined
      const asked = performance.now()
      const begun = await tables.beginStep(this.runId, key, settings.workerId, holder)
      // A worker that stood still for so long that the others took its runs must not begin what they have done. It can stand still here too.
      // They count from its last beat, which is up to half of that time older than the moment in which it stopped (`completeSettings`)
      const isOld = performance.now() - asked >= settings.deadAfterMs / 2
      if (begun === null || (isOld && !(await tables.holds(this.runId, holder)))) throw new DBOSWorkflowConflictError(this.runId)
      const { attempt, failures, away } = begun
      const interruptions = attempt - 1 - failures - away
      if (interruptions >= settings.maxInterruptions) {
        const reason = `The process stopped ${interruptions} times in the middle of this step`
        await tables.endStep(this.runId, key, attempt, { error: reason, final: true })
        return this.failure('error', reason, attempt)
      }
      let tried = await this.attempt(key, work, { attempt, interruptions, now }, options.timeoutMs, canceled)
      if (tried.ok) {
        try {
          const kept = await this.tools.values.keep(this.runId, tried.value)
          await tables.endStep(this.runId, key, attempt, { error: null, final: true })
          return { ...this.keptAt(), ...kept }
        } catch (err) {
          if (this.tools.closing.aborted || refusedCode(err) !== null) throw err
          tried = { ok: false, code: 'error', message: `Its result could not be kept: ${errorText(err)}`, nothingHappened: false }
        }
      }
      const worthIt = tried.code !== 'not_json' && (options.retryOn === 'any_error' || (options.retryOn === 'before_effect' && tried.nothingHappened))
      const isAway = worthIt && tried.isAway === true
      const final = !worthIt || (!isAway && failures + 1 >= options.attempts)
      await tables.endStep(this.runId, key, attempt, { error: tried.message, final, isAway })
      if (final) return this.failure(tried.code, tried.message, failures + 1)
      // A close does not wait for the pause: whoever goes on with the run makes the next attempt
      now.end()
      if (isAway && tried.hasNoRoom) {
        // it is at work again while it stands in the line, and has its room when it begins
        next = begin()
        await waitForRoom(next)
        // the run may be canceled since, or the program ends: the next round gives the place back then
        continue
      }
      awayInARow = isAway ? awayInARow + 1 : 0
      // many runs wait for the same: they do not all come back at the same moment
      const wait = isAway ? notNowPauseMs(awayInARow) * (0.5 + Math.random() / 2) : Math.min(options.backoffMs * 2 ** failures, LONGEST_BACKOFF_MS)
      // and its timer goes with it: a program that is told to stop would live on until the pause is over
      await asStep({ runId: this.runId, key }, () => pause(settings.clock, wait, AbortSignal.any([canceled, this.left.signal, this.tools.closing]))).catch((err: unknown) => {
        if (!this.handedOver && !this.tools.closing.aborted) throw err
      })
    }
  }

  /** One attempt, for as long as its time allows. A result that comes later is dropped and noted. */
  private async attempt(key: string, work: StepWork<Json>, { attempt, interruptions, now }: { attempt: number; interruptions: number; now: Attempt }, timeoutMs: number, canceled: AbortSignal): Promise<Tried> {
    const time = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let stop = () => {}
    const over = new Promise<'time' | 'canceled'>((resolve) => {
      stop = () => resolve('canceled')
      canceled.addEventListener('abort', stop, { once: true })
      timer = setTimeout(
        () => {
          time.abort(new Error(`The step took longer than ${timeoutMs} ms`))
          resolve('time')
        },
        Math.min(timeoutMs, LONGEST_TIMER_MS),
      )
    })
    now.number = attempt
    const working = Promise.resolve()
      .then(() => asStep({ runId: this.runId, key }, () => work(attempt, AbortSignal.any([canceled, time.signal]), interruptions), now))
      .then(
        (value): Tried => {
          const problem = notJson(value)
          return problem === null ? { ok: true, value } : { ok: false, code: 'not_json', message: `Its result cannot be kept: ${problem}`, nothingHappened: false }
        },
        // an error of the store proves nothing by itself: work that may have changed something throws `NotNow` when it knows
        (err: unknown): Tried => ({
          ok: false, code: 'error', message: errorText(err), nothingHappened: NothingHappened.is(err) || NotNow.is(err), isAway: NotNow.is(err) || isDown(err) || isKeyAway(err), hasNoRoom: err instanceof NoRoom,
        }),
      )
    const first = await Promise.race([working, over])
    clearTimeout(timer)
    canceled.removeEventListener('abort', stop)
    if (typeof first !== 'string') return first
    const since = performance.now()
    void working.then((late) => {
      this.tools.onLate({ runId: this.runId, step: key, attempt, lateByMs: Math.round(performance.now() - since), ended: late.ok ? 'with_a_result' : 'with_an_error' })
    })
    if (first === 'canceled') throw canceled.reason
    return { ok: false, code: 'timeout', message: `It took longer than ${timeoutMs} ms`, nothingHappened: false }
  }
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))
