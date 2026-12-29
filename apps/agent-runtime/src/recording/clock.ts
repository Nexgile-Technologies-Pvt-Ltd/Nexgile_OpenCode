/** The clock of a replay: it goes as every other one, and begins where the recording did. */
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'

/** What happens before the first run, such as the start of the program, is before it here too. */
const BEFORE_MS = 3_600_000

export class ReplayClock implements Clock {
  private behindMs: number

  constructor(first: Date, private readonly base: Clock = systemClock) {
    this.behindMs = base.now().getTime() - (first.getTime() - BEFORE_MS)
  }

  now(): Date {
    return new Date(this.base.now().getTime() - this.behindMs)
  }

  /** For signatures, which nobody takes from another day. */
  machineNow(): Date {
    return this.base.now()
  }

  /** Never back: what is written down already would come later than now. */
  goOnTo(time: Date): void {
    this.behindMs = Math.min(this.behindMs, this.base.now().getTime() - time.getTime())
  }

  waitUntil(time: Date, signal?: AbortSignal): Promise<void> {
    return this.base.waitUntil(new Date(time.getTime() + this.behindMs), signal)
  }
}
