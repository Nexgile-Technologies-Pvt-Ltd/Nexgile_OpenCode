/**
 * Many who follow the same runs wake at the same moment and want to read the same (OPN-2). What waits for its turn is read once for all of them, and only a few
 * reads run at the same time, so that whoever starts a run or answers a question still finds a connection to the database.
 */
export class SharedReads {
  /** First come those who have seen everything until now and wait for what is new. After a restart, a thousand others want to catch up at once. */
  private readonly lanes = { new: new Map<string, Waiting>(), old: new Map<string, Waiting>() }
  private running = 0
  private newInARow = 0

  constructor(private readonly atOnce: number) {}

  /** `key`: everything on which the answer depends. A read that has begun already is not shared: it may not have seen why somebody asks now. */
  read<T>(key: string, lane: 'new' | 'old', ask: () => Promise<T>): Promise<T> {
    const there = this.lanes[lane].get(key)
    if (there) return there.answer as Promise<T>
    if (this.running < this.atOnce) return this.run(ask)
    const { promise, resolve } = Promise.withResolvers<T>()
    this.lanes[lane].set(key, { answer: promise, begin: () => resolve(this.run(ask)) })
    return promise
  }

  private async run<T>(ask: () => Promise<T>): Promise<T> {
    this.running++
    try {
      return await ask()
    } finally {
      this.running--
      this.next()
    }
  }

  private next(): void {
    // so that nobody who catches up waits for ever
    const isNew = this.lanes.new.size > 0 && (this.newInARow < NEW_IN_A_ROW || this.lanes.old.size === 0)
    this.newInARow = isNew ? this.newInARow + 1 : 0
    const lane = isNew ? this.lanes.new : this.lanes.old
    const [next] = lane
    if (!next) return
    lane.delete(next[0])
    next[1].begin()
  }
}

interface Waiting {
  answer: Promise<unknown>
  begin(): void
}
const NEW_IN_A_ROW = 10
