/**
 * The poster capture queue (ART-28, #261), shared by page and artifact thumbnails: one capture at a
 * time across both, a key already waiting is not queued twice (the run reads the latest from disk),
 * and every failure is swallowed and logged so one bad document never stops the rest.
 *
 * No Electron import, so it is unit-testable under bun.
 */

export class ThumbnailQueue {
  private readonly jobs: Array<{ key: string; run: () => Promise<void> }> = []
  private readonly pending = new Set<string>()
  private running = false
  private idleWaiters: Array<() => void> = []

  constructor(private readonly log?: (message: string) => void) {}

  /** Queues `run` under `key`, unless that key is already waiting. */
  enqueue(key: string, run: () => Promise<void>): void {
    if (this.pending.has(key)) return
    this.pending.add(key)
    this.jobs.push({ key, run })
    void this.drain()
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

