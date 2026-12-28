/** For each area one work at a time. Whoever asks while it goes on has it done once more after that. */
export class Ones {
  private readonly going = new Map<string, { again: boolean; end: Promise<void> }>()
  constructor(private readonly signal: AbortSignal) {}

  async run(areaId: string, work: () => Promise<void>): Promise<void> {
    const known = this.going.get(areaId)
    if (known) {
      known.again = true
      return known.end
    }
    const one = { again: true, end: Promise.resolve() }
    this.going.set(areaId, one)
    one.end = (async () => {
      while (one.again && !this.signal.aborted) {
        one.again = false
        await work()
      }
      this.going.delete(areaId)
    })()
    return one.end
  }

  async all(): Promise<void> {
    await Promise.all([...this.going.values()].map(({ end }) => end))
  }
}
