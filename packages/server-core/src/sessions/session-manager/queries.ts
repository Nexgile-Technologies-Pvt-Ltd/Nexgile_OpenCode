/**
 * Read-only queries: workspaces, session lists, unread summary, badge and session lookups.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { getWorkspaces, type Workspace, type WorkspaceInfo } from '@nexgile/shared/config'
import type { ActiveSessionInfo, SessionProcessingStatus } from '@nexgile/core/types'
import { getSessionPath as getSessionStoragePath } from '@nexgile/shared/sessions'
import { type Session, type UnreadSummary, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { sessionRuntimeHooks, sessionLog } from './runtime'
import { messagesWithWaiting } from './far-sessions'
import { managedToSession } from './managed-session'
import type { SessionManager } from '../SessionManager'
import { COMPUTER_USE_PERMISSION_TYPE, ENTIRE_SCREEN_APP } from '@nexgile/shared/computer-use'

export function listWorkspaces(this: SessionManager): Workspace[] {
  return getWorkspaces()
}

export function getWorkspacesInfo(this: SessionManager): WorkspaceInfo[] {
  return getWorkspaces().map(({ rootPath, createdAt, ...info }) => info)
}

export function getActiveSessionCount(this: SessionManager, workspaceId?: string): number {
  let count = 0
  for (const managed of this.sessions.values()) {
    if (workspaceId && managed.workspace.id !== workspaceId) continue
    if (managed.isProcessing) count++
  }
  return count
}

export function getActiveSessionsInfo(this: SessionManager): ActiveSessionInfo[] {
  const result: ActiveSessionInfo[] = []
  for (const managed of this.sessions.values()) {
    if (!managed.isProcessing) continue

    let status: SessionProcessingStatus = 'processing'
    if (managed.stopRequested) status = 'idle'

    result.push({
      sessionId: managed.id,
      workspaceId: managed.workspace.id,
      workspaceName: managed.workspace.name,
      title: managed.name || undefined,
      status,
      triggeredBy: managed.triggeredBy
        ? { automationName: managed.triggeredBy.automationName ?? 'Unknown', timestamp: managed.triggeredBy.timestamp ?? 0 }
        : undefined,
      createdAt: managed.lastMessageAt,
    })
  }
  return result
}

export function getSessions(this: SessionManager, workspaceId?: string): Session[] {
  // Returns session metadata only - messages are NOT included to save memory
  // Use getSession(id) to load messages for a specific session
  let sessions = Array.from(this.sessions.values())

  // Filter by workspace if specified (used when switching workspaces)
  if (workspaceId) {
    sessions = sessions.filter(m => m.workspace.id === workspaceId)
  }

  return sessions
    .map(m => ({ ...managedToSession(m), ...pendingSessionInputs.call(this, m.id) }))
    .sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))
}

/**
 * Aggregate unread state across all workspaces.
 * Excludes hidden and archived sessions from counts/indicators, and the chat in which a task's plan is still written,
 * which no list shows either (`isListedChat` of the app).
 */
export function getUnreadSummary(this: SessionManager): UnreadSummary {
  const byWorkspace: Record<string, number> = {}
  const hasUnreadByWorkspace: Record<string, boolean> = {}

  for (const workspace of getWorkspaces()) {
    byWorkspace[workspace.id] = 0
    hasUnreadByWorkspace[workspace.id] = false
  }

  for (const session of this.sessions.values()) {
    if (session.hidden || session.taskDraft || session.isArchived) continue
    if (!session.hasUnread) continue

    const workspaceId = session.workspace.id
    byWorkspace[workspaceId] = (byWorkspace[workspaceId] ?? 0) + 1
    hasUnreadByWorkspace[workspaceId] = true
  }

  const totalUnreadSessions = Object.values(byWorkspace).reduce((sum, count) => sum + count, 0)

  return {
    totalUnreadSessions,
    byWorkspace,
    hasUnreadByWorkspace,
  }
}

/**
 * Refresh badge count from current unread state.
 * Called by renderer on mount — ensures badge is set even if the initial
 * emitUnreadSummaryChanged() fired before the renderer was ready.
 */
export function refreshBadge(this: SessionManager): void {
  const summary = this.getUnreadSummary()
  sessionRuntimeHooks.updateBadgeCount(this.waitingEverywhere ?? summary.totalUnreadSessions)
}

/**
 * Broadcast global unread summary to all workspace windows.
 */
export function emitUnreadSummaryChanged(this: SessionManager): void {
  const summary = this.getUnreadSummary()

  // Update badge via runtime hook — host decides whether/how to render badges
  sessionRuntimeHooks.updateBadgeCount(this.waitingEverywhere ?? summary.totalUnreadSessions)

  if (!this.eventSink) return

  // Broadcast to renderers for UI updates (session list dots, etc.)
  this.eventSink(RPC_CHANNELS.sessions.UNREAD_SUMMARY_CHANGED, { to: 'all' }, summary)
}

/**
 * Get a single session by ID with all messages loaded.
 * Used for lazy loading session messages when session is selected.
 * Messages are loaded from disk on first access to reduce memory usage.
 */
export async function getSession(this: SessionManager, sessionId: string): Promise<Session | null> {
  const m = this.sessions.get(sessionId)
  if (!m) return null

  // Lazy-load messages from disk if not yet loaded
  await this.ensureMessagesLoaded(m)
  await this.refreshDefaultSessionModels(sessionId)

  // Also repair references left by a deletion while this app was not running.
  try {
    await this.recoverMissingSessionConnection(sessionId)
  } catch (error) {
    // A restricted/unusable default must not prevent opening the transcript or picker.
    sessionLog.warn(`Could not recover connection for ${sessionId}:`, error)
  }

  return { ...managedToSession(m, { messages: messagesWithWaiting(m) }), ...pendingSessionInputs.call(this, m.id) }
}

/** Live requests, not transcript guesses: an answered or stopped request cannot be restored. */
export function pendingSessionInputs(this: SessionManager, sessionId: string): Pick<Session, 'pendingPermissions' | 'pendingUserQuestions' | 'pendingElicitations'> {
  const far = this.sessions.get(sessionId)?.far
  if (far) return far.asks ?? {}
  const pendingPermissions = [...this.pendingPermissionRequests.values()]
    .filter(p => p.sessionId === sessionId && p.request)
    .map(p => p.request!)
  for (const [requestId, p] of this.pendingComputerUsePrompts) {
    if (p.sessionId !== sessionId) continue
    pendingPermissions.push({ requestId, sessionId, toolName: 'computer_use', type: COMPUTER_USE_PERMISSION_TYPE,
      appName: p.appName, description: p.description, canRemember: p.appName !== ENTIRE_SCREEN_APP })
  }
  return {
    pendingPermissions,
    pendingUserQuestions: [...this.pendingUserQuestions.values()]
      .filter(p => p.sessionId === sessionId).map(p => p.request),
    pendingElicitations: [...this.pendingMcpElicitations.values()]
      .filter(p => p.sessionId === sessionId).map(p => p.request),
  }
}

/**
 * Get the filesystem path to a session's folder
 */
export function getSessionPath(this: SessionManager, sessionId: string): string | null {
  const managed = this.sessions.get(sessionId)
  if (!managed) return null
  return getSessionStoragePath(managed.workspace.rootPath, sessionId)
}

/** Resolved working directory of a live session (used by the Tasks Conductor so child
 *  sessions inherit the orchestrator's cwd). Undefined if the session has none or is unknown. */
export function getSessionWorkingDirectory(this: SessionManager, sessionId: string): string | undefined {
  return this.sessions.get(sessionId)?.workingDirectory
}

/** Parent of a live sub-session (the Tasks Conductor refuses to run on one). Undefined if the
 *  session is top-level or unknown. */
export function getSessionParentId(this: SessionManager, sessionId: string): string | undefined {
  return this.sessions.get(sessionId)?.parentSessionId
}

/** A session's metadata without loading its messages (cheap, unlike getSession). */
export function getSessionSnapshot(this: SessionManager, sessionId: string): Session | null {
  const managed = this.sessions.get(sessionId)
  return managed ? managedToSession(managed) : null
}
