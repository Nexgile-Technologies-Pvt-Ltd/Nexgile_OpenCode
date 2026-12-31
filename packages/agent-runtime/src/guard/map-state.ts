/**
 * What the signs of one talk stand for (GRD-6): its letters, how many of each kind there are, and the values. It is written down as one locked piece, here or
 * with the program, so nothing of it can be read or changed on its way. The same value has the same sign, and the same person one number, as in a case.
 */
import type { ContentKind } from '../contracts/index.ts'
import { newMove } from '../content-checks/days/kept.ts'
import { type CaseMove, given, type HiddenValues, type ValueToHide, workedOutDays } from '../content-checks/hidden-values.ts'
import { type Numbers, numbersFor } from '../content-checks/numbers-of-values.ts'
import { HAS_SPELLINGS } from '../content-checks/persons.ts'
import { newTag, signOf } from '../content-checks/signs.ts'

export const MOST_VALUES = 10_000
/** A talk with more values than this cannot go on: a new one has to begin. */
export class MapFull extends Error {}

/** `value`: null, when nobody keeps it. */
type Kept = [kind: ContentKind, number: number, key: string, value: string | null]
export interface WrittenMap {
  v: 1
  tag: string
  counts: Partial<Record<ContentKind, number>>
  values: Kept[]
  /** Something in the talk looked like an order from outside. */
  order?: true
  /** By how many days a model reads the days of the talk (`content-checks/days/kept.ts`). */
  movedBy?: number
}

export class MapState implements HiddenValues {
  private readonly signs = new Map<string, string>()
  private readonly known = new Map<string, string>()
  private readonly numbers: Partial<Record<ContentKind, Numbers>> = {}
  /** Something of it has to be written down. */
  isChanged = false

  private constructor(private readonly written: WrittenMap) {
    for (const [kind, number, key, value] of written.values) this.keep(kind, number, key, value)
  }

  static begin = (tag = newTag()): MapState => new MapState({ v: 1, tag, counts: {}, values: [] })
  static read = (text: string): MapState => new MapState(JSON.parse(text) as WrittenMap)
  write = (): string => JSON.stringify(this.written)

  get isEmpty(): boolean {
    return this.written.values.length === 0 && !this.written.order
  }
  get holdsOrder(): boolean {
    return this.written.order === true
  }
  noteOrder(): void {
    if (this.written.order) return
    this.written.order = true
    this.isChanged = true
  }

  private keep(kind: ContentKind, number: number, key: string, value: string | null): string {
    const sign = signOf(kind, number, this.written.tag)
    this.signs.set(`${kind}:${key}`, sign)
    if (value !== null) this.known.set(sign, value)
    return sign
  }

  /** The sign of a value that the talk has already. */
  signOf = ({ kind, key }: Pick<ValueToHide, 'kind' | 'key'>): string | undefined => this.signs.get(`${kind}:${key}`)

  hide(values: readonly ValueToHide[]): string[] {
    const { counts, values: kept } = this.written
    return values.map((one) => {
      const old = this.signOf(one)
      if (old) return old
      if (kept.length >= MOST_VALUES) throw new MapFull()
      const { kind, key, value, isKept = true } = one
      const numbers = HAS_SPELLINGS.has(kind) && (this.numbers[kind] ??= numbersFor(kind, kept.flatMap(([of, number, , before]) => (of === kind ? [{ number, value: before }] : [])), counts[kind] ?? 0))
      const next = (counts[kind] ?? 0) + 1
      const { number, last } = numbers ? numbers.numberFor(value) : { number: next, last: next }
      counts[kind] = last
      kept.push([kind, number, key, isKept ? value : null])
      this.isChanged = true
      return this.keep(kind, number, key, isKept ? value : null)
    })
  }

  /** By how many days those of this talk are moved. Null: nothing of it was hidden yet. */
  move(make: boolean): CaseMove | null {
    if (make && this.written.movedBy === undefined && this.written.values.length > 0) {
      this.written.movedBy = newMove()
      this.isChanged = true
    }
    return this.written.movedBy === undefined ? null : { tag: this.written.tag, days: this.written.movedBy }
  }

  async signsFor(_ref: unknown, values: readonly ValueToHide[]): Promise<string[]> {
    return this.hide(values)
  }
  async valuesOf(_ref: unknown, signs: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return new Map([...signs.flatMap((sign) => (this.known.has(sign) ? [[sign, given(sign, this.known.get(sign)!)] as const] : [])), ...workedOutDays(signs, this.move(false))])
  }
  async allOf(): Promise<ReadonlyMap<string, string>> {
    return new Map([...this.known].map(([sign, kept]) => [sign, given(sign, kept)]))
  }
  async movedBy(_ref: unknown, { make }: { make: boolean }): Promise<CaseMove | null> {
    return this.move(make)
  }
  async daysOf(_ref: unknown, most: number): Promise<ReadonlyMap<string, string>> {
    return new Map(this.written.values.flatMap(([kind, number, , value]) => (kind === 'date' && value !== null ? [[signOf(kind, number, this.written.tag), value] as const] : [])).slice(-most).reverse())
  }
  async forget(): Promise<void> {
    throw new Error('A map ends as a whole.')
  }
}
