/**
 * USE-4 (#2468): who reads a channel at this moment, and whether all of them are known here. An answer about a source is shown there only when each of them is a member whose
 * account is linked, and only with what each of them may see. Nobody is left out of the count: a guest, somebody of another company, another program and somebody without a link
 * each keep the answer out of the channel, because nobody knows what they may see, or where they bring it.
 *
 * The chat program is asked anew each time, and the answer is kept nowhere.
 */
import type { OrgTx } from '@nexgile/db'
import type { Channel } from '@nexgile/agent-runtime/chat'
import { isActiveRow } from '../../../authz/own-roles.ts'
import type { RoomRow, Stranger } from '../store.ts'
import type { AloneWhy } from './words.ts'

/** Of more people than these nobody looks at the rights of each one. */
export const MOST_READERS = 2_000

export type Audience = { isAll: true; readers: string[] } | { isAll: false; why: AloneWhy; whose?: string }
const alone = (why: AloneWhy, whose?: string): Audience => ({ isAll: false, why, ...(whose === undefined ? {} : { whose }) })

interface Known {
  outsideId: string
  name: string
  stranger: Stranger | null
  userId: string | null
  isMember: boolean
}
/** The accounts of these numbers, as they stand here now. */
async function accountsIn(tx: OrgTx, programId: string, ids: readonly string[]): Promise<Map<string, Known>> {
  const rows = await tx.named('cowork_chat.accounts_in')<Known>`
    select a.outside_id as "outsideId", a.name, a.stranger, a.user_id as "userId", m.user_id is not null as "isMember"
    from cowork_chat_accounts a left join memberships m on m.org_id = a.org_id and m.user_id = a.user_id and ${isActiveRow(tx)}
    where a.org_id = ${tx.orgId} and a.program_id = ${programId} and a.outside_id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`
  return new Map(rows.map((row) => [row.outsideId, { ...row }]))
}

/** `inOrg`: one transaction for what is looked up here. The chat program is not asked while it is open. `asker`: somebody who is not in the channel any more asks nothing for the others. */
export async function audienceOf(
  inOrg: <T>(name: string, work: (tx: OrgTx) => Promise<T>) => Promise<T>,
  channel: Channel, room: Pick<RoomRow, 'outsideId' | 'programId' | 'isShared' | 'showsData'>, asker: string,
): Promise<Audience> {
  if (room.isShared) return alone('other_company')
  if (!room.showsData) return alone('room')
  if (!channel.peopleIn) return alone('unknown')
  // whether another company reads it is asked with the people: nobody tells the bot when a channel is shared
  const [now, there] = await Promise.all([channel.lookAtRoom?.(room.outsideId), channel.peopleIn(room.outsideId, MOST_READERS)])
  if (now?.isShared) return alone('other_company')
  if (there === null || there.people.length === 0) return alone('unknown')
  if (there.isMore) return alone('too_many')
  const strange = there.people.find(({ stranger }) => stranger)
  const known = await inOrg('readers', (tx) => accountsIn(tx, room.programId, there.people.map(({ id }) => id)))
  /** By the name that everybody reads there. Whoever asked hears who it is, and can ask them to connect their account. */
  const named = async (id: string): Promise<{ name?: string; stranger?: Stranger }> => {
    try {
      const person = await channel.personIn?.(room.outsideId, id)
      return person ? { name: person.name, ...(person.stranger && { stranger: person.stranger }) } : {}
    } catch {
      return {}
    }
  }
  if (strange) return alone(strange.stranger!, (await named(strange.id)).name)
  const unknown = there.people.find(({ id }) => { const one = known.get(id); return !one || one.stranger !== null || one.userId === null })
  if (unknown) {
    const { name, stranger } = await named(unknown.id)
    return alone(stranger ?? known.get(unknown.id)?.stranger ?? 'not_linked', name ?? known.get(unknown.id)?.name)
  }
  const gone = [...known.values()].find(({ isMember }) => !isMember)
  if (gone) return alone('no_member', gone.name)
  const readers = [...new Set([...known.values()].map(({ userId }) => userId!))].sort()
  return readers.includes(asker) ? { isAll: true, readers } : alone('unknown')
}
