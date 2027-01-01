/**
 * ACR-5 (#2460): the account that a person has in a database of their own, for a connection where each one asks with theirs. Its secret is sealed with the key of the organisation, goes only to
 * the place for which it was entered, and is never shown again. It is deleted when the person leaves, when the connection goes to another place, and when it works in another way.
 */
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../modules/directory/store.ts'

/** What binds a stored secret to its column (modules/keys/sealed-columns.ts). */
export const OWN_ACCOUNT_LABEL = 'data-person-account'

export interface OwnAccount {
  /** Another one with each secret. */
  id: string
  userId: string
  account: string
  setAt: Date
}

export async function ownAccountOf(tx: OrgTx, connectionId: string, userId: string): Promise<OwnAccount | null> {
  return (await ownAccounts(tx, [connectionId], userId)).get(connectionId) ?? null
}
export async function ownAccounts(tx: OrgTx, connectionIds: readonly string[], userId: string): Promise<Map<string, OwnAccount>> {
  const rows = await tx.named('data.own_accounts')<OwnAccount & { connectionId: string }>`
    select connection_id as "connectionId", id, user_id as "userId", account, set_at as "setAt" from data_person_accounts where org_id = ${tx.orgId} and user_id = ${userId} and connection_id = any(${textArray(connectionIds)}::uuid[])`
  return new Map(rows.map(({ connectionId, ...account }) => [connectionId, account]))
}
export async function putOwnAccount(tx: OrgTx, connectionId: string, { id, userId, account, setAt }: OwnAccount, secret: Uint8Array): Promise<void> {
  await tx.named('data.own_account_in')`
    insert into data_person_accounts (org_id, connection_id, user_id, id, account, secret_encrypted, set_at) values (${tx.orgId}, ${connectionId}, ${userId}, ${id}, ${account}, ${secret}, ${setAt})
    on conflict (org_id, connection_id, user_id) do update set id = excluded.id, account = excluded.account, secret_encrypted = excluded.secret_encrypted, set_at = excluded.set_at`
}
export async function dropOwnAccount(tx: OrgTx, connectionId: string, userId: string): Promise<boolean> {
  return (await tx.named('data.own_account_out')`delete from data_person_accounts where org_id = ${tx.orgId} and connection_id = ${connectionId} and user_id = ${userId} returning 1`).length > 0
}
export const dropOwnAccounts = (tx: OrgTx, connectionId: string) => tx.named('data.own_accounts_out')`delete from data_person_accounts where org_id = ${tx.orgId} and connection_id = ${connectionId}`
export async function secretOfAccount(tx: OrgTx, id: string): Promise<Uint8Array | null> {
  const [row] = await tx.named('data.own_secret')<{ value: Uint8Array }>`select secret_encrypted as value from data_person_accounts where org_id = ${tx.orgId} and id = ${id}`
  return row ? new Uint8Array(row.value) : null
}
