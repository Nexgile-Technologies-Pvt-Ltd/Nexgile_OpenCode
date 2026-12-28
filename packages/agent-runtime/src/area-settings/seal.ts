/**
 * The seal of a change of the settings (BAS-2, #1981). What the Runtime does with a business system or a model hangs on them, so it believes no
 * row that it has not written itself: whoever may write into the database could else lead a call to another address, or loosen a rule. The key
 * comes from `encryptionKeys` and is never in the database.
 */
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { canonicalJson } from '../ledger/key.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import type { SettingRow } from '../store/index.ts'

export type Unsealed = Omit<SettingRow, 'keyId' | 'seal'>

// a key of its own, so that a seal says nothing about other things that the same key protects
const keyOf = (keys: RuntimeKeys, id: string): Uint8Array | null => {
  const key = keys.keys.get(id)
  return key ? new Uint8Array(hkdfSync('sha256', key, new Uint8Array(0), 'settings of areas: seal', 32)) : null
}

const make = (key: Uint8Array, areaId: string, row: Unsealed): Uint8Array =>
  new Uint8Array(
    createHmac('sha256', key)
      .update(canonicalJson(['setting', areaId, row.number, row.name, row.value, row.replaces, row.backTo, row.by, row.approvedBy, row.at.toISOString(), row.reason]))
      .digest(),
  )

export const sealSetting = (keys: RuntimeKeys, areaId: string, row: Unsealed): Pick<SettingRow, 'keyId' | 'seal'> => ({ keyId: keys.current, seal: make(keyOf(keys, keys.current)!, areaId, row) })

/** `no_key`: nobody can say it, because the settings of this program do not have the key any more. */
export function checkSeal(keys: RuntimeKeys, areaId: string, { keyId, seal, ...row }: SettingRow): 'right' | 'wrong' | 'no_key' {
  const key = keyOf(keys, keyId)
  if (!key) return 'no_key'
  const wanted = make(key, areaId, row)
  return seal.length === wanted.length && timingSafeEqual(seal, wanted) ? 'right' : 'wrong'
}
