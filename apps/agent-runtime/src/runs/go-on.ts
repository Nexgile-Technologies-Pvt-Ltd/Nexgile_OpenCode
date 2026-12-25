/** From where a run that failed can go on, when an operator lets its step run again (`runs.retry_step`), and what has to be done before that. */
import { innerRunId } from '@nexgile/agent-runtime/runs'
import { getRun, isRunDeleted, type RunRow } from '@nexgile/agent-runtime/store'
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

export const isOverdue = ({ deadlineAt }: Pick<RunRow, 'deadlineAt'>, now: Date): boolean => deadlineAt !== null && deadlineAt <= now

export async function runInside({ store }: Pick<Runtime, 'store'>, area: string, runId: string, step: string): Promise<GoesOnFrom['after']> {
  const inside = await store.inArea(area, (tx) => getRun(tx, innerRunId(runId, step)), 'runs.inside')
  return inside === null || inside.state === 'done' ? null : { id: inside.id, workflow: inside.workflow, state: inside.state }
}

export interface GoingOn {
  /** Null: the run did not fail, it did not fail at a step, its time is over, its data was deleted, or the engine has forgotten it. */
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
    if (ended?.status !== 'failed' || ended.step === null || isOverdue(run, clock.now()) || (await store.inArea(area, (tx) => isRunDeleted(tx, run.id), 'runs.deleted'))) return cannot
    const step = stepOf(ended.step)
    return { goesOnFrom: { step, after: await runInside({ store }, area, run.id, step) }, isSettled: true }
  } catch (err) {
    // the page of a run does not depend on the engine
    log.warn('run_shown_without_engine', { run: run.id, ...errorWords(err) })
    return cannot
  }
}
