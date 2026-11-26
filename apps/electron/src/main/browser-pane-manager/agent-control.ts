/**
 * Toolbar readiness and agent-control state.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { normalizeBrowserSessionName } from '@nexgile/shared/protocol'
import { mainLog } from '../logger'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'
import { showOwnWindow } from './navigation'

export function markToolbarReady(this: BrowserPaneManager, instance: BrowserInstance, reason: string): void {
  if (instance.toolbarReady || instance.window.isDestroyed()) return

  instance.toolbarReady = true
  mainLog.info(`[browser-pane] toolbar ready id=${instance.id} reason=${reason}`)

  const shouldShowNow = instance.showOnCreate || instance.pendingShowOnReady
  if (!shouldShowNow) return

  const tokenAtReady = instance.pendingShowToken
  instance.pendingShowOnReady = false

  if (instance.window.isDestroyed()) return
  if (instance.pendingShowToken !== tokenAtReady) return

  showOwnWindow(instance.window)
  instance.isVisible = true
  this.emitStateChange(instance)

}

// ---------------------------------------------------------------------------
// Agent Control — persistent overlay while agent is using the browser
// ---------------------------------------------------------------------------

/**
 * Activate or update the agent control overlay on the browser instance
 * bound to the given session. Called from sessions.ts on browser_* tool_start events.
 */
export function setAgentControl(
  this: BrowserPaneManager,
  sessionId: string,
  meta: { displayName?: string; intent?: string },
  options?: { workspaceId?: string | null; browserSession?: string },
): void {
  const browserSession = normalizeBrowserSessionName(options?.browserSession)
  for (const instance of this.instances.values()) {
    if (instance.boundSessionId === sessionId && instance.browserSession === browserSession) {
      // The user has this browser (BRW-03): no overlay over their page; the agent's call waits
      if (instance.takeover) {
        mainLog.info(`[browser-pane] agent control skipped: the user has id=${instance.id}`)
        return
      }
      instance.agentControl = {
        active: true,
        sessionId,
        displayName: meta.displayName,
        intent: meta.intent,
      }

      // Backfill workspaceId for instances that were created before the
      // workspace was known (legacy callers / pre-workspaceId code paths).
      if (options?.workspaceId !== undefined && instance.workspaceId === null) {
        instance.workspaceId = options.workspaceId
      }

      const label = this.getAgentControlLabel(instance.agentControl)

      this.reapplyAgentControlVisual(instance)
      this.emitStateChange(instance)

      mainLog.info(`[browser-pane] agent control activated session=${sessionId} label=${label}`)
      return
    }
  }
}

/**
 * Clear the agent control overlay for the given session.
 * Called on explicit browser_tool release and session/window teardown.
 */
export function clearAgentControl(this: BrowserPaneManager, sessionId: string): void {
  for (const instance of this.instances.values()) {
    if (instance.boundSessionId === sessionId && instance.agentControl?.active) {
      instance.agentControl = null
      this.applyAgentControlLock(instance, false)
      this.updateNativeOverlayState(instance)
      this.emitStateChange(instance)
      mainLog.info(`[browser-pane] agent control released session=${sessionId}`)
    }
  }
}

export function clearAgentControlForInstance(this: BrowserPaneManager, instanceId: string, sessionId?: string): { released: boolean; reason?: string } {
  const instance = this.instances.get(instanceId)
  if (!instance) {
    return { released: false, reason: `Browser window "${instanceId}" not found.` }
  }

  if (sessionId) {
    if (instance.boundSessionId && instance.boundSessionId !== sessionId) {
      return { released: false, reason: `Browser window "${instanceId}" is locked to session ${instance.boundSessionId}.` }
    }

    if (!instance.boundSessionId && instance.ownerSessionId && instance.ownerSessionId !== sessionId) {
      return { released: false, reason: `Browser window "${instanceId}" is currently owned by session ${instance.ownerSessionId}.` }
    }
  }

  if (!instance.agentControl?.active) {
    return { released: false, reason: 'No active agent overlay on the target window.' }
  }

  instance.agentControl = null
  this.applyAgentControlLock(instance, false)
  this.updateNativeOverlayState(instance)
  this.emitStateChange(instance)
  mainLog.info(`[browser-pane] agent control released instance=${instanceId}${sessionId ? ` session=${sessionId}` : ''}`)

  return { released: true }
}
