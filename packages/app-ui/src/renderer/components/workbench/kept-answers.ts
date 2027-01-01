/** The answers of the model for places where somebody types (SHW-7): the same place, or a place that typing along the answer leads to, is not asked again. */
export interface AskedPlace {
  path: string
  /** Where the cursor is in the whole file; `before` can begin later. */
  offset: number
  before: string
  after: string
}

const MOST = 60

export class KeptAnswers {
  private entries: (AskedPlace & { text: string })[] = []

  add(place: AskedPlace, text: string): void {
    this.entries = [{ ...place, text }, ...this.entries.filter(one => one.path !== place.path || one.offset !== place.offset)].slice(0, MOST)
  }

  /** What comes next here; empty: the model had nothing. Null: it was not asked. */
  find({ path, offset, before, after }: AskedPlace): string | null {
    for (const one of this.entries) {
      const typed = offset - one.offset
      if (one.path !== path || typed < 0 || (typed > 0 && typed >= one.text.length) || one.after !== after) continue
      if (typed > 0 && before.slice(-typed) !== one.text.slice(0, typed)) continue
      const was = before.slice(0, before.length - typed)
      // Both can be cut at their beginning
      if (one.before.endsWith(was) || was.endsWith(one.before)) return one.text.slice(typed)
    }
    return null
  }

  forget(path: string): void {
    this.entries = this.entries.filter(one => one.path !== path)
  }

  clear(): void {
    this.entries = []
  }
}
