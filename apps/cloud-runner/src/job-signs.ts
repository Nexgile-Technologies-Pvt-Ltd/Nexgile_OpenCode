/**
 * Whether the programs in the terminals of the workspace still do something, for the activity tracker: a test server that somebody forgot only stands there, and a job that
 * was started there on purpose writes or computes. Nothing else works when it is asked, so what the machine computes is theirs.
 */
import type { CpuTime } from './machine-load.ts'

/** What is looked at together: a server that reloads a page computes for a second, a job for longer. */
export const COMPUTES_OVER_MS = 60_000
/** Of one processor. A runner at rest, with a test server beside it, stays well below. */
export const COMPUTES_FROM = 0.25

export class JobSigns {
  private from: CpuTime | null = null
  private computedAt = 0

  constructor(private readonly o: { lastOutputAt(): number; cpuTime(): CpuTime | null; now?: () => number }) {}

  /** When one of them last wrote something, or computed for a minute (ms); 0: not since this runner started. To be called again and again. */
  lastAt(): number {
    const to = this.o.cpuTime()
    if (!to || !this.from) this.from = to
    else if (to.at - this.from.at >= COMPUTES_OVER_MS) {
      if ((to.used - this.from.used) / (to.at - this.from.at) >= COMPUTES_FROM) this.computedAt = (this.o.now ?? Date.now)()
      this.from = to
    }
    return Math.max(this.computedAt, this.o.lastOutputAt())
  }
}
