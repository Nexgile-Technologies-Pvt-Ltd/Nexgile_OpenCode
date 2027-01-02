/**
 * Whom no email reaches (#2215). Ben has left, and his mailbox is closed; or the sign-in service gives an old address, or none. The mail server says so at once, and
 * then nobody waits for an answer of somebody who was never asked. What could not be sent is kept in `notices`, and goes out when the person has another address.
 */
import type { FragmentTag, SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { addTrouble, deleteTrouble } from './troubles.ts'

/** The entry on the page Problems, one for each person. `about.person` is who it is. */
export const NOT_REACHED = 'mail.not_reached'
export type NotReachedBecause = 'refused' | 'no_address' | 'given_up'

/** Writes down that no email reaches this person. `code` is what the mail server said, without its words: they can name somebody. */
export async function noteNotReached(tx: AreaTx, person: string, { because, code }: { because: NotReachedBecause; code: string | null }, at: Date): Promise<void> {
  const why: Record<NotReachedBecause, string> = {
    no_address: 'The sign-in service gives no email address for them, or one that belongs to somebody else by now.',
    refused: `The mail server does not take their address${code === null ? '' : ` (it says "${code}")`}: nobody has it, or nobody has it any more.`,
    given_up: `Their mailbox took no email for ten hours${code === null ? '' : ` (the mail server says "${code}")`}. Perhaps it is full or closed.`,
  }
  const message = `${why[because]} What waits for them stands only in their inbox. Have the address put right at the sign-in service: once they have signed in again, what still waits goes there by itself. Or take the role from them, and give it to somebody else.`
  await addTrouble(tx, { code: NOT_REACHED, about: { person }, message, at })
}

/** An email has reached them. */
export const noteReached = (tx: AreaTx, person: string): Promise<void> => deleteTrouble(tx, { code: NOT_REACHED, about: { person } })

/** The entry of the page Problems while the mail server takes no emails. `about.code` is what it said. */
export const MAIL_NOT_SENT = 'mail.not_sent'

/** An email has gone out at last that the mail server did not take before, or nothing waits for it any more. While one is given up that only the next start of the program sends, the entry stays. */
export async function noteMailGoes(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`
    delete from troubles t where t.area_id = ${tx.area} and t.code = ${MAIL_NOT_SENT}
      and not exists (select 1 from notices n where n.area_id = t.area_id and n.result = 'given_up' and n.ended_at >= t.first_at)`
}

/** Those who were asked for this approval or question, and whom the newest email about it did not reach. */
export async function listNotReached(tx: AreaTx, aboutId: string): Promise<Array<{ person: string; name: string; because: NotReachedBecause }>> {
  return await sqlOf(tx)<{ person: string; name: string; because: NotReachedBecause }>`
    select n.person_id as person, shown_name(p) as name, n.result as because from (
      select distinct on (person_id) person_id, result from notices
      where area_id = ${tx.area} and about_id = ${aboutId} and kind in ('asked', 'remind', 'stand_in') and result is distinct from 'not_needed'
      order by person_id, coalesce(ended_at, 'infinity') desc
    ) n join people p on p.id = n.person_id
    where n.result in ('refused', 'no_address', 'given_up') order by p.name, n.person_id`
}

/** Everybody who was told of it by email was told in vain. For `id`, a column of an approval or a question, in the words of another query. */
export const reachedNobody = (tx: AreaTx, id: SqlFragment): SqlFragment => {
  const sql = partOf(tx)
  const told = sql`select 1 from notices n where n.area_id = ${tx.area} and n.about_id = ${id} and n.kind in ('asked', 'remind', 'stand_in')`
  return sql`(exists (${told} and n.result in ('refused', 'no_address', 'given_up')) and not exists (${told} and (n.result is null or n.result in ('sent', 'in_chat'))))`
}

/** Those whom no email reached, and who have another address since then. */
const MOVED = (part: FragmentTag, area: SqlFragment): SqlFragment => part`
  from troubles t join people p on p.id = t.about ->> 'person' where t.area_id = ${area} and t.code = ${NOT_REACHED} and p.email is not null and p.email_since > t.last_at`
/** Whether there is one in this area, for a question about many areas. */
export const hasNewAddresses = (part: FragmentTag, area: SqlFragment): SqlFragment => part`exists (select 1 ${MOVED(part, area)})`

/**
 * Who has another address since then gets what did not reach them, and the entry of the page Problems goes. Whoever sends it looks whether it is still needed.
 * How many notices there are. It is asked before each email, and looks at the few people with such an entry only.
 */
export async function sendToNewAddresses(tx: AreaTx, now: Date): Promise<number> {
  const part = partOf(tx)
  const row = one(await sqlOf(tx)<{ count: number }>`
    with moved as (
      select t.id, p.id as person, t.first_at ${MOVED(part, part`${tx.area}`)}
    ), due as (
      update notices n set next_at = ${now}, ended_at = null, result = null, tries = 0 from moved m
      where n.area_id = ${tx.area} and n.person_id = m.person and n.ended_at >= m.first_at and n.result in ('refused', 'no_address', 'given_up')
      returning n.id
    ), gone as (delete from troubles t using moved m where t.area_id = ${tx.area} and t.id = m.id)
    select count(*)::int as count from due`)
  return row!.count
}
