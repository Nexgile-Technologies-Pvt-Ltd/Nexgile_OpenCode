/**
 * Puts the data keys of an organisation under another key (CTL-9): under its own one, under another of its own, or back under the platform's alone. What is encrypted
 * with them does not change, so it is done within a second, whatever the organisation has. Either all data keys are under the new one, or none.
 *
 * The customer's cloud is asked outside of any transaction, and what it answered counts only if the data keys are still the ones that were asked about.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { CustomerKeyAt } from './cloud.ts'
import { orgKeyAad, type OrgKeyring } from '../keys/crypto.ts'
import type { WrappedKey } from '../keys/provider.ts'
import { pack, unpack } from './held.ts'
import { type DataKeyRow, dataKeyRows } from './store.ts'

const ROUNDS = 5
/** Undoes what `settle` wrote. */
class ChangedMeanwhile extends Error {}

export interface Rewrapped {
  version: number
  wrapped: WrappedKey
}
const isSame = (a: DataKeyRow, b: DataKeyRow): boolean => a.version === b.version && a.kek_id === b.kek_id && a.customer_key_id === b.customer_key_id && Buffer.compare(a.wrapped, b.wrapped) === 0

/**
 * What the data keys look like under `to` (null: the platform's alone). `from`: the key that opens those that lie under one now. Null when one lies under a key and
 * none was named: somebody put them there a moment ago.
 */
async function wrapAll(keyring: OrgKeyring, orgId: string, rows: DataKeyRow[], from: CustomerKeyAt | null, to: CustomerKeyAt | null): Promise<Rewrapped[] | null> {
  if (!from && rows.some((row) => row.customer_key_id !== null)) return null
  const all: Rewrapped[] = []
  for (const row of rows) {
    const aad = orgKeyAad(orgId, row.version)
    const opened = await keyring.provider.unwrap({ kekId: row.kek_id, ciphertext: row.wrapped, iv: row.iv, tag: row.tag }, aad)
    const dek = row.customer_key_id === null ? opened : await from!.unwrap(unpack(opened, from!.place.settings.key), aad)
    try {
      all.push({ version: row.version, wrapped: await keyring.provider.wrap(to ? pack(await to.wrap(dek, aad)) : dek, aad) })
    } finally {
      dek.fill(0)
    }
  }
  return all
}

/**
 * `settle` runs in the transaction that changes them, before the change, and says under which number they lie from now on; it throws when somebody decided otherwise
 * meanwhile.
 */
export async function rewrapDataKeys(
  db: Db, keyring: OrgKeyring, orgId: string,
  { from, to, settle }: { from: CustomerKeyAt | null; to: CustomerKeyAt | null; settle(tx: OrgTx): Promise<string | null> },
): Promise<void> {
  for (let round = 1; ; round++) {
    const rows = await db.withOrg(orgId, dataKeyRows, { name: 'customer_keys.data_keys' })
    const all = await wrapAll(keyring, orgId, rows, from, to)
    const changed = db.withOrg(orgId, async (tx) => {
      // the lock of a rotation, and of whoever makes a data key: nobody writes one between the look and the change
      await tx.named('customer_keys.data_keys_lock')`select pg_advisory_xact_lock(hashtextextended(${`org-key-rotate:${orgId}`}, 0))`
      const id = await settle(tx)
      await tx.named('customer_keys.data_keys_hold')`select 1 from org_keys where org_id = ${orgId} for update`
      const now = await dataKeyRows(tx)
      if (!all || now.length !== rows.length || !now.every((row, at) => isSame(row, rows[at]!))) throw new ChangedMeanwhile('the data keys of an organisation changed each time they were looked at')
      for (const { version, wrapped: w } of all)
        await tx.named('customer_keys.rewrap')`update org_keys set kek_id = ${w.kekId}, wrapped = ${w.ciphertext}, iv = ${w.iv}, tag = ${w.tag}, customer_key_id = ${id} where org_id = ${orgId} and version = ${version}`
    }, { name: 'customer_keys.rewrap' })
    try {
      return await changed
    } catch (error) {
      if (!(error instanceof ChangedMeanwhile) || round === ROUNDS) throw error
    }
  }
}

/** Opens the newest data key that lies under the customer's key, and throws it away. Without one, something that the key wraps itself. */
export async function openNewest(db: Db, keyring: OrgKeyring, orgId: string, key: CustomerKeyAt): Promise<void> {
  const row = (await db.withOrg(orgId, dataKeyRows, { name: 'customer_keys.data_keys' })).findLast((one) => one.customer_key_id !== null)
  if (!row) return key.tryOut()
  const aad = orgKeyAad(orgId, row.version)
  const opened = await keyring.provider.unwrap({ kekId: row.kek_id, ciphertext: row.wrapped, iv: row.iv, tag: row.tag }, aad)
  ;(await key.unwrap(unpack(opened, key.place.settings.key), aad)).fill(0)
}
