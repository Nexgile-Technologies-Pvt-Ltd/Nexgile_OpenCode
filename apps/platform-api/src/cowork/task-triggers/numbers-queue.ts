/** USE-6 (#2470): a watched number of the company map that is not as it should be, told to the tasks that wait for it (numbers.ts), in the transaction in which everybody else is told (`company-map/watched-numbers/clock.ts`). Ids only. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const NUMBERS_JOB = 'cowork.task_numbers'
export interface ToldNumber {
  watchId: string
  /** The look at which it was so: its value is read from there. */
  lookId: string
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('a watched number is told in the transaction that ends its look only')
    },
  }),
)

/** How many tasks wait for it. */
export async function tellNumber(tx: OrgTx, { watchId, lookId }: ToldNumber): Promise<number> {
  const [row] = await tx.named('cowork.task_numbers_heard')<{ n: number }>`
    select count(distinct (workspace_id, task_id))::int as n from cowork_task_starts where org_id = ${tx.orgId} and source_id = ${watchId} and event = 'number_watched' and kind = 'trigger' and enabled`
  if (row!.n > 0) await IN_TX.enqueue({ kind: NUMBERS_JOB, payload: { watchId, lookId }, dedupeKey: `${NUMBERS_JOB}:${lookId}`, maxAttempts: 5 }, tx)
  return row!.n
}
