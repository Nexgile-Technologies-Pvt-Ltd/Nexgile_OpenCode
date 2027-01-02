/** From where a run that failed can go on, when an operator lets its step run again (`runs.retry_step`), what has to be done before that, and the doing. */
import { innerRunId } from '@nexgile/agent-runtime/runs'
import { type AreaTx, getRun, isRunDeleted, repeatsOfRuns, type RunRow, settledRuns, stepsThatFailed } from '@nexgile/agent-runtime/store'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'

export interface GoesOnFrom {
  /** The name of the step in the record of the run. */
  step: string
  /** The run that this step has started, as long as it is not done. The step only reads how that one ended, so before that it fails again. */
  after: Pick<RunRow, 'id' | 'workflow' | 'state'> | null
}

/** A step is several ones for the engine, such as `book` and `book@approval-1`. The record and the pages know the first name only. Some names begin with the sign: `@output`. */
export const stepOf = (engineStep: string): string => (engineStep.startsWith('@') ? engineStep : engineStep.split('@')[0]!)

/** The key of its step in the run: `book` of `book/attempt-2`, in which an agent has begun once more. */
const keyOf = (engineStep: string): string => stepOf(engineStep).replace(/(?<=.)\/attempt-\d+$/, '')

export const isOverdue = ({ deadlineAt }: Pick<RunRow, 'deadlineAt'>, now: Date): boolean => deadlineAt !== null && deadlineAt <= now

export async function runInside({ store }: Pick<Runtime, 'store'>, area: string, runId: string, step: string): Promise<GoesOnFrom['after']> {
  return notDone(await store.inArea(area, (tx) => getRun(tx, innerRunId(runId, step)), 'runs.inside'))
}

const notDone = (inside: GoesOnFrom['after']): GoesOnFrom['after'] => (inside === null || inside.state === 'done' ? null : { id: inside.id, workflow: inside.workflow, state: inside.state })

export interface GoingOn {
  /** Null: the run did not fail, it did not fail at a step, its time is over, its data was deleted, somebody has repeated it or said that nothing is left to do here, or the engine has forgotten it. */
  goesOnFrom: GoesOnFrom | null
  /** False for a moment after a run has failed, and after somebody has let its step run again: the run and the engine do not say the same yet. */
  isSettled: boolean
}

export async function goingOn({ store, engine, clock, log }: Pick<Runtime, 'store' | 'engine' | 'clock' | 'log'>, area: string, run: Pick<RunRow, 'id' | 'state' | 'deadlineAt'>): Promise<GoingOn> {
  const cannot: GoingOn = { goesOnFrom: null, isSettled: true }
  if (run.state !== 'failed') return cannot
  try {
    const status = await engine.status(run.id)
    if (status === 'running' || status === 'waiting') return { goesOnFrom: null, isSettled: false }
    const ended = status === 'failed' ? await engine.result(run.id) : null
    if (ended?.status !== 'failed' || ended.step === null || isOverdue(run, clock.now()) || (await store.inArea(area, async (tx) => (await isRunDeleted(tx, run.id)) || (await repeatsOfRuns(tx, [run.id])).size > 0 || (await settledRuns(tx, [run.id])).size > 0, 'runs.deleted'))) return cannot
    const step = stepOf(ended.step)
    return { goesOnFrom: { step, after: await runInside({ store }, area, run.id, step) }, isSettled: true }
  } catch (err) {
    // the page of a run does not depend on the engine
    log.warn('run_shown_without_engine', { run: run.id, ...errorWords(err) })
    return cannot
  }
}

export interface FailedAt {
  /** The id of the step in the workflow, or `@output`. */
  step: string
  /** Of the error of this step. The run itself may only say that something in a loop has failed. */
  code: string
  /** Somebody has said no. Whoever lets the step run again asks them once more, so that is decided for each run alone. */
  isRefused: boolean
  /** Nobody knows yet whether its action has happened. Until then its step fails again. */
  isUnknown: boolean
  after: GoesOnFrom['after']
}

/** What each of these runs failed at, and why it cannot go on together with others, in their order. `engineStep`: as the engine says it. `code`: of the run. */
export async function failedAt(tx: AreaTx, runs: ReadonlyArray<{ id: string; engineStep: string; code: string }>): Promise<FailedAt[]> {
  const steps = await stepsThatFailed(tx, runs.map(({ id, engineStep }) => ({ runId: id, key: keyOf(engineStep), inside: innerRunId(id, stepOf(engineStep)) })))
  const byRun = new Map(steps.map((step) => [step.runId, step]))
  return runs.map((run) => {
    const { step, hasUnknownResult, inside, ...at } = byRun.get(run.id)!
    const code = at.code ?? run.code
    return { step: step ?? keyOf(run.engineStep), code, isRefused: code === 'approval_refused' || code === 'plan_refused', isUnknown: code === 'action_unknown' && hasUnknownResult, after: notDone(inside) }
  })
}

export type Going =
  | { kind: 'goes_on' }
  /** `not_failed`: it is open again, over, or it failed at another step. `one_by_one`, `result_unknown`: only when it goes together with others (`FailedAt`). */
  | { kind: 'no_such_run' | 'not_failed' | 'data_deleted' | 'overdue' | 'one_by_one' | 'result_unknown' }
  | { kind: 'run_inside'; inside: NonNullable<GoesOnFrom['after']> }
  /** A person has said that nothing is left to do here, or of a run above it. */
  | { kind: 'settled' }
  /** Somebody has repeated it, or a run above it: this run does its work now. Two of them would count what they keep twice. */
  | { kind: 'repeated'; as: string }

/** Lets a run that failed go on. `step`: only when it failed there. Without it, it goes on together with others, and not when it is held back. */
export async function letGoOn(runtime: Runtime, area: string, { runId, step, by, reason }: { runId: string; step?: string; by: string; reason: string }): Promise<Going> {
  const { store, engine, clock, log } = runtime
  const run = await store.inArea(area, (tx) => getRun(tx, runId), 'runs.retry_step')
  if (!run) return { kind: 'no_such_run' }
  // The engine may have forgotten a run of long ago
  const ended = await engine.result(runId)
  if (ended?.status !== 'failed' || ended.step === null || (step !== undefined && ![ended.step, stepOf(ended.step)].includes(step))) return { kind: 'not_failed' }
  if (await store.inArea(area, (tx) => isRunDeleted(tx, runId), 'runs.deleted')) return { kind: 'data_deleted' }
  const repeat = (await store.inArea(area, (tx) => repeatsOfRuns(tx, [runId]), 'runs.repeated')).get(runId)
  if (repeat !== undefined) return { kind: 'repeated', as: repeat }
  if ((await store.inArea(area, (tx) => settledRuns(tx, [runId]), 'runs.settled')).size > 0) return { kind: 'settled' }
  if (isOverdue(run, clock.now())) return { kind: 'overdue' }
  if (step === undefined) {
    const failed = { id: runId, engineStep: ended.step, code: run.error?.code ?? '' }
    const [{ isRefused, isUnknown }] = (await store.inArea(area, (tx) => failedAt(tx, [failed]), 'runs.failed_at')) as [FailedAt]
    if (isRefused || isUnknown) return { kind: isRefused ? 'one_by_one' : 'result_unknown' }
  }
  const inside = await runInside(runtime, area, runId, stepOf(ended.step))
  if (inside) return { kind: 'run_inside', inside }
  if ((await engine.retryStep({ runId, step: ended.step, by, reason })) === 'not_failed') return { kind: 'not_failed' }
  log.info('step_runs_again', { run: runId, step: stepOf(ended.step), by })
  return { kind: 'goes_on' }
}
