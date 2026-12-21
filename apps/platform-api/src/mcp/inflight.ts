/**
 * HND-01: how many requests of one caller `/mcp` runs at once on this instance. An MCP client may send many tool calls
 * at the same moment: an Ask the agent answer's model can ask for hundreds in one step, and the runner's client sends
 * them all together. Each call runs several transactions (the turn's limits, the document, the co-editing change, its
 * Markdown copy, the record, the audit), so without a bound one caller takes every connection of the instance's
 * database pool: other people's requests then wait past the pool's acquire timeout and answer 503, and the caller's
 * own calls fail half done (a change stored before its Markdown copy, a tool call not audited).
 *
 * A caller (`limitKeyOf`: an OAuth grant, a personal API token, or one Ask the agent answer) has at most
 * `MCP_CONCURRENT_REQUESTS_PER_GRANT` requests running; the others wait for their turn in the order they came, holding no
 * connection. A request that waited `waitMs` (30 seconds), or that finds `maxWaiting` (256) of the caller's requests
 * already waiting, is refused: 429 `rate_limited` with `Retry-After` (`InflightRefusal`). A request whose client went
 * away while it waited leaves the line.
 */

/** The longest a request waits for one of its caller's places. */
export const MCP_INFLIGHT_WAIT_MS = 30_000
/** The most requests of one caller that wait at once; one more is refused at once. */
export const MCP_INFLIGHT_MAX_WAITING = 256
/** `Retry-After` of a refusal, in seconds. */
export const MCP_INFLIGHT_RETRY_AFTER_SECONDS = 5

/** Why a request was not let in: too many of its caller's requests waiting, or it waited too long. */
export class InflightRefusal extends Error {
  constructor(readonly reason: 'queue_full' | 'timeout') {
    super(reason === 'queue_full' ? 'too many requests of this caller are waiting' : 'the request waited too long for its turn')
    this.name = 'InflightRefusal'
  }
}

interface Waiter {
  admit(): void
  refuse(err: Error): void
}

interface Line {
  running: number
  waiting: Waiter[]
}

export class InflightLimiter {
  private readonly lines = new Map<string, Line>()

  constructor(
    readonly max: number,
    readonly waitMs: number = MCP_INFLIGHT_WAIT_MS,
    readonly maxWaiting: number = MCP_INFLIGHT_MAX_WAITING,
  ) {
    if (!Number.isInteger(max) || max < 1) throw new Error('the number of requests at once must be a whole number of at least 1')
  }

  /** Requests of `key` running now. */
  running(key: string): number {
    return this.lines.get(key)?.running ?? 0
  }

  /** Requests of `key` waiting now. */
  waiting(key: string): number {
    return this.lines.get(key)?.waiting.length ?? 0
  }

  /** Callers with a request running or waiting. */
  get size(): number {
    return this.lines.size
  }

  /**
   * Waits for one of `key`'s places; resolves with the function that gives it back (once; later calls do nothing).
   * Rejects with `InflightRefusal`, or with `signal`'s reason when the client went away while it waited.
   */
  async acquire(key: string, signal?: AbortSignal): Promise<() => void> {
    signal?.throwIfAborted()
    let line = this.lines.get(key)
    if (!line) {
      line = { running: 0, waiting: [] }
      this.lines.set(key, line)
    }
    if (line.running < this.max) {
      line.running++
      return this.releaser(key, line)
    }
    if (line.waiting.length >= this.maxWaiting) throw new InflightRefusal('queue_full')
    const queued = line
    await new Promise<void>((resolve, reject) => {
      const leave = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        const i = queued.waiting.indexOf(waiter)
        if (i >= 0) queued.waiting.splice(i, 1)
        this.forget(key, queued)
      }
      const onAbort = () => {
        leave()
        reject(signal?.reason ?? new Error('aborted'))
      }
      const timer = setTimeout(() => {
        leave()
        reject(new InflightRefusal('timeout'))
      }, this.waitMs)
      const waiter: Waiter = {
        admit: () => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          resolve()
        },
        refuse: reject,
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      queued.waiting.push(waiter)
    })
    return this.releaser(key, queued)
  }

  private releaser(key: string, line: Line): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      const next = line.waiting.shift()
      // the place passes straight to the next waiter; `running` stays the same
      if (next) return next.admit()
      line.running--
      this.forget(key, line)
    }
  }

  private forget(key: string, line: Line): void {
    if (line.running === 0 && line.waiting.length === 0 && this.lines.get(key) === line) this.lines.delete(key)
  }
}
