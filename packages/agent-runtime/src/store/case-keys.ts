/** The key that encrypts the personal data of a case (RTM-8). It is itself encrypted: `../record/case-keys.ts` says how. */
import { forgetHiddenValues } from './hidden-values.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'

/** `none`: nothing personal was written yet. `destroyed`: what was written cannot be read any more, and nothing new is kept. */
export type CaseKeyState = { kind: 'none' } | { kind: 'kept'; key: Uint8Array } | { kind: 'destroyed'; at: Date }

/** Null: there is no such case. */
export async function getCaseKey(tx: AreaTx, caseId: string): Promise<CaseKeyState | null> {
  const row = one(
    await sqlOf(tx)<{ data_key: Uint8Array | null; data_key_destroyed_at: Date | null }>`
      select data_key, data_key_destroyed_at from cases where area_id = ${tx.area} and id = ${caseId}`,
  )
  if (!row) return null
  if (row.data_key_destroyed_at) return { kind: 'destroyed', at: row.data_key_destroyed_at }
  return row.data_key ? { kind: 'kept', key: new Uint8Array(row.data_key) } : { kind: 'none' }
}

/** The keys of these cases, of those that have one. */
export async function listCaseKeys(tx: AreaTx, caseIds: readonly string[]): Promise<Map<string, Uint8Array>> {
  const rows = await sqlOf(tx)<{ id: string; key: Uint8Array }>`
    select id, data_key as key from cases where area_id = ${tx.area} and data_key is not null and id = any(array(select jsonb_array_elements_text(${JSON.stringify(caseIds)}::text::jsonb)))`
  return new Map(all(rows).map(({ id, key }) => [id, new Uint8Array(key)]))
}

/** Gives a case its key. False: another call was faster, or the key was destroyed, or there is no such case. */
export async function setCaseKey(tx: AreaTx, caseId: string, key: Uint8Array): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update cases set data_key = ${key} where area_id = ${tx.area} and id = ${caseId} and data_key is null and data_key_destroyed_at is null returning id`
  return rows.length > 0
}

/**
 * Destroys the key of a case, and deletes what its signs stand for, which has no key of its own. False: it was destroyed before, or
 * there is no such case. The values of its runs stay: `forgetCase` deletes all of it.
 */
export async function destroyCaseKey(tx: AreaTx, caseId: string, at: Date): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update cases set data_key = null, data_key_destroyed_at = ${at} where area_id = ${tx.area} and id = ${caseId} and data_key_destroyed_at is null returning id`
  await forgetHiddenValues(tx, caseId)
  return rows.length > 0
}
