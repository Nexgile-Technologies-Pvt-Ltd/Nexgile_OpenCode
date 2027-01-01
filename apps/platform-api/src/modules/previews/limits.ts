/**
 * How much one preview may use (SHW-1, docs/cloud/previews.md): requests in a minute and bytes in a day, counted together over all copies of the
 * platform. So that a request does not wait for the shared counter, a copy takes a share of the count at once (`share`) and counts it down itself.
 *
 * How many streams an app has open at once is counted where they all end, on the workspace's runner (`SHORT_STREAMS`, `LONG_STREAMS`).
 */
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'

const MiB = 1024 * 1024
export const PREVIEW_REQUESTS = { limit: 12_000, windowSeconds: 60, share: 100 }
/** Both ways together. */
export const PREVIEW_BYTES = { limit: 50 * 1024 * MiB, windowSeconds: 86_400, share: 16 * MiB }
/** Requests and WebSockets of one preview that this copy works on at once. More requests wait for their turn, up to `PLACE_WAIT_MS`. */
export const PREVIEW_IN_FLIGHT = 256
export const PLACE_WAIT_MS = 20_000
/** Requests of all previews that wait at once on this copy; more are refused at once. */
export const MOST_WAITING = 2_048
/** From one network address: requests with a pass that this copy has not seen in the last seconds, or with none. */
export const PREVIEW_LOOK_UPS = { limit: 3_000, windowSeconds: 60 }
/** Passwords for one address, from everywhere: whoever guesses from many places comes no further (SHW-2). */
export const UNLOCKS_OF_ONE = { limit: 200, windowSeconds: 3_600 }

/**
 * Of all previews together on this copy. Bun answers no more than BUN_CONFIG_MAX_HTTP_REQUESTS requests of `fetch` at once (256 when it is not set), and
 * the next ones wait, whoever they are for. An app's event stream is such a request for hours. So the previews take half of them at most, and the
 * platform's own requests always find a place. The image of platform-api sets the number to 16,384.
 */
export function previewsAtOnce(env: Record<string, string | undefined> = process.env): number {
  const most = Number(env.BUN_CONFIG_MAX_HTTP_REQUESTS)
  return Math.floor((Number.isInteger(most) && most > 1 ? most : 256) / 2)
}

export interface Share {
  limit: number
  windowSeconds: number
  share: number
}

interface Held {
  left: number
  /** Asked for by those who wait for the shared counter. */
  wanted: number
  /** What is left counts until its window ends (ms). */
  until: number
  asking: Promise<void> | null
  /** Refused until then (ms). */
  refusedUntil: number
}

const MOST_KEPT = 10_000

export class SharedCount {
  private readonly held = new Map<string, Held>()

  constructor(private readonly name: string, private readonly store: Pick<RateLimitStore, 'hit'>, private readonly now: () => number, private readonly of: Share) {}

  /** Null: counted. Else after how many seconds there is more. An amount of 0 only asks whether somebody was refused. */
  async take(id: string, amount: number): Promise<number | null> {
    let held = this.held.get(id)
    if (!held) {
      if (this.held.size >= MOST_KEPT) this.held.clear()
      this.held.set(id, held = { left: 0, wanted: 0, until: 0, asking: null, refusedUntil: 0 })
    }
    for (;;) {
      const at = this.now()
      // What was left of the last window is not saved up
      if (at >= held.until) held.left = 0
      if (amount === 0 && held.refusedUntil > at) return Math.max(1, Math.ceil((held.refusedUntil - at) / 1000))
      if (held.left >= amount) {
        held.left -= amount
        return null
      }
      if (held.refusedUntil > at) return Math.max(1, Math.ceil((held.refusedUntil - at) / 1000))
      held.wanted += amount
      held.asking ??= this.more(id, held).finally(() => { held.asking = null })
      await held.asking.finally(() => { held.wanted -= amount })
    }
  }

  private async more(id: string, held: Held): Promise<void> {
    // Those who ask in the same moment are counted together
    await Promise.resolve()
    while (held.left < held.wanted) {
      const { allowed, resetAt } = await this.store.hit(`${this.name}:${id}`, Math.ceil(this.of.limit / this.of.share), this.of.windowSeconds)
      if (!allowed) {
        held.refusedUntil = Math.max(resetAt, this.now() + 1_000)
        return
      }
      if (resetAt !== held.until) held.left = 0
      held.left += this.of.share
      held.until = resetAt
    }
  }
}

/** The places of what is open now: so many for one preview, so many for all of them. */
export class Places {
  private readonly mine = new Map<string, number>()
  private all = 0
  private readonly waiting: Array<{ id: string; go: () => void }> = []

  constructor(private readonly most: { mine: number; all: number; waitMs?: number } = { mine: PREVIEW_IN_FLIGHT, all: previewsAtOnce() }) {}

  /** What gives the place back, or null when there is none now. */
  take(id: string): (() => void) | null {
    const mine = this.mine.get(id) ?? 0
    if (mine >= this.most.mine || this.all >= this.most.all) return null
    this.mine.set(id, mine + 1)
    this.all += 1
    let isBack = false
    return () => {
      if (isBack) return
      isBack = true
      this.all -= 1
      const left = (this.mine.get(id) ?? 1) - 1
      if (left > 0) this.mine.set(id, left)
      else this.mine.delete(id)
      // The first that finds a place now: one whose preview has all of its own taken lets the others go before
      const next = this.waiting.findIndex((one) => (this.mine.get(one.id) ?? 0) < this.most.mine)
      if (next !== -1) this.waiting.splice(next, 1)[0]!.go()
    }
  }

  /** Waits for its turn; null when it took too long, or the one who asked went away. */
  async wait(id: string, gone: AbortSignal): Promise<(() => void) | null> {
    const until = performance.now() + (this.most.waitMs ?? PLACE_WAIT_MS)
    for (;;) {
      const place = this.take(id)
      if (place || this.waiting.length >= MOST_WAITING || gone.aborted || performance.now() >= until) return place
      await new Promise<void>((resolve) => {
        const one = { id, go: () => end() }
        const end = () => {
          clearTimeout(timer)
          gone.removeEventListener('abort', leave)
          resolve()
        }
        const leave = () => {
          const at = this.waiting.indexOf(one)
          if (at !== -1) this.waiting.splice(at, 1)
          end()
        }
        const timer = setTimeout(leave, Math.max(1, until - performance.now()))
        gone.addEventListener('abort', leave, { once: true })
        this.waiting.push(one)
      })
    }
  }
}
