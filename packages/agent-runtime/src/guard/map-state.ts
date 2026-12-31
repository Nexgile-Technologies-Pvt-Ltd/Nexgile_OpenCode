/**
 * What the signs of one talk stand for (GRD-6): its letters, how many of each kind there are, and the values. It is written down as one locked piece, here or
 * with the program, so nothing of it can be read or changed on its way. The same value has the same sign, and the same person one number, as in a case.
 */
import type { ContentKind } from '../contracts/index.ts'
import type { HiddenValues, ValueToHide } from '../content-checks/hidden-values.ts'
import { People } from '../content-checks/persons.ts'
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
}

export class MapState implements HiddenValues {
  private readonly signs = new Map<string, string>()
  private readonly known = new Map<string, string>()
  private people: People | null = null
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
      if (kind === 'name') this.people ??= new People(kept.flatMap(([of, number, , name]) => (of === 'name' ? [{ number, name }] : [])), counts.name ?? 0)
      const next = (counts[kind] ?? 0) + 1
      const { number, last } = kind === 'name' ? this.people!.numberFor(value) : { number: next, last: next }
      counts[kind] = last
      kept.push([kind, number, key, isKept ? value : null])
      this.isChanged = true
      return this.keep(kind, number, key, isKept ? value : null)
    })
  }

  async signsFor(_ref: unknown, values: readonly ValueToHide[]): Promise<string[]> {
    return this.hide(values)
  }
  async valuesOf(_ref: unknown, signs: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return new Map(signs.flatMap((sign) => (this.known.has(sign) ? [[sign, this.known.get(sign)!] as const] : [])))
  }
  async allOf(): Promise<ReadonlyMap<string, string>> {
    return new Map(this.known)
  }
  async forget(): Promise<void> {
    throw new Error('A map ends as a whole.')
  }
}
