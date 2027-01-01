/** Runs what it is given, so many at once, in the order in which it came. */
export class Turns {
  private busy = 0
  private readonly waiting: Array<() => void> = []

  constructor(private readonly most: number) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy >= this.most) await new Promise<void>((go) => this.waiting.push(go))
    else this.busy++
    try {
      return await work()
    } finally {
      // the next one takes the place, so nobody who comes later goes first
      const next = this.waiting.shift()
      if (next) next()
      else this.busy--
    }
  }
}
