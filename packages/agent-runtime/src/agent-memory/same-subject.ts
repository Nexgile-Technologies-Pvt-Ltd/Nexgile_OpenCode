/** Which memories are about the same customer or person: that of each agent, and that of programs. */
import { listMemoriesAbout, type MemoryRow, ownerField, sameHiddenOwner, type AreaTx } from '../store/index.ts'
import { HIDDEN } from './memory.ts'
import { fieldsLike, type MemoryRules } from './owners.ts'

/** The memories of every agent and of programs about whom this one is, itself among them. One for all cases of the area is about nobody. */
export async function memoriesLike(tx: AreaTx, memory: MemoryRow, rules: MemoryRules | null): Promise<MemoryRow[]> {
  const { field, subject } = memory
  if (field === null || field === ownerField('area')) return [memory]
  if (subject.startsWith(HIDDEN)) return sameHiddenOwner(tx, memory)
  // `customer` of one package is `customer_id` of another, as the settings say, and an address has any letters
  return listMemoriesAbout(tx, (rules ? fieldsLike(rules, field) : [field]).map((one) => ({ field: one, subject, anyCase: one === ownerField('person') || field === ownerField('person') })))
}
