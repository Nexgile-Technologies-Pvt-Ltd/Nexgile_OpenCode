/** JSY-1.1 (#1087): the jobs of the trackers. They are queued only in the transaction of the change that needs them. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

/** One turn of a run: `{ runId, step }`. */
export const TRACKER_READ_JOB = 'trackers.read'
/** Every minute: starts the runs that are due and ends the ones that lost their job. */
export const TRACKER_DUE_JOB = 'trackers.due'
/** Deletes the tickets of a removed project: `{ trackerId, step }`. */
export const TRACKER_REMOVE_JOB = 'trackers.remove'

/** Queues in the caller's transaction and nowhere else. */
export const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('jobs of the trackers are enqueued in a transaction only')
    },
  }),
)

export async function enqueueRead(tx: OrgTx, input: { runId: string; step: number; runAt?: Date | undefined }): Promise<void> {
  await IN_TX.enqueue(
    { kind: TRACKER_READ_JOB, orgId: tx.orgId, payload: { runId: input.runId, step: input.step }, dedupeKey: `trackers-read:${input.runId}:${input.step}`, ...(input.runAt ? { runAt: input.runAt } : {}) },
    tx,
  )
}

export async function enqueueRemoval(tx: OrgTx, trackerId: string, step: number): Promise<void> {
  await IN_TX.enqueue({ kind: TRACKER_REMOVE_JOB, orgId: tx.orgId, payload: { trackerId, step }, dedupeKey: `trackers-remove:${trackerId}:${step}` }, tx)
}
