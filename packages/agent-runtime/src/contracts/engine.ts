import type { Json } from './json.ts'

/**
 * The durable engine: it runs a program so that it goes on after a restart of the process, and does no finished step twice.
 *
 * How it survives: the engine keeps the result of each step, wait and sleep. After a restart it runs the program from its beginning, and
 * gives the kept results back instead of doing the work again. So a program has to ask for the same things in the same order each time: it
 * takes the time from `now()`, and everything from outside (a random number, a file, a row) from a step. The interpreter of the workflows
 * (RTM-3) is the only program of the Runtime.
 *
 * `engineTests` of `../testing` holds an engine to every sentence of this file.
 */

/** What a program may do that has to survive a restart. */
export interface DurableContext {
  readonly runId: string

  /**
   * How often a person let a failed step of this run have its attempts once more; 0 for nearly every run. The program goes on from that step
   * and may tell the end of the run a second time: take this number into the name of what must be written each time, such as the `eventKey` of
   * `run.finished`. It is the same after a restart.
   */
  readonly retries: number

  /**
   * True: this step was done, and it does not count any more, because a person let one go again that had failed before it. The program did it
   * because of that failure. When it comes to do it once more, others know the first time already, such as a person who was asked: take
   * another `key` then, and with it other names for what the step asks of them.
   *
   * - Repeat: only reads.
   * - Restart: the same answer, also once the step with the other `key` is done.
   * - Cancel: still answers.
   */
  isUndone(key: string): boolean

  /**
   * The time at which this branch of the program got here: the start of the run, or the end of the last step, wait or sleep that it
   * waited for. It stands still while the program only computes.
   *
   * - Repeat: the same time, until the branch has waited for something again.
   * - Restart: the same time as before at the same place of the program.
   * - Cancel: still answers.
   */
  now(): Date

  /**
   * Does `work` and keeps its result. The only place in a program for anything that touches the world outside.
   *
   * `key` names the step within the run. `attempt` counts from 1; do not make a key for another system from it, because a restart begins to
   * count anew. `signal` is aborted at the timeout and when the run is canceled: work that does not look at it goes on, and its late
   * result is dropped. `interrupted` says how often a program stopped in the middle of this step before, so that nobody knows how far it came:
   * work that costs something each time it is begun has to count these.
   *
   * - Repeat: a second call with the same `key` in a run gives the first result (or the first error) and does no work.
   * - Restart: a finished step gives its kept result. One that was at work when the process stopped is **done again, whatever `retryOn`
   *   says**, because nobody knows how far it came. Its work has to be safe to begin twice; an action is, because the ledger knows it.
   * - Cancel: aborts `signal`, and rejects with `RunCanceled` without waiting for the work. No attempt begins after it.
   *
   * Rejects with `StepFailed` when the last attempt failed, and also when the result is not JSON (`notJson`): the message names the step.
   * The same error comes back after a restart.
   */
  step<T extends Json>(key: string, work: StepWork<T>, options: StepOptions): Promise<T>

  /**
   * Waits for a signal with this name, or until the time `until`. No process has to be there while it waits. A signal that came earlier
   * and that no wait has taken yet is taken at once, the oldest first. A deadline in the past is a deadline that is over: a signal that is
   * there still wins against it.
   *
   * With `as`, the signal is for everybody in the run who waits for this name, at the same time or later, also when another one had it already.
   * That is for a name that tells of one thing, such as how an approval ended. `as` says who waits, such as the key of a step. Wait for such a
   * name in no other way.
   *
   * - Repeat: each call takes one signal, never the same twice; with `as`, nobody gets the same twice. Without `as`, two branches must not wait
   *   for the same name at the same time: the second call rejects.
   * - Restart: a wait that ended ends the same way again. When a signal and the deadline come at the same moment, one of the two wins, and
   *   it stays the one.
   * - Cancel: rejects with `RunCanceled`.
   */
  waitFor<T extends Json>(name: string, options: { until?: Date; as?: string }): Promise<{ kind: 'signal'; value: T } | { kind: 'deadline' }>

  /**
   * Goes on at `time`, at once when it is over.
   *
   * - Repeat: each call is a sleep of its own.
   * - Restart: it does not begin anew: `time` stays, and a sleep whose time came while no process was there ends at once.
   * - Cancel: rejects with `RunCanceled`.
   */
  sleepUntil(time: Date): Promise<void>

  /**
   * Runs the branches, at most `atOnce` at a time, and gives their results in the order of the branches. None: an empty list at once.
   *
   * When a branch rejects, the others still go to their end, also those that have not begun. Then the call rejects with the error of the
   * first failed branch, by its place in the list and not by the time. A branch that shall not fail the others catches its error itself.
   *
   * - Repeat: each call runs its branches. Steps with the same keys are not done again.
   * - Restart: branches that ended give the same results. The order is the same, and with it the error.
   * - Cancel: every branch that waits rejects with `RunCanceled`, no branch begins any more, and so does the call.
   */
  all<T>(branches: ReadonlyArray<() => Promise<T>>, options: { atOnce: number }): Promise<T[]>

  /**
   * This program cannot go on with the run now, and the run did nothing wrong. It keeps all that it did and all that it waits for, and no
   * program holds it. After a second, and then later and later, whoever looks first begins the program once more, which may be another
   * version of it. `needs` says to the operator what has to come back, and `says` what is wrong, without a value of the run. Call it before
   * the first step that is not done yet, and never beside a branch that works.
   *
   * It never answers. Once the program can go on, it says so with `goesOn`.
   *
   * - Repeat: there is none.
   * - Restart: a program that starts looks at all such runs at once.
   * - Cancel: a run that stands still can be canceled.
   */
  standStill(needs: StandsFor, says: string): Promise<never>

  /**
   * The run does not stand still any more.
   *
   * - Repeat: nothing happens, and neither does it when the run did not stand still.
   * - Restart: whoever begins the program says it again, because the run stands still until then.
   * - Cancel: the run ends as canceled, whether this was said or not.
   */
  goesOn(): Promise<void>
}

/** What a run that stands still needs: a `version` of the program that can read what the run uses, or the files of its `release`. */
export type StandsFor = 'version' | 'release'

/** What a step does. The three are explained at `DurableContext.step`. */
export type StepWork<T extends Json> = (attempt: number, signal: AbortSignal, interrupted: number) => Promise<T>

/** How a step is tried. */
export interface StepOptions {
  /** After this time, `signal` is aborted and the attempt has failed with the code `timeout`. */
  timeoutMs: number
  /** How often it is tried at most, the first time counted: 1 and more. An attempt that ended with `NotNow` does not count. */
  attempts: number
  /** The wait before the second attempt; it doubles before each one after it. */
  backoffMs: number
  /**
   * Which errors are worth another attempt. `never`: none. `before_effect`: only `NothingHappened`, which the work throws when it can prove
   * that nothing was changed outside. `any_error`: every error and a timeout, for work that only reads. A result that is not JSON is never
   * tried again. `NotNow` is tried again whenever it is not `never`.
   */
  retryOn: 'never' | 'before_effect' | 'any_error'
}

export interface DurableEngine {
  /**
   * Names a program. Every program is registered before the engine begins to work.
   *
   * - Repeat: the same name twice throws.
   * - Restart: nothing of it is kept. The new process registers its programs again, and open runs go on with them.
   * - Cancel: does not concern it.
   */
  register(program: string, run: (ctx: DurableContext, input: Json) => Promise<Json>): void

  /**
   * Begins a run, and answers as soon as it is kept, not when it is done.
   *
   * - Repeat: a `runId` that is there gives `'exists'`, also when that run is over. Its first input stays, and nothing begins.
   * - Restart: a run whose start was answered goes on by itself.
   * - Cancel: a canceled run stays canceled, and its `runId` cannot be used again.
   *
   * `forWhom`: with whom it shares its turns, where there is not enough for all (`workFor`). Thousands of runs with one name do not hold up one with
   * another. Left out: it shares them with the work that starts it.
   *
   * Rejects with `UnknownProgram` when no program has this name, and when the input is not JSON.
   */
  start(input: { runId: string; program: string; input: Json; forWhom?: string }): Promise<'started' | 'exists'>

  /**
   * Tells a run something, for `waitFor`. It may come before the run waits for it: then it is kept.
   *
   * - Repeat: the same `signalId` for the same run is `'repeated'` and changes nothing, also with another value.
   * - Restart: a signal that was answered with `'taken'` is not lost.
   * - Cancel: a run that is over, done, failed or canceled, answers `'run_over'`.
   *
   * Rejects with `UnknownRun` when there never was such a run.
   */
  signal(input: { runId: string; name: string; signalId: string; value: Json }): Promise<'taken' | 'repeated' | 'run_over'>

  /**
   * Ends a run. A waiting one ends at once. A step that is at work gets its `signal` aborted, and the run does not wait for it. The program
   * sees `RunCanceled`. It cannot do any step after it.
   *
   * - Repeat: the second call changes nothing, and the first reason stays.
   * - Restart: a cancel that was answered holds, also when the process stopped before the program saw it.
   * - Cancel: a run that is over, or that never was, stays as it is, without an error.
   */
  cancel(runId: string, reason: string): Promise<void>

  /**
   * How a run stands. `waiting`: it waits for a signal or a time and holds no work. `null`: there is no such run.
   *
   * - Repeat: only reads.
   * - Restart: the same answer, except that work goes on.
   * - Cancel: `canceled` as soon as `cancel` was answered.
   */
  status(runId: string): Promise<RunState | null>
}

export const RUN_STATES = ['running', 'waiting', 'done', 'failed', 'canceled'] as const
export type RunState = (typeof RUN_STATES)[number]

/** The errors are told apart by `name`, because a copy of this module (a worker, a bundle) has classes of its own. */
const named = (error: unknown, name: string): boolean => error instanceof Error && error.name === name

/** The work of a step throws it when it can prove that nothing was changed outside: the connection was refused, the check before it failed. */
export class NothingHappened extends Error {
  override readonly name = 'NothingHappened'
  static is(error: unknown): error is NothingHappened {
    return named(error, 'NothingHappened')
  }
}

/**
 * The work of a step throws it when something that it needs is away for now, such as the object store or a key service, and it can prove that
 * nothing was changed outside. That is no failed attempt: the engine tries again, with longer and longer pauses, until it is back or the run is
 * canceled. Whoever throws it has to know that it will pass: for an error that stays, the run would wait for ever.
 */
export class NotNow extends Error {
  override readonly name = 'NotNow'
  static is(error: unknown): error is NotNow {
    return named(error, 'NotNow')
  }
}

/** The pause after so many attempts in a row that ended with `NotNow`. */
export const notNowPauseMs = (times: number): number => Math.min(500 * 2 ** (times - 1), 30_000)

export type StepFailure = 'error' | 'timeout' | 'not_json'

/** A step has failed for good. It is the same after a restart, so it holds only what can be kept. */
export class StepFailed extends Error {
  override readonly name = 'StepFailed'
  constructor(
    readonly step: string,
    readonly code: StepFailure,
    readonly reason: string,
    readonly attempts: number,
  ) {
    super(`Step ${JSON.stringify(step)} failed: ${reason}`)
  }
  static is(error: unknown): error is StepFailed {
    return named(error, 'StepFailed')
  }
}

/** The run was canceled. A program may catch it to write down that it ends; it cannot go on. */
export class RunCanceled extends Error {
  override readonly name = 'RunCanceled'
  constructor(
    readonly runId: string,
    readonly reason: string,
  ) {
    super(`Run ${JSON.stringify(runId)} was canceled: ${reason}`)
  }
  static is(error: unknown): error is RunCanceled {
    return named(error, 'RunCanceled')
  }
}

export class UnknownProgram extends Error {
  override readonly name = 'UnknownProgram'
  constructor(readonly program: string) {
    super(`No program is registered as ${JSON.stringify(program)}`)
  }
}

export class UnknownRun extends Error {
  override readonly name = 'UnknownRun'
  constructor(readonly runId: string) {
    super(`There is no run ${JSON.stringify(runId)}`)
  }
}
