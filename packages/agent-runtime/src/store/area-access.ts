/** The account of an area at a business system, to which an administrator agreed, and what the last look at a connection found (CNX-3). */
import { one, sqlOf, type AreaTx } from './internal.ts'

/** An access to which somebody agreed on a page of a business system: a person for their own account, or an administrator for the area. */
export interface AccessRow {
  /** `over`: it ended, and somebody has to agree again. `taken_back`: here, by whoever may. */
  state: 'ready' | 'over' | 'taken_back'
  /** What `sealSecret` made of the tokens. Null when it is not ready any more. */
  sealed: { ciphertext: Uint8Array; keyId: string } | null
  connectedAt: Date
  changedAt: Date
}

export interface AreaAccessRow extends AccessRow {
  connection: string
  /** The administrator. */
  agreedBy: string
}

type Raw = Omit<AreaAccessRow, 'sealed'> & { ciphertext: Uint8Array | null; keyId: string | null }
const toRow = ({ ciphertext, keyId, ...access }: Raw): AreaAccessRow => ({ ...access, sealed: ciphertext && keyId !== null ? { ciphertext: new Uint8Array(ciphertext), keyId } : null })

/** An administrator has agreed: from now on it is ready. */
export async function putAreaAccess(tx: AreaTx, access: { connection: string; agreedBy: string; sealed: NonNullable<AccessRow['sealed']>; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into area_access (area_id, connection, state, ciphertext, key_id, agreed_by, connected_at, changed_at)
    values (${tx.area}, ${access.connection}, 'ready', ${access.sealed.ciphertext}, ${access.sealed.keyId}, ${access.agreedBy}, ${access.at}, ${access.at})
    on conflict (area_id, connection) do update set
      state = 'ready', ciphertext = excluded.ciphertext, key_id = excluded.key_id, agreed_by = excluded.agreed_by, connected_at = excluded.connected_at, changed_at = excluded.changed_at`
}

/** `hold`: nobody else reads or changes it to the end of the transaction, so that two programs never use one refresh token. */
export async function getAreaAccess(tx: AreaTx, connection: string, { hold = false }: { hold?: boolean } = {}): Promise<AreaAccessRow | null> {
  const sql = sqlOf(tx)
  // read only when it is held: the row can be another one after the wait
  if (hold) await sql`select 1 from area_access where area_id = ${tx.area} and connection = ${connection} for update`
  const row = one(
    await sql<Raw>`
      select connection, agreed_by as "agreedBy", state, ciphertext, key_id as "keyId", connected_at as "connectedAt", changed_at as "changedAt"
      from area_access where area_id = ${tx.area} and connection = ${connection}`,
  )
  return row && toRow(row)
}

/** New tokens in place of the old ones, or the end of the access: then nothing of them is kept. Only for one that is ready. */
export async function changeAreaAccess(tx: AreaTx, connection: string, change: { sealed: NonNullable<AccessRow['sealed']> } | { end: 'over' | 'taken_back' }, at: Date): Promise<boolean> {
  const sealed = 'sealed' in change ? change.sealed : null
  const rows = await sqlOf(tx)`
    update area_access set state = ${'end' in change ? change.end : 'ready'}, ciphertext = ${sealed?.ciphertext ?? null}, key_id = ${sealed?.keyId ?? null}, changed_at = ${at}
    where area_id = ${tx.area} and connection = ${connection} and state = 'ready' returning connection`
  return rows.length > 0
}

/** With what is encrypted: a list says how it stands with each, and asks for none of them once more. */
export async function listAreaAccess(tx: AreaTx): Promise<AreaAccessRow[]> {
  const rows = await sqlOf(tx)<Raw>`
    select connection, agreed_by as "agreedBy", state, ciphertext, key_id as "keyId", connected_at as "connectedAt", changed_at as "changedAt" from area_access where area_id = ${tx.area} order by connection`
  return rows.map(toRow)
}

/** What the test of a connection found the last time. */
export interface ConnectionLook {
  connection: string
  /** A digest of what was looked at. When the connection has another one by now, this says nothing about it. */
  of: string
  /** Why it could not sign in, or null: then `account` says whose account it is. */
  problem: { code: string; message: string } | null
  account: { id: string; name: string } | null
  /** Its rights in the words of the service. Null: nobody says. */
  granted: string | null
  at: Date
}

/** Only the last one is kept. */
export async function putConnectionLook(tx: AreaTx, { connection, of, problem, account, granted, at }: ConnectionLook): Promise<void> {
  await sqlOf(tx)`
    insert into connection_looks (area_id, connection, looked_at_what, problem_code, problem, account_id, account_name, granted, at)
    values (${tx.area}, ${connection}, ${of}, ${problem?.code ?? null}, ${problem?.message ?? null}, ${account?.id ?? null}, ${account?.name ?? null}, ${granted}, ${at})
    on conflict (area_id, connection) do update set
      looked_at_what = excluded.looked_at_what, problem_code = excluded.problem_code, problem = excluded.problem, account_id = excluded.account_id, account_name = excluded.account_name, granted = excluded.granted, at = excluded.at`
}

export async function listConnectionLooks(tx: AreaTx): Promise<ConnectionLook[]> {
  const rows = await sqlOf(tx)<{ connection: string; of: string; code: string | null; message: string | null; accountId: string | null; accountName: string | null; granted: string | null; at: Date }>`
    select connection, looked_at_what as of, problem_code as code, problem as message, account_id as "accountId", account_name as "accountName", granted, at from connection_looks where area_id = ${tx.area} order by connection`
  return rows.map(({ code, message, accountId, accountName, ...row }) => ({
    ...row, problem: code === null ? null : { code, message: message! }, account: accountId === null ? null : { id: accountId, name: accountName! },
  }))
}

/** An account was connected or taken back: what the last look found is about another one. */
export async function forgetConnectionLook(tx: AreaTx, connection: string): Promise<void> {
  await sqlOf(tx)`delete from connection_looks where area_id = ${tx.area} and connection = ${connection}`
}
