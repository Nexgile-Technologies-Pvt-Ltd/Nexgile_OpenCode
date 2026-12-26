/**
 * Read/unread tracking and the session each window is currently viewing.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { updateSessionMetadata } from '@nexgile/shared/sessions'
import type { Message } from '@nexgile/core/types'
import type { SessionManager } from '../SessionManager'

/**
 * Get the last final assistant message ID from a list of messages
 * A "final" message is one where:
 * - role === 'assistant' AND
 * - isIntermediate !== true (not commentary between tool calls)
 * Returns undefined if no final assistant message exists
 */
export function getLastFinalAssistantMessageId(this: SessionManager, messages: Message[]): string | undefined {
  // Iterate backwards to find the most recent final assistant message
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (msg.role === 'assistant' && !msg.isIntermediate) {
      return msg.id
    }
  }
  return undefined
}

/**
 * The window or tab `clientId` shows this chat now, and no other. Used to determine whether to mark
 * new messages as unread - if somebody is viewing it, don't mark unread.
 */
export function setActiveViewingSession(this: SessionManager, sessionId: string, clientId: string): void {
  this.activeViewingSession.set(clientId, sessionId)
  // When user starts viewing a session that's not processing, clear unread
  const managed = this.sessions.get(sessionId)
  if (managed && !managed.isProcessing && managed.hasUnread) {
    this.markSessionRead(sessionId)
  }
}

/**
 * The window shows this chat no longer (another page, the app closed, the connection gone), or without
 * `sessionId` none at all. A later word about a chat it shows since stays.
 */
export function endActiveViewing(this: SessionManager, clientId: string, sessionId?: string): void {
  if (sessionId === undefined || this.activeViewingSession.get(clientId) === sessionId) this.activeViewingSession.delete(clientId)
}

/**
 * Whether some window or tab shows this chat.
 */
export function isSessionBeingViewed(this: SessionManager, sessionId: string): boolean {
  for (const viewed of this.activeViewingSession.values()) if (viewed === sessionId) return true
  return false
}

/**
 * Mark a session as read by setting lastReadMessageId and clearing hasUnread.
 * Called when user navigates to a session (and it's not processing).
 */
export async function markSessionRead(this: SessionManager, sessionId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) return

  // Only mark as read if not currently processing
  // (user is viewing but we want to wait for processing to complete)
  if (managed.isProcessing) return

  let needsPersist = false
  const updates: { lastReadMessageId?: string; hasUnread?: boolean } = {}

  // Update lastReadMessageId for legacy/manual unread functionality
  if (managed.messages.length > 0) {
    const lastFinalId = this.getLastFinalAssistantMessageId(managed.messages)
    if (lastFinalId && managed.lastReadMessageId !== lastFinalId) {
      managed.lastReadMessageId = lastFinalId
      updates.lastReadMessageId = lastFinalId
      needsPersist = true
    }
  }

  // Clear hasUnread flag (primary source of truth for NEW badge)
  if (managed.hasUnread) {
    managed.hasUnread = false
    updates.hasUnread = false
    needsPersist = true
  }

  // Persist changes
  if (needsPersist) {
    const workspaceRootPath = managed.workspace.rootPath
    await updateSessionMetadata(workspaceRootPath, sessionId, updates)
    this.emitUnreadSummaryChanged()
  }
}

/**
 * Mark a session as unread by setting hasUnread flag.
 * Called when user manually marks a session as unread via context menu.
 */
export async function markSessionUnread(this: SessionManager, sessionId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    managed.hasUnread = true
    managed.lastReadMessageId = undefined
    // Persist to disk
    const workspaceRootPath = managed.workspace.rootPath
    await updateSessionMetadata(workspaceRootPath, sessionId, { hasUnread: true, lastReadMessageId: undefined })
    this.emitUnreadSummaryChanged()
  }
}

/**
 * Mark all non-hidden, non-archived sessions in a workspace as read.
 * Called from "Mark all as read" in the menu of the sidebar's Recents.
 */
export async function markAllSessionsRead(this: SessionManager, workspaceId: string): Promise<void> {
  const updates: Promise<void>[] = []
  for (const managed of this.sessions.values()) {
    if (managed.workspace.id !== workspaceId) continue
    if (managed.hidden || managed.isArchived) continue
    if (managed.isProcessing) continue
    if (!managed.hasUnread) continue
    managed.hasUnread = false
    updates.push(
      updateSessionMetadata(managed.workspace.rootPath, managed.id, { hasUnread: false })
    )
  }
  if (updates.length > 0) {
    await Promise.all(updates)
    this.emitUnreadSummaryChanged()
  }
}
