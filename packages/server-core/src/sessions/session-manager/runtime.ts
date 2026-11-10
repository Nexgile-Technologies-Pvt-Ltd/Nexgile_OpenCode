/**
 * Module-level runtime wiring for SessionManager: the platform reference, the scoped session logger and the runtime hooks set by the host app.
 *
 * Split out of SessionManager.ts (issue #90); SessionManager.ts re-exports the public names.
 */

import { createScopedLogger, CONSOLE_LOGGER, type PlatformServices, type Logger } from '@nexgile/server-core/runtime'
import type { BackendHostRuntimeContext } from '@nexgile/shared/agent/backend'

// Module-level platform ref — set once during init via setSessionPlatform()
export let _platform: PlatformServices | null = null

// Scoped logger — upgraded from console fallback when setSessionPlatform() is called.
// Named `sessionLog` so all ~30 existing call sites remain unchanged.
export let sessionLog: Logger = createScopedLogger(CONSOLE_LOGGER, 'session')

export function setSessionPlatform(platform: PlatformServices): void {
  _platform = platform
  sessionLog = createScopedLogger(platform.logger, 'session')
}

export interface SessionRuntimeHooks {
  updateBadgeCount: (count: number) => void
  captureException: (error: unknown, context?: { errorSource?: string; sessionId?: string }) => void
  onSessionStarted: () => void
  onSessionStopped: () => void
  /**
   * THR-21: keep the computer from sleeping while a thread of a project with **Keep the computer
   * awake while threads work** is working. Null where the host cannot (a headless server): the
   * setting then says "Not available on this computer."
   */
  keepThreadsAwake: ((on: boolean) => void) | null
}

export const defaultSessionRuntimeHooks: SessionRuntimeHooks = {
  updateBadgeCount: () => {},
  onSessionStarted: () => {},
  onSessionStopped: () => {},
  keepThreadsAwake: null,
  captureException: (error, context) => {
    const err = error instanceof Error ? error : new Error(String(error))
    if (_platform?.captureError) {
      _platform.captureError(err)
      return
    }
    sessionLog.error('[runtime-hooks] captureException fallback:', {
      errorSource: context?.errorSource,
      sessionId: context?.sessionId,
      message: err.message,
      stack: err.stack,
    })
  },
}

export let sessionRuntimeHooks: SessionRuntimeHooks = defaultSessionRuntimeHooks

export function setSessionRuntimeHooks(hooks: Partial<SessionRuntimeHooks>): void {
  sessionRuntimeHooks = {
    ...sessionRuntimeHooks,
    ...hooks,
  }
}

export function buildBackendHostRuntimeContext(): BackendHostRuntimeContext {
  if (!_platform) throw new Error('setSessionPlatform() must be called before session creation')
  return {
    appRootPath: _platform.appRootPath,
    resourcesPath: _platform.resourcesPath,
    isPackaged: _platform.isPackaged,
  }
}
