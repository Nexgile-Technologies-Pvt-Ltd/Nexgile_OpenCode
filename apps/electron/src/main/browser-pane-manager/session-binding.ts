/**
 * Binding browser instances to sessions.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { mainLog } from '../logger'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

export function bindSession(this: BrowserPaneManager, id: string, sessionId: string, options?: { workspaceId?: string | null }): void {
  const instance = this.instances.get(id)
  if (instance) {
    instance.boundSessionId = sessionId
    instance.ownerType = 'session'
    instance.ownerSessionId = sessionId
    // Adopt the new binder's workspace. Manual windows being reused for a
    // session start carrying that session's workspace so the receiving
    // workspace's UI sees them and others don't.
    if (options?.workspaceId !== undefined) {
      instance.workspaceId = options.workspaceId
    }
    this.emitStateChange(instance)
  }
}

export function unbindSession(this: BrowserPaneManager, id: string): void {
  const instance = this.instances.get(id)
  if (instance) {
    instance.boundSessionId = null
    instance.ownerType = 'manual'
    // Preserve ownerSessionId as last-known owner for lifecycle targeting.
    this.emitStateChange(instance)
  }
}

/** Unbind all instances bound to the given session (non-destructive — window stays alive and reusable). */
export function unbindAllForSession(this: BrowserPaneManager, sessionId: string): void {
  for (const instance of this.instances.values()) {
    if (instance.boundSessionId === sessionId) {
      instance.boundSessionId = null
      instance.ownerType = 'manual'
      // Keep ownerSessionId for post-turn lifecycle commands like `close` and `hide`.
      instance.ownerSessionId = instance.ownerSessionId ?? sessionId
      this.emitStateChange(instance)
      mainLog.info(`[browser-pane] Unbound instance ${instance.id} from session ${sessionId} (owner retained: ${instance.ownerSessionId ?? 'none'})`)
    }
  }
}

export function getBoundForSession(this: BrowserPaneManager, sessionId: string): string | null {
  for (const instance of this.instances.values()) {
    if (instance.ownerType === 'session' && instance.ownerSessionId === sessionId) {
      if (instance.window.isDestroyed()) {
        this.cleanupDestroyedInstance(instance, `getBoundForSession(${sessionId})`)
        continue
      }
      return instance.id
    }
  }
  return null
}

/**
 * Pick an unbound window that the caller's workspace is allowed to adopt.
 *
 * Why workspace filtering matters: when a session ends, its window stays
 * alive and becomes `ownerType='manual'` so the next turn of the **same**
 * session can re-bind it. But the window keeps its original `workspaceId`.
 * Without filtering, a session in workspace B would grab a window left
 * behind by workspace A — moving the window across workspaces, which is
 * exactly the leak this whole workspace-isolation work is fixing.
 *
 * Rule: adoption is allowed if the unbound window has `workspaceId === null`
 * (truly user-opened, no workspace context) OR matches the caller's
 * `workspaceId`. Same-workspace reuse covers the legitimate "turn ended,
 * next turn re-binds" case as well as any future turn of any session in
 * that workspace.
 */
export function findReusableUnboundInstance(this: BrowserPaneManager, workspaceId: string | null): BrowserInstance | null {
  const candidates = Array.from(this.instances.values()).filter(
    (i) =>
      i.boundSessionId === null &&
      i.ownerType === 'manual' &&
      (i.workspaceId === null || i.workspaceId === workspaceId),
  )
  if (candidates.length === 0) return null

  // Prefer visible windows first, then fall back to first available.
  return candidates.find((i) => i.isVisible) ?? candidates[0]
}

export function createForSession(
  this: BrowserPaneManager,
  sessionId: string,
  options?: { show?: boolean; allowReuseManual?: boolean; workspaceId?: string | null },
): string {
  const workspaceId = options?.workspaceId ?? null
  const existing = this.getBoundForSession(sessionId)
  if (existing) {
    // Already bound — adopt the workspace if the caller provided one and the
    // existing instance was bound before we knew about its workspace.
    if (options?.workspaceId !== undefined) {
      const instance = this.instances.get(existing)
      if (instance) instance.workspaceId = options.workspaceId
    }
    if (options?.show) {
      this.focus(existing)
    }
    return existing
  }

  // Reuse an unbound/manual window before creating a new one — local
  // sessions only. Remote agents must always get a fresh window so they
  // can never hijack a window the user opened manually.
  const allowReuseManual = options?.allowReuseManual ?? true
  if (allowReuseManual) {
    const reusable = this.findReusableUnboundInstance(workspaceId)
    if (reusable) {
      this.bindSession(reusable.id, sessionId, { workspaceId })
      if (options?.show) {
        this.focus(reusable.id)
      }
      mainLog.info(`[browser-pane] Reused unbound instance ${reusable.id} for session ${sessionId} (workspace=${workspaceId ?? 'none'})`)
      return reusable.id
    }
  }

  return this.createInstance(undefined, {
    show: options?.show ?? false,
    ownerType: 'session',
    ownerSessionId: sessionId,
    workspaceId,
  })
}

export function getBoundInstanceId(this: BrowserPaneManager, sessionId: string): string | null {
  for (const [id, instance] of this.instances) {
    if (instance.boundSessionId === sessionId) {
      if (instance.window.isDestroyed()) {
        this.cleanupDestroyedInstance(instance, `getBoundInstanceId(${sessionId})`)
        continue
      }
      return id
    }
  }
  return null
}

export async function clearVisualsForSession(this: BrowserPaneManager, sessionId: string): Promise<void> {
  for (const instance of this.instances.values()) {
    if (instance.boundSessionId === sessionId) {
      instance.agentControl = null
      this.applyAgentControlLock(instance, false)
      this.updateNativeOverlayState(instance)
      this.emitStateChange(instance)
    }
  }
}
