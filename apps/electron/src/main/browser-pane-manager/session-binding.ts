/**
 * Binding browser instances to sessions.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { DEFAULT_BROWSER_SESSION, isMobileBrowserDevice, normalizeBrowserSessionName } from '@nexgile/shared/protocol'
import { mainLog } from '../logger'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

export function bindSession(this: BrowserPaneManager, id: string, sessionId: string, options?: { workspaceId?: string | null }): void {
  const instance = this.instances.get(id)
  if (instance) {
    const previousOwner = instance.ownerSessionId
    instance.boundSessionId = sessionId
    instance.ownerType = 'session'
    instance.ownerSessionId = sessionId
    // Adopt the new binder's workspace. Manual windows being reused for a
    // session start carrying that session's workspace so the receiving
    // workspace's UI sees them and others don't.
    if (options?.workspaceId !== undefined) {
      instance.workspaceId = options.workspaceId
    }
    if (previousOwner && previousOwner !== sessionId) startCleanForNewChat.call(this, instance, previousOwner)
    this.emitStateChange(instance)
  }
}

/**
 * A chat takes over a browser another chat used: what that chat set up and saw stays with it. A
 * window kept the earlier chat's phone (its `window-resize` refused, 412 px pages), its routes and
 * offline state, and the Browser panel and the agent's `network` listed the earlier chat's failures
 * as this chat's. The page itself stays; the device goes back to desktop without a reload (the chat
 * usually opens its own page next), and the chat's commands wait for that (`cleanStart`).
 */
export function startCleanForNewChat(this: BrowserPaneManager, instance: BrowserInstance, previousOwner: string): void {
  const mobile = isMobileBrowserDevice(instance.device)
  const emulated = mobile || instance.offline || Object.values(instance.media).some(value => value !== undefined && value !== null)
  instance.mocks = []
  instance.openedFiles.clear()
  instance.offline = false
  instance.media = {}
  instance.networkLogs = []
  instance.consoleLogs = []
  // A request the earlier chat's page started and that ends now is not listed either
  instance.logScopeStartedAt = Date.now()
  instance.pageHealth.take()
  instance.pageSpeed.take()
  this.clearDiagnostics(instance.id)
  mainLog.info(`[browser-pane] ${instance.id} now belongs to session ${instance.ownerSessionId} (was ${previousOwner}): it starts with no earlier device, routes or issues`)
  // As a new browser: no device named (the panel's size, no device badge)
  if (!mobile) instance.device = null
  if (!emulated) return
  const settled: Promise<void> = (mobile ? this.setBrowserDevice(instance, 'desktop') : this.applyEmulation(instance))
    .then(() => {
      if (instance.device === 'desktop') {
        instance.device = null
        this.emitStateChange(instance)
      }
    })
    .catch((error) => {
      mainLog.warn(`[browser-pane] emulation of ${instance.id} not taken off: ${error instanceof Error ? error.message : String(error)}`)
    })
    .then(() => {
      if (instance.cleanStart === settled) instance.cleanStart = null
    })
  instance.cleanStart = settled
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

export function getBoundForSession(this: BrowserPaneManager, sessionId: string, browserSession?: string): string | null {
  const name = normalizeBrowserSessionName(browserSession)
  for (const instance of this.instances.values()) {
    if (instance.ownerType === 'session' && instance.ownerSessionId === sessionId && instance.browserSession === name) {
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
      // A named session's browser (BRW-02) keeps its own cookies: never handed to anyone else
      i.browserSession === DEFAULT_BROWSER_SESSION &&
      (i.workspaceId === null || i.workspaceId === workspaceId),
  )
  if (candidates.length === 0) return null

  // Prefer visible windows first, then fall back to first available.
  return candidates.find((i) => i.isVisible) ?? candidates[0]
}

export function createForSession(
  this: BrowserPaneManager,
  sessionId: string,
  options?: { show?: boolean; allowReuseManual?: boolean; workspaceId?: string | null; browserSession?: string },
): string {
  const workspaceId = options?.workspaceId ?? null
  const browserSession = normalizeBrowserSessionName(options?.browserSession)
  const existing = this.getBoundForSession(sessionId, browserSession)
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

  if (browserSession !== DEFAULT_BROWSER_SESSION) {
    // A named session (BRW-02): its own browser from an earlier turn, else a new one with an empty
    // profile. It never adopts a window the user opened, whose cookies are the user's.
    const own = Array.from(this.instances.values()).find(
      i => i.ownerSessionId === sessionId && i.browserSession === browserSession && !i.window.isDestroyed(),
    )
    if (own) {
      this.bindSession(own.id, sessionId, { workspaceId: options?.workspaceId ?? own.workspaceId })
      if (options?.show) this.focus(own.id)
      return own.id
    }
    return this.createInstance(undefined, {
      show: options?.show ?? false,
      ownerType: 'session',
      ownerSessionId: sessionId,
      workspaceId,
      browserSession,
    })
  }

  // Reuse an unbound/manual window before creating a new one — local
  // sessions only. Remote agents must always get a fresh window so they
  // can never hijack a window the user opened manually.
  const allowReuseManual = options?.allowReuseManual ?? true
  if (allowReuseManual) {
    // The session's own browser from an earlier turn first, so a tab the user opened since stays theirs
    const reusable = Array.from(this.instances.values()).find(
      i => i.boundSessionId === null && i.ownerType === 'manual' && i.ownerSessionId === sessionId
        && i.browserSession === DEFAULT_BROWSER_SESSION && (i.workspaceId === null || i.workspaceId === workspaceId)
        && !i.window.isDestroyed(),
    ) ?? this.findReusableUnboundInstance(workspaceId)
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
