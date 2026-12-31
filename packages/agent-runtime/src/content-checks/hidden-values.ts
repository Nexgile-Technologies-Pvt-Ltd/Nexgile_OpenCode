/**
 * Where the hidden values of a case are kept, so that the gateway can put them back into an action. The Runtime keeps them
 * in its database (`stored-hidden-values.ts`); this double keeps them in memory, for tests and for a single program.
 */

import type { ContentKind } from '../contracts/index.ts'
import { givenOf, isWorkedOut, newMove, trueDay } from './days/kept.ts'
import { numbersFor, type Numbers } from './numbers-of-values.ts'
import { HAS_SPELLINGS } from './persons.ts'
import { LABELS, newTag, signOf, signsIn } from './signs.ts'

export interface CaseRef {
  areaId: string
  /** The business case; for a run without one, the run. */
  caseId: string
}

export interface ValueToHide {
  kind: ContentKind
  /** Two spellings of one value have the same key (`sameValueKey`). */
  key: string
  /** Of a date also what it means (`days/kept.ts`). */
  value: string
  /** False: only its sign is given, and what stood there is kept nowhere. The same value has the same sign all the same. */
  isKept?: boolean
}

export interface HiddenValues {
  /**
   * The signs for these values, in their order. A value that the case knows keeps its sign, also when two programs ask at the
   * same moment and after a restart. The value is kept as the first one was given. Names of the same person have the same number, and each
   * spelling a sign of its own (`persons.ts`).
   */
  signsFor(ref: CaseRef, values: readonly ValueToHide[]): Promise<string[]>
  /** The true values of signs of this case. A sign that it does not know, of another case or of an area, is left out. */
  valuesOf(ref: CaseRef, signs: readonly string[]): Promise<ReadonlyMap<string, string>>
  /** All that the case hides, by its sign. */
  allOf(ref: CaseRef): Promise<ReadonlyMap<string, string>>
  /**
   * By how many days a model reads the days of this case (`days/kept.ts`). All of them move by the same number, from the first one on. `make`: gives the case
   * one. Null: it has none, or its values were deleted. `valuesOf` knows it too, for a day that a model has worked out.
   */
  movedBy(ref: CaseRef, asked: { make: boolean }): Promise<CaseMove | null>
  /** The days of the case by their signs, as they are kept (`days/kept.ts`), the newest first, at most so many. */
  daysOf(ref: CaseRef, most: number): Promise<ReadonlyMap<string, string>>
  /** Deletes the values of a case. Its signs stay in the record and mean nothing any more. */
  forget(ref: CaseRef): Promise<void>
}

export interface CaseMove {
  /** The letters of the case. */
  tag: string
  days: number
}

interface CaseValues {
  tag: string
  counts: Map<ContentKind, number>
  signs: Map<string, string>
  values: Map<string, string>
  numbers: Partial<Record<ContentKind, Numbers>>
  move: number | null
}

export class MemoryHiddenValues implements HiddenValues {
  private readonly cases = new Map<string, CaseValues>()

  constructor(private readonly tag: () => string = newTag) {}

  private key({ areaId, caseId }: CaseRef): string {
    return JSON.stringify([areaId, caseId])
  }

  async signsFor(ref: CaseRef, values: readonly ValueToHide[]): Promise<string[]> {
    if (values.length === 0) return []
    let known = this.cases.get(this.key(ref))
    if (!known) this.cases.set(this.key(ref), (known = { tag: this.tag(), counts: new Map(), signs: new Map(), values: new Map(), numbers: {}, move: null }))
    const { tag, counts, signs, values: kept } = known
    return values.map(({ kind, key, value, isKept = true }) => {
      const id = `${kind}:${key}`
      const old = signs.get(id)
      if (old) return old
      const next = (counts.get(kind) ?? 0) + 1
      const { number, last } = HAS_SPELLINGS.has(kind) ? (known.numbers[kind] ??= numbersFor(kind, [], 0)).numberFor(value) : { number: next, last: next }
      const sign = signOf(kind, number, tag)
      counts.set(kind, last)
      signs.set(id, sign)
      if (isKept) kept.set(sign, value)
      return sign
    })
  }

  async valuesOf(ref: CaseRef, signs: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const known = this.cases.get(this.key(ref))
    if (!known) return new Map()
    const move = known.move === null ? null : { tag: known.tag, days: known.move }
    return new Map([...signs.flatMap((sign) => (known.values.has(sign) ? [[sign, given(sign, known.values.get(sign)!)] as const] : [])), ...workedOutDays(signs, move)])
  }

  async allOf(ref: CaseRef): Promise<ReadonlyMap<string, string>> {
    return new Map([...(this.cases.get(this.key(ref))?.values ?? [])].map(([sign, kept]) => [sign, given(sign, kept)]))
  }

  async movedBy(ref: CaseRef, { make }: { make: boolean }): Promise<CaseMove | null> {
    const known = this.cases.get(this.key(ref))
    if (!known) return null
    if (make) known.move ??= newMove()
    return known.move === null ? null : { tag: known.tag, days: known.move }
  }

  async daysOf(ref: CaseRef, most: number): Promise<ReadonlyMap<string, string>> {
    return new Map([...(this.cases.get(this.key(ref))?.values ?? [])].filter(([sign]) => isDate(sign)).slice(-most).reverse())
  }

  async forget(ref: CaseRef): Promise<void> {
    const known = this.cases.get(this.key(ref))
    if (!known) return
    // the tag and the counts stay: a new value must not get the sign of one that was deleted
    known.signs.clear()
    known.values.clear()
    known.numbers = Object.fromEntries([...HAS_SPELLINGS].map((kind) => [kind, numbersFor(kind, [], known.counts.get(kind) ?? 0)]))
    known.move = null
  }
}

const isDate = (sign: string): boolean => sign.startsWith(`[${LABELS.date} `)
/** What a sign of these signs stands for, as it stood in the text. */
export const given = (sign: string, kept: string): string => givenOf(isDate(sign) ? 'date' : '', kept)

/** The signs among these of days that a model has worked out, with the true ones. */
export function workedOutDays(signs: readonly string[], move: CaseMove | null): Array<[sign: string, day: string]> {
  if (move === null) return []
  return signs.flatMap((sign) => signsIn(sign).flatMap((one): Array<[string, string]> => {
    if (one.kind !== 'date' || !isOfWorkedOut(one, move.tag)) return []
    const day = trueDay(one, move.days)
    return day === undefined ? [] : [[sign, day]]
  }))
}
/** The letters have to be those of the case: nobody else can have been given its days. */
const isOfWorkedOut = ({ number, sign }: { number: number; sign: string }, tag: string): boolean => isWorkedOut(number) && sign.startsWith(`${signOf('date', number, tag).slice(0, -1)} `)

/**
 * For texts that belong to no case, such as the documents that a model of a vendor turns into vectors: each value gets a sign that only says what
 * stood there, and nothing is kept.
 */
export const forgottenValues: HiddenValues = {
  async signsFor(_ref, values) {
    return values.map(({ kind }) => `[${LABELS[kind]}]`)
  },
  async valuesOf() {
    return new Map()
  },
  async allOf() {
    return new Map()
  },
  async movedBy() {
    return null
  },
  async daysOf() {
    return new Map()
  },
  async forget() {},
}
