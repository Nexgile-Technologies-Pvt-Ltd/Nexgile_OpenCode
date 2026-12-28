/**
 * What a page of ORG-1 shows: the last answer, and why a newer one could not be had. A change that a person makes answers with the new state,
 * or is read again after it, and an older answer that arrives after it changes nothing.
 */
export interface Shown<T> {
  /** Null before the first answer. */
  value: T | null
  error: unknown
  reading: boolean
}

export class AccessStore<T> {
  private snapshot: Shown<T> = { value: null, error: null, reading: true }
  /** Counts what was asked for: only the answer to the last question counts. */
  private asked = 0
  private readonly listeners = new Set<() => void>()

  constructor(private readonly ask: () => Promise<T>) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): Shown<T> => this.snapshot

  /** Never throws: a failed read keeps what the page shows, with the error. */
  read = async (): Promise<void> => {
    const mine = ++this.asked
    this.set({ ...this.snapshot, reading: true })
    try {
      const value = await this.ask()
      if (mine === this.asked) this.set({ value, error: null, reading: false })
    } catch (error) {
      if (mine === this.asked) this.set({ ...this.snapshot, error, reading: false })
    }
  }

  /** Throws what was refused, for the place where the person pressed. `change` gives the new state, or nothing when it has to be read. */
  act = async (change: () => Promise<T | undefined>): Promise<void> => {
    this.asked += 1
    const value = await change()
    if (value === undefined) return this.read()
    // a read that began in between may have the state of before
    this.asked += 1
    this.set({ value, error: null, reading: false })
  }

  private set(next: Shown<T>): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
