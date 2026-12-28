/** BTN-4: a look at what was merged before the project's newest alarms began (look.ts), queued in the transaction that stores them. Ids only. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const ALARM_LOOK_JOB = 'feedback.alarm_look'
/** Alarms that come together are looked at together, and a merge of the last seconds has reached the host's list. */
export const ALARM_LOOK_SETTLE_MS = 15_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('looks at alarms are queued in the transaction that stores them only')
    },
  }),
)

export async function queueAlarmLook(tx: OrgTx, projectId: string, now: number, after = ALARM_LOOK_SETTLE_MS): Promise<void> {
  await IN_TX.enqueue({ kind: ALARM_LOOK_JOB, payload: { projectId }, runAt: new Date(now + after), maxAttempts: 3 }, tx)
}
