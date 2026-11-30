/**
 * Crash reports (RUN-12 step 7). Until OPS-04 names a crash service, the `fatal` line is the crash report:
 *
 * - `uncaughtException`: one `fatal` line (`runner.crash`) with the stack and the origin, then exit 70; the provider
 *   starts the runner again (PLT-07) and RUN-08 resumes its threads. A logger that fails still gets a raw JSON line
 *   out, and the exit code is 70 whatever happens.
 * - `unhandledRejection`: one `error` line (`runner.unhandled_rejection`) with the reason's stack, counted in
 *   `runner_unhandled_rejections_total`; the runner keeps serving (an aborted agent subprocess can cause one, as in
 *   `packages/server/src/index.ts`).
 * - `captureError` (the engine's `PlatformServices.captureError`): one `error` line (`runner.captured_error`).
 *
 * Every text passes the redaction; a reason that is not an Error is written as its redacted text.
 */
import { writeSync } from 'node:fs'
import type { RunnerLogger } from './logger.ts'
import type { MetricsRegistry } from './metrics.ts'
import { serializeError } from './redact.ts'

export const EXIT_CRASH = 70

export interface CrashHandlerOptions {
  logger: () => RunnerLogger
  registry?: () => MetricsRegistry | null
  exit?: (code: number) => void
  /** Called after the fatal line, before the exit (the volume lease is released by the exit handler). */
  beforeExit?: () => void
}

export interface CrashHandlers {
  onUncaught(error: unknown, origin?: string): void
  onRejection(reason: unknown): void
  captureError(error: unknown, component?: string): void
  uninstall(): void
}

function rawFatal(error: unknown): void {
  try {
    const line = JSON.stringify({ ts: new Date().toISOString(), level: 'fatal', service: 'nexgile-runner', msg: 'runner.crash', event: 'runner.crash', component: 'runner', err: serializeError(error) })
    writeSync(1, `${line}\n`)
  } catch {
    // nothing else can be written
  }
}

export function installCrashHandlers(options: CrashHandlerOptions): CrashHandlers {
  const exit = options.exit ?? ((code: number) => process.exit(code))
  let crashing = false
  const handlers: CrashHandlers = {
    onUncaught(error, origin) {
      if (crashing) return
      crashing = true
      try {
        options.logger().log({ level: 'fatal', msg: 'runner.crash', event: 'runner.crash', component: 'runner', err: error, fields: { origin: origin ?? 'uncaughtException', exitCode: EXIT_CRASH } })
      } catch {
        rawFatal(error)
      }
      try {
        options.beforeExit?.()
      } finally {
        exit(EXIT_CRASH)
      }
    },
    onRejection(reason) {
      try {
        options.registry?.()?.inc('runner_unhandled_rejections_total')
        // A rejection without a reason still says so (`undefined`), never a line without `err`
        options.logger().log({ level: 'error', msg: 'runner.unhandled_rejection', event: 'runner.unhandled_rejection', component: 'runner', err: reason ?? String(reason), fields: { effect: 'logged and counted; the runner keeps serving' } })
      } catch {
        // a rejection is never fatal
      }
    },
    captureError(error, component = 'engine') {
      try {
        options.logger().log({ level: 'error', msg: 'runner.captured_error', event: 'runner.captured_error', component, err: error })
      } catch {
        // reporting never throws
      }
    },
    uninstall() {
      process.off('uncaughtException', uncaught)
      process.off('unhandledRejection', rejection)
    },
  }
  const uncaught = (error: unknown, origin?: string) => handlers.onUncaught(error, origin)
  const rejection = (reason: unknown) => handlers.onRejection(reason)
  process.on('uncaughtException', uncaught)
  process.on('unhandledRejection', rejection)
  return handlers
}
