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

  /** Resolves once nothing is at work, and after `withinMs` at the latest. */
  idle(withinMs: number): Promise<void> {
    if (this.count === 0) return Promise.resolve()
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, withinMs)
      this.waiting.push(() => {
        // A timer that is left would keep the process alive
        clearTimeout(timer)
        resolve()
      })
    })
  }
}
