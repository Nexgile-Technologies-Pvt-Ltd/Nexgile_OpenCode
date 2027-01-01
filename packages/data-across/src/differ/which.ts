/**
 * Which row of another system stands for a record, where the map says it (`moved_to`, `first_by` of a part of a thing): the same one that counts in an answer (`PlanFirst`). Otherwise a letter
 * that came later would be held against the answer, and a customer with a new number would be missed. Pure.
 */
import type { CommonKey } from '@nexgile/agent-spec/asked'
import { parseExact } from '@nexgile/agent-spec/expr'
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import type { Row } from '../join/index.ts'

/** Places in the rows of this system. */
export interface WhichRow {
  key: CommonKey
  keyAt: readonly number[]
  /** Those fields of the key, and the one with the new number, that hold numbers. */
  numbers: ReadonlySet<string>
  /** Where the new number of a row stands that got one. */
  movedAt: number | null
  /** Where the day or the time stands by which a row is the first. */
  byAt: number | null
  /** Its own key, by which one of two rows of the same time comes first. */
  then: ReadonlyArray<{ at: number; isNumber: boolean }>
}
/** The rows that count, by the common key. `isBetter`: between two rows of which the map says nothing. */
export class RowsThatCount {
  private readonly rows = new Map<string, { row: Row; hasMoved: boolean }>()
  /** Of records with several rows of which the map does not say which one counts: the others. */
  private readonly others = new Map<string, Row[]>()
  private readonly ownKey: (values: ReadonlyArray<string | null>) => string | null
  private readonly newKey: ((values: ReadonlyArray<string | null>) => string | null) | null
  constructor(private readonly which: WhichRow, private readonly wanted: { has: (key: string) => boolean }, private readonly isBetter: (row: Row, than: Row) => boolean) {
    const { key, numbers } = which
    this.ownKey = commonKeyMaker(key.fields, key.rule, numbers)
    this.newKey = key.moved === undefined ? null : commonKeyMaker([key.moved], key.rule, numbers)
  }

  /** `without`: nobody knows whose row it is. `other`: it belongs to none of those that are wanted. `twice`: there was one of this record already, and one of the two counts. */
  add(row: Row): 'without' | 'other' | 'first' | 'twice' {
    const { keyAt, movedAt } = this.which
    const own = this.ownKey(keyAt.map((at) => row[at] ?? null))
    const key = (movedAt === null ? null : this.newKey!([row[movedAt] ?? null])) ?? own
    if (key === null) return 'without'
    if (!this.wanted.has(key)) return 'other'
    const [one, before] = [{ row, hasMoved: own !== key }, this.rows.get(key)]
    const isOne = !before || this.isFirst(one, before)
    if (isOne) this.rows.set(key, one)
    if (before && this.isOpen) { const more = this.others.get(key); const left = isOne ? before.row : row; if (more) more.push(left); else this.others.set(key, [left]) }
    return before ? 'twice' : 'first'
  }
  get(key: string): Row | undefined { return this.rows.get(key)?.row }
  /** All of a record's rows, where the map does not say which one counts, and otherwise that one. */
  all(key: string): readonly Row[] { const one = this.get(key); return one === undefined ? [] : [one, ...(this.others.get(key) ?? [])] }
  has(key: string): boolean { return this.rows.has(key) }
  get size(): number { return this.rows.size }
  keys(): IterableIterator<string> { return this.rows.keys() }

  private get isOpen(): boolean { const { moved, firstBy } = this.which.key; return moved === undefined && firstBy === undefined }
  private isFirst(one: { row: Row; hasMoved: boolean }, than: { row: Row; hasMoved: boolean }): boolean {
    const { byAt, then } = this.which
    if (this.isOpen) return this.isBetter(one.row, than.row)
    if (one.hasMoved !== than.hasMoved) return than.hasMoved
    for (const { at, isNumber } of [...(byAt === null ? [] : [{ at: byAt, isNumber: false }]), ...then]) {
      const order = compare(one.row[at] ?? null, than.row[at] ?? null, isNumber)
      if (order !== 0) return order < 0
    }
    return false
  }
}
/** A row without a day comes last. */
function compare(one: string | null, other: string | null, isNumber: boolean): number {
  if (one === other) return 0
  if (one === null || other === null) return one === null ? 1 : -1
  const [mine, theirs] = isNumber ? [parseExact(one), parseExact(other)] : [null, null]
  if (mine && theirs) { const [left, right] = [mine.num * theirs.den, theirs.num * mine.den]; return left === right ? 0 : left < right ? -1 : 1 }
  return one < other ? -1 : 1
}
