/**
 * Readiness checks behind GET /readyz. Each check gets 2 s; the response names each check with `ok`, `failed` or
 * `timeout`, never connection strings or error text (those go to the log).
 */
import type { Logger } from '../../observability/logger.ts'

export interface ReadinessCheck {
  name: string
  check(): Promise<void>
  /**
   * Every instance uses the same one, and most of the platform works without it. Once it was `ok` here, its failure is said but takes this instance not
   * out of rotation: it would take out all of them.
   */
  isSharedByAll?: boolean
}

export type CheckState = 'ok' | 'failed' | 'timeout'

export const READINESS_TIMEOUT_MS = 2000
const CHECK_NAME = /^[a-z][a-z0-9_.-]{0,63}$/

export class ReadinessRegistry {
  private readonly checks: ReadinessCheck[] = []
  /** Checks that were `ok` once. */
  private readonly passed = new Set<string>()
  private inFlight: Promise<{ ready: boolean; checks: Record<string, CheckState> }> | null = null

  constructor(private readonly timeoutMs = READINESS_TIMEOUT_MS) {}

  register(check: ReadinessCheck): void {
    if (!CHECK_NAME.test(check.name)) throw new Error(`Readiness check name must match ${CHECK_NAME}: ${check.name}`)
    if (this.checks.some((c) => c.name === check.name)) throw new Error(`Readiness check registered twice: ${check.name}`)
    this.checks.push(check)
  }

  get names(): string[] {
    return this.checks.map((c) => c.name)
  }

  /** Run every check at once. Concurrent probes share one run. */
  evaluate(logger?: Logger): Promise<{ ready: boolean; checks: Record<string, CheckState> }> {
    if (this.inFlight) return this.inFlight
    const run = (async () => {
      const results = await Promise.all(
        this.checks.map(async (c): Promise<[string, CheckState]> => {
          let timer: ReturnType<typeof setTimeout> | undefined
          const timedOut = new Promise<CheckState>((resolve) => {
            timer = setTimeout(() => resolve('timeout'), this.timeoutMs)
          })
          try {
            const state = await Promise.race([
              Promise.resolve()
                .then(() => c.check())
                .then((): CheckState => 'ok'),
              timedOut,
            ])
            if (state === 'timeout') logger?.warn('Readiness check timed out', { event: 'readiness_failed', kind: c.name, reason: 'timeout' })
            return [c.name, state]
          } catch (err) {
            logger?.warn('Readiness check failed', { event: 'readiness_failed', kind: c.name, reason: 'failed', err })
            return [c.name, 'failed']
          } finally {
            if (timer) clearTimeout(timer)
          }
        }),
      )
      const checks = Object.fromEntries(results)
      for (const [name, state] of results) if (state === 'ok') this.passed.add(name)
      return { ready: this.checks.every((c) => checks[c.name] === 'ok' || (c.isSharedByAll === true && this.passed.has(c.name))), checks }
    })()
    this.inFlight = run
    run.finally(() => {
      if (this.inFlight === run) this.inFlight = null
    })
    return run
  }
}

/** The process-wide registry that `main()` uses. */
export const defaultReadiness = new ReadinessRegistry()

/** Add a check to GET /readyz (PLT-02 adds `database`). */
export function registerReadinessCheck(check: ReadinessCheck): void {
  defaultReadiness.register(check)
}
