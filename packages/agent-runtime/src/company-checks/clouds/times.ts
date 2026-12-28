/** How long a service took for the last texts, as this program has seen it: for the page of the area. */
const KEPT = 100

export class Times {
  private readonly of = new Map<string, number[]>()

  add(id: string, ms: number): void {
    const all = this.of.get(id) ?? []
    this.of.set(id, all)
    all.push(ms)
    if (all.length > KEPT) all.shift()
  }

  /** The one in the middle: one slow answer changes nothing. Null: it was not asked since the program started. */
  middleOf(id: string): number | null {
    const all = (this.of.get(id) ?? []).toSorted((a, b) => a - b)
    return all.length === 0 ? null : Math.round(all[Math.floor(all.length / 2)]!)
  }
}
