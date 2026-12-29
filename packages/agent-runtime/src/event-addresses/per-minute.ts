/** Counts what comes to an address in a minute of the clock, or in a longer time. Each process counts for itself, in its memory. */
import type { Clock } from '../contracts/clock.ts'

const MINUTE_MS = 60_000

export class PerMinute {
  private time = Number.NaN
  private readonly counts = new Map<string, number>()
  private readonly longMs: number

  constructor(private readonly clock: Pick<Clock, 'now'>, minutes = 1) {
    this.longMs = minutes * MINUTE_MS
  }

  /** Null: it is one of the `most` of this time. Otherwise after how many seconds the next one begins. */
  take(key: string, most: number): { seconds: number } | null {
    const now = this.clock.now().getTime()
    const time = Math.floor(now / this.longMs)
    if (time !== this.time) {
      // the counts of before are of no use any more, so the memory holds only who came in this time
      this.counts.clear()
      this.time = time
    }
    const count = this.counts.get(key) ?? 0
    if (count >= most) return { seconds: Math.max(1, Math.ceil(((time + 1) * this.longMs - now) / 1000)) }
    this.counts.set(key, count + 1)
    return null
  }
}
