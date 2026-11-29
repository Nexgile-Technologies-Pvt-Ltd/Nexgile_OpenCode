/**
 * The web host's logger (WEB-01, on FND-03's `HostLogger`): the browser console, with the
 * desktop's `[scope]` prefixes. Nothing is sent anywhere.
 */
import { createConsoleLogger } from '@/host/console'
import type { HostLogger } from '@/host/types'

export function createWebLogger(sink: Pick<Console, 'debug' | 'info' | 'warn' | 'error'> = console): HostLogger {
  return createConsoleLogger(sink)
}
