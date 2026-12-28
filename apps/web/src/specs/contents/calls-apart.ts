/**
 * PGE-4: asks for the same again and again, never two at once and never sooner than `gapMs` after the last answer. What is asked for
 * in between is done once, afterwards: a project where many people write sends events all the time, and each of them would read the
 * whole tree.
 */
export class CallsApart {
  private isRunning = false
  private isWanted = false
  private freeAt = 0
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly run: () => Promise<unknown>,
    private readonly gapMs: number,
  ) {}

  ask(): void {
    if (this.isRunning || this.timer) {
      this.isWanted = true
      return
    }
    const wait = this.freeAt - Date.now()
    if (wait <= 0) return void this.start()
    this.isWanted = true
    this.timer = setTimeout(() => {
      this.timer = null
      void this.start()
    }, wait)
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.isWanted = false
  }

  private async start(): Promise<void> {
    this.isRunning = true
    this.isWanted = false
    try {
      await this.run()
    } catch {
      // whoever asks shows what went wrong
    } finally {
      this.isRunning = false
      this.freeAt = Date.now() + this.gapMs
      if (this.isWanted) this.ask()
    }
  }
}
