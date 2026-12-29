/**
 * How many helpers of one team are at work side by side (TMS-1, FLW-5). The first agent says it for all levels below it: a helper that has
 * helpers of its own takes no place while it waits for them, so a team of three levels works also with one place, and never with more than was said.
 */
export class Places {
  private free: number
  private readonly waiting: Array<() => void> = []

  constructor(atOnce: number) {
    this.free = atOnce
  }

  /** Does the work as soon as there is a place. Whoever waits longest is first. */
  async within<T>(work: () => Promise<T>): Promise<T> {
    await this.take()
    try {
      return await work()
    } finally {
      this.give()
    }
  }

  /** For whoever has a place: lets others have it during this work. */
  async outside<T>(work: () => Promise<T>): Promise<T> {
    this.give()
    try {
      return await work()
    } finally {
      await this.take()
    }
  }

  private async take(): Promise<void> {
    if (this.free > 0) this.free--
    else await new Promise<void>((resolve) => this.waiting.push(resolve))
  }

  private give(): void {
    const next = this.waiting.shift()
    // the place goes to the next one at once, so nobody comes in between
    if (next) next()
    else this.free++
  }
}
