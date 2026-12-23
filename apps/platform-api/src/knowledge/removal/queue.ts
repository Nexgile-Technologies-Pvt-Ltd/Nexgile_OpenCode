/**
 * The jobs of SRC-19, queued in the transaction of what they follow from:
 * - `knowledge.remove_gone` `{ sourceId }`: a source's rule, on its files that were gone there long enough (gone.ts);
 * - `knowledge.removal` `{}`: the organisation's files that were removed: where their words still stand, then their text
 *   and stored bytes (job.ts).
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const REMOVE_GONE_JOB = 'knowledge.remove_gone'
export const REMOVAL_JOB = 'knowledge.removal'
export const REMOVALS_DUE_JOB = 'knowledge.removals_due'
/** Files that are removed one after the other are looked at in one go. */
export const REMOVAL_WAIT_MS = 3_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('jobs of a removal are enqueued in the transaction of the change only')
    },
  }),
)

const waits = async (tx: OrgTx, kind: string, sourceId: string | null) =>
  (
    await tx.named('knowledge.removal.waiting')`
      select 1 from jobs where org_id = ${tx.orgId} and kind = ${kind} and status in ('queued', 'failed') and (${sourceId}::text is null or payload ->> 'sourceId' = ${sourceId}) limit 1`
  ).length > 0

/** Has the source's rule applied, unless a job for it waits already. */
export async function enqueueRemoveGone(tx: OrgTx, sourceId: string): Promise<void> {
  if (await waits(tx, REMOVE_GONE_JOB, sourceId)) return
  await IN_TX.enqueue({ kind: REMOVE_GONE_JOB, orgId: tx.orgId, payload: { sourceId }, dedupeKey: `knowledge-remove-gone:${sourceId}:${Bun.randomUUIDv7()}` }, tx)
}

/** Has the text and the bytes of the organisation's removed files go, unless a job for that waits already. */
export async function enqueueRemoval(tx: OrgTx, now: Date, waitMs = REMOVAL_WAIT_MS): Promise<void> {
  if (await waits(tx, REMOVAL_JOB, null)) return
  await IN_TX.enqueue({ kind: REMOVAL_JOB, orgId: tx.orgId, payload: {}, dedupeKey: `knowledge-removal:${tx.orgId}:${Bun.randomUUIDv7()}`, runAt: new Date(now.getTime() + waitMs) }, tx)
}
