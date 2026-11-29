import { peekAppHost } from '../host'
import { createConsoleLogger } from '../host/console'
import type { HostLogger } from '../host/types'

// The installed host's logger (FND-03): the desktop app's log file on desktop
// (host/desktop/logger.ts). Each call looks the host up, so module load order does not matter;
// before a host is installed (a unit test, a page that mounts none) lines go to the console, as
// the desktop logger's console output would print them.
const consoleLogger = createConsoleLogger()
const currentLogger = (): HostLogger => peekAppHost()?.logger ?? consoleLogger

type ScopedLog = Pick<Console, 'debug' | 'info' | 'warn' | 'error'>

function lazyScope(name: string): ScopedLog {
  let cache: { logger: HostLogger; scoped: ScopedLog } | null = null
  const scoped = (): ScopedLog => {
    const logger = currentLogger()
    if (cache?.logger !== logger) cache = { logger, scoped: logger.scope(name) }
    return cache.scoped
  }
  return {
    debug: (...args: unknown[]) => scoped().debug(...args),
    info: (...args: unknown[]) => scoped().info(...args),
    warn: (...args: unknown[]) => scoped().warn(...args),
    error: (...args: unknown[]) => scoped().error(...args),
  }
}

const log: HostLogger = {
  scope: lazyScope,
  debug: (...args: unknown[]) => currentLogger().debug(...args),
  info: (...args: unknown[]) => currentLogger().info(...args),
  warn: (...args: unknown[]) => currentLogger().warn(...args),
  error: (...args: unknown[]) => currentLogger().error(...args),
}

// Export scoped loggers for renderer process
export const rendererLog = log.scope('renderer')
export const searchLog = log.scope('search')

export default log
