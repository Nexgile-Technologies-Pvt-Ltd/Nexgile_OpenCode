/**
 * The hidden values of a case in the Runtime's database, encrypted. The signs are the same for every program of the
 * installation and after a restart.
 */
import type { ContentKind } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { forgetHiddenValues, getHiddenValues, type HiddenValueRow, hideValues, listHiddenValues, type NewHiddenValue, type NumberPeople, type Store } from '../store/index.ts'
import type { CaseRef, HiddenValues, ValueToHide } from './hidden-values.ts'
import { createSealer, type Sealer } from './seal.ts'
import { People } from './persons.ts'
import { newTag, signOf, signsIn } from './signs.ts'

export interface StoredHiddenValuesOptions {
  store: Store
  /** The keys of the Runtime from its settings (`readRuntimeKeys`). */
  keys: RuntimeKeys
  now?: () => Date
}

/** Where a value belongs: it opens nowhere else. */
export const aboutHiddenValue = (ref: CaseRef, kind: ContentKind): string[] => ['hidden value', ref.areaId, ref.caseId, kind]

/** What a sign stands for. Fails with `CannotDecrypt` when the settings lack the key, or the bytes were changed. */
export const openHiddenValue = (sealer: Sealer, ref: CaseRef, { kind, ciphertext, keyId }: Pick<HiddenValueRow, 'kind' | 'ciphertext' | 'keyId'>): string => sealer.open({ bytes: ciphertext, keyId }, aboutHiddenValue(ref, kind))

/** The same person keeps one number in a case (`persons.ts`). A name whose key is not here belongs to nobody that comes later. */
const peopleOf = (sealer: Sealer, ref: CaseRef, values: readonly ValueToHide[]): NumberPeople => (known, last) => {
  const people = new People(known.map((row) => ({ number: row.number, name: nameIn(sealer, ref, row) })), last)
  return (index) => people.numberFor(values[index]!.value)
}

function nameIn(sealer: Sealer, ref: CaseRef, row: HiddenValueRow): string | null {
  try {
    return openHiddenValue(sealer, ref, row) || null
  } catch {
    return null
  }
}

/** What stands in the row of a value that nobody keeps: nothing. No hidden value is empty, so such a sign is one that means nothing any more. */
export const NOT_KEPT = ''

export function storedHiddenValues({ store, keys, now = () => new Date() }: StoredHiddenValuesOptions): HiddenValues {
  const sealer = createSealer(keys)
  return {
    async signsFor(ref, values) {
      if (values.length === 0) return []
      const idOf = ({ kind, key }: ValueToHide) => `${kind}:${key}`
      const first = new Map<string, ValueToHide>()
      for (const value of values) if (!first.has(idOf(value))) first.set(idOf(value), value)
      const all = [...first.values()]
      const wanted = all.map(({ kind, key, value, isKept = true }): NewHiddenValue => {
        const sealed = sealer.seal(isKept ? value : NOT_KEPT, aboutHiddenValue(ref, kind))
        return { kind, digests: sealer.digests(key, aboutHiddenValue(ref, kind)), ciphertext: sealed.bytes, keyId: sealed.keyId }
      })
      const known = await store.inArea(ref.areaId, (tx) => hideValues(tx, { caseId: ref.caseId, tag: newTag(), values: wanted, numberPeople: peopleOf(sealer, ref, all), at: now() }), 'hidden_values.hide')
      const signs = new Map([...first.keys()].map((id, i) => [id, signOf(known.values[i]!.kind, known.values[i]!.number, known.tag)]))
      return values.map((value) => signs.get(idOf(value))!)
    },

    async valuesOf(ref, signs) {
      const wanted = new Set(signs)
      const refs = [...wanted].flatMap((sign) => signsIn(sign).map(({ kind, number }) => ({ kind, number })))
      if (refs.length === 0) return new Map()
      const rows = await store.inArea(ref.areaId, (tx) => getHiddenValues(tx, ref.caseId, refs), 'hidden_values.read')
      const values = new Map<string, string>()
      for (const row of rows) {
        const sign = signOf(row.kind, row.number, row.tag)
        // the number alone is no sign: the letters of the case have to fit too
        const value = wanted.has(sign) ? openHiddenValue(sealer, ref, row) : NOT_KEPT
        if (value !== NOT_KEPT) values.set(sign, value)
      }
      return values
    },

    async allOf(ref) {
      const rows = await store.inArea(ref.areaId, (tx) => listHiddenValues(tx, ref.caseId), 'hidden_values.all')
      return new Map(rows.map((row): [string, string] => [signOf(row.kind, row.number, row.tag), openHiddenValue(sealer, ref, row)]).filter(([, value]) => value !== NOT_KEPT))
    },

    async forget(ref) {
      await store.inArea(ref.areaId, (tx) => forgetHiddenValues(tx, ref.caseId), 'hidden_values.forget')
    },
  }
}
