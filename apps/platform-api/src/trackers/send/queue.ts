/** JSY-2.2 (#1091): the jobs that send. They are queued only in the transaction of the change that needs them. */
import type { OrgTx } from '@nexgile/db'
import { IN_TX } from '../queue.ts'

/** Sends what changed here to the tickets of a project: `{ trackerId, failures }`. */
export const TRACKER_SEND_JOB = 'trackers.send'
/** Every minute: starts the sending that nothing else started, or whose job was lost. */
export const TRACKER_SEND_DUE_JOB = 'trackers.send_due'

export async function enqueueSend(tx: OrgTx, trackerId: string, failures = 0, runAt?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: TRACKER_SEND_JOB, orgId: tx.orgId, payload: { trackerId, failures }, ...(runAt ? { runAt } : {}) }, tx)
}

/** The next look at what this project's tickets are to be told, unless nothing is sent; once in a transaction, however many items it changes. */
export async function sendSoon(tx: OrgTx, trackerId: string): Promise<void> {
  const [on] = await tx.named('trackers.sending.on')<{ xact: string }>`
    select pg_current_xact_id()::text as xact from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'on' and sending = 'on'`
  if (on) await IN_TX.enqueue({ kind: TRACKER_SEND_JOB, orgId: tx.orgId, payload: { trackerId, failures: 0 }, dedupeKey: `trackers-send:${trackerId}:${on.xact}` }, tx)
}
