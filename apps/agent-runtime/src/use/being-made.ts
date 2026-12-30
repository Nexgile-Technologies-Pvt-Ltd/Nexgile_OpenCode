/**
 * What takes longer to make than somebody waits for one answer. Whoever asks gets it when it is there soon, or hears that it is being made and asks
 * again a moment later. All who ask for the same get the same, so asking again never makes it twice in one program.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'

export type Asked<T> = { isReady: true; value: T } | { isReady: false; since: Date }

interface Entry<T> {
  value: Promise<T>
  since: Date
  /** Somebody heard that it is being made, so it is kept until they ask again. */
  isAwaited: boolean
}

export interface BeingMadeOptions {
  clock: Clock
  /** So long an answer waits for it. */
  waitMs?: number
  /** So long something that somebody has waited for stays. */
  keepMs?: number
  /** While so many take longer than that, nothing else is begun. */
  most?: number
}

export class BeingMade<T> {
  private readonly entries = new Map<string, Entry<T>>()
  /** Those that take longer than an answer waits, and are not made yet. */
  private long = 0
  private readonly clock: Clock
  private readonly waitMs: number
  private readonly keepMs: number
  private readonly most: number

  constructor({ clock, waitMs = 8_000, keepMs = 120_000, most = 3 }: BeingMadeOptions) {
    this.clock = clock
    this.waitMs = waitMs
    this.keepMs = keepMs
    this.most = most
  }

  /** `key`: everything on which the value depends. Null: too many others are being made, and this one was not begun. */
  async ask(key: string, make: () => Promise<T>): Promise<Asked<T> | null> {
    const entry = this.entries.get(key) ?? this.begin(key, make)
    if (entry === null) return null
    const late = Symbol('late')
    const waiting = new AbortController()
    const first = await Promise.race([entry.value, pause(this.clock, this.waitMs, waiting.signal).then(() => late, () => late)]).finally(() => waiting.abort())
    if (first !== late) return { isReady: true, value: first as T }
    if (!entry.isAwaited) {
      entry.isAwaited = true
      this.long++
    }
    return { isReady: false, since: entry.since }
  }

  private begin(key: string, make: () => Promise<T>): Entry<T> | null {
    if (this.long >= this.most) return null
    const entry: Entry<T> = { value: make(), since: this.clock.now(), isAwaited: false }
    this.entries.set(key, entry)
    const forget = (): void => {
      if (this.entries.get(key) === entry) this.entries.delete(key)
    }
    const done = (): void => {
      // whoever asked has it: the next one wants the numbers of that moment
      if (!entry.isAwaited) return forget()
      this.long--
      setTimeout(forget, this.keepMs).unref()
    }
    entry.value.then(done, done)
    return entry
  }
}
