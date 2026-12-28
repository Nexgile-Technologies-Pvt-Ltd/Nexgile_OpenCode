/**
 * The seal of a change of the organisation's rules in this Runtime (SAF-1, #2033). The file of a version has a signature too, but its key can be
 * taken out of the settings later, and the choice of an administrator and an end have none.
 */
import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { canonicalJson } from '../ledger/key.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import type { RulesRow } from '../store/index.ts'

type Unsealed<Row> = Row extends RulesRow ? Omit<Row, 'keyId' | 'seal'> : never

const keyOf = (keys: RuntimeKeys, id: string): Uint8Array | null => {
  const key = keys.keys.get(id)
  return key ? new Uint8Array(hkdfSync('sha256', key, new Uint8Array(0), 'rules of the organisation: seal', 32)) : null
}

function make(key: Uint8Array, row: Unsealed<RulesRow>): Uint8Array {
  const what = row.kind === 'version' ? [row.number, row.organization, row.digest, createHash('sha256').update(row.file).digest('hex')] : row.kind === 'choice' ? [row.takes] : []
  return new Uint8Array(createHmac('sha256', key).update(canonicalJson(['organization_rules', row.change, row.kind, ...what, row.by, row.reason, row.at.toISOString()])).digest())
}

export const sealRules = (keys: RuntimeKeys, row: Unsealed<RulesRow>): RulesRow => ({ ...row, keyId: keys.current, seal: make(keyOf(keys, keys.current)!, row) }) as RulesRow

/** `no_key`: nobody can say it, because the settings of this program do not have the key any more. */
export function checkRulesSeal(keys: RuntimeKeys, row: RulesRow): 'right' | 'wrong' | 'no_key' {
  const key = keyOf(keys, row.keyId)
  if (!key) return 'no_key'
  const wanted = make(key, row)
  return row.seal.length === wanted.length && timingSafeEqual(row.seal, wanted) ? 'right' : 'wrong'
}
