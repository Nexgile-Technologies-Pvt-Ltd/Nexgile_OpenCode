/**
 * The rules of the whole organisation (SAF-1, #2033). A row is never changed; the newest version holds, and the newest choice. Whether a row is one
 * of ours, its seal says (`../organization-rules/seal.ts`): here nothing is believed or refused.
 * The functions over all areas are in `admin.ts`.
 */
import { one, sqlOf, type AreaTx } from './internal.ts'

export interface RulesChangeOfStore {
  change: number
  /** `studio`, the id of a person, or `server:<name>`. */
  by: string
  reason: string
  at: Date
  keyId: string
  seal: Uint8Array
}
export interface RulesVersionRow extends RulesChangeOfStore {
  kind: 'version'
  number: number
  /** Its id in Studio. */
  organization: string
  digest: string
  file: Uint8Array
}
export interface RulesChoiceRow extends RulesChangeOfStore {
  kind: 'choice'
  takes: boolean
}
export interface RulesEndRow extends RulesChangeOfStore {
  kind: 'end'
}
export type RulesRow = RulesVersionRow | RulesChoiceRow | RulesEndRow

/** Says that the record of the area has all changes up to this one. Gives the last one that it had before, or null when another program was quicker. */
export async function takeRulesForRecord(tx: AreaTx, change: number): Promise<number | null> {
  const sql = sqlOf(tx)
  const area = one(await sql<{ last: number }>`select organization_rules as last from areas where id = ${tx.area} for no key update`)
  if (!area || area.last >= change) return null
  await sql`update areas set organization_rules = ${change} where id = ${tx.area}`
  return area.last
}
