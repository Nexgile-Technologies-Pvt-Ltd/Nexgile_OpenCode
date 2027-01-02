/**
 * Whether somebody works for more than one organisation, as a consultant does. Their emails and messages then say from which one they come, where a list of
 * emails or a locked phone shows it: "OP-12 is overdue" could be about any of them.
 */
import type { Tx } from '@nexgile/db'

/** As a member or as a guest. Their personal space is none: what comes from there says so itself. In `withUser`. */
export async function worksForSeveral(tx: Tx, userId: string): Promise<boolean> {
  const rows = await tx.named('notifications.several_places')`
    select m.org_id from memberships m join organizations o on o.id = m.org_id and o.deleted_at is null and not o.personal
    where m.user_id = ${userId} and (m.ends_at is null or m.ends_at > now())
    union select g.org_id from guest_orgs() g limit 2`
  return rows.length > 1
}
