/**
 * The poster capture queue (ART-28, #261), shared by page and artifact thumbnails: one capture at a
 * time across both, a key already waiting is not queued twice (the run reads the latest from disk),
 * and every failure is swallowed and logged so one bad document never stops the rest.
 *
 * The runner caps the captures waiting (RUN-15: 100): past it the oldest waiting one is dropped and
 * logged, and is drawn again with its next version, so a burst of writes cannot grow the queue
 * without end. Desktop sets no cap, as before.
 *
 * No Electron import (moved from apps/electron in RUN-15), so it is unit-testable under bun.
 */

export interface ThumbnailQueueOptions {
  /** At most this many captures waiting (the running one not counted); the oldest goes first. */
  maxWaiting?: number
  /** Called whenever the number waiting changes (the runner's queue length gauge). */
  onLength?: (waiting: number) => void
  /** Called with the key of a capture dropped for `maxWaiting`. */
  onDropped?: (key: string) => void
}

export class ThumbnailQueue {
  private readonly jobs: Array<{ key: string; run: () => Promise<void> }> = []
  private readonly pending = new Set<string>()
  private running = false
  private idleWaiters: Array<() => void> = []

  constructor(
    private readonly log?: (message: string) => void,
    private readonly options: ThumbnailQueueOptions = {},
  ) {}

  /** Queues `run` under `key`, unless that key is already waiting. */
  enqueue(key: string, run: () => Promise<void>): void {
    if (this.pending.has(key)) return
    this.pending.add(key)
    this.jobs.push({ key, run })
    const max = this.options.maxWaiting
    while (max !== undefined && this.jobs.length > Math.max(0, max)) {
      const dropped = this.jobs.shift()!
      this.pending.delete(dropped.key)
      this.log?.(`[thumbnails] more than ${max} captures waiting: dropped the oldest (${dropped.key}); its next version draws it again`)
      this.options.onDropped?.(dropped.key)
    }
    this.options.onLength?.(this.jobs.length)
    void this.drain()
  }

  /** Captures waiting, not counting the one running. */
  get waiting(): number {
    return this.jobs.length
  }

  /** Captures waiting or running. */
  get size(): number {
    return this.jobs.length + (this.running ? 1 : 0)
  }

  /** Resolves once nothing is queued or running. */
  idle(): Promise<void> {
    if (!this.running && this.jobs.length === 0) return Promise.resolve()
    return new Promise(resolve => this.idleWaiters.push(resolve))
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.jobs.length > 0) {
        const job = this.jobs.shift()!
        this.pending.delete(job.key)
        this.options.onLength?.(this.jobs.length)
        try {
          await job.run()
        } catch (error) {
          this.log?.(`[thumbnails] capture failed for ${job.key}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    } finally {
      this.running = false
      const waiters = this.idleWaiters
      this.idleWaiters = []
      for (const resolve of waiters) resolve()
    }
  }
}
