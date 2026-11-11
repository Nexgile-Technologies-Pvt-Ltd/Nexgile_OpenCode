/**
 * Rate limit between model requests (PRV-04, the profile's `rateLimitSeconds`):
 * both backends wait here before a request of a chat goes out. Browser-safe.
 */

export interface RequestRateLimiter {
  /**
   * Resolves when the next request may start; aborting stops the wait. With
   * `markStart` false the caller records the start itself with `markStart()`
   * (Claude, whose requests are only seen when their response begins).
   */
  wait(signal?: AbortSignal, markStart?: boolean): Promise<void>
  /** Records that a request started now. */
  markStart(): void
}

/**
 * Waits so that requests start at least `seconds()` apart (the reference's
 * "Rate limit"). The first request never waits. `seconds` is read per request,
 * so an edited profile applies to the next one.
 */
export function createRequestRateLimiter(seconds: () => number | undefined, now: () => number = Date.now): RequestRateLimiter {
  let lastStart: number | undefined
  let queue: Promise<void> = Promise.resolve()
  return {
    wait(signal?: AbortSignal, markStart = true): Promise<void> {
      const turn = queue.then(async () => {
        const limit = Math.max(0, seconds() ?? 0) * 1000
        if (limit > 0 && lastStart !== undefined) {
          const delay = lastStart + limit - now()
          if (delay > 0) await sleep(delay, signal)
        }
        if (markStart) lastStart = now()
      })
      queue = turn.catch(() => {})
      return turn
    },
    markStart(): void {
      lastStart = now()
    },
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('aborted'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason ?? new Error('aborted'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
