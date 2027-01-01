/** AUT-2: the alarms of a call that are new, or back after they were over, told to the tasks that wait for alarms of the project (alarms.ts), in the transaction that counts them (`feedback/alarms/count.ts`). Ids and marks only. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { isHeard } from './store.ts'

export const ALARMS_JOB = 'cowork.task_alarms'
/** Alarms that one job tells. */
export const ALARMS_PER_JOB = 200

/** `mark`: which one of those that stand together in "Many alarms at once"; null for an alarm with an item of its own. */
export interface ToldAlarm {
  itemId: string
  mark: string | null
  isBack: boolean
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('alarms are told in the transaction that counts them only')
    },
  }),
)

export async function tellAlarms(tx: OrgTx, projectId: string, alarms: readonly ToldAlarm[], now: number): Promise<void> {
  if (alarms.length === 0 || !(await isHeard(tx, projectId, ['alarm']))) return
  for (let i = 0; i < alarms.length; i += ALARMS_PER_JOB) {
    await IN_TX.enqueue({ kind: ALARMS_JOB, payload: { projectId, at: now, alarms: alarms.slice(i, i + ALARMS_PER_JOB) }, maxAttempts: 5 }, tx)
  }
}
