export interface Entry<T> {
  value: T
  until: number
}

/** Answers that are kept for a while. Each tenant sees only its own. */
export class Cache<T> {
  private readonly entries = new Map<string, Entry<T>>()
  private readonly running = new Map<string, Promise<T>>()

  constructor(
    private readonly keepMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  private key(tenant: string, name: string): string {
    return JSON.stringify([tenant, name])
  }

  /** The kept answer, or what `load` gives. Two who ask at the same moment load once. */
  async get(tenant: string, name: string, load: () => Promise<T>): Promise<T> {
    const key = this.key(tenant, name)
    const known = this.entries.get(key)
    if (known && known.until > this.now()) return known.value
    const running = this.running.get(key)
    if (running) return running
    const loading = load()
      .then((value) => {
        this.entries.set(key, { value, until: this.now() + this.keepMs })
        return value
      })
      .finally(() => this.running.delete(key))
    this.running.set(key, loading)
    return loading
  }

  forget(tenant: string, name: string): void {
    this.entries.delete(this.key(tenant, name))
  }

  /** Takes away what is too old. Called every minute. */
  sweep(): number {
    let gone = 0
    for (const [key, entry] of this.entries) {
      if (entry.until <= this.now()) {
        this.entries.delete(key)
        gone++
      }
    }
    return gone
  }
}
