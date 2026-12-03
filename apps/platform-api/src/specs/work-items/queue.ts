/**
 * The write-back of a record change to `tasks.md` (SPC-10 step 5): a change of a linked item's status (Done, Blocked,
 * cancel, restore) and an item made on the record for a spec enqueue `specs.work_items.reconcile` in the change's own
 * transaction, so the job exists only if the change commits, and every caller of the service (the routes, MCP, the
 * cloud runs) writes the document back the same way. The worker's job runs sync.ts's `reconcileSpec` for the spec.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const RECONCILE_JOB = 'specs.work_items.reconcile'

/** Enqueues only inside the change's transaction, so it never opens a connection of its own. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('work item jobs are enqueued in the transaction of the change only')
    },
  }),
)

/** Ask for a write-back of the spec's `tasks.md` after this transaction commits (`because`: the item and its new version, one job each). */
export async function enqueueReconcile(tx: OrgTx, specId: string, because: { itemId: string; version: number }): Promise<void> {
  await IN_TX.enqueue({ kind: RECONCILE_JOB, payload: { specId }, dedupeKey: `work-items-reconcile:${because.itemId}:${because.version}` }, tx)
}
