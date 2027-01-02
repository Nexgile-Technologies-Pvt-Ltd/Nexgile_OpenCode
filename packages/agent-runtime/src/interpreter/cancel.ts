/** Ends runs from outside: a person cancels one, or a program ended without telling how. */
import { type DurableEngine, GOES_ON_AS_NEW, type RunState } from '../contracts/index.ts'
import type { InterpreterServices } from './services.ts'
import { tellParent } from './workflow-run.ts'

type CancelServices = Pick<InterpreterServices, 'journal' | 'approvals' | 'runs'> & { computers?: Pick<NonNullable<InterpreterServices['computers']>, 'endAll'>; workbenches?: Pick<NonNullable<InterpreterServices['workbenches']>, 'endAll'> } & { engine: Pick<DurableEngine, 'signal' | 'cancel' | 'status'> & KnowsPrograms }

export interface KnowsPrograms {
  /** The program that was at the last step of a run, when it is still there. */
  programAt?(runId: string): Promise<string | null>
}

export interface CancelRequest {
  areaId: string
  runId: string
  /** The run whose step started it, or null. */
  parentRunId: string | null
  /** For the people who read the run. */
  reason: string
  /** A new run goes on with its work, so nobody who waits for the work hears that it was canceled. */
  goesOn?: true
}

/**
 * Cancels a run with everything that belongs to it: the engine begins no step any more, what waits for people disappears from their inbox,
 * the runs that it started are canceled too, and the record holds the end, with what the calls of models have used that it broke off. An action
 * that is at the business system comes to its end there, and the ledger knows it.
 *
 * It can be called again at any time, also after a stop in the middle: each part looks whether it was done. A run that had ended stays as it
 * is. True: the run is canceled now, and it was open before.
 */
export async function cancelRun(services: CancelServices, { areaId, runId, parentRunId, reason, goesOn }: CancelRequest): Promise<boolean> {
  const { engine, journal, approvals, runs, computers, workbenches } = services
  await engine.cancel(runId, reason)
  const state: RunState | null = await engine.status(runId)
  // It came to its end by itself, and has written that before the engine knew it. Only a run that could not is still open for the people
  if ((state === 'done' || state === 'failed') && (await runs.resultOf(areaId, runId)) !== null) return false
  await approvals.withdraw(areaId, runId, reason)
  await runs.cancelAll(areaId, runId, reason)
  await computers?.endAll(areaId, runId)
  await workbenches?.endAll(areaId, runId)
  const isNew = await journal.runIsCanceled(areaId, runId, { code: goesOn ? GOES_ON_AS_NEW : 'canceled', message: reason }, engine.programAt && (() => engine.programAt!(runId)))
  // One that was being started a moment ago. From here on, the row of this run lets none begin
  await runs.cancelAll(areaId, runId, reason)
  if (parentRunId !== null) await tellParent(services, parentRunId, runId, 0)
  return isNew
}
