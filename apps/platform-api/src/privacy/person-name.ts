/**
 * OPS-07, QAL-1: where the app wrote the name of a person into something that stays when their account goes. Who wrote it is known by an
 * id nearly everywhere, and that id goes with the row of the person; a few texts hold the name itself (the notices of others, the note of
 * a point that says who answered what). A deletion step for such a text asks here in which organisations to look and for which name, and so does
 * its second half for somebody who has another name from today (renamed.ts).
 */
import type { Db } from '@nexgile/db'
import { organisationsLeftBy } from '../audit/left.ts'

/** Somebody has another name from today. */
export interface Renamed {
  /** What they were called just before, if anything; at most 200 characters, and never `now`. */
  was: readonly string[]
  now: string
}

export interface NamedIn {
  orgId: string
  /** Their name now, or one they had before; at most 200 characters, as every text of the app has it. */
  name: string
  /** Somebody else in the organisation is called `name`: only what is known to be about the deleted person may change. */
  shared: boolean
}

/**
 * What `userId` is called, and what they were called before: a sign-in may bring a new name and no history of names is kept, but the notices
 * that somebody caused and what they left behind hold the name of that day beside their id. At most 200 characters each.
 */
export async function namesOf(db: Db, userId: string): Promise<readonly string[]> {
  const rows = await db.system(
    'privacy.deletion',
    (tx) => tx.named('privacy.person_names')<{ name: string }>`
      select n.name from (
        select left(display_name, 200) as name from users where id = ${userId}
        union select left(actor_name, 200) from notifications where actor_id = ${userId}
        union select from_name from handover_things where from_user_id = ${userId}
      ) n
      where btrim(n.name) <> '' order by n.name`,
    { name: 'privacy.person_names' },
  )
  return rows.map((r) => r.name)
}

/** The names that go: all that are known of somebody whose account is deleted; of somebody with another name from today all but that one. */
export async function namesToChange(db: Db, userId: string, renamed?: Renamed): Promise<readonly string[]> {
  const known = await namesOf(db, userId)
  return renamed ? [...new Set([...renamed.was, ...known])].filter((name) => name !== renamed.now && name.trim() !== '') : known
}

/**
 * The organisations that `userId` is in, or was in and left a trace in, once for each name they have or had; none for a person without a name.
 * To be asked before their memberships go. Whoever left or was taken off an organisation long before they deleted their account has no
 * membership there: the record of the organisation knows it (13 months, longer than a notice lives), and so does what they had looked after.
 *
 * With `renamed`: once for each name they had, and only where they are a member or a guest today. An organisation that they left does not get to
 * know what they are called now.
 */
export async function organisationsNaming(db: Db, userId: string, renamed?: Renamed): Promise<readonly NamedIn[]> {
  const names = await namesToChange(db, userId, renamed)
  if (names.length === 0) return []
  const left = renamed ? [] : await organisationsLeftBy(db, userId)
  return db.system(
    'privacy.deletion',
    (tx) => tx.named('privacy.person_named_in')<NamedIn>`
      select o.org_id as "orgId", w.name,
        exists (
          select 1 from users n
          where n.id <> u.id and left(n.display_name, 200) = w.name
            and (exists (select 1 from memberships m where m.org_id = o.org_id and m.user_id = n.id)
              or exists (select 1 from org_guests g where g.org_id = o.org_id and g.user_id = n.id))
        ) as shared
      from users u
      cross join lateral (
        select org_id from memberships where user_id = u.id
        union select org_id from org_guests where user_id = u.id
        union select org_id from notifications where ${!renamed} and actor_id = u.id and org_id is not null
        union select org_id from rule_checks where ${!renamed} and expert_user_id = u.id
        union select org_id from feature_rules where ${!renamed} and confirmed_by = u.id
        union select org_id from expert_interviews where ${!renamed} and expert_user_id = u.id
        union select org_id from handover_things where ${!renamed} and from_user_id = u.id
        union select o.id from organizations o where o.id::text in (select jsonb_array_elements_text((${{ v: left }}::jsonb) -> 'v'))
      ) o
      cross join jsonb_array_elements_text((${{ v: names }}::jsonb) -> 'v') as w(name)
      where u.id = ${userId}
      order by o.org_id, w.name`,
    { name: 'privacy.person_named_in' },
  )
}
