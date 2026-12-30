/** SOU-2: the second look at the flags of a page that Create made, queued in the transaction that makes the page (job.ts does it). */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const FLAGS_RAISE_JOB = 'specs.flags.raise'
export const FLAGS_RAISE_ATTEMPTS = 6
/** Create has made them by then, or its program is gone. */
export const FLAGS_LOOK_AFTER_MS = 2 * 60_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('specs.flags.raise is enqueued in the transaction that makes the page only')
    },
  }),
)

export async function lookAtFlagsLater(tx: OrgTx, of: { messageId: string; proposalId: string }, now: Date): Promise<void> {
  await IN_TX.enqueue({ kind: FLAGS_RAISE_JOB, payload: { orgId: tx.orgId, ...of }, dedupeKey: `specs-flags:${of.messageId}:${of.proposalId}`, runAt: new Date(now.getTime() + FLAGS_LOOK_AFTER_MS), maxAttempts: FLAGS_RAISE_ATTEMPTS }, tx)
}
