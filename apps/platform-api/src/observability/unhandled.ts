/**
 * A promise that fails while nobody waits for it, and an error that nobody caught.
 *
 * - `unhandledRejection`: one `error` line (`unhandled_rejection`) with the reason's stack, counted in `unhandled_rejections_total`, and the service
 *   keeps serving, as the runner does (RUN-12, apps/cloud-runner/src/telemetry/crash.ts). Without this Bun ends the process: one runner whose
 *   connection was lost at the wrong moment took the requests, the jobs and the co-editing of every organisation with it (#2287). In watch mode, which
 *   the local stack uses, Bun does not end but no timer runs any more: requests are answered, and no job, no sleep and no time limit goes on.
 * - `uncaughtException`: one `fatal` line (`uncaught_exception`), then exit 1; whoever runs the process starts it again.
 */
import type { Logger } from './logger.ts'

/** Installs both for the whole process. `onRejection` counts; returns a function that takes them away again (tests). */
export function handleTheUnhandled(logger: Pick<Logger, 'error' | 'fatal'>, onRejection: () => void, exit: (code: number) => void = (code) => process.exit(code)): () => void {
  const rejection = (reason: unknown) => {
    try {
      onRejection()
      // one without a reason still says so
      logger.error('A promise failed and nobody waited for it', { event: 'unhandled_rejection', err: reason ?? new Error(String(reason)) })
    } catch {
      // telling of it never ends the service
    }
  }
  const exception = (err: unknown) => {
    try {
      logger.fatal('An error that nobody caught: the process ends', { event: 'uncaught_exception', err })
    } finally {
      exit(1)
    }
  }
  // The root @types/node 25 and bun-types 1.4 disagree on process.on's overloads (main.ts); these are plain events here.
  const events = process as unknown as Record<'on' | 'off', (event: 'unhandledRejection' | 'uncaughtException', listener: (what: unknown) => void) => void>
  events.on('unhandledRejection', rejection)
  events.on('uncaughtException', exception)
  return () => {
    events.off('unhandledRejection', rejection)
    events.off('uncaughtException', exception)
  }
}
