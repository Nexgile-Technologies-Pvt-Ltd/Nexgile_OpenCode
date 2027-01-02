/** Which memories are about the same customer or person: that of each agent, and that of programs. */
import { listMemoriesAbout, type MemoryRow, ownerField, type ProgramOwnerRow, sameHiddenOwner, type AreaTx } from '../store/index.ts'
import { HIDDEN } from './memory.ts'
import { fieldsLike, type MemoryRules, ownerKinds } from './owners.ts'

/** As whom programs know this owner. `subjectsIn` gives what stands in the place of the owner in a field of an input. */
export const programOwner = (rules: MemoryRules, kind: string, isHidden: boolean, subjectsIn: (field: string) => string[]): ProgramOwnerRow => ({
  field: ownerField(kind),
  subjects: subjectsIn(ownerField(kind)),
  sameAs: isHidden ? (ownerKinds(rules).find(({ name }) => name === kind)?.fields ?? []).flatMap((field) => subjectsIn(field).map((subject) => ({ field, subject }))) : null,
})

/** The memories of every agent and of programs about whom this one is, itself among them. One for all cases of the area is about nobody. */
export async function memoriesLike(tx: AreaTx, memory: MemoryRow, rules: MemoryRules | null): Promise<MemoryRow[]> {
  const { field, subject } = memory
  if (field === null || field === ownerField('area')) return [memory]
  if (subject.startsWith(HIDDEN)) return sameHiddenOwner(tx, memory)
  // `customer` of one package is `customer_id` of another, as the settings say, and an address has any letters
  return listMemoriesAbout(tx, (rules ? fieldsLike(rules, field) : [field]).map((one) => ({ field: one, subject, anyCase: one === ownerField('person') || field === ownerField('person') })))
}
