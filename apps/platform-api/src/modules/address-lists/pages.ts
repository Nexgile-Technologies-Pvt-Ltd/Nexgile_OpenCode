/** What the lists of addresses mean for a page of a person that belongs to no single organisation (CTL-4). */
import type { Tx } from '@nexgile/db'
import type { Principal } from '../../http/context.ts'
import { type AddressLists, LINK_SECONDS } from './address-lists.ts'

/**
 * For what holds something of all organisations of a person, such as the file of their export: refused while one of them cannot be reached from where
 * they are. Answers how many seconds a link to it may work; undefined: as long as its kind says. In a transaction of the person.
 */
export async function requireAll(lists: AddressLists, tx: Tx, principal: Principal & { kind: 'user' }): Promise<number | undefined> {
  const mine = await tx.named('address_lists.mine')<{ id: string }>`
    select org_id as id from memberships where user_id = ${principal.userId} union select org_id from guest_orgs()`
  for (const { id } of mine) lists.require(principal, id)
  return mine.some(({ id }) => lists.mostLinkSeconds(id) !== null) ? LINK_SECONDS : undefined
}
