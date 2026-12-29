/**
 * With whom in Studio this Runtime is connected, and which keys of releases people trust on a page (FIN-6, #2101). A line is never changed, and
 * what holds comes out of all of them (`../studio-trust/state.ts`). Whether a line is one of ours, its seal says (`../studio-trust/seal.ts`):
 * here nothing is believed or refused. The functions over all areas are in `admin.ts`.
 */
import { one, sqlOf, type AreaTx } from './internal.ts'

export interface TrustChangeOfStore {
  change: number
  /** The id of a person, or `server:<name>`. */
  by: string
  reason: string
  at: Date
  keyId: string
  seal: Uint8Array
}
/** `name`: what Studio calls this Runtime. */
export interface ConnectionChangeRow extends TrustChangeOfStore {
  kind: 'connected' | 'left'
  name: string
  organization: string
}
/** `name`: of the key. `signingKey`: its id. */
export interface KeyAskedRow extends TrustChangeOfStore {
  kind: 'key_asked'
  name: string
  signingKey: string
  publicKey: string
}
/** `answers`: the change with the request. */
export interface KeyAnsweredRow extends TrustChangeOfStore {
  kind: 'key_trusted' | 'key_refused'
  name: string
  signingKey: string
  answers: number
}
export interface KeyEndedRow extends TrustChangeOfStore {
  kind: 'key_ended'
  name: string
  signingKey: string
}
export type TrustRow = ConnectionChangeRow | KeyAskedRow | KeyAnsweredRow | KeyEndedRow

/** The number of the newest change, for whoever has to know that nothing came after what they have read. 0: there is none. */
export async function lastTrustChange(tx: AreaTx): Promise<number> {
  return one(await sqlOf(tx)<{ last: number }>`select coalesce(max(change), 0) as last from studio_trust`)!.last
}

/** Says that the record of the area has all changes up to this one. Gives the last one that it had before, or null when another program was quicker. */
export async function takeTrustForRecord(tx: AreaTx, change: number): Promise<number | null> {
  const sql = sqlOf(tx)
  const area = one(await sql<{ last: number }>`select studio_trust as last from areas where id = ${tx.area} for no key update`)
  if (!area || area.last >= change) return null
  await sql`update areas set studio_trust = ${change} where id = ${tx.area}`
  return area.last
}
