/**
 * Browser-safe logger and crash reporter for hosts with no log file or crash reporting: the test
 * host, the playground and the desktop app's browser pages (FND-03). They send nothing anywhere.
 */
import type { CrashReporter, HostLogger } from './types'

type LogMethods = Pick<Console, 'debug' | 'info' | 'warn' | 'error'>

/** Logs to the console; a scope prefixes its lines with `[name]`. */
export function createConsoleLogger(sink: LogMethods = console): HostLogger {
  const scoped = (name: string): LogMethods => ({
    debug: (...args: unknown[]) => sink.debug(`[${name}]`, ...args),
    info: (...args: unknown[]) => sink.info(`[${name}]`, ...args),
    warn: (...args: unknown[]) => sink.warn(`[${name}]`, ...args),
    error: (...args: unknown[]) => sink.error(`[${name}]`, ...args),
  })
  return {
    scope: scoped,
    debug: (...args: unknown[]) => sink.debug(...args),
    info: (...args: unknown[]) => sink.info(...args),
    warn: (...args: unknown[]) => sink.warn(...args),
    error: (...args: unknown[]) => sink.error(...args),
  }
}

/** Reports nothing. A host without crash-reporting consent (WEB-01, WEB-02) uses it until it has one. */
export const NOOP_CRASH_REPORTER: CrashReporter = {
  init: () => {},
  captureException: () => {},
}
