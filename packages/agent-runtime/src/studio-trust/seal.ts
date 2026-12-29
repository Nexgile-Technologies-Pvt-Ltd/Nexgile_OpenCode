/** The seal of a line about Studio and the keys of releases (FIN-6, #2101): only who has a key of the settings can make one. */
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { canonicalJson } from '../ledger/key.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import type { TrustRow } from '../store/index.ts'

type OneOf<Row> = Row extends TrustRow ? Omit<Row, 'keyId' | 'seal'> : never
export type UnsealedTrust = OneOf<TrustRow>

const keyOf = (keys: RuntimeKeys, id: string): Uint8Array | null => {
  const key = keys.keys.get(id)
  return key ? new Uint8Array(hkdfSync('sha256', key, new Uint8Array(0), 'studio trust: seal', 32)) : null
}

function make(key: Uint8Array, row: UnsealedTrust | TrustRow): Uint8Array {
  const { organization = null, signingKey = null, publicKey = null, answers = null } = row as { organization?: string; signingKey?: string; publicKey?: string; answers?: number }
  return new Uint8Array(createHmac('sha256', key).update(canonicalJson(['studio_trust', row.change, row.kind, row.name, organization, signingKey, publicKey, answers, row.by, row.reason, row.at.toISOString()])).digest())
}

export const sealTrust = (keys: RuntimeKeys, row: UnsealedTrust | TrustRow): TrustRow => ({ ...row, keyId: keys.current, seal: make(keyOf(keys, keys.current)!, row) }) as TrustRow

/** `no_key`: nobody can say it, because the settings of this program do not have the key any more. */
export function checkTrustSeal(keys: RuntimeKeys, row: TrustRow): 'right' | 'wrong' | 'no_key' {
  const key = keyOf(keys, row.keyId)
  if (!key) return 'no_key'
  const wanted = make(key, row)
  return row.seal.length === wanted.length && timingSafeEqual(row.seal, wanted) ? 'right' : 'wrong'
}
