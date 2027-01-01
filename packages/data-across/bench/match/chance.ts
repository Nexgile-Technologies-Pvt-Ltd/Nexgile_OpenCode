/** Chance that is the same each time for the same number (mulberry32). */
export class Chance {
  constructor(private state: number) {}
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  is(share: number): boolean { return this.next() < share }
  below(most: number): number { return Math.floor(this.next() * most) }
  between(from: number, to: number): number { return from + this.below(to - from + 1) }
  one<T>(of: readonly T[]): T { return of[this.below(of.length)]! }
  /** The ones in front far more often, as with the names of people. */
  often<T>(of: readonly T[]): T { return of[Math.min(of.length - 1, Math.floor(of.length * this.next() ** 1.9))]! }
  shuffled<T>(of: readonly T[]): T[] {
    const all = [...of]
    for (let at = all.length - 1; at > 0; at--) { const other = this.below(at + 1); [all[at], all[other]] = [all[other]!, all[at]!] }
    return all
  }
}
