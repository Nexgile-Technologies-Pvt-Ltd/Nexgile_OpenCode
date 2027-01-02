/**
 * ACR-5 (#2460): the account that a person has in a database of their own, for a connection where each one asks with theirs. Its secret is sealed with the key of the organisation, goes only to
 * the place for which it was entered, and is never shown again. It is deleted when the person leaves, when the connection goes to another place, and when it works in another way.
 *
 * ACR-8: where a person signs in on a page of the system (own-sign-in.ts), the tokens of that stand in the place of the secret.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { textArray } from '../modules/directory/store.ts'

/** What binds a stored secret to its column (modules/keys/sealed-columns.ts). */
export const OWN_ACCOUNT_LABEL = 'data-person-account'

export interface OwnAccount {
  /** Another one with each secret. */
  id: string
  userId: string
  /** Null: the system did not say who signed in on its page. */
  account: string | null
  setAt: Date
  /** The system does not take it any more, so the person has to sign in again. */
  isEnded: boolean
}

export async function ownAccountOf(tx: OrgTx, connectionId: string, userId: string): Promise<OwnAccount | null> {
  return (await ownAccounts(tx, [connectionId], userId)).get(connectionId) ?? null
}
export async function ownAccounts(tx: OrgTx, connectionIds: readonly string[], userId: string): Promise<Map<string, OwnAccount>> {
  const rows = await tx.named('data.own_accounts')<OwnAccount & { connectionId: string }>`
    select connection_id as "connectionId", id, user_id as "userId", account, set_at as "setAt", secret_encrypted is null as "isEnded" from data_person_accounts where org_id = ${tx.orgId} and user_id = ${userId} and connection_id = any(${textArray(connectionIds)}::uuid[])`
  return new Map(rows.map(({ connectionId, ...account }) => [connectionId, account]))
}
export async function putOwnAccount(tx: OrgTx, connectionId: string, { id, userId, account, setAt }: Omit<OwnAccount, 'isEnded'>, secret: Uint8Array): Promise<void> {
  await tx.named('data.own_account_in')`
    insert into data_person_accounts (org_id, connection_id, user_id, id, account, secret_encrypted, set_at) values (${tx.orgId}, ${connectionId}, ${userId}, ${id}, ${account}, ${secret}, ${setAt})
    on conflict (org_id, connection_id, user_id) do update set id = excluded.id, account = excluded.account, secret_encrypted = excluded.secret_encrypted, set_at = excluded.set_at, renewing_until = null`
}
export async function dropOwnAccount(tx: OrgTx, connectionId: string, userId: string): Promise<boolean> {
  return (await tx.named('data.own_account_out')`delete from data_person_accounts where org_id = ${tx.orgId} and connection_id = ${connectionId} and user_id = ${userId} returning 1`).length > 0
}
export const dropOwnAccounts = (tx: OrgTx, connectionId: string) => tx.named('data.own_accounts_out')`delete from data_person_accounts where org_id = ${tx.orgId} and connection_id = ${connectionId}`
export async function secretOfAccount(tx: OrgTx, id: string): Promise<Uint8Array | null> {
  const [row] = await tx.named('data.own_secret')<{ value: Uint8Array | null }>`select secret_encrypted as value from data_person_accounts where org_id = ${tx.orgId} and id = ${id}`
  return row?.value ? new Uint8Array(row.value) : null
}

// ── a sign-in on a page of the system ──

export interface LockedSecret {
  id: string
  /** Null: it is over. */
  value: Uint8Array | null
  renewingUntil: Date | null
}
/** Of one sign-in, or of the one that a person has now. Nobody else renews or replaces it while the transaction lasts. */
export async function lockedSecret(tx: OrgTx, of: { id: string } | { connectionId: string; userId: string }): Promise<LockedSecret | null> {
  const [row] = await tx.named('data.own_locked')<LockedSecret>`
    select id, secret_encrypted as value, renewing_until as "renewingUntil" from data_person_accounts
    where org_id = ${tx.orgId} and ${'id' in of ? tx.fragment`id = ${of.id}` : tx.fragment`connection_id = ${of.connectionId} and user_id = ${of.userId}`} for update`
  return row ? { ...row, value: row.value && new Uint8Array(row.value) } : null
}
/** One program renews it until then. Null: nobody does. */
export const beginRenewal = (tx: OrgTx, id: string, until: Date | null) => tx.named('data.own_renews')`update data_person_accounts set renewing_until = ${until} where org_id = ${tx.orgId} and id = ${id}`
/** False: it is not there any more. */
export async function putRenewed(tx: OrgTx, id: string, secret: Uint8Array): Promise<boolean> {
  return (await tx.named('data.own_renewed')`update data_person_accounts set secret_encrypted = ${secret}, renewing_until = null where org_id = ${tx.orgId} and id = ${id} and secret_encrypted is not null returning 1`).length > 0
}
/** The row stays without its secret, so that the person reads that they have to sign in again. */
export const endOwnAccount = (tx: OrgTx, id: string) => tx.named('data.own_ended')`update data_person_accounts set secret_encrypted = null, renewing_until = null where org_id = ${tx.orgId} and id = ${id}`

export interface OwnTry {
  id: string
  connectionId: string
  userId: string
  placeVersion: number
  verifier: Uint8Array
}
/** One at a time of a person at a connection. Those of the organisation that are over go with it. */
export async function putTry(tx: OrgTx, { id, connectionId, userId, stateHash, placeVersion, verifier, now, expiresAt }: OwnTry & { stateHash: Uint8Array; now: Date; expiresAt: Date }): Promise<void> {
  await tx.named('data.own_tries_out')`delete from data_person_tries where org_id = ${tx.orgId} and (expires_at <= ${now} or (connection_id = ${connectionId} and user_id = ${userId}))`
  await tx.named('data.own_try_in')`
    insert into data_person_tries (org_id, id, state_hash, connection_id, user_id, place_version, verifier_encrypted, expires_at) values (${tx.orgId}, ${id}, ${stateHash}, ${connectionId}, ${userId}, ${placeVersion}, ${verifier}, ${expiresAt})`
}
/** It works once. */
export async function takeTry(tx: OrgTx, stateHash: Uint8Array, now: Date): Promise<OwnTry | null> {
  const [row] = await tx.named('data.own_try_take')<OwnTry & { isLive: boolean }>`
    delete from data_person_tries where org_id = ${tx.orgId} and state_hash = ${stateHash}
    returning id, connection_id as "connectionId", user_id as "userId", place_version as "placeVersion", verifier_encrypted as verifier, expires_at > ${now} as "isLive"`
  return row?.isLive ? { ...row, verifier: new Uint8Array(row.verifier) } : null
}
/** One pass over every organisation: sign-ins that nobody came back from, `batch` at most. */
export async function sweepOwnTries(tx: Tx, now: Date, batch = 1000): Promise<number> {
  return (await tx.named('data.own_tries_sweep')`delete from data_person_tries where (org_id, id) in (select org_id, id from data_person_tries where expires_at < ${now} limit ${batch}) returning 1 as ok`).length
}
