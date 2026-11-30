/**
 * The limit on connection tests (RUN-11 step 4): each `settings:testLlmConnectionSetup` and `LLM_Connection:test`
 * starts an agent process for up to 45 seconds, so at most 2 run at once on a runner and a person starts at most 20 in
 * 10 minutes. Over either, the channel answers "Too many connection tests. Try again in a few minutes." and starts
 * nothing. A person counts as one caller across their connections and reconnects (`principal.sub`; a caller without
 * one by its client id). `runner_connection_tests_running` is the gauge of tests running.
 */

export const TOO_MANY_TESTS_MESSAGE = 'Too many connection tests. Try again in a few minutes.'

export interface ConnectionTestLimits {
  /** Tests running at once on the runner. */
  maxRunning: number
  /** Tests one caller may start in `windowMs`. */
  perCaller: number
  windowMs: number
}

export const CONNECTION_TEST_LIMITS: Readonly<ConnectionTestLimits> = Object.freeze({ maxRunning: 2, perCaller: 20, windowMs: 10 * 60_000 })

/** Callers remembered at most (the oldest is dropped), so many callers cannot grow the map without bound. */
export const MAX_CALLERS_REMEMBERED = 10_000

export class ConnectionTestLimiter {
  private runningCount = 0
  private readonly starts = new Map<string, number[]>()

  constructor(
    private readonly limits: ConnectionTestLimits = CONNECTION_TEST_LIMITS,
    private readonly now: () => number = Date.now,
    private readonly onRunning: (running: number) => void = () => {},
  ) {}

  /** Starts a test for `caller`: the function that ends it, or the reason it may not start. */
  tryStart(caller: string): { end: () => void } | { refused: 'running' | 'caller' } {
    if (this.runningCount >= this.limits.maxRunning) return { refused: 'running' }
    const now = this.now()
    const recent = (this.starts.get(caller) ?? []).filter(at => now - at < this.limits.windowMs)
    if (recent.length >= this.limits.perCaller) {
      this.starts.set(caller, recent)
      return { refused: 'caller' }
    }
    recent.push(now)
    this.starts.delete(caller)
    this.starts.set(caller, recent)
    if (this.starts.size > MAX_CALLERS_REMEMBERED) this.starts.delete(this.starts.keys().next().value!)
    this.runningCount++
    this.onRunning(this.runningCount)
    let ended = false
    return {
      end: () => {
        if (ended) return
        ended = true
        this.runningCount--
        this.onRunning(this.runningCount)
      },
    }
  }

  running(): number {
    return this.runningCount
  }

  callersRemembered(): number {
    return this.starts.size
  }
}
