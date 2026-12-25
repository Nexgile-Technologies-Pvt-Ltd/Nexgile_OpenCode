/**
 * How many requests one access key may send through the open door in a minute (ADK-7). Without it an agent that runs in a circle makes
 * a case and a run with each call, as fast as it can ask. A minute here is a minute of the clock: the count begins again when it is over,
 * so around a full minute up to twice the number can come within a few seconds.
 * Each process counts for itself and in its memory, so the count is gone with a restart.
 */
import type { Clock } from '@nexgile/agent-runtime/contracts'

const MINUTE_MS = 60_000

/** The most for a key in a minute, when the settings of the area say nothing: five in a second for a whole minute. */
export const DOOR_REQUESTS_PER_MINUTE = 300

export interface DoorFull {
  /** After so many seconds the next minute begins: 1 to 60. */
  seconds: number
  /** The first request of this key that was sent back in this minute. */
  first: boolean
}

export class DoorLimit {
  private minute = Number.NaN
  /** For each key that asked in this minute: how many of its requests went on, and whether one was sent back. */
  private readonly counts = new Map<string, { went: number; full: boolean }>()

  constructor(private readonly clock: Pick<Clock, 'now'>) {}

  /** Counts one request of this key. Null: it may go on. A request that is sent back does not count. */
  take(key: string, most: number): DoorFull | null {
    const now = this.clock.now().getTime()
    const minute = Math.floor(now / MINUTE_MS)
    if (minute !== this.minute) {
      // the counts of another minute are of no use any more: so the memory has one entry for each key that asked in this minute
      this.counts.clear()
      this.minute = minute
    }
    const count = this.counts.get(key) ?? { went: 0, full: false }
    this.counts.set(key, count)
    if (count.went < most) {
      count.went += 1
      return null
    }
    const first = !count.full
    count.full = true
    // the minute has not ended yet, so this is never 0
    return { seconds: Math.ceil(((minute + 1) * MINUTE_MS - now) / 1000), first }
  }
}
