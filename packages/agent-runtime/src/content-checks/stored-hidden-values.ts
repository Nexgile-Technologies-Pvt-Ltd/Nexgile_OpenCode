/**
 * The hidden values of a case in the Runtime's database, encrypted. The signs are the same for every program of the
 * installation and after a restart.
 */
import type { ContentKind } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { type CaseMoveRow, forgetHiddenValues, getCaseMove, getHiddenValues, type HiddenKind, type HiddenValueRow, hideValues, listDaysOfCase, listHiddenValues, type NewHiddenValue, type NumberValues, type Store } from '../store/index.ts'
import { givenOf, isWorkedOut, newMove } from './days/kept.ts'
import { type CaseMove, type CaseRef, type HiddenValues, type ValueToHide, workedOutDays } from './hidden-values.ts'
import { numbersFor } from './numbers-of-values.ts'
import { createSealer, type Sealer } from './seal.ts'
import { newTag, signOf, signsIn } from './signs.ts'

export interface StoredHiddenValuesOptions {
  store: Store
  /** The keys of the Runtime from its settings (`readRuntimeKeys`). */
  keys: RuntimeKeys
  now?: () => Date
  /** By how many days those of a new case move. Without it: drawn for each. */
  moveOf?(): number
}

/** Where a value belongs: it opens nowhere else. */
export const aboutHiddenValue = (ref: CaseRef, kind: HiddenKind): string[] => ['hidden value', ref.areaId, ref.caseId, kind]

type Encrypted = { kind: HiddenKind } & Pick<HiddenValueRow, 'ciphertext' | 'keyId'>
/** A value as the case keeps it: of a date also what it means. Fails with `CannotDecrypt` when the settings lack the key, or the bytes were changed. */
export const openKeptValue = (sealer: Sealer, ref: CaseRef, { kind, ciphertext, keyId }: Encrypted): string => sealer.open({ bytes: ciphertext, keyId }, aboutHiddenValue(ref, kind))
/** What a sign stands for. Fails as `openKeptValue`. */
export const openHiddenValue = (sealer: Sealer, ref: CaseRef, row: Encrypted): string => givenOf(row.kind, openKeptValue(sealer, ref, row))

/** The same person and the same day keep one number in a case (`numbers-of-values.ts`). A value whose key is not here belongs to nothing that comes later. */
const numbersOf = (sealer: Sealer, ref: CaseRef, values: readonly ValueToHide[]): NumberValues => (kind, known, last) => {
  const numbers = numbersFor(kind, known.map((row) => ({ number: row.number, value: keptIn(sealer, ref, row) })), last)
  return (index) => numbers.numberFor(values[index]!.value)
}

function keptIn(sealer: Sealer, ref: CaseRef, row: HiddenValueRow): string | null {
  try {
    return openKeptValue(sealer, ref, row) || null
  } catch {
    return null
  }
}

/** What stands in the row of a value that nobody keeps: nothing. No hidden value is empty, so such a sign is one that means nothing any more. */
export const NOT_KEPT = ''

export function storedHiddenValues({ store, keys, now = () => new Date(), moveOf = newMove }: StoredHiddenValuesOptions): HiddenValues {
  const sealer = createSealer(keys)
  const moveIn = (ref: CaseRef, row: CaseMoveRow | null): CaseMove | null => (row ? { tag: row.tag, days: Number(openKeptValue(sealer, ref, { kind: 'moved_by', ...row })) } : null)
  const movedBy = async (ref: CaseRef, { make }: { make: boolean }): Promise<CaseMove | null> => {
    const known = await store.inArea(ref.areaId, (tx) => getCaseMove(tx, ref.caseId), 'hidden_values.move')
    if (known || !make) return moveIn(ref, known)
    const [value, about] = [String(moveOf()), aboutHiddenValue(ref, 'moved_by')]
    const sealed = sealer.seal(value, about)
    // two programs that make one at the same moment get the same
    return moveIn(ref, await store.inArea(ref.areaId, (tx) => getCaseMove(tx, ref.caseId, { digest: sealer.digests(value, about)[0]!, ciphertext: sealed.bytes, keyId: sealed.keyId, at: now() }), 'hidden_values.move_from_now'))
  }
  return {
    movedBy,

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
      const known = await store.inArea(ref.areaId, (tx) => hideValues(tx, { caseId: ref.caseId, tag: newTag(), values: wanted, numberValues: numbersOf(sealer, ref, all), at: now() }), 'hidden_values.hide')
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
      // a day that a model has worked out from the days of the case
      if (refs.some(({ kind, number }) => kind === 'date' && isWorkedOut(number))) for (const [sign, day] of workedOutDays([...wanted], await movedBy(ref, { make: false }))) values.set(sign, day)
      return values
    },

    async daysOf(ref, most) {
      const rows = await store.inArea(ref.areaId, (tx) => listDaysOfCase(tx, ref.caseId, most), 'hidden_values.days')
      return new Map(rows.map((row): [string, string] => [signOf(row.kind, row.number, row.tag), openKeptValue(sealer, ref, row)]).filter(([, value]) => value !== NOT_KEPT))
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
