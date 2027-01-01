/**
 * Whether the Runtime answers, whether the person is still signed in, and whether the page is of the build that answers. Every request
 * tells it. While the Runtime is away or the session is over, it asks by itself again and again, sooner when the person comes back to the
 * page, and so everything goes on without a click.
 *
 * When only one address of the Runtime does not get through, for example because something in the network of the company holds it up, the
 * answers of the others say "it is back" each time. What is shown would be asked for anew at once, that one would be lost again, and so on,
 * hundreds of times a second. So the first "it is back" is passed on at once, and each one that follows soon waits longer.
 */

import { serverNow } from '@nexgile/ui/server-clock'
import type { Answered } from '../api/client.ts'

export interface ConnectionState {
  /** Since when the Runtime does not answer, in the time of the browser. Null: it answers. */
  awaySince: number | null
  /**
   * The same for the eye, two seconds later. By then it is over when one request got lost, or when the Runtime starts anew behind its proxy, and words about
   * it would only move the whole page down and up again, under the hand of whoever is about to press something.
   */
  saidSince: number | null
  /** While it is away: something in between answers in its place, such as the sign-in of a company's network, so the person can do something. */
  isBetween: boolean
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
  /** The person is on the way to another page (`@nexgile/ui/leaving`). */
  isLeaving?(): boolean
  /** How long it has to be away until the page says so. */
  saidAfterMs?: number
  /** The first wait between two questions; it doubles up to `longestMs`. */
  firstMs?: number
  longestMs?: number
}

const FIRST_MS = 1000
const LONGEST_MS = 15_000
const SAID_AFTER_MS = 2_000

export class Connection {
  private state: ConnectionState = { awaySince: null, saidSince: null, isBetween: false, signedOut: false, isOldPage: false }
  private readonly listeners = new Set<() => void>()
  private readonly backListeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private saidTimer: ReturnType<typeof setTimeout> | undefined
  private wait: number
  private isAsking = false
  /** Something got no answer while the person was leaving: nothing is said about it, and it is asked for again if they stay. */
  private hasMissed = false
  private backTimer: ReturnType<typeof setTimeout> | undefined
  private backWait: number
  private nextBackAt = -Infinity

  constructor(private readonly options: ConnectionOptions) {
    this.wait = options.firstMs ?? FIRST_MS
    this.backWait = this.wait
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

  heard({ reached, signedOut, build, isBetween = false }: Answered): void {
    const before = this.state
    if (!reached && before.awaySince === null && this.options.isLeaving?.()) {
      this.hasMissed = true
      return this.askLater()
    }
    // Without an answer nobody knows whether the session goes on, so what was known stays
    const next: ConnectionState = reached
      ? { awaySince: null, saidSince: null, isBetween: false, signedOut, isOldPage: before.isOldPage || (build !== null && this.options.build !== '' && build !== this.options.build) }
      : { ...before, awaySince: before.awaySince ?? this.now(), isBetween }
    const wasBad = before.awaySince !== null || before.signedOut || this.hasMissed
    if (reached) this.hasMissed = false
    const isBad = next.awaySince !== null || next.signedOut
    if (next.awaySince !== before.awaySince || next.isBetween !== before.isBetween || next.signedOut !== before.signedOut || next.isOldPage !== before.isOldPage) {
      this.show(next)
      this.sayLater()
    }
    if (isBad) this.askLater()
    else {
      clearTimeout(this.timer)
      this.timer = undefined
      this.wait = this.options.firstMs ?? FIRST_MS
      if (wasBad) this.isBack()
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
    clearTimeout(this.backTimer)
    clearTimeout(this.saidTimer)
    this.listeners.clear()
    this.backListeners.clear()
  }

  private readonly now = (): number => (this.options.now ?? serverNow)()

  private show(next: ConnectionState): void {
    this.state = next
    for (const listener of this.listeners) listener()
  }

  /** It is said once it has been away for a while, and taken back at once. */
  private sayLater(): void {
    const { awaySince, saidSince } = this.state
    if (awaySince === null) {
      clearTimeout(this.saidTimer)
      this.saidTimer = undefined
    } else if (saidSince === null)
      this.saidTimer ??= setTimeout(() => {
        this.saidTimer = undefined
        this.show({ ...this.state, saidSince: this.state.awaySince })
      }, this.options.saidAfterMs ?? SAID_AFTER_MS)
  }

  private isBack(): void {
    const now = this.now()
    if (now < this.nextBackAt) {
      // Lost again by then: the next answer passes it on
      this.backTimer ??= setTimeout(() => {
        this.backTimer = undefined
        if (this.state.awaySince === null && !this.state.signedOut) this.isBack()
      }, this.nextBackAt - now)
      return
    }
    clearTimeout(this.backTimer)
    this.backTimer = undefined
    const longest = this.options.longestMs ?? LONGEST_MS
    if (now - this.nextBackAt > longest) this.backWait = this.options.firstMs ?? FIRST_MS
    this.nextBackAt = now + this.backWait
    this.backWait = Math.min(this.backWait * 2, longest)
    for (const listener of this.backListeners) listener()
  }

  private askLater(): void {
    if (this.timer !== undefined || this.isAsking) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.ask()
    }, this.wait * (0.75 + Math.random() / 2))
    this.wait = Math.min(this.wait * 2, this.options.longestMs ?? LONGEST_MS)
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
    if (this.state.awaySince !== null || this.state.signedOut || this.hasMissed) this.askLater()
  }
}
