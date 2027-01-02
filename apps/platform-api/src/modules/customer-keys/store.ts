/** The customers' own keys in the database (CTL-9; migration 0783_customer_keys.sql). What takes an `OrgTx` runs in the organisation's transaction. */
import type { OrgTx, Tx } from '@nexgile/db'
import { type CustomerKey, CustomerKeySettings, KeyCheck, KeyMove, type KeyState } from '@nexgile/platform-client'
import { storedSetting } from '../../stored-setting.ts'
import { identityName } from '../cloud-sign-ins/names.ts'
import { bytes } from '../keys/crypto.ts'
import type { KeyPlace } from './cloud.ts'

export type KeyTrouble = 'refused' | 'no_answer'
export interface CustomerKeyRow {
  id: string
  settings: CustomerKeySettings
  state: KeyState
  version: number
  trouble: KeyTrouble | null
  troubleSince: Date | null
  answeredAt: Date | null
  move: KeyMove | null
  stopped: string[]
  isLocked: boolean
}

interface Raw {
  id: string
  settings: unknown
  state: KeyState
  version: number
  trouble: KeyTrouble | null
  trouble_since: Date | null
  answered_at: Date | null
  move: unknown
  stopped: string[]
  key_locked_at: Date | null
}
const rowOf = (r: Raw): CustomerKeyRow => ({
  id: r.id, settings: storedSetting(CustomerKeySettings, r.settings), state: r.state, version: Number(r.version), trouble: r.trouble, troubleSince: r.trouble_since,
  answeredAt: r.answered_at, move: r.move === null ? null : storedSetting(KeyMove, r.move), stopped: r.stopped, isLocked: r.key_locked_at !== null,
})

/** The key of the organisation; `hold`: whoever changes it has it alone until the transaction ends. */
export async function customerKeyRow(tx: OrgTx, hold = false): Promise<CustomerKeyRow | null> {
  const [row] = await tx.named('customer_keys.row')<Raw>`
    select k.id::text as id, k.settings, k.state, k.version, k.trouble, k.trouble_since, k.answered_at, k.move, k.stopped::text[] as stopped, o.key_locked_at
    from org_customer_keys k join organizations o on o.id = k.org_id where k.org_id = ${tx.orgId} ${hold ? tx.fragment`for update of k` : tx.fragment``}`
  return row ? rowOf(row) : null
}

/** Where a key is, by the number that `org_keys` knows it by; null when the organisation has another one by now, or none. */
export async function keyPlaceIn(tx: OrgTx, id: string): Promise<KeyPlace | null> {
  const [row] = await tx.named('customer_keys.place')<{ settings: unknown }>`select settings from org_customer_keys where org_id = ${tx.orgId} and id = ${id}`
  return row ? { orgId: tx.orgId, organization: (await identityName(tx)).name, settings: storedSetting(CustomerKeySettings, row.settings) } : null
}

export async function customerKeyOf(tx: OrgTx): Promise<CustomerKey | null> {
  const [row] = await tx.named('customer_keys.page')<Raw & { used_since: Date | null; checked: unknown; trouble_said: string | null; updated_at: Date; updated_by: string | null; updated_by_name: string | null }>`
    select k.id::text as id, k.settings, k.state, k.version, k.trouble, k.trouble_since, k.trouble_said, k.answered_at, k.move, k.stopped::text[] as stopped, k.used_since, k.checked, k.updated_at,
      k.updated_by::text as updated_by, left(coalesce(nullif(trim(u.display_name), ''), u.primary_email::text, ''), 200) as updated_by_name, o.key_locked_at
    from org_customer_keys k join organizations o on o.id = k.org_id left join users u on u.id = k.updated_by where k.org_id = ${tx.orgId}`
  if (!row) return null
  const { settings, state, version, trouble, troubleSince, answeredAt, move, isLocked } = rowOf(row)
  return {
    settings,
    state,
    version,
    usedSince: row.used_since?.toISOString() ?? null,
    check: row.checked === null ? null : storedSetting(KeyCheck, row.checked),
    answeredAt: answeredAt?.toISOString() ?? null,
    trouble: trouble === null ? null : { what: trouble, since: troubleSince!.toISOString(), said: row.trouble_said, isLocked },
    move,
    updatedAt: row.updated_at.toISOString(),
    updatedBy: row.updated_by === null ? null : { id: row.updated_by, name: row.updated_by_name ?? '' },
  }
}

/**
 * Another key has another number, so nothing that was opened or refused with the one before counts for it. `before`: the version that it takes the place of, null for
 * none. Null when somebody was quicker: two who name the first one at the same moment find no row that could be held.
 */
export async function putCustomerKey(tx: OrgTx, settings: CustomerKeySettings, before: number | null, check: KeyCheck | null, by: string | null, now: Date): Promise<string | null> {
  const answered = check && check.failed === null ? now : null
  const [row] = await tx.named('customer_keys.put')<{ id: string }>`
    insert into org_customer_keys (org_id, id, settings, checked_at, checked, answered_at, created_by, created_at, updated_by, updated_at)
    values (${tx.orgId}, ${Bun.randomUUIDv7()}, ${settings}, ${check && now}, ${check}, ${answered}, ${by}, ${now}, ${by}, ${now})
    on conflict (org_id) do update set id = excluded.id, settings = excluded.settings, version = org_customer_keys.version + 1, checked_at = excluded.checked_at, checked = excluded.checked,
      answered_at = excluded.answered_at, trouble = null, trouble_since = null, trouble_said = null, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      where org_customer_keys.version = ${before}
    returning id::text as id`
  return row?.id ?? null
}

export const deleteCustomerKey = (tx: OrgTx) => tx.named('customer_keys.delete')`delete from org_customer_keys where org_id = ${tx.orgId}`

export async function saveCheck(tx: OrgTx, check: KeyCheck): Promise<void> {
  const at = new Date(check.at)
  await tx.named('customer_keys.checked')`
    update org_customer_keys set checked_at = ${at}, checked = ${check}, answered_at = case when ${check.failed === null}::boolean then ${at} else answered_at end where org_id = ${tx.orgId}`
}

/** What a person decided: where the key goes from here. `move`: what there is to do first. */
export async function setState(tx: OrgTx, state: KeyState, move: KeyMove | null, by: string | null, now: Date): Promise<void> {
  await tx.named('customer_keys.state')`
    update org_customer_keys set state = ${state}, move = ${move}, version = version + 1, used_since = case when ${state} = 'named' then null else used_since end, updated_by = ${by}, updated_at = ${now}
    where org_id = ${tx.orgId}`
}

/** What the work in the background says of itself; nothing when somebody turned it round meanwhile. */
export async function saveMove(tx: OrgTx, move: KeyMove): Promise<boolean> {
  const rows = await tx.named('customer_keys.move')`
    update org_customer_keys set move = ${move} where org_id = ${tx.orgId} and move ->> 'way' = ${move.way} and move ->> 'startedAt' = ${move.startedAt} returning 1`
  return rows.length > 0
}
export async function endMove(tx: OrgTx, state: 'in_use' | 'named', now: Date): Promise<void> {
  await tx.named('customer_keys.moved')`update org_customer_keys set state = ${state}, move = null, used_since = ${state === 'in_use' ? now : null} where org_id = ${tx.orgId}`
}

/** It did what it was asked: whatever was wrong is over. */
export async function saveAnswer(tx: OrgTx, at: Date): Promise<void> {
  await tx.named('customer_keys.answered')`update org_customer_keys set answered_at = ${at}, trouble = null, trouble_since = null, trouble_said = null where org_id = ${tx.orgId}`
}
/** `since` stays while it is the same trouble. */
export async function saveTrouble(tx: OrgTx, trouble: KeyTrouble, said: string | null, at: Date): Promise<Date> {
  const [row] = await tx.named('customer_keys.trouble')<{ since: Date }>`
    update org_customer_keys set trouble_since = case when trouble = ${trouble} then trouble_since else ${at} end, trouble = ${trouble}, trouble_said = ${said?.slice(0, 1_000) ?? null}
    where org_id = ${tx.orgId} returning trouble_since as since`
  return row?.since ?? at
}

/** Every organisation whose data lies under a key of its own, with the numbers of its keys. Across organisations (SYSTEM_DB_USES.md). */
export const orgsUnderOwnKey = async (tx: Tx): Promise<string[]> =>
  (await tx.named('customer_keys.all')<{ org_id: string }>`
    select k.org_id::text as org_id from org_customer_keys k join organizations o on o.id = k.org_id where k.state <> 'named' and o.deleted_at is null order by k.answered_at nulls first, k.org_id`).map((row) => row.org_id)

/** The organisation's data keys as they lie. */
export interface DataKeyRow {
  version: number
  kek_id: string
  wrapped: Uint8Array
  iv: Uint8Array
  tag: Uint8Array
  customer_key_id: string | null
}
export async function dataKeyRows(tx: OrgTx): Promise<DataKeyRow[]> {
  const rows = await tx.named('customer_keys.data_keys')<DataKeyRow>`select version, kek_id, wrapped, iv, tag, customer_key_id::text as customer_key_id from org_keys where org_id = ${tx.orgId} order by version`
  return rows.map((r) => ({ ...r, version: Number(r.version), wrapped: bytes(r.wrapped), iv: bytes(r.iv), tag: bytes(r.tag) }))
}
