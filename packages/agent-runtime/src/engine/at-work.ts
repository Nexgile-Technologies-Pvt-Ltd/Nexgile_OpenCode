/** Counts the attempts of steps that an engine lets end before it closes. */
export class AtWork {
  private count = 0
  private readonly waiting: Array<() => void> = []

  /** Something begins. Call what it returns once it has ended; a second call does nothing. */
  begin(): () => void {
    this.count++
    let ended = false
    return () => {
      if (ended) return
      ended = true
      if (--this.count === 0) for (const resolve of this.waiting.splice(0)) resolve()
    }
  }

  /** Resolves once nothing is at work. */
  idle(): Promise<void> {
    return this.count === 0 ? Promise.resolve() : new Promise((resolve) => this.waiting.push(resolve))
  }
}
