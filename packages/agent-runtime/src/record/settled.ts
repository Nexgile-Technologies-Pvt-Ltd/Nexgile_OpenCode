/** "Nothing is left to do here" in the record of a run that ended in the middle (#2215): who said so, and why. Then it is in no list any more of what somebody has to look at, and no step of it is tried again. */
import { type AreaTx, getRelease, getRun, isWorkTakenOn, holdRun, holdRunsBefore, isRunDeleted, SETTLED, settledRuns, type Store } from '../store/index.ts'
import type { StoredRunRecord } from './run-record.ts'

/** Why nobody can say it of a run. `goes_on`: another run does its work, or it is tried again by itself. `settled`: somebody has said it already. */
export const NOT_SETTLED = ['no_such_run', 'open', 'done', 'goes_on', 'settled', 'data_deleted'] as const
export type NotSettled = (typeof NOT_SETTLED)[number]

export interface SettleTools {
  store: Store
  record: Pick<StoredRunRecord, 'appendIn'>
}

interface Settling {
  areaId: string
  runId: string
  by: string
  reason: string
}

/** Null: it is written down. */
export const settleRun = ({ store, record }: SettleTools, about: Settling): Promise<NotSettled | null> => store.inArea(about.areaId, (tx) => settleRunIn(tx, record, about), 'record.settled')

/** The same in the transaction of something else. */
export async function settleRunIn(tx: AreaTx, record: SettleTools['record'], { areaId, runId, by, reason }: Settling): Promise<NotSettled | null> {
  const run = await getRun(tx, runId)
  if (!run) return 'no_such_run'
  await holdRunsBefore(tx, runId)
  // whoever repeats it, or lets its step try again, holds it too: only one of the two comes true
  const held = (await holdRun(tx, runId))!
  if (held.state === 'done') return 'done'
  if (!['failed', 'canceled', 'overdue'].includes(held.state)) return 'open'
  if (await isRunDeleted(tx, runId)) return 'data_deleted'
  if ((await settledRuns(tx, [runId])).size > 0) return 'settled'
  if (await isWorkTakenOn(tx, runId)) return 'goes_on'
  const release = (await getRelease(tx, run.releaseId))!
  await record.appendIn(tx, { scope: { areaId, runId, caseId: run.caseId, releaseDigest: release.digest }, eventKey: SETTLED, actor: { kind: 'person', id: by }, event: { type: 'run.settled', v: 1, person: by, reason } })
  return null
}
