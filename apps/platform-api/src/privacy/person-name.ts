/**
 * OPS-07, QAL-1: where the app wrote the name of a person into something that stays when their account goes. Who wrote it is known by an
 * id nearly everywhere, and that id goes with the row of the person; a few texts hold the name itself (the notices of others, the note of
 * a point that says who answered what). A deletion step for such a text asks here in which organisations to look and for which name.
 */
import type { Db } from '@nexgile/db'

export interface NamedIn {
  orgId: string
  /** At most 200 characters, as every text of the app has it. */
  name: string
  /** Somebody else in the organisation is called the same: only what is known to be about the deleted person may change. */
  shared: boolean
}

/** The organisations that `userId` is in, or was in and left a trace in; none for a person without a name. To be asked before their memberships go. */
export async function organisationsNaming(db: Db, userId: string): Promise<readonly NamedIn[]> {
  return db.system(
    'privacy.deletion',
    (tx) => tx.named('privacy.person_named_in')<NamedIn>`
      select o.org_id as "orgId", left(u.display_name, 200) as name,
        exists (
          select 1 from users n
          where n.id <> u.id and left(n.display_name, 200) = left(u.display_name, 200)
            and (exists (select 1 from memberships m where m.org_id = o.org_id and m.user_id = n.id)
              or exists (select 1 from org_guests g where g.org_id = o.org_id and g.user_id = n.id))
        ) as shared
      from users u
      cross join lateral (
        select org_id from memberships where user_id = u.id
        union select org_id from org_guests where user_id = u.id
        union select org_id from notifications where actor_id = u.id and org_id is not null
        union select org_id from rule_checks where expert_user_id = u.id
        union select org_id from feature_rules where confirmed_by = u.id
        union select org_id from expert_interviews where expert_user_id = u.id
      ) o
      where u.id = ${userId} and u.display_name <> ''
      order by o.org_id`,
    { name: 'privacy.person_named_in' },
  )
}
