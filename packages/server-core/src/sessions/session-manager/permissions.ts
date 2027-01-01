/**
 * Permission requests, admin "remember" approvals and per-session permission modes.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import {
  setPermissionMode,
  hydratePreviousPermissionMode,
  getPermissionModeDiagnostics,
  addPermissionRule,
  describePermissionRule,
  resumeAutoMode,
  type PermissionMode,
} from '@nexgile/shared/agent'
import { getManagedSettings, isPermissionModeAllowed, permittedPermissionMode } from '@nexgile/shared/managed-settings'
import { sourceExists } from '@nexgile/shared/sources'
import { lastPersonMessageId } from './prompt-suggestions'
import { sessionLog } from './runtime'
import { MAX_ADMIN_REMEMBER_MINUTES } from './constants'
import type { SessionManager } from '../SessionManager'
import { closeTextAsks } from './message-rules'
import { agentTelemetry, telemetryContext } from '../../telemetry'
import { noteRefusal } from '../../look-back/recorder'

export function getAdminRememberKey(this: SessionManager, sessionId: string, commandHash: string): string {
  return `${sessionId}:${commandHash}`
}

export function hasActiveAdminRememberApproval(this: SessionManager, sessionId: string, commandHash: string): boolean {
  const key = this.getAdminRememberKey(sessionId, commandHash)
  const entry = this.adminRememberApprovals.get(key)
  if (!entry) {
    return false
  }

  if (Date.now() > entry.expiresAt) {
    this.adminRememberApprovals.delete(key)
    this.privilegedExecutionBroker.auditEvent('privileged_remember_window_expired', {
      sessionId,
      commandHash,
      sourceRequestId: entry.sourceRequestId,
      expiresAt: entry.expiresAt,
    })
    return false
  }

  return true
}

export function storeAdminRememberApproval(this: SessionManager, sessionId: string, commandHash: string, sourceRequestId: string, rememberForMinutes: number): void {
  const boundedMinutes = Math.min(Math.max(Math.floor(rememberForMinutes), 1), MAX_ADMIN_REMEMBER_MINUTES)
  const now = Date.now()
  const expiresAt = now + boundedMinutes * 60 * 1000

  this.adminRememberApprovals.set(this.getAdminRememberKey(sessionId, commandHash), {
    createdAt: now,
    expiresAt,
    sourceRequestId,
  })

  this.privilegedExecutionBroker.auditEvent('privileged_remember_window_stored', {
    sessionId,
    commandHash,
    sourceRequestId,
    rememberForMinutes: boundedMinutes,
    createdAt: now,
    expiresAt,
  })
}

export function clearAdminRememberApprovalsForSession(this: SessionManager, sessionId: string): void {
  const prefix = `${sessionId}:`
  for (const key of this.adminRememberApprovals.keys()) {
    if (key.startsWith(prefix)) {
      this.adminRememberApprovals.delete(key)
    }
  }
}

export function clearPendingPermissionRequestsForSession(this: SessionManager, sessionId: string): void {
  closeTextAsks.call(this, sessionId)
  for (const [requestId, metadata] of this.pendingPermissionRequests.entries()) {
    if (metadata.sessionId === sessionId) {
      this.pendingPermissionRequests.delete(requestId)
    }
  }
}

/**
 * Respond to a pending permission request
 * Returns true if the response was delivered, false if agent/session is gone
 */
export function respondToPermission(
  this: SessionManager,
  sessionId: string,
  requestId: string,
  allowed: boolean,
  alwaysAllow: boolean,
  options?: import('@nexgile/shared/protocol').PermissionResponseOptions,
): boolean {
  const managed = this.sessions.get(sessionId)
  if (managed?.agent) {
    const requestMeta = this.pendingPermissionRequests.get(requestId)
    // Already answered (another window, a chat binding) or unknown: report it instead of a
    // misleading success, and don't answer it twice (upstream craft-agents-oss#1130)
    if (requestMeta?.sessionId !== sessionId) {
      sessionLog.info(`Permission response for ${requestId} ignored: not pending in session ${sessionId}`)
      return false
    }
    this.pendingPermissionRequests.delete(requestId)
    if (!allowed) {
      managed.refusedAfterMessageId = lastPersonMessageId(managed.messages)
      noteRefusal(managed, requestId)
    }

    if (requestMeta.type === 'admin_approval') {
      const brokerResult = this.privilegedExecutionBroker.resolveApproval(requestId, allowed, {
        expectedCommandHash: requestMeta.commandHash,
      })
      if (!brokerResult.ok) {
        sessionLog.warn(`Admin approval rejected by broker for ${requestId}: ${brokerResult.reason}`)
        // Broker rejection should fail closed.
        managed.agent.respondToPermission(requestId, false, false)
        this.sendEvent({ type: 'permission_answered', sessionId, requestId }, managed.workspace.id)
        return false
      }

      if (allowed && requestMeta.commandHash && options?.rememberForMinutes) {
        this.storeAdminRememberApproval(sessionId, requestMeta.commandHash, requestId, options.rememberForMinutes)
      }
    }

    // "Always Deny" (issue #13): save the prompt's deny rule; later runs are blocked in every mode.
    if (!allowed && options?.alwaysDeny && requestMeta?.denyRule) {
      try {
        const added = addPermissionRule(managed.workspace.rootPath, requestMeta.denyRule)
        sessionLog.info(`Always Deny saved rule ${describePermissionRule(requestMeta.denyRule)} (new=${added})`)
      } catch (error) {
        sessionLog.warn(`Always Deny could not save its rule for ${requestId}:`, error)
      }
    }

    // "Yes, and don't ask again for: <rule>" (Claude Code's prompt): save the rule, so later calls
    // it covers run without asking. A connector tool's rule goes to its source's permissions.json
    // (where Settings shows its per-tool choice), anything else to the workspace's: also the rule of a
    // server that a skill brings, which is no connector of the workspace and has no list of its own there.
    if (allowed && alwaysAllow && requestMeta?.allowRule) {
      try {
        const rule = requestMeta.allowRule
        const ofSource = (rule.capability === 'mcp' || rule.capability === 'api') ? rule.source : undefined
        const sourceSlug = ofSource && sourceExists(managed.workspace.rootPath, ofSource) ? ofSource : undefined
        const added = addPermissionRule(managed.workspace.rootPath, sourceSlug ? { ...rule, source: undefined } : rule, sourceSlug)
        sessionLog.info(`Don't ask again: saved rule ${describePermissionRule(rule)}${sourceSlug ? ` for ${sourceSlug}` : ''} (new=${added})`)
      } catch (error) {
        sessionLog.warn(`Don't ask again could not save its rule for ${requestId}:`, error)
      }
    }

    // "Yes, allow all edits during this session" / "Yes, and switch to auto mode"
    if (allowed && options?.switchToMode && (options.switchToMode === 'accept-edits' || options.switchToMode === 'guarded')) {
      this.setSessionPermissionMode(sessionId, options.switchToMode)
      sessionLog.info(`Permission ${requestId}: the chat switched to ${options.switchToMode}`)
    }

    // Approving an action auto mode left with the person resumes a paused auto mode (Claude Code)
    if (allowed && requestMeta?.autoModeRisk) resumeAutoMode(sessionId)

    sessionLog.info(`Permission response for ${requestId}: allowed=${allowed}, alwaysAllow=${alwaysAllow}`)
    agentTelemetry().toolDecision(telemetryContext(managed), requestMeta?.toolName, allowed ? 'accept' : 'reject', alwaysAllow ? 'user_always' : 'user')
    const alsoApproved = managed.agent.respondToPermission(requestId, allowed, alwaysAllow)
    // THR-22: wherever it was answered, every window drops its card.
    this.sendEvent({ type: 'permission_answered', sessionId, requestId }, managed.workspace.id)
    // "Always Allow" also approved the other waiting prompts it covers: their cards close too
    for (const approvedId of Array.isArray(alsoApproved) ? alsoApproved : []) {
      this.pendingPermissionRequests.delete(approvedId)
      sessionLog.info(`Permission ${approvedId} approved by the Always Allow of ${requestId}`)
      this.sendEvent({ type: 'permission_answered', sessionId, requestId: approvedId }, managed.workspace.id)
    }
    return true
  } else {
    sessionLog.warn(`Cannot respond to permission - no agent for session ${sessionId}`)
    return false
  }
}

/** The open chats of a workspace ask again for what an "Always Allow" answer stored in them. */
export function forgetAllowedCalls(this: SessionManager, workspaceId: string): void {
  for (const managed of this.sessions.values()) {
    if (managed.workspace.id === workspaceId) managed.agent?.forgetAllowedCalls()
  }
}

/**
 * The organization's policy on Bypass permissions changed: the sessions that run at a level it forbids go on in Auto,
 * and their windows show it. (A running turn's next check already follows the policy, see the mode manager.)
 */
export function applyPermissionPolicy(this: SessionManager): void {
  for (const managed of this.sessions.values()) {
    if (managed.permissionMode && !isPermissionModeAllowed(getManagedSettings(managed.id), managed.permissionMode)) {
      this.setSessionPermissionMode(managed.id, managed.permissionMode)
    }
  }
}

/**
 * Set the permission mode for a session ('safe', 'ask', 'guarded', 'allow-all'). A level the
 * organization forbids becomes the one it leaves.
 */
export function setSessionPermissionMode(this: SessionManager, sessionId: string, requested: PermissionMode): void {
  const mode = permittedPermissionMode(getManagedSettings(sessionId), requested)
  const managed = this.sessions.get(sessionId)
  if (managed) {
    const previousManagedMode = managed.permissionMode ?? 'ask'
    const diagnosticsBefore = getPermissionModeDiagnostics(sessionId)
    const previousEffectiveMode = diagnosticsBefore.permissionMode

    // No-op only when BOTH managed state and mode-manager state already match.
    // If managed state matches but diagnostics drifted, heal authoritative mode state.
    if (previousManagedMode === mode && previousEffectiveMode === mode) {
      return
    }

    if (previousManagedMode === mode && previousEffectiveMode !== mode) {
      sessionLog.warn('Permission mode drift detected on same-mode update; reconciling authoritative mode state', {
        sessionId,
        managedMode: previousManagedMode,
        diagnosticsMode: previousEffectiveMode,
        targetMode: mode,
        modeVersion: diagnosticsBefore.modeVersion,
        changedBy: diagnosticsBefore.lastChangedBy,
      })
    }

    // Update in-memory managed mode first
    managed.permissionMode = mode

    // Reconcile mode-manager state for this specific session.
    if (previousEffectiveMode !== mode) {
      const changedBy = previousManagedMode === mode ? 'restore' : 'user'
      setPermissionMode(sessionId, mode, { changedBy })
    }

    const diagnostics = getPermissionModeDiagnostics(sessionId)
    managed.previousPermissionMode = diagnostics.previousPermissionMode
    sessionLog.info('Permission mode changed', {
      sessionId,
      permissionMode: mode,
      modeVersion: diagnostics.modeVersion,
      changedBy: diagnostics.lastChangedBy,
      changedAt: diagnostics.lastChangedAt,
    })

    // Forward to the agent instance so backends can propagate mode changes downstream.
    if (managed.agent) {
      managed.agent.setPermissionMode(mode)
    }

    this.sendEvent({
      type: 'permission_mode_changed',
      sessionId: managed.id,
      permissionMode: mode,
      modeVersion: diagnostics.modeVersion,
      changedBy: diagnostics.lastChangedBy,
      changedAt: diagnostics.lastChangedAt,
      previousPermissionMode: diagnostics.previousPermissionMode,
      transitionDisplay: diagnostics.transitionDisplay,
    }, managed.workspace.id)
    // Persist to disk
    this.persistSession(managed)
  }
}

/**
 * Get authoritative permission mode diagnostics for a session.
 * Used by renderer to reconcile optimistic/stale mode state.
 */
export function getSessionPermissionModeState(this: SessionManager, sessionId: string): {
  permissionMode: PermissionMode
  previousPermissionMode?: PermissionMode
  transitionDisplay?: string
  modeVersion: number
  changedAt: string
  changedBy: 'user' | 'system' | 'restore' | 'automation' | 'unknown'
} | null {
  const managed = this.sessions.get(sessionId)
  if (!managed) return null

  let diagnostics = getPermissionModeDiagnostics(sessionId)

  // Hydrate persisted transition context when mode-manager has been reset (e.g. app restart).
  if (managed.previousPermissionMode && !diagnostics.previousPermissionMode) {
    hydratePreviousPermissionMode(sessionId, managed.previousPermissionMode)
    diagnostics = getPermissionModeDiagnostics(sessionId)
  }

  // Heal restore races where mode-manager still has default state while
  // session metadata already has a persisted non-default mode.
  if (managed.permissionMode && diagnostics.permissionMode !== managed.permissionMode) {
    sessionLog.warn('Permission mode diagnostics mismatch, reconciling to managed session mode', {
      sessionId,
      managedMode: managed.permissionMode,
      diagnosticsMode: diagnostics.permissionMode,
      modeVersion: diagnostics.modeVersion,
      changedBy: diagnostics.lastChangedBy,
    })
    setPermissionMode(sessionId, managed.permissionMode, { changedBy: 'restore' })
    if (managed.previousPermissionMode) {
      hydratePreviousPermissionMode(sessionId, managed.previousPermissionMode)
    }
    diagnostics = getPermissionModeDiagnostics(sessionId)
  }

  managed.previousPermissionMode = diagnostics.previousPermissionMode

  return {
    permissionMode: diagnostics.permissionMode,
    previousPermissionMode: diagnostics.previousPermissionMode,
    transitionDisplay: diagnostics.transitionDisplay,
    modeVersion: diagnostics.modeVersion,
    changedAt: diagnostics.lastChangedAt,
    changedBy: diagnostics.lastChangedBy,
  }
}
