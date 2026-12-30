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

/** So often it begins again when the list changes while it is read. After that it takes what there is. */
const BEGINS = 3

/**
 * The first `count` parts of a list. A part begins at a number: when somebody comes in or goes between two parts, another one moves over the border, and would be
 * missing or stand there twice. So it begins again then.
 */
export async function readParts<T extends { total: number }, I>(ask: (part: number) => Promise<T>, itemsOf: (part: T) => readonly I[], count: number): Promise<{ first: T; items: I[] }> {
  for (let begins = 0; ; begins++) {
    const first = await ask(0)
    const items = [...itemsOf(first)]
    let isSame = true
    for (let part = 1; (isSame || begins === BEGINS) && part < count && items.length < first.total; part++) {
      const answer = await ask(part)
      isSame &&= answer.total === first.total
      items.push(...itemsOf(answer))
    }
    if (isSame || begins === BEGINS) return { first, items }
  }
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
