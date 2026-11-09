/**
 * Sharing sessions to the viewer.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { loadSession as loadStoredSession, updateSessionMetadata } from '@nexgile/shared/sessions'
import { isSessionSharingEnabled } from '@nexgile/shared/feature-flags'
import { sessionLog } from './runtime'
import type { SessionManager } from '../SessionManager'

// ============================================
// Session Sharing
// ============================================

/**
 * Share session to the web viewer
 * Uploads session data and returns shareable URL
 */
export async function shareToViewer(this: SessionManager, sessionId: string): Promise<import('@nexgile/shared/protocol').ShareResult> {
  // Uploads the session to VIEWER_URL (the upstream Craft viewer) — off unless explicitly enabled
  if (!isSessionSharingEnabled()) {
    return { success: false, error: 'Session sharing is turned off' }
  }
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    return { success: false, error: 'Session not found' }
  }

  // Signal async operation start for shimmer effect
  managed.isAsyncOperationOngoing = true
  this.sendEvent({ type: 'async_operation', sessionId, isOngoing: true }, managed.workspace.id)

  try {
    // Load session directly from disk (already in correct format)
    const storedSession = loadStoredSession(managed.workspace.rootPath, sessionId)
    if (!storedSession) {
      return { success: false, error: 'Session file not found' }
    }

    const { VIEWER_URL } = await import('@nexgile/shared/branding')
    const response = await fetch(`${VIEWER_URL}/s/api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(storedSession)
    })

    if (!response.ok) {
      sessionLog.error(`Share failed with status ${response.status}`)
      if (response.status === 413) {
        return { success: false, error: 'Session file is too large to share' }
      }
      return { success: false, error: 'Failed to upload session' }
    }

    const data = await response.json() as { id: string; url: string }

    // Store shared info in session
    managed.sharedUrl = data.url
    managed.sharedId = data.id
    const workspaceRootPath = managed.workspace.rootPath
    await updateSessionMetadata(workspaceRootPath, sessionId, {
      sharedUrl: data.url,
      sharedId: data.id,
    })

    sessionLog.info(`Session ${sessionId} shared at ${data.url}`)
    // Notify all windows for this workspace
    this.sendEvent({ type: 'session_shared', sessionId, sharedUrl: data.url }, managed.workspace.id)
    return { success: true, url: data.url }
  } catch (error) {
    sessionLog.error('Share error:', error)
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
  } finally {
    // Signal async operation end
    managed.isAsyncOperationOngoing = false
    this.sendEvent({ type: 'async_operation', sessionId, isOngoing: false }, managed.workspace.id)
  }
}

/**
 * Update an existing shared session
 * Re-uploads session data to the same URL
 */
export async function updateShare(this: SessionManager, sessionId: string): Promise<import('@nexgile/shared/protocol').ShareResult> {
  if (!isSessionSharingEnabled()) {
    return { success: false, error: 'Session sharing is turned off' }
  }
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    return { success: false, error: 'Session not found' }
  }
  if (!managed.sharedId) {
    return { success: false, error: 'Session not shared' }
  }

  // Signal async operation start for shimmer effect
  managed.isAsyncOperationOngoing = true
  this.sendEvent({ type: 'async_operation', sessionId, isOngoing: true }, managed.workspace.id)

  try {
    // Load session directly from disk (already in correct format)
    const storedSession = loadStoredSession(managed.workspace.rootPath, sessionId)
    if (!storedSession) {
      return { success: false, error: 'Session file not found' }
    }

    const { VIEWER_URL } = await import('@nexgile/shared/branding')
    const response = await fetch(`${VIEWER_URL}/s/api/${managed.sharedId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(storedSession)
    })

    if (!response.ok) {
      sessionLog.error(`Update share failed with status ${response.status}`)
      if (response.status === 413) {
        return { success: false, error: 'Session file is too large to share' }
      }
      return { success: false, error: 'Failed to update shared session' }
    }

    sessionLog.info(`Session ${sessionId} share updated at ${managed.sharedUrl}`)
    return { success: true, url: managed.sharedUrl }
  } catch (error) {
    sessionLog.error('Update share error:', error)
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
  } finally {
    // Signal async operation end
    managed.isAsyncOperationOngoing = false
    this.sendEvent({ type: 'async_operation', sessionId, isOngoing: false }, managed.workspace.id)
  }
}

/**
 * Revoke a shared session
 * Deletes from viewer and clears local shared state
 */
export async function revokeShare(this: SessionManager, sessionId: string): Promise<import('@nexgile/shared/protocol').ShareResult> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    return { success: false, error: 'Session not found' }
  }
  if (!managed.sharedId) {
    return { success: false, error: 'Session not shared' }
  }

  // Signal async operation start for shimmer effect
  managed.isAsyncOperationOngoing = true
  this.sendEvent({ type: 'async_operation', sessionId, isOngoing: true }, managed.workspace.id)

  try {
    const { VIEWER_URL } = await import('@nexgile/shared/branding')
    const response = await fetch(
      `${VIEWER_URL}/s/api/${managed.sharedId}`,
      { method: 'DELETE' }
    )

    if (!response.ok) {
      sessionLog.error(`Revoke failed with status ${response.status}`)
      return { success: false, error: 'Failed to revoke share' }
    }

    // Clear shared info
    delete managed.sharedUrl
    delete managed.sharedId
    const workspaceRootPath = managed.workspace.rootPath
    await updateSessionMetadata(workspaceRootPath, sessionId, {
      sharedUrl: undefined,
      sharedId: undefined,
    })

    sessionLog.info(`Session ${sessionId} share revoked`)
    // Notify all windows for this workspace
    this.sendEvent({ type: 'session_unshared', sessionId }, managed.workspace.id)
    return { success: true }
  } catch (error) {
    sessionLog.error('Revoke error:', error)
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
  } finally {
    // Signal async operation end
    managed.isAsyncOperationOngoing = false
    this.sendEvent({ type: 'async_operation', sessionId, isOngoing: false }, managed.workspace.id)
  }
}
