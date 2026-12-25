/**
 * Whether the Runtime answers, whether the person is still signed in, and whether the page is of the build that answers. Every request
 * tells it. While the Runtime is away or the session is over, it asks by itself again and again, sooner when the person comes back to the
 * page, and so everything goes on without a click.
 */

export interface ConnectionState {
  /** Since when the Runtime does not answer, in the time of the browser. Null: it answers. */
  awaySince: number | null
  signedOut: boolean
  /** Another build answers than the one of this page. It stays true: only a new page changes it. */
  isOldPage: boolean
}

export interface ConnectionOptions {
  /** The build of this page; an empty text on the development server. */
  build: string
  /** Asks the Runtime for something small. Its answer comes in through `heard`. */
  probe(): Promise<unknown>
  now?(): number
  /** The first wait between two questions; it doubles up to `longestMs`. */
  firstMs?: number
  longestMs?: number
}

export interface Answered {
  reached: boolean
  signedOut: boolean
  build: string | null
}

export class Connection {
  private state: ConnectionState = { awaySince: null, signedOut: false, isOldPage: false }
  private readonly listeners = new Set<() => void>()
  private readonly backListeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private wait: number
  private isAsking = false

  constructor(private readonly options: ConnectionOptions) {
    this.wait = options.firstMs ?? 1000
  }

  readonly get = (): ConnectionState => this.state

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Called when the Runtime answers again, or the person is signed in again: what is shown is asked for anew. */
  onBack(listener: () => void): () => void {
    this.backListeners.add(listener)
    return () => this.backListeners.delete(listener)
  }

  heard({ reached, signedOut, build }: Answered): void {
    const before = this.state
    const now = this.options.now ?? Date.now
    // Without an answer nobody knows whether the session goes on, so what was known stays
    const next: ConnectionState = reached
      ? { awaySince: null, signedOut, isOldPage: before.isOldPage || (build !== null && this.options.build !== '' && build !== this.options.build) }
      : { ...before, awaySince: before.awaySince ?? now() }
    const wasBad = before.awaySince !== null || before.signedOut
    const isBad = next.awaySince !== null || next.signedOut
    if (next.awaySince !== before.awaySince || next.signedOut !== before.signedOut || next.isOldPage !== before.isOldPage) {
      this.state = next
      for (const listener of this.listeners) listener()
    }
    if (isBad) this.askLater()
    else {
      clearTimeout(this.timer)
      this.timer = undefined
      this.wait = this.options.firstMs ?? 1000
      if (wasBad) for (const listener of this.backListeners) listener()
    }
  }

  /** The person is back at the page, or the browser has a network again. */
  askNow(): void {
    if (this.state.awaySince === null && !this.state.signedOut) return
    clearTimeout(this.timer)
    this.timer = undefined
    void this.ask()
  }

  close(): void {
    clearTimeout(this.timer)
    this.listeners.clear()
    this.backListeners.clear()
  }

  private askLater(): void {
    if (this.timer !== undefined || this.isAsking) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.ask()
    }, this.wait * (0.75 + Math.random() / 2))
    this.wait = Math.min(this.wait * 2, this.options.longestMs ?? 15_000)
  }

  private async ask(): Promise<void> {
    if (this.isAsking) return
    this.isAsking = true
    try {
      await this.options.probe()
    } catch {
      // `heard` knows it already
    }
    this.isAsking = false
    if (this.state.awaySince !== null || this.state.signedOut) this.askLater()
  }
}
