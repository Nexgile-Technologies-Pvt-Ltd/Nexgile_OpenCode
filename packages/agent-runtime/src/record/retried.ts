/** "Try this step again" in the record of its run (RTM-2): who said so, and why, before the run goes on. */
import type { Clock } from '../contracts/index.ts'
import { type AreaTx, areaOfRun, getRun, holdRelease, holdRun, holdRunsBefore, isRunDeleted, lockStops, moveRun, type ReleaseRow, repeatsOfRuns, settledRuns, startStepsAgain, type Store } from '../store/index.ts'
import { NotRecorded, type StoredRunRecord } from './run-record.ts'

export interface StepRetry {
  runId: string
  step: string
  /** The id of the person. */
  by: string
  reason: string
  /** 1 for the first time that a person let a step of this run go again. */
  number: number
  /** The durable steps that are done anew with it. */
  again: readonly string[]
}

export interface RetryTools {
  store: Store
  record: StoredRunRecord
  clock: Pick<Clock, 'now'>
  /** In the same transaction, so before anybody sees the run as an open one again: what has to hold it, because its release was taken back. It comes last, because it writes into the record of the area. */
  beforeItGoesOn?(tx: AreaTx, release: ReleaseRow): Promise<void>
  /** In the same transaction, as soon as the run is an open one again: what waited for its end, or has told somebody of it. */
  whenItGoesOn?(tx: AreaTx, runId: string): Promise<void>
}

/** The durable step in which a step of the workflow writes that it failed. */
const FAILED = '@failed'

/**
 * Writes the event, and the run is no longer a failed one, nor are the step and those around it: they go on, also where their beginning
 * stays done. All or nothing; the same retry a second time changes nothing. A run whose data was deleted, or that somebody has repeated or settled, does not go on (`NotRecorded`).
 */
export async function recordRetry(tools: RetryTools, retry: StepRetry): Promise<void> {
  const { store, record, clock } = tools
  const { runId, step, by, reason, number, again } = retry
  const areaId = await store.asAdministrator((tx) => areaOfRun(tx, runId), 'record.retried')
  if (areaId === null) throw new NotRecorded(`There is no run ${JSON.stringify(runId)}`)
  await store.inArea(
    areaId,
    async (tx) => {
      const run = (await getRun(tx, runId))!
      const release = (await holdRelease(tx, run.releaseId))!
      const scope = { areaId, runId, caseId: run.caseId, releaseDigest: release.digest }
      // whoever stops a run has the lock of the stops first, and then the run
      const isHeld = run.state === 'failed' && release.state === 'revoked'
      if (isHeld) await lockStops(tx)
      // A deletion that is at work comes to its end before, and one that begins now finds an open run
      await holdRunsBefore(tx, runId)
      const held = await holdRun(tx, runId)
      if (await isRunDeleted(tx, runId)) throw new NotRecorded('The data of the run was deleted')
      // Whoever repeats a run holds it too, so of the two only one goes on with its work
      if (held?.state === 'failed' && (await repeatsOfRuns(tx, [runId])).size > 0) throw new NotRecorded('Somebody has repeated the run')
      if (held?.state === 'failed' && (await settledRuns(tx, [runId])).size > 0) throw new NotRecorded('Somebody has said that nothing is left to do here')
      const goesOn = await moveRun(tx, runId, { from: ['failed'], to: 'running', at: clock.now() })
      await record.appendIn(tx, { scope, eventKey: `step.retried:${number}`, actor: { kind: 'person', id: by }, event: { type: 'step.retried', v: 1, step, person: by, reason } })
      if (!goesOn) return
      await tools.whenItGoesOn?.(tx, runId)
      // What begins anew says so by itself, and what was done because of the failure may not be done again
      const keys = again.filter((key) => key.endsWith(FAILED)).map((key) => key.slice(0, -FAILED.length)).filter((key) => !again.includes(key))
      for (const one of await startStepsAgain(tx, { runId, keys, attempt: number + 1, at: clock.now() })) {
        await record.appendIn(tx, { scope, eventKey: `step.started:${one.key}:${number}`, actor: { kind: 'workflow', id: run.workflow }, event: { type: 'step.started', v: 1, step: one.key, kind: one.kind } })
      }
      if (isHeld) await tools.beforeItGoesOn?.(tx, release)
    },
    'record.retried',
  )
}
