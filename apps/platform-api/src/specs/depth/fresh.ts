/**
 * Counting how complete pages are (`numbers.ts`) right after somebody wrote or answered something: the facts that are behind are caught up
 * first (`document-facts.ts`), in transactions of their own, and only then everything is counted. Nothing behind: one transaction.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { CATCH_UP_IN_REQUEST, catchUpDocumentFacts, hasFactsBehind } from '../document-facts.ts'

/** What `count` answers in a transaction of the reader. */
export async function countFresh<T>(db: Pick<Db, 'withOrg'>, at: { orgId: string; projectId: string; userId: string; name: string }, count: (tx: OrgTx) => Promise<T>): Promise<T> {
  const { orgId, projectId, userId, name } = at
  const first = await db.withOrg(orgId, async (tx) => ((await hasFactsBehind(tx, projectId)) ? null : { value: await count(tx) }), { userId, name })
  if (first) return first.value
  await catchUpDocumentFacts(db, orgId, { projectId }, CATCH_UP_IN_REQUEST)
  return db.withOrg(orgId, count, { userId, name })
}
