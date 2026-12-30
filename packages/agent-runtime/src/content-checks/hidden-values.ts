/**
 * Where the hidden values of a case are kept, so that the gateway can put them back into an action. The Runtime keeps them
 * in its database (`stored-hidden-values.ts`); this double keeps them in memory, for tests and for a single program.
 */

import type { ContentKind } from '../contracts/index.ts'
import { People } from './persons.ts'
import { LABELS, newTag, signOf } from './signs.ts'

export interface CaseRef {
  areaId: string
  /** The business case; for a run without one, the run. */
  caseId: string
}

export interface ValueToHide {
  kind: ContentKind
  /** Two spellings of one value have the same key (`sameValueKey`). */
  key: string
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
  /** Deletes the values of a case. Its signs stay in the record and mean nothing any more. */
  forget(ref: CaseRef): Promise<void>
}

interface CaseValues {
  tag: string
  counts: Map<ContentKind, number>
  signs: Map<string, string>
  values: Map<string, string>
  people: People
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
    if (!known) this.cases.set(this.key(ref), (known = { tag: this.tag(), counts: new Map(), signs: new Map(), values: new Map(), people: new People([], 0) }))
    const { tag, counts, signs, values: kept } = known
    return values.map(({ kind, key, value, isKept = true }) => {
      const id = `${kind}:${key}`
      const old = signs.get(id)
      if (old) return old
      const next = (counts.get(kind) ?? 0) + 1
      const { number, last } = kind === 'name' ? known.people.numberFor(value) : { number: next, last: next }
      const sign = signOf(kind, number, tag)
      counts.set(kind, last)
      signs.set(id, sign)
      if (isKept) kept.set(sign, value)
      return sign
    })
  }

  async valuesOf(ref: CaseRef, signs: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const kept = this.cases.get(this.key(ref))?.values
    return new Map(signs.flatMap((sign) => (kept?.has(sign) ? [[sign, kept.get(sign)!] as const] : [])))
  }

  async allOf(ref: CaseRef): Promise<ReadonlyMap<string, string>> {
    return new Map(this.cases.get(this.key(ref))?.values)
  }

  async forget(ref: CaseRef): Promise<void> {
    const known = this.cases.get(this.key(ref))
    if (!known) return
    // the tag and the counts stay: a new value must not get the sign of one that was deleted
    known.signs.clear()
    known.values.clear()
    known.people = new People([], known.counts.get('name') ?? 0)
  }
}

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
  async forget() {},
}
