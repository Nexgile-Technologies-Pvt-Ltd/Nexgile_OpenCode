/**
 * Clean-up for the surfaces removed from the desktop build (issue #7).
 *
 * Nexgile Code is a desktop app only. Earlier builds (inherited from upstream
 * Craft Agents) could connect a workspace to a remote server, run as a server
 * for other machines ("server mode") and bridge sessions to Telegram, WhatsApp
 * and Lark through the messaging gateway. All of that is gone, so settings
 * left over from those features are cleared once at startup:
 *
 * - workspaces that pointed at a remote server are removed from the workspace
 *   list (kept in `removed-remote-workspaces.json`, see removeRemoteWorkspaces)
 * - the old `serverConfig` (server mode port, TLS paths, access token) and
 *   the remote-agent `allowRemoteEvaluate` switch are dropped from config.json
 * - stored messaging bot tokens (`messaging_bearer` credentials) are deleted
 *
 * Each step is independent and never throws: a failure is logged and startup
 * continues.
 */

import { loadStoredConfig, removeRemoteWorkspaces, saveConfig } from '@nexgile/shared/config'
import { getCredentialManager } from '@nexgile/shared/credentials'

export interface RemovedSurfacesLogger {
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
}

export interface RemovedSurfacesResult {
  removedRemoteWorkspaces: number
  removedServerConfig: boolean
  removedMessagingCredentials: number
}

/** config.json keys that only made sense with a remote server or server mode. */
const LEGACY_SERVER_KEYS = ['serverConfig', 'allowRemoteEvaluate'] as const

/** Drop the legacy server-mode settings from config.json. Returns true when something was removed. */
export function removeLegacyServerConfig(): boolean {
  const config = loadStoredConfig() as (ReturnType<typeof loadStoredConfig> & Record<string, unknown>) | null
  if (!config) return false
  const present = LEGACY_SERVER_KEYS.filter(key => key in config)
  if (present.length === 0) return false
  for (const key of present) delete config[key]
  saveConfig(config)
  return true
}

/** Delete every stored messaging-gateway credential (Telegram / WhatsApp / Lark tokens). */
export async function removeMessagingCredentials(): Promise<number> {
  const manager = getCredentialManager()
  const ids = await manager.list({ type: 'messaging_bearer' })
  let removed = 0
  for (const id of ids) {
    if (await manager.delete(id)) removed++
  }
  return removed
}

export async function cleanUpRemovedSurfaces(log: RemovedSurfacesLogger): Promise<RemovedSurfacesResult> {
  const result: RemovedSurfacesResult = {
    removedRemoteWorkspaces: 0,
    removedServerConfig: false,
    removedMessagingCredentials: 0,
  }

  try {
    const removed = removeRemoteWorkspaces()
    result.removedRemoteWorkspaces = removed.length
    if (removed.length > 0) {
      log.info(`[desktop-only] Removed ${removed.length} remote-server workspace(s) from the workspace list (saved in removed-remote-workspaces.json)`)
    }
  } catch (err) {
    log.warn('[desktop-only] Could not remove remote-server workspaces:', err instanceof Error ? err.message : err)
  }

  try {
    result.removedServerConfig = removeLegacyServerConfig()
    if (result.removedServerConfig) log.info('[desktop-only] Removed the old server mode settings')
  } catch (err) {
    log.warn('[desktop-only] Could not remove the old server mode settings:', err instanceof Error ? err.message : err)
  }

  try {
    result.removedMessagingCredentials = await removeMessagingCredentials()
    if (result.removedMessagingCredentials > 0) {
      log.info(`[desktop-only] Deleted ${result.removedMessagingCredentials} stored messaging token(s)`)
    }
  } catch (err) {
    log.warn('[desktop-only] Could not delete stored messaging tokens:', err instanceof Error ? err.message : err)
  }

  return result
}
