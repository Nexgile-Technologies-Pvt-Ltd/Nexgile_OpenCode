import { AsyncLocalStorage } from 'node:async_hooks'
import {
  type Clock,
  type DurableContext,
  type DurableEngine,
  type Json,
  NothingHappened,
  notJson,
  NotNow,
  notNowPauseMs,
  RunCanceled,
  type RunState,
  StepFailed,
  type StepFailure,
  type StepOptions,
  type StepWork,
  UnknownProgram,
  UnknownRun,
} from '../contracts/index.ts'
import { ManualClock, turn } from './manual-clock.ts'

export type Program = (ctx: DurableContext, input: Json) => Promise<Json>

/** How a run ended. */
export interface RunEnd {
  state: 'done' | 'failed' | 'canceled'
  /** What the program returned, when it is done. */
  output: Json
  /** Why it failed or was canceled. */
  reason: string | null
}

/** What is kept of a step, a wait or a sleep. As text, because nothing else survives a restart. */
type Kept =
  | { kind: 'value'; value: Json; at: number }
  | { kind: 'failed'; code: StepFailure; reason: string; attempts: number; at: number }
  | { kind: 'signal'; value: Json; at: number }
  | { kind: 'deadline'; at: number }
  /** A second branch asked for a signal that one waited for already. */
  | { kind: 'refused'; at: number }

interface KeptRun {
  runId: string
  program: string
  input: string
  startedAt: number
  end: RunEnd | null
  /** By `step:<key>`, `wait:<name>:<number>`, `wait:<name>:<as>#<number>`, and `sleep:<time>`. */
  kept: Map<string, string>
  /** How often each step was begun without an end that anybody knows. */
  open: Map<string, number>
  /** `heard`: who had it, of those that wait for it together (`as`). */
  signals: Array<{ name: string; signalId: string; value: string; taken: boolean; heard: string[] }>
  over: Array<(end: RunEnd) => void>
}

/** What an engine has written down. It outlives the engine, as a database does. */
export class MemoryStore {
  readonly runs = new Map<string, KeptRun>()
}

/** Where the engine stops: before the work of the step, after the work and before its result is kept, or after that. */
export type StopPlace = 'before' | 'during' | 'after'

export interface MemoryEngineOptions {
  clock?: Clock
  /** What an engine before this one has kept. */
  store?: MemoryStore
}

/** The time of a branch: when it got where it is. */
interface Branch {
  at: number
}

/** One run at work in this engine. */
interface Pass {
  run: KeptRun
  steps: Map<string, Promise<Json>>
  working: number
  /** By the name of the signal, what wakes each wait for it. */
  waits: Map<string, Set<() => void>>
  sleeping: number
  numbers: Map<string, number>
  canceled: AbortController
}

/**
 * A durable engine without a database: it keeps the results in memory, in a `MemoryStore`. `engineTests` hold it to the same promises as the
 * real one.
 *
 * It can be stopped as a crash stops a program: `stop()` now, or `stopAt(n)` at the nth step from now. From then on nothing happens in it any
 * more: its promises stay open, and what is still at work is dropped. `restart()` gives a new engine that goes on with what was kept.
 */
export class MemoryEngine implements DurableEngine {
  readonly clock: Clock
  readonly store: MemoryStore
  private readonly programs = new Map<string, Program>()
  private readonly passes = new Map<string, Pass>()
  private readonly branch = new AsyncLocalStorage<Branch>()
  private stopPlan: { step: number; place: StopPlace } | null = null
  private dead = false
  private tellStopped!: () => void
  /** Resolves when the engine has stopped. */
  readonly stopped: Promise<void> = new Promise(resolve => (this.tellStopped = resolve))
  /** The steps whose work was begun in this engine, in their order: `<runId>/<key>`, once for each attempt. */
  readonly begun: string[] = []
  /** The steps whose result came too late: after the timeout, the cancel or the stop. */
  readonly dropped: string[] = []

  constructor({ clock = new ManualClock(), store = new MemoryStore() }: MemoryEngineOptions = {}) {
    this.clock = clock
    this.store = store
  }

  register(program: string, run: Program): void {
    if (this.programs.has(program)) throw new Error(`The program ${JSON.stringify(program)} is registered already`)
    this.programs.set(program, run)
    // What an engine before this one has left goes on
    for (const kept of this.store.runs.values()) if (kept.program === program && !kept.end) this.begin(kept)
  }

  async start({ runId, program, input }: { runId: string; program: string; input: Json }): Promise<'started' | 'exists'> {
    await this.alive()
    if (this.store.runs.has(runId)) return 'exists'
    if (!this.programs.has(program)) throw new UnknownProgram(program)
    const problem = notJson(input)
    if (problem) throw new TypeError(`The input of run ${JSON.stringify(runId)} is not JSON: ${problem}`)
    const run: KeptRun = { runId, program, input: JSON.stringify(input), startedAt: this.clock.now().getTime(), end: null, kept: new Map(), open: new Map(), signals: [], over: [] }
    this.store.runs.set(runId, run)
    this.begin(run)
    return 'started'
  }

  async signal({ runId, name, signalId, value }: { runId: string; name: string; signalId: string; value: Json }): Promise<'taken' | 'repeated' | 'run_over'> {
    await this.alive()
    const run = this.store.runs.get(runId)
    if (!run) throw new UnknownRun(runId)
    if (run.signals.some(one => one.signalId === signalId)) return 'repeated'
    if (run.end) return 'run_over'
    const problem = notJson(value)
    if (problem) throw new TypeError(`The signal ${JSON.stringify(signalId)} is not JSON: ${problem}`)
    run.signals.push({ name, signalId, value: JSON.stringify(value), taken: false, heard: [] })
    for (const wake of this.passes.get(runId)?.waits.get(name) ?? []) wake()
    return 'taken'
  }

  async cancel(runId: string, reason: string): Promise<void> {
    await this.alive()
    const run = this.store.runs.get(runId)
    if (!run || run.end) return
    this.end(run, { state: 'canceled', output: null, reason })
    this.passes.get(runId)?.canceled.abort(new RunCanceled(runId, reason))
  }

  async status(runId: string): Promise<RunState | null> {
    await this.alive()
    const run = this.store.runs.get(runId)
    if (!run) return null
    if (run.end) return run.end.state
    const pass = this.passes.get(runId)
    return pass && pass.working === 0 && pass.waits.size + pass.sleeping > 0 ? 'waiting' : 'running'
  }

  // What only a double has

  /** How a run ends, as soon as it does, in this engine or in one after it. */
  over(runId: string): Promise<RunEnd> {
    const run = this.store.runs.get(runId)
    if (!run) return Promise.reject(new UnknownRun(runId))
    return run.end ? Promise.resolve(run.end) : new Promise(resolve => run.over.push(resolve))
  }

  /** Resolves when no step is at work any more: every run is over or waits for a signal or for the clock. */
  async quiet(): Promise<void> {
    do await turn()
    while (!this.dead && [...this.passes.values()].some(({ working }) => working > 0))
  }

  /** Stops at the `step`th step that begins from now on, counted from 1 over all runs. A step is counted once, however often it is tried. */
  stopAt(step: number, place: StopPlace = 'after'): this {
    if (!Number.isInteger(step) || step < 1) throw new RangeError('stopAt counts from 1')
    this.stopPlan = { step, place }
    return this
  }

  /** Stops now, in the middle of whatever is at work. */
  stop(): void {
    if (this.dead) return
    this.dead = true
    this.tellStopped()
  }

  /** Stops, and gives a new engine that goes on with everything that was kept, with the same programs or with others. */
  restart(programs: Record<string, Program> = Object.fromEntries(this.programs)): MemoryEngine {
    this.stop()
    const next = new (this.constructor as typeof MemoryEngine)({ clock: this.clock, store: this.store })
    for (const [name, run] of Object.entries(programs)) next.register(name, run)
    return next
  }

  /** Reads what is kept under a name. A double that is broken on purpose changes it. */
  protected recall(run: { kept: Map<string, string> }, name: string): string | undefined {
    return run.kept.get(name)
  }

  /** After the stop nothing answers any more. */
  private alive(): Promise<void> {
    return this.dead ? new Promise(() => {}) : Promise.resolve()
  }

  private end(run: KeptRun, end: RunEnd): void {
    run.end = end
    for (const tell of run.over.splice(0)) tell(end)
  }

  private begin(run: KeptRun): void {
    const pass: Pass = { run, steps: new Map(), working: 0, waits: new Map(), sleeping: 0, numbers: new Map(), canceled: new AbortController() }
    this.passes.set(run.runId, pass)
    const finish = (end: RunEnd) => {
      if (this.dead) return
      this.passes.delete(run.runId)
      if (!run.end) this.end(run, end)
    }
    void this.branch
      .run({ at: run.startedAt }, async () => {
        await Promise.resolve()
        return this.programs.get(run.program)!(this.context(pass), JSON.parse(run.input) as Json)
      })
      .then(
        output => {
          const problem = notJson(output)
          finish(problem ? { state: 'failed', output: null, reason: `The result of the program is not JSON: ${problem}` } : { state: 'done', output: JSON.parse(JSON.stringify(output)) as Json, reason: null })
        },
        (error: unknown) => finish({ state: 'failed', output: null, reason: messageOf(error) }),
      )
  }

  private context(pass: Pass): DurableContext {
    const { run } = pass
    const here = (): Branch => this.branch.getStore() ?? { at: run.startedAt }
    const arrive = (branch: Branch, at: number) => (branch.at = Math.max(branch.at, at))
    /** Rejects when the run is canceled, and never answers when the engine has stopped. */
    const go = async () => {
      await this.alive()
      if (pass.canceled.signal.aborted) throw pass.canceled.signal.reason
    }
    const keep = (name: string, kept: Kept): Kept => {
      run.kept.set(name, JSON.stringify(kept))
      return kept
    }
    const recall = (name: string): Kept | null => {
      const text = this.recall(run, name)
      return text === undefined ? null : (JSON.parse(text) as Kept)
    }

    return {
      runId: run.runId,
      // Only the real engine lets a failed step go again
      retries: 0,
      isUndone: () => false,
      now: () => new Date(here().at),

      step: async <T extends Json>(key: string, work: StepWork<T>, options: StepOptions): Promise<T> => {
        checkOptions(key, options)
        await go()
        const branch = here()
        const name = `step:${key}`
        if (!recall(name)) {
          // Two branches that ask for the same step share its work
          let atWork = pass.steps.get(key)
          if (!atWork) {
            atWork = this.work(pass, key, work as StepWork<Json>, options, kept => keep(name, kept)).then(() => null)
            pass.steps.set(key, atWork)
          }
          await atWork
        }
        await go()
        // Always from what was kept: what comes back now is what comes back after a restart
        const kept = JSON.parse(run.kept.get(name)!) as Kept
        arrive(branch, kept.at)
        if (kept.kind === 'failed') throw new StepFailed(key, kept.code, kept.reason, kept.attempts)
        return (kept as { value: Json }).value as T
      },

      waitFor: async <T extends Json>(signalName: string, { until, as }: { until?: Date; as?: string }): Promise<{ kind: 'signal'; value: T } | { kind: 'deadline' }> => {
        await go()
        const branch = here()
        const counted = as === undefined ? `${signalName}:` : `${signalName}:${as}#`
        const number = (pass.numbers.get(counted) ?? 0) + 1
        pass.numbers.set(counted, number)
        const name = `wait:${counted}${number}`
        const take = (): Kept | null => {
          const signal = run.signals.find(one => one.name === signalName && (as === undefined ? !one.taken : !one.heard.includes(as)))
          if (!signal) return null
          signal.taken = true
          if (as !== undefined) signal.heard.push(as)
          return keep(name, { kind: 'signal', value: JSON.parse(signal.value) as Json, at: this.clock.now().getTime() })
        }
        let kept = recall(name) ?? (as === undefined && pass.waits.has(signalName) ? keep(name, { kind: 'refused', at: branch.at }) : take())
        if (!kept) {
          const controller = new AbortController()
          const waiting = pass.waits.get(signalName) ?? new Set()
          pass.waits.set(signalName, waiting)
          let wake!: () => void
          const woken = new Promise<void>(resolve => waiting.add((wake = resolve)))
          try {
            await this.until(pass, until ? [woken, this.clock.waitUntil(until, controller.signal)] : [woken])
            // A signal wins against a deadline that comes at the same moment. What is kept here decides, also after a restart
            kept = take() ?? keep(name, { kind: 'deadline', at: this.clock.now().getTime() })
          } finally {
            controller.abort(new Error('the wait is over'))
            waiting.delete(wake)
            if (waiting.size === 0) pass.waits.delete(signalName)
          }
        }
        arrive(branch, kept.at)
        if (kept.kind === 'refused') throw new Error(`Two branches wait for the signal ${JSON.stringify(signalName)} at the same time`)
        return kept.kind === 'signal' ? { kind: 'signal', value: kept.value as T } : { kind: 'deadline' }
      },

      sleepUntil: async (time: Date): Promise<void> => {
        await go()
        const branch = here()
        const name = `sleep:${time.getTime()}`
        let kept = recall(name)
        if (!kept) {
          const controller = new AbortController()
          pass.sleeping++
          try {
            await this.until(pass, [this.clock.waitUntil(time, controller.signal)])
          } finally {
            pass.sleeping--
            controller.abort(new Error('the sleep is over'))
          }
          kept = keep(name, { kind: 'deadline', at: this.clock.now().getTime() })
        }
        arrive(branch, kept.at)
      },

      standStill: async (): Promise<never> => {
        await go()
        this.passes.delete(run.runId)
        void this.clock.waitUntil(new Date(this.clock.now().getTime() + 1000)).then(() => {
          if (!this.dead && !run.end) this.begin(run)
        })
        return new Promise(() => {})
      },
      goesOn: go,

      all: async <T>(branches: ReadonlyArray<() => Promise<T>>, { atOnce }: { atOnce: number }): Promise<T[]> => {
        if (!Number.isInteger(atOnce) || atOnce < 1) throw new RangeError(`atOnce is a whole number from 1; got ${atOnce}`)
        await go()
        const parent = here()
        const from = parent.at
        const ends: Array<{ value: T; at: number } | { error: unknown; at: number }> = []
        let next = 0
        const worker = async () => {
          while (next < branches.length && !pass.canceled.signal.aborted) {
            const at = next++
            const branch: Branch = { at: from }
            try {
              const value = await this.branch.run(branch, async () => branches[at]!())
              ends[at] = { value, at: branch.at }
            } catch (error) {
              ends[at] = { error, at: branch.at }
            }
          }
        }
        await Promise.all(Array.from({ length: Math.min(atOnce, branches.length) }, worker))
        await go()
        for (const end of ends) arrive(parent, end.at)
        const failed = ends.find(end => 'error' in end)
        if (failed && 'error' in failed) throw failed.error
        return ends.map(end => (end as { value: T }).value)
      },
    }
  }

  /** Resolves with the first of these, rejects when the run is canceled, and stays open when the engine has stopped. */
  private async until(pass: Pass, first: Array<Promise<unknown>>): Promise<void> {
    const { signal } = pass.canceled
    signal.throwIfAborted()
    let end!: () => void
    const canceled = new Promise<never>((_, reject) => signal.addEventListener('abort', (end = () => reject(signal.reason)), { once: true }))
    try {
      await Promise.race([...first, canceled])
    } finally {
      signal.removeEventListener('abort', end)
      for (const one of first) one.catch(() => {})
    }
    await this.alive()
  }

  /** Tries a step until it has a result that can be kept. */
  private async work(pass: Pass, key: string, work: StepWork<Json>, options: StepOptions, keep: (kept: Kept) => void): Promise<void> {
    const plan = this.stopPlan
    const isLast = plan !== null && --plan.step === 0
    const stopHere = async (place: StopPlace) => {
      if (isLast && plan.place === place) this.stop()
      await this.alive()
    }
    pass.working++
    try {
      await stopHere('before')
      let [failures, awayInARow] = [0, 0]
      const interrupted = pass.run.open.get(key) ?? 0
      for (let attempt = 1; ; attempt++) {
        pass.canceled.signal.throwIfAborted()
        pass.run.open.set(key, interrupted + 1)
        const result = await this.attempt(pass, key, attempt, interrupted, work, options.timeoutMs)
        await stopHere('during')
        pass.run.open.set(key, interrupted)
        const at = this.clock.now().getTime()
        if (result.kind === 'value') keep({ kind: 'value', value: result.value, at })
        else if (result.again === 'not_now' && options.retryOn !== 'never') {
          await this.pause(pass, new Date(at + notNowPauseMs(++awayInARow)))
          continue
        } else if (result.again === 'never' || ++failures >= options.attempts || !worthAnother(options.retryOn, result.again)) keep({ kind: 'failed', code: result.code, reason: result.reason, attempts: Math.max(1, failures), at })
        else {
          awayInARow = 0
          await this.pause(pass, new Date(at + options.backoffMs * 2 ** (failures - 1)))
          continue
        }
        await stopHere('after')
        return
      }
    } finally {
      pass.working--
    }
  }

  /** The wait between two attempts. The run does not work meanwhile. */
  private async pause(pass: Pass, until: Date): Promise<void> {
    const controller = new AbortController()
    pass.working--
    pass.sleeping++
    try {
      await this.until(pass, [this.clock.waitUntil(until, controller.signal)])
    } finally {
      pass.working++
      pass.sleeping--
      controller.abort(new Error('the wait is over'))
    }
  }

  private async attempt(
    pass: Pass,
    key: string,
    attempt: number,
    interrupted: number,
    work: StepWork<Json>,
    timeoutMs: number,
  ): Promise<{ kind: 'value'; value: Json } | { kind: 'failed'; code: StepFailure; reason: string; again: 'never' | 'not_now' | 'nothing_happened' | 'may_have_happened' }> {
    const name = `${pass.run.runId}/${key}`
    this.begun.push(name)
    const controller = new AbortController()
    const timer = new AbortController()
    let late = false
    const working = (async () => work(attempt, controller.signal, interrupted))()
    working.then(
      () => (late || this.dead) && this.dropped.push(name),
      () => {},
    )
    const timeout = this.clock.waitUntil(new Date(this.clock.now().getTime() + timeoutMs), timer.signal).then(
      () => 'timeout' as const,
      () => new Promise<never>(() => {}),
    )
    try {
      let first: 'timeout' | { value: Json } | { error: unknown } | undefined
      await this.until(pass, [Promise.race([working.then(value => ({ value }), (error: unknown) => ({ error })), timeout]).then(one => (first = one))])
      if (first === 'timeout') {
        late = true
        const reason = `no answer after ${timeoutMs} ms`
        controller.abort(new DOMException(reason, 'TimeoutError'))
        return { kind: 'failed', code: 'timeout', reason, again: 'may_have_happened' }
      }
      if (first && 'value' in first) {
        const problem = notJson(first.value)
        if (problem) return { kind: 'failed', code: 'not_json', reason: `its result is not JSON: ${problem}`, again: 'never' }
        return { kind: 'value', value: first.value }
      }
      const { error } = first as { error: unknown }
      return { kind: 'failed', code: 'error', reason: messageOf(error), again: NotNow.is(error) ? 'not_now' : NothingHappened.is(error) ? 'nothing_happened' : 'may_have_happened' }
    } catch (canceled) {
      late = true
      controller.abort(canceled)
      throw canceled
    } finally {
      timer.abort()
    }
  }
}

const worthAnother = (retryOn: StepOptions['retryOn'], again: 'not_now' | 'nothing_happened' | 'may_have_happened'): boolean => retryOn === 'any_error' || (retryOn === 'before_effect' && again === 'nothing_happened')

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

function checkOptions(key: string, { timeoutMs, attempts, backoffMs }: StepOptions): void {
  if (!Number.isInteger(attempts) || attempts < 1) throw new RangeError(`Step ${JSON.stringify(key)}: attempts is a whole number from 1; got ${attempts}`)
  if (!(timeoutMs > 0)) throw new RangeError(`Step ${JSON.stringify(key)}: timeoutMs is more than 0; got ${timeoutMs}`)
  if (!(backoffMs >= 0)) throw new RangeError(`Step ${JSON.stringify(key)}: backoffMs is 0 or more; got ${backoffMs}`)
}
