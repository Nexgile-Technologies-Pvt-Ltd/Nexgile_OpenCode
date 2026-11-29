/**
 * Process lifecycle: the draining flag (set at the first SIGTERM or SIGINT) and the shutdown hooks that run once
 * in-flight requests are done (worker loop, PLT-08's gateway connections with close code 4108, database pools).
 */
import type { Logger } from './observability/logger.ts'

export type ShutdownHook = () => Promise<void> | void

export class Lifecycle {
  /** True from the first shutdown signal: /readyz answers 503 and responses carry `Connection: close`. */
  draining = false
  private readonly hooks: Array<{ name: string; fn: ShutdownHook }> = []

  onShutdown(name: string, fn: ShutdownHook): void {
    this.hooks.push({ name, fn })
  }

  get hookNames(): string[] {
    return this.hooks.map((h) => h.name)
  }

  /** Run every hook at once; each is given at most `timeoutMs`. Failures are logged, never thrown. */
  async runHooks(timeoutMs: number, logger: Logger): Promise<void> {
    await Promise.all(
      this.hooks.map(async ({ name, fn }) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          const timedOut = new Promise<'timeout'>((resolve) => {
            timer = setTimeout(() => resolve('timeout'), Math.max(0, timeoutMs))
          })
          const result = await Promise.race([Promise.resolve().then(fn).then(() => 'done' as const), timedOut])
          if (result === 'timeout') logger.warn('Shutdown hook timed out', { event: 'shutdown_hook_timeout', kind: name })
        } catch (err) {
          logger.error('Shutdown hook failed', { event: 'shutdown_hook_failed', kind: name, err })
        } finally {
          if (timer) clearTimeout(timer)
        }
      }),
    )
  }
}

/** The process-wide lifecycle that `main()` uses. */
export const defaultLifecycle = new Lifecycle()

/** Register work to do at shutdown, after in-flight requests finish (or the grace time ends). */
export function onShutdown(name: string, fn: ShutdownHook): void {
  defaultLifecycle.onShutdown(name, fn)
}
