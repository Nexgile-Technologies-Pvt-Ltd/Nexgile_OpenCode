/**
 * The desktop host's logger (FND-03): electron-log's renderer logger, as the renderer used before
 * the host seam. Its lines go to DevTools and, over IPC, to the main process's log file; scopes
 * (`renderer`, `search`, `perf`) are electron-log scopes, so log lines read as they did.
 *
 * Only files under host/desktop/ may import Electron modules (packages/app-ui/README.md, "Hosts").
 */
import log from 'electron-log/renderer'
import type { HostLogger } from '../types'

type ElectronLogLike = Pick<HostLogger, 'debug' | 'info' | 'warn' | 'error'> & {
  scope(name: string): Pick<Console, 'debug' | 'info' | 'warn' | 'error'>
}

export function createDesktopLogger(base: ElectronLogLike = log): HostLogger {
  return {
    scope: (name: string) => base.scope(name),
    debug: (...args: unknown[]) => base.debug(...args),
    info: (...args: unknown[]) => base.info(...args),
    warn: (...args: unknown[]) => base.warn(...args),
    error: (...args: unknown[]) => base.error(...args),
  }
}
