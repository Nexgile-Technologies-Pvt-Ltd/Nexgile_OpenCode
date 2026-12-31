/** Asks the server to go on with a press on many pages, in the transaction of whatever began it. By itself, so that who asks needs nothing else. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const PAGE_TAKES_JOB = 'specs.page_takes.go_on'
/** A press that got no further for this long is taken up again by whoever looks at it: the server that worked on it is gone. */
export const STANDS_STILL_MS = 20_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('a press on many pages is worked on after its transaction only')
    },
  }),
)

/** `why`: one job for each reason, however often it is asked for. */
export async function goOnLater(tx: OrgTx, takeId: string, why: string): Promise<void> {
  await IN_TX.enqueue({ kind: PAGE_TAKES_JOB, payload: { takeId }, dedupeKey: `page-take:${takeId}:${why}`, maxAttempts: 10 }, tx)
}
