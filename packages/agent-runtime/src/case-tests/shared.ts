/**
 * What the cases of one set have together (EVA-6): the same person, order and address has the same made-up one in every test of the set, so that
 * somebody who goes through them recognises who is who. It is only held while a set is worked on: each test keeps what stands in its own case, and
 * nothing of another one.
 */
import { MadeUpNames } from './names.ts'
import { FormsOfNumbers } from './numbers.ts'
import type { ReplacerState } from './replace.ts'

export class SharedValues {
  /** The words of all cases, without accents: no made-up value is one of them. */
  readonly own = new Set<string>()
  readonly names = new MadeUpNames([], (word) => this.own.has(word))
  /** The made-up number of each phone, without its country. */
  readonly phones = new Map<number, string>()
  /** Whose each made-up value is. */
  readonly owners = new Map<string, string>()
  /** The whole numbers of fields, in the order of the real ones. */
  readonly inOrder = new Map<string, string>()
  /** How the numbers of customers, orders and letters look in these cases. */
  readonly forms = new FormsOfNumbers()
  private readonly counts = new Map<string, { all: Map<string, number>; most: number }>()

  constructor(states: Iterable<Pick<ReplacerState, 'names' | 'counts' | 'phones'>> = []) {
    for (const { names, counts, phones } of states) {
      for (const [word, made] of names) this.names.know(word, made)
      for (const [kind, all] of Object.entries(counts)) for (const [key, n] of Object.entries(all)) this.know(kind, key, n)
      for (const [n, made] of phones) this.phones.set(n, made)
    }
  }

  /** Whole numbers of fields get made-up ones in the same order: a workflow takes the letters after the last one. */
  putInOrder(found: Iterable<string>): void {
    const open = [...new Set(found)].filter((one) => !this.inOrder.has(one))
    for (const same of Map.groupBy(open, (one) => `${one.length} ${one.startsWith('0')}`).values()) {
      const { length } = same[0]!
      const least = same[0]!.startsWith('0') ? 0 : 10 ** (length - 1)
      const made = this.roomFor(same.length, length, least)
      for (const [index, real] of same.toSorted((a, b) => (a < b ? -1 : 1)).slice(0, made.length).entries()) {
        this.inOrder.set(real, made[index]!)
        this.owners.set(`id\n${made[index]!}`, real)
      }
    }
  }
  /** Numbers of this length, one after the other, none of which a case has. When there is no room, each value counts by itself. */
  private roomFor(count: number, length: number, least: number): string[] {
    for (let begin = least; begin + count < 10 ** length; begin += count) {
      const made = Array.from({ length: count }, (_, index) => String(begin + index + 1).padStart(length, '0'))
      if (!made.some((one) => this.own.has(one) || this.owners.has(`id\n${one}`))) return made
    }
    return []
  }

  /** The number of a value among those of its kind, always the same one. */
  count(kind: string, key: string): number {
    return this.counts.get(kind)?.all.get(key) ?? this.next(kind, key)
  }
  /** Another number for the same value: the one before gave something that is there already. */
  next(kind: string, key: string): number {
    return this.know(kind, key, (this.counts.get(kind)?.most ?? 0) + 1)
  }
  private know(kind: string, key: string, n: number): number {
    let of = this.counts.get(kind)
    if (!of) this.counts.set(kind, (of = { all: new Map(), most: 0 }))
    of.all.set(key, n)
    of.most = Math.max(of.most, n)
    return n
  }
}
