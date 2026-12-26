/** So many at the same time, in the order in which they came. */
export class AtOnce {
  private inside = 0
  private readonly line: Array<() => void> = []

  constructor(private readonly most: number) {}

  /** What to call at the end, when there is room at once. A second call of that does nothing. */
  now(): (() => void) | null {
    if (this.inside >= this.most) return null
    this.inside++
    return this.ending()
  }

  /** Resolves when it is the turn of whoever asks. */
  async turn(): Promise<() => void> {
    const end = this.now()
    if (end) return end
    await new Promise<void>((resolve) => this.line.push(resolve))
    return this.ending()
  }

  private ending(): () => void {
    let isOver = false
    return () => {
      if (isOver) return
      isOver = true
      // the next one takes the place, so that nobody comes in between
      const next = this.line.shift()
      if (next) next()
      else this.inside--
    }
  }
}
