/**
 * OPS-07, QAL-1: which organisations somebody left or was taken off. Their membership is gone then, and only the record of each organisation
 * still knows it, for as long as it is kept (400 days). For the deletion of an account, which has to look there too
 * (privacy/person-name.ts). It looks in each organisation for these two actions, which its index answers without reading the whole record.
 */
import type { Db } from '@nexgile/db'

/** The ids of the organisations that `userId` left or was taken off, in no order. */
export async function organisationsLeftBy(db: Db, userId: string): Promise<readonly string[]> {
  const rows = await db.system(
    'privacy.deletion',
    (tx) => tx.named('audit.organisations_left')<{ id: string }>`
      select o.id::text as id from organizations o cross join lateral (
        select 1 from audit_events a
        where a.org_id = o.id and a.action in ('member.left', 'member.removed') and a.target_type = 'user' and a.target_id = ${userId}
        limit 1
      ) went`,
    { name: 'audit.organisations_left' },
  )
  return rows.map((r) => r.id)
}
