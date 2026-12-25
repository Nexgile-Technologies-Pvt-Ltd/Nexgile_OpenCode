/** "Try this step again" in the record of its run (RTM-2): who said so, and why, before the run goes on. */
import type { Clock } from '../contracts/index.ts'
import { areaOfRun, getRelease, getRun, moveRun, type Store } from '../store/index.ts'
import { NotRecorded, type StoredRunRecord } from './run-record.ts'

export interface StepRetry {
  runId: string
  step: string
  /** The id of the person. */
  by: string
  reason: string
  /** 1 for the first time that a person let a step of this run go again. */
  number: number
}

/** Writes the event, and the run is no longer a failed one. Both or nothing; the same retry a second time changes nothing. */
export async function recordRetry(tools: { store: Store; record: StoredRunRecord; clock: Pick<Clock, 'now'> }, retry: StepRetry): Promise<void> {
  const { store, record, clock } = tools
  const { runId, step, by, reason, number } = retry
  const areaId = await store.asAdministrator((tx) => areaOfRun(tx, runId), 'record.retried')
  if (areaId === null) throw new NotRecorded(`There is no run ${JSON.stringify(runId)}`)
  await store.inArea(
    areaId,
    async (tx) => {
      const run = (await getRun(tx, runId))!
      const { digest } = (await getRelease(tx, run.releaseId))!
      await moveRun(tx, runId, { from: ['failed'], to: 'running', at: clock.now() })
      await record.appendIn(tx, {
        scope: { areaId, runId, caseId: run.caseId, releaseDigest: digest },
        eventKey: `step.retried:${number}`,
        actor: { kind: 'person', id: by },
        event: { type: 'step.retried', v: 1, step, person: by, reason },
      })
    },
    'record.retried',
  )
}
