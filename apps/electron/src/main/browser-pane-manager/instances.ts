/**
 * Creating, finding, listing and destroying browser instances, and empty-state launches.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { mainLog } from '../logger'
import type {
  BrowserEmptyStateLaunchPayload,
  BrowserEmptyStateLaunchResult,
  BrowserInstanceInfo,
} from '@nexgile/app-ui/shared/types'
import { NEXGILE_DEEPLINK_SCHEME_PREFIX } from './constants'
import type { BrowserInstance } from './types'
import { dropSignInState } from './sign-ins'
import type { BrowserPaneManager } from '../browser-pane-manager'

export function destroyInstance(this: BrowserPaneManager, id: string): void {
  const instance = this.instances.get(id)
  if (!instance) {
    mainLog.info(`[browser-pane] destroy requested for missing instance id=${id}`)
    return
  }

  // A docked instance goes back to its own window first: its views must leave the host window
  if (instance.dock) this.undock(id)

  const destroyedBefore = instance.window.isDestroyed()
  mainLog.info(`[browser-pane] destroy requested id=${id} destroyedBefore=${destroyedBefore} keepAlive=${instance.keepAliveOnWindowClose}`)

  // Clear pending timers before destroying the window
  if (instance.inPageThemeTimer) {
    clearTimeout(instance.inPageThemeTimer)
    instance.inPageThemeTimer = null
  }
  if (instance.stepsEmitTimer) {
    clearTimeout(instance.stepsEmitTimer)
    instance.stepsEmitTimer = null
  }
  // A recording running in a browser that closes keeps what it has (BRW-08)
  if (instance.recording) void this.stopRecording(instance, 'agent')?.catch(() => {})
  instance.trace = null
  if (instance.diagnosticsEmitTimer) {
    clearTimeout(instance.diagnosticsEmitTimer)
    instance.diagnosticsEmitTimer = null
  }
  instance.themeObserverToken = null
  instance.pendingShowOnReady = false
  instance.pendingShowToken += 1
  // A page dialog still waiting is cancelled, so the page's process is never left blocked (BRW-11)
  this.dropPageCard(instance, 'destroyed')
  dropSignInState(instance)

  // Clean up in-flight network tracking for this instance's webContents
  const wcId = instance.pageWebContentsId
  this.inFlightRequestsByWebContentsId.delete(wcId)
  this.lastNetworkActivityByWebContentsId.delete(wcId)

  this.runCleanupStep(id, 'closePopupsForParent', () => this.closePopupsForParent(instance.id, 'parent_destroy'))
  this.runCleanupStep(id, 'applyAgentControlLock', () => this.applyAgentControlLock(instance, false))
  this.runCleanupStep(id, 'updateNativeOverlayState', () => this.updateNativeOverlayState(instance))

  try {
    if (!instance.window.isDestroyed()) {
      this.destroyingIds.add(id)
      instance.window.destroy()
    }
  } catch (error) {
    mainLog.warn(`[browser-pane] destroy failed id=${id} error=${error instanceof Error ? error.message : String(error)}`)
  } finally {
    // Finalize synchronously in case closed does not fire (or fires later).
    this.finalizeDestroyedInstance(instance, 'destroy')
    mainLog.info(`[browser-pane] destroy completed id=${id} removed=${!this.instances.has(id)}`)
  }
}

/**
 * Get an instance that is confirmed alive (window not destroyed).
 * Throws a clear error if the instance is missing or its window was closed.
 * Automatically cleans up stale entries from the instance map.
 */
export function requireAliveInstance(this: BrowserPaneManager, id: string): BrowserInstance {
  const instance = this.instances.get(id)
  if (!instance) throw new Error(`Browser instance not found: ${id}`)
  if (instance.window.isDestroyed()) {
    this.cleanupDestroyedInstance(instance, `lookup by id ${id}`)
    throw new Error(`Browser window was closed (instance: ${id})`)
  }
  return instance
}

export async function handleEmptyStateLaunchFromRenderer(
  this: BrowserPaneManager,
  senderWebContentsId: number,
  payload: BrowserEmptyStateLaunchPayload,
): Promise<BrowserEmptyStateLaunchResult> {
  const instance = this.findInstanceByPageWebContentsId(senderWebContentsId)
  if (!instance) {
    mainLog.warn(`[browser-pane] empty-state launch ignored: sender not mapped senderWebContentsId=${senderWebContentsId}`)
    return { ok: false, handled: false, reason: 'instance_not_found' }
  }

  const route = payload.route?.trim()
  if (!route) {
    mainLog.warn(`[browser-pane] empty-state launch missing route id=${instance.id}`)
    return { ok: false, handled: false, reason: 'missing_route' }
  }

  const token = payload.token ?? null
  const handled = await this.triggerEmptyStateRouteLaunch(instance, route, token, 'ipc')
  return {
    ok: true,
    handled,
    reason: handled ? undefined : 'duplicate',
  }
}

export function findInstanceByPageWebContentsId(this: BrowserPaneManager, senderWebContentsId: number): BrowserInstance | undefined {
  for (const instance of this.instances.values()) {
    if (instance.pageWebContentsId === senderWebContentsId) {
      return instance
    }
  }
  return undefined
}

export function resolveLaunchWorkspaceId(this: BrowserPaneManager): string | null {
  if (!this.windowManager) return null

  const focusedWindow = this.windowManager.getFocusedWindow()
  if (focusedWindow) {
    const focusedWorkspaceId = this.windowManager.getWorkspaceForWindow(focusedWindow.webContents.id)
    if (focusedWorkspaceId) {
      return focusedWorkspaceId
    }
  }

  const managedWindows = this.windowManager.getAllWindows()
  return managedWindows[0]?.workspaceId ?? null
}

export function buildDeepLinkFromRoute(this: BrowserPaneManager, route: string): string {
  const queryStart = route.indexOf('?')
  const routePath = queryStart >= 0 ? route.slice(0, queryStart) : route
  const routeQuery = queryStart >= 0 ? route.slice(queryStart + 1) : ''
  let normalizedPath = routePath.replace(/^\/+/, '')

  const workspaceId = this.resolveLaunchWorkspaceId()
  if (workspaceId && !normalizedPath.startsWith('workspace/')) {
    normalizedPath = `workspace/${encodeURIComponent(workspaceId)}/${normalizedPath}`
  }

  return `${NEXGILE_DEEPLINK_SCHEME_PREFIX}${normalizedPath}${routeQuery ? `?${routeQuery}` : ''}`
}

export async function triggerEmptyStateRouteLaunch(
  this: BrowserPaneManager,
  instance: BrowserInstance,
  route: string,
  token: string | null,
  source: 'hash' | 'ipc',
): Promise<boolean> {
  const dedupeToken = token ?? route
  if (dedupeToken && instance.lastLaunchToken === dedupeToken) {
    mainLog.info(`[browser-pane] ignoring duplicate empty-state launch id=${instance.id} source=${source} token=${dedupeToken}`)
    return false
  }

  instance.lastLaunchToken = dedupeToken
  const deepLink = this.buildDeepLinkFromRoute(route)
  mainLog.info(`[browser-pane] handling empty-state launch id=${instance.id} source=${source} route=${route} deepLink=${deepLink}`)

  await this.handleDeepLinkUrl(deepLink, true)
  return true
}

export function listInstances(this: BrowserPaneManager): BrowserInstanceInfo[] {
  const infos: BrowserInstanceInfo[] = []
  for (const instance of this.instances.values()) {
    if (instance.window.isDestroyed()) {
      this.cleanupDestroyedInstance(instance, 'listInstances')
      continue
    }
    infos.push(this.toInfo(instance))
  }
  return infos
}
