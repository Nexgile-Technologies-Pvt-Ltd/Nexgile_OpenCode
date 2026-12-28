/**
 * CWK-6's job `automations.line` `{ automationId }`: the items that wait for the automation are looked at again. Queued in the
 * transaction that may have made room: a run of the automation ended (key `automation-line:<id>:run:<run>`), its settings
 * changed or it was turned on, taken over or resumed (`…:changed:<uuid>`: each change counts), and, while something waits, for the time when there may
 * be room (`…:at:<minute>`).
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const LINE_JOB = 'automations.line'
/** While items wait for something that ends without telling this module, they are looked at this often. */
export const LINE_LOOK_MS = 5 * 60_000
/** The same while a person has to do something first, who queues the job themselves; this one is for the switches. */
export const LINE_STILL_MS = 30 * 60_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('automation line jobs are enqueued in a transaction of the organisation only')
    },
  }),
)

export async function enqueueLine(tx: OrgTx, automationId: string, key: string, runAt?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: LINE_JOB, payload: { automationId }, dedupeKey: `automation-line:${automationId}:${key}`, maxAttempts: 5, ...(runAt ? { runAt } : {}) }, tx)
}

/** The look at `at`, rounded up to the whole minute, so that many looks at about the same time are one. */
export async function enqueueLineAt(tx: OrgTx, automationId: string, at: Date): Promise<void> {
  const runAt = new Date(Math.ceil(at.getTime() / 60_000) * 60_000)
  await enqueueLine(tx, automationId, `at:${runAt.getTime() / 60_000}`, runAt)
}
