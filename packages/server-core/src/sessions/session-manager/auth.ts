/**
 * Auth and credential requests raised by agents and sources, and auth retries.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

// Registers the Vertex credentials-file writer resolveAuthEnvVars uses (PRV-01).
import '@nexgile/shared/config/provider-credentials'
import type { AuthRequest, AuthResult, CredentialAuthRequest } from '@nexgile/shared/agent'
import { resetManagedAnthropicAuthEnvVars } from '@nexgile/shared/config'
import { headerValueProblem, serializeHeaderCredential } from '@nexgile/shared/sources'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { generateMessageId } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import { resetSummarizationClient } from '@nexgile/shared/utils'
import { workspaceFolderName } from '@nexgile/shared/utils/workspace-slug'
import { sessionLog, sessionRuntimeHooks } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'
import { isSourceOnForSession } from './project-tools'

/**
 * Pick up new credentials: at startup, and after onboarding or a settings change (SETUP passes
 * the slug of the connection whose credentials changed).
 *
 * Connection credentials never go into process.env, which every process the app starts
 * inherits (the Pi subprocess and the shell commands its agent runs among them). Each Claude
 * agent resolves its own connection's credentials in postInit and starts its CLIs with only
 * those (`buildClaudeSubprocessEnv`); a Pi agent sends its own to its subprocess.
 *
 * @param connectionSlug - The connection whose credentials changed, if any
 */
export async function reinitializeAuth(this: SessionManager, connectionSlug?: string): Promise<void> {
  try {
    // Running agents on the connection keep what their postInit resolved, and a Claude agent's
    // CLIs start with that: resolve it again.
    if (connectionSlug) await reresolveAgentCredentials.call(this, connectionSlug)

    // The auth variables the app manages back at the values it started with, minus the
    // shell's Claude Bedrock-routing switches, which must never reach a Claude CLI.
    resetManagedAnthropicAuthEnvVars()
    resetSummarizationClient()
  } catch (error) {
    sessionLog.error('Failed to reinitialize auth:', error)
    throw error
  }
}

/**
 * Run postInit again for the running agents on a connection, so their next title, completion or
 * turn uses its new credentials. A keep-alive session's live CLI keeps the ones it started with
 * until it restarts (a revoked credential ends in the auth retry, which recreates the agent).
 */
async function reresolveAgentCredentials(this: SessionManager, connectionSlug: string): Promise<void> {
  const agents = [...this.sessions.values()]
    .filter(managed => managed.llmConnection === connectionSlug && managed.agent)
    .map(managed => managed.agent!)
  await Promise.all(agents.map(agent => agent.postInit().catch(error => {
    sessionLog.warn(`Re-resolving credentials for ${connectionSlug} failed:`, error)
  })))
}

// ============================================
// Unified Auth Request Helpers
// ============================================

/**
 * Get human-readable description for auth request
 */
export function getAuthRequestDescription(this: SessionManager, request: AuthRequest): string {
  switch (request.type) {
    case 'credential':
      return `Authentication required for ${request.sourceName}`
    case 'oauth':
      return `OAuth authentication for ${request.sourceName}`
    case 'oauth-google':
      return `Sign in with Google for ${request.sourceName}`
    case 'oauth-slack':
      return `Sign in with Slack for ${request.sourceName}`
    case 'oauth-microsoft':
      return `Sign in with Microsoft for ${request.sourceName}`
  }
}

/**
 * Format auth result message to send back to agent
 */
export function formatAuthResultMessage(this: SessionManager, result: AuthResult): string {
  if (result.success) {
    let msg = `Authentication completed for ${result.sourceSlug}.`
    if (result.email) msg += ` Signed in as ${result.email}.`
    if (result.workspace) msg += ` Connected to workspace: ${result.workspace}.`
    msg += ' Credentials have been saved.'
    return msg
  }
  if (result.cancelled) {
    return result.takenBack ?? `Authentication cancelled for ${result.sourceSlug}.`
  }
  return `Authentication failed for ${result.sourceSlug}: ${result.error || 'Unknown error'}`
}

/**
 * Complete an auth request and send result back to agent
 * This updates the auth message status and sends the agent a message that the chat does not show
 */
export async function completeAuthRequest(this: SessionManager, sessionId: string, result: AuthResult): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    sessionLog.warn(`Cannot complete auth request - session ${sessionId} not found`)
    return
  }

  // Find and update the pending auth-request message
  const authMessage = managed.messages.find(m =>
    m.role === 'auth-request' &&
    m.authRequestId === result.requestId &&
    m.authStatus === 'pending'
  )

  if (authMessage) {
    authMessage.authStatus = result.success ? 'completed' :
                             result.cancelled ? 'cancelled' : 'failed'
    authMessage.authError = result.error
    authMessage.authEmail = result.email
    authMessage.authWorkspace = result.workspace
  }

  // Emit auth_completed event to update UI
  this.sendEvent({
    type: 'auth_completed',
    sessionId,
    requestId: result.requestId,
    success: result.success,
    cancelled: result.cancelled,
    error: result.error,
  }, managed.workspace.id)

  // What the agent is told
  const resultContent = this.formatAuthResultMessage(result)

  // Clear pending auth state. An older card that is answered now leaves the newer request open.
  if (managed.pendingAuthRequestId === result.requestId) {
    managed.pendingAuthRequestId = undefined
    managed.pendingAuthRequest = undefined
  }

  // Auto-enable the source in the session after successful auth
  if (result.success && result.sourceSlug) {
    const slugSet = new Set(managed.enabledSourceSlugs || [])
    // Not when the source is switched off for the session's project (PRJ-08)
    if (!slugSet.has(result.sourceSlug) && isSourceOnForSession(managed, result.sourceSlug)) {
      slugSet.add(result.sourceSlug)
      managed.enabledSourceSlugs = Array.from(slugSet)
      sessionLog.info(`Auto-enabled source ${result.sourceSlug} in session ${sessionId} after auth`)
    }

    // Clear any refresh cooldown so the source is immediately usable
    managed.tokenRefreshManager.clearCooldown(result.sourceSlug)
  }

  // Persist session with updated auth message and enabled sources
  this.persistSession(managed)

  // Send the result as a new message to resume conversation
  // Hidden: the card shows how the sign-in ended, and nobody wrote this message
  await this.sendMessage(sessionId, resultContent, [], [], { hidden: true })

  sessionLog.info(`Auth request completed for ${result.sourceSlug}: ${result.success ? 'success' : 'failed'}`)
}

/**
 * One OAuth sign-in serves every session paused on the source: complete each session's
 * pending OAuth request for it in this workspace and resume it. `boundRequests` (the cards
 * that started or joined the sign-in) also count when their session no longer holds the
 * request in memory — `pendingAuthRequest` is not persisted, so a restart forgets it.
 * Resumed turns run in the background so sessions don't wait on each other's turns.
 */
export function completeAuthRequestsForSource(
  this: SessionManager,
  workspaceId: string,
  sourceSlug: string,
  result: { email?: string; workspace?: string },
  boundRequests: Array<{ sessionId: string; authRequestId: string }> = [],
): string[] {
  const bound = new Map(boundRequests.map(r => [r.sessionId, r.authRequestId]))
  const resumed: string[] = []
  for (const managed of this.sessions.values()) {
    if (managed.workspace.id !== workspaceId) continue
    // The fresh tokens void any refresh-failure cooldown, whether or not the session was waiting
    managed.tokenRefreshManager.clearCooldown(sourceSlug)

    let requestId: string | undefined
    const pending = managed.pendingAuthRequest
    if (pending) {
      // A session holds one request at a time; answer it only if it is this source's sign-in
      if (pending.type !== 'credential' && pending.sourceSlug === sourceSlug) requestId = pending.requestId
    } else {
      const boundId = bound.get(managed.id)
      if (boundId && managed.messages.some(m =>
        m.role === 'auth-request' && m.authRequestId === boundId && m.authStatus === 'pending')) {
        requestId = boundId
      }
    }
    if (!requestId) continue

    resumed.push(managed.id)
    this.completeAuthRequest(managed.id, { requestId, sourceSlug, success: true, ...result })
      .catch(error => sessionLog.error(`Failed to resume session ${managed.id} after ${sourceSlug} sign-in:`, error))
  }
  return resumed
}

/**
 * The key request that `requestId` names: the one the session holds in memory, or else the one on its card.
 * A session holds its latest request only, and a restart forgets that too (a cloud workspace stops after some idle
 * minutes, often while the person looks for the key). The card in the chat has everything the request had.
 */
async function openCredentialRequest(this: SessionManager, managed: ManagedSession, requestId: string): Promise<CredentialAuthRequest | undefined> {
  const held = managed.pendingAuthRequest
  if (held?.requestId === requestId) return held.type === 'credential' ? held : undefined
  await this.ensureMessagesLoaded(managed)
  const card = managed.messages.find(m => m.role === 'auth-request' && m.authRequestId === requestId)
  if (card?.authRequestType !== 'credential' || card.authStatus !== 'pending' || !card.authSourceSlug || !card.authCredentialMode) return undefined
  return {
    type: 'credential',
    requestId,
    sessionId: managed.id,
    sourceSlug: card.authSourceSlug,
    sourceName: card.authSourceName ?? card.authSourceSlug,
    mode: card.authCredentialMode,
    headerName: card.authHeaderName,
    headerNames: card.authHeaderNames,
  }
}

/**
 * Handle credential input from the UI (for non-OAuth auth)
 * Called when user submits credentials via the inline form
 */
async function handleCredentialInput(
  this: SessionManager,
  managed: ManagedSession,
  request: CredentialAuthRequest,
  response: import('@nexgile/shared/protocol').CredentialResponse,
): Promise<void> {
  const sessionId = managed.id
  const requestId = request.requestId

  if (response.cancelled) {
    await this.completeAuthRequest(sessionId, {
      requestId,
      sourceSlug: request.sourceSlug,
      success: false,
      cancelled: true,
    })
    return
  }

  try {
    const inHeader = request.mode === 'multi-header' ? Object.values(response.headers ?? {}) : request.mode === 'bearer' || request.mode === 'header' ? [response.value ?? ''] : []
    const problem = inHeader.map(headerValueProblem).find(Boolean)
    if (problem) throw new Error(problem)
    const credManager = getCredentialManager()
    // The name a source looks its credential up by. The last segment of the path alone is `.nexgile` in every
    // workspace that has its data folder inside its folder, and a key saved under that was never found again.
    const wsId = workspaceFolderName(managed.workspace.rootPath) || managed.workspace.id

    if (request.mode === 'basic') {
      // Store value as JSON string {username, password} - credential-manager.ts parses it for basic auth
      await credManager.set(
        { type: 'source_basic', workspaceId: wsId, sourceId: request.sourceSlug },
        { value: JSON.stringify({ username: response.username, password: response.password }) }
      )
    } else if (request.mode === 'bearer') {
      await credManager.set(
        { type: 'source_bearer', workspaceId: wsId, sourceId: request.sourceSlug },
        { value: response.value! }
      )
    } else if (request.mode === 'multi-header') {
      // Store multi-header credentials as JSON { "DD-API-KEY": "...", "DD-APPLICATION-KEY": "..." }.
      // A single header matching the source's headerName is stored bare so it never
      // reaches the wire as a serialized object (#1067).
      await credManager.set(
        { type: 'source_apikey', workspaceId: wsId, sourceId: request.sourceSlug },
        { value: serializeHeaderCredential(response.headers ?? {}, request.headerName) }
      )
    } else {
      // header or query - both use API key storage
      await credManager.set(
        { type: 'source_apikey', workspaceId: wsId, sourceId: request.sourceSlug },
        { value: response.value! }
      )
    }

    // Update source config to mark as authenticated
    const { markSourceAuthenticated } = await import('@nexgile/shared/sources')
    markSourceAuthenticated(managed.workspace.rootPath, request.sourceSlug)

    // Mark source as unseen so fresh guide is injected on next message
    if (managed.agent) {
      managed.agent.markSourceUnseen(request.sourceSlug)
    }

    await this.completeAuthRequest(sessionId, {
      requestId,
      sourceSlug: request.sourceSlug,
      success: true,
    })
  } catch (error) {
    sessionLog.error(`Failed to save credentials for ${request.sourceSlug}:`, error)
    await this.completeAuthRequest(sessionId, {
      requestId,
      sourceSlug: request.sourceSlug,
      success: false,
      error: error instanceof Error ? error.message : 'Failed to save credentials',
    })
  }
}

/**
 * Attempt auth retry: refresh the credentials, destroy the agent, resend the last message.
 * Shared by both typed_error and plain error auth-retry paths.
 * Returns true if retry was initiated, false if conditions not met.
 */
export function attemptAuthRetry(
  this: SessionManager,
  sessionId: string,
  managed: ManagedSession,
  workspaceId: string,
  failureErrorCode?: string,
): boolean {
  if (managed.authRetryAttempted || !managed.lastSentMessage) return false

  sessionLog.info(`Auth error detected, attempting token refresh and retry for session ${sessionId}`)
  managed.authRetryAttempted = true
  managed.authRetryInProgress = true

  // Shown beside the spinner until the second attempt ends, and never part of the chat. Only a sign-in expires and is
  // refreshed; for a key the second attempt picks up one that was replaced meanwhile.
  const signIn = this.resolveAutoModelConnection(managed)?.authType === 'oauth'
  this.sendEvent({
    type: 'retry',
    phase: 'backoff',
    sessionId,
    message: signIn ? 'The sign-in expired. Refreshing it...' : 'The provider refused the credentials. Trying once more...',
  }, workspaceId)

  setImmediate(async () => {
    try {
      // 1. Reset summarization client so it picks up fresh credentials
      sessionLog.info(`[auth-retry] Resetting summarization client for session ${sessionId}`)
      resetSummarizationClient()

      // 2. Destroy the agent — the new agent's postInit() will refresh auth
      sessionLog.info(`[auth-retry] Destroying agent for session ${sessionId}`)
      this.recoverPendingSteers(managed)
      managed.agent = null

      // 3. Retry the message
      const retryMessage = managed.lastSentMessage
      const retryAttachments = managed.lastSentAttachments
      const retryStoredAttachments = managed.lastSentStoredAttachments
      const retryOptions = managed.lastSentOptions

      if (retryMessage) {
        sessionLog.info(`[auth-retry] Retrying message for session ${sessionId}`)
        this.setProcessing(managed, false)

        // Remove the user message(s) that were added for this failed attempt
        // so we don't get duplicate messages when retrying (a merged replay has several)
        const failedIds = new Set(managed.lastSentMessageIds ?? [])
        if (failedIds.size > 0 && managed.messages.some(m => failedIds.has(m.id))) {
          managed.messages = managed.messages.filter(m => !failedIds.has(m.id))
        } else {
          const lastUserMsgIndex = managed.messages.findLastIndex(m => m.role === 'user')
          if (lastUserMsgIndex !== -1) {
            managed.messages.splice(lastUserMsgIndex, 1)
          }
        }

        managed.authRetryInProgress = false

        await this.sendMessage(
          sessionId,
          retryMessage,
          retryAttachments,
          retryStoredAttachments,
          retryOptions,
          undefined,  // existingMessageId
          true        // _isAuthRetry - prevents infinite retry loop
        )
        sessionLog.info(`[auth-retry] Retry completed for session ${sessionId}`)
      } else {
        // Nothing to send again: the first attempt left the end of the turn to this one
        managed.authRetryInProgress = false
        if (managed.isProcessing) await this.onProcessingStopped(sessionId, 'error')
      }
    } catch (retryError) {
      managed.authRetryInProgress = false
      sessionLog.error(`[auth-retry] Failed to retry after auth refresh for session ${sessionId}:`, retryError)
      sessionRuntimeHooks.captureException(retryError, { errorSource: 'auth-retry', sessionId })
      const failedMessage: Message = {
        id: generateMessageId(),
        role: 'error',
        content: 'Authentication failed. Please check your credentials.',
        timestamp: this.monotonic(),
        errorCode: failureErrorCode,
      }
      managed.messages.push(failedMessage)
      this.sendEvent({
        type: 'error',
        sessionId,
        error: 'Authentication failed. Please check your credentials.',
        timestamp: failedMessage.timestamp,
      }, workspaceId)
      this.onProcessingStopped(sessionId, 'error')
    }
  })

  return true
}

/**
 * Respond to a pending credential request
 * Returns true if the response was delivered, false if no pending request found
 *
 * Supports both:
 * - New unified auth flow (via handleCredentialInput)
 * - Legacy callback flow (via pendingCredentialResolvers)
 */
export async function respondToCredential(this: SessionManager, sessionId: string, requestId: string, response: import('@nexgile/shared/protocol').CredentialResponse): Promise<boolean> {
  // First, check if this is a new unified auth flow request
  const managed = this.sessions.get(sessionId)
  const request = managed && await openCredentialRequest.call(this, managed, requestId)
  if (managed && request) {
    sessionLog.info(`Credential response (unified flow) for ${requestId}: cancelled=${response.cancelled}`)
    await handleCredentialInput.call(this, managed, request, response)
    return true
  }

  // Fall back to legacy callback flow
  const resolver = this.pendingCredentialResolvers.get(requestId)
  if (resolver) {
    sessionLog.info(`Credential response (legacy flow) for ${requestId}: cancelled=${response.cancelled}`)
    resolver(response)
    this.pendingCredentialResolvers.delete(requestId)
    return true
  } else {
    sessionLog.warn(`Cannot respond to credential - no pending request for ${requestId}`)
    return false
  }
}
