/**
 * Whether a link leads the person to a page that is not ours: another system, a page to print. Until that page answers, this one stands there, and Firefox and
 * Safari have broken off at once what it still loads. For this page that looks as if the Runtime were away, and its next answer as if it were back. So nothing is
 * called away meanwhile, and above all nothing loads the page anew: that would cancel the way of the person and bring them back.
 */
export const LEAVING_MS = 20_000

/** What browsers tell of a way that begins. Not every one knows it, and the types of the browser neither. */
interface Going extends Event {
  destination: { sameDocument: boolean }
  /** Not null: a file to keep, and the page stays. */
  downloadRequest?: string | null
}
export type LeavingWindow = Pick<Window, 'addEventListener' | 'removeEventListener'> & { navigation?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> }

export class Leaving {
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly waiting = new Set<() => void>()

  /** Not by `beforeunload`: Firefox does not remember a page that listens to it, and the button "back" would bring an empty one. */
  constructor(private readonly window: LeavingWindow | undefined, private readonly longestMs = LEAVING_MS) {
    window?.navigation?.addEventListener('navigate', this.goes)
    window?.addEventListener('pageshow', this.stays)
    window?.addEventListener('keydown', this.key)
  }

  get isNow(): boolean {
    return this.timer !== undefined
  }

  /** Calls `listener` at once where nobody is leaving, else once it is clear that the person stays. Where they go, never. What comes back takes it back. */
  whenHere(listener: () => void): () => void {
    if (this.isNow) this.waiting.add(listener)
    else listener()
    return () => this.waiting.delete(listener)
  }

  close(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.waiting.clear()
    this.window?.navigation?.removeEventListener('navigate', this.goes)
    this.window?.removeEventListener('pageshow', this.stays)
    this.window?.removeEventListener('keydown', this.key)
  }

  private readonly goes = (event: Event): void => {
    const { destination, downloadRequest } = event as Going
    if (destination.sameDocument || (downloadRequest ?? null) !== null) return
    clearTimeout(this.timer)
    // Nothing tells a page that the other one did not come, or that it was a file after all. The time does
    this.timer = setTimeout(this.stays, this.longestMs)
  }

  /** Also when the browser shows the page as it was left, after "back". */
  private readonly stays = (): void => {
    if (!this.isNow) return
    clearTimeout(this.timer)
    this.timer = undefined
    const waiting = [...this.waiting]
    this.waiting.clear()
    for (const listener of waiting) listener()
  }

  /** With this key a browser stops to wait for the other page. */
  private readonly key = (event: Event): void => {
    if ((event as KeyboardEvent).key === 'Escape') this.stays()
  }
}
