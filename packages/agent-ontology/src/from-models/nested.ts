/** What the readers of all formats need for parts that are made of other parts: names that are there once, and numbers that stand in other numbers. */
import type { Translated } from './model.ts'
import { Notes, type Columns } from './scope.ts'
import type { ColumnName } from './tree.ts'
import { Untold } from './why.ts'

/** So many numbers that are each made of the next one. */
const DEEPEST = 100

/** Each number is translated once, also when many others are made of it, and one that is made of itself says so. */
export class Nested<Of extends object> {
  /** The numbers that are being translated, from the outside to the inside. */
  private readonly begun = new Set<Of>()
  private readonly ready = new WeakMap<Columns, Map<Of, { made: Translated; notes: Notes['all'] }>>()

  of(number: Of, name: string, columns: Columns, notes: Notes, make: (notes: Notes) => Translated): Translated {
    if (this.begun.has(number)) throw new Untold('circle', name)
    if (this.begun.size >= DEEPEST) throw new Untold('too_large')
    const ready = this.ready.get(columns) ?? new Map<Of, { made: Translated; notes: Notes['all'] }>()
    this.ready.set(columns, ready)
    let one = ready.get(number)
    if (!one) {
      const own = new Notes()
      this.begun.add(number)
      try { one = { made: make(own), notes: own.all } } finally { this.begun.delete(number) }
      ready.set(number, one)
    }
    for (const { code, name: what } of one.notes) notes.add(code, what)
    return one.made
  }
}

/** Names that are there once: the second "orders" is "orders (2)". */
export class Ids {
  private readonly used = new Map<string, number>()
  for(name: string): string {
    const before = this.used.get(name)
    if (before === undefined) { this.used.set(name, 1); return name }
    let at = before + 1
    while (this.used.has(`${name} (${at})`)) at++
    this.used.set(name, at)
    return this.for(`${name} (${at})`)
  }
}

/** The day by which all parts of a number count. */
export function sameDay(parts: readonly Translated[], notes: Notes): ColumnName | null {
  const days = parts.map(({ day }) => day)
  const [first] = days
  if (!first) return null
  const others = new Map(days.flatMap((day) => (day ? [[JSON.stringify(day), day.field] as const] : [])))
  if (others.size > 1) { notes.add('several_days', [...others.values()].join(', ')); return null }
  return days.every((day) => day !== null) ? first : null
}
