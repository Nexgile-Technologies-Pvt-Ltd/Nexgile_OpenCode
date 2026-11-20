/**
 * Auth and credential requests raised by agents and sources, and auth retries.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

// Registers the Vertex credentials-file writer resolveAuthEnvVars uses (PRV-01).
import '@nexgile/shared/config/provider-credentials'
import { basename } from 'path'
import type { AuthRequest, AuthResult, CredentialAuthRequest } from '@nexgile/shared/agent'
import { getLlmConnection, getDefaultLlmConnection, resetManagedAnthropicAuthEnvVars } from '@nexgile/shared/config'
import { serializeHeaderCredential } from '@nexgile/shared/sources'
import { getValidClaudeOAuthToken } from '@nexgile/shared/auth'
import { resolveAuthEnvVars } from '@nexgile/shared/config'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { generateMessageId } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import { resetSummarizationClient } from '@nexgile/shared/utils'
import { sessionLog, sessionRuntimeHooks } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'
import { isSourceOnForSession } from './project-tools'

/**
 * Reinitialize authentication environment variables.
 * Call this after onboarding or settings changes to pick up new credentials.
 *
 * SECURITY NOTE: These env vars are propagated to the SDK subprocess via options.ts.
 * Bun's automatic .env loading is disabled in the subprocess (--env-file=/dev/null)
 * to prevent a user's project .env from injecting ANTHROPIC_API_KEY and overriding
 * OAuth auth — Claude Code prioritizes API key over OAuth token when both are set.
 * See: https://github.com/craft-ai-agents/craft-agents-oss/issues/39
 */
/**
 * Reinitialize authentication environment variables.
 *
 * Uses the default LLM connection to determine which credentials to set.
 *
 * @param connectionSlug - Optional connection slug to use (overrides default)
 */
export async function reinitializeAuth(this: SessionManager, connectionSlug?: string): Promise<void> {
  try {
    // A slug means its credentials changed (SETUP: a new key or sign-in). Running agents on it
    // keep what their postInit resolved, and a Claude agent's CLIs start with that: resolve it
    // again. Before process.env below, which has to end on this connection.
    if (connectionSlug) await reresolveAgentCredentials.call(this, connectionSlug)

    const manager = getCredentialManager()

    // Get the connection to use (explicit parameter or default)
    const slug = connectionSlug || getDefaultLlmConnection()
    if (!slug) {
      sessionLog.warn('No LLM connection slug available for reinitializeAuth')
    }
    const connection = slug ? getLlmConnection(slug) : null

    // Restore managed auth env vars to their baseline before applying this connection.
    resetManagedAnthropicAuthEnvVars()

    if (!connection) {
      sessionLog.error(`No LLM connection found for slug: ${slug}`)
      resetSummarizationClient()
      return
    }

    sessionLog.info(`Reinitializing auth for connection: ${slug} (${connection.authType})`)

    // Resolve auth env vars via shared utility (provider-agnostic)
    const result = await resolveAuthEnvVars(connection, slug!, manager, getValidClaudeOAuthToken)

    if (!result.success) {
      sessionLog.error(`Auth resolution failed for ${slug}: ${result.warning}`)
    } else {
      // Apply resolved env vars to process.env
      for (const [key, value] of Object.entries(result.envVars)) {
        process.env[key] = value
      }
      sessionLog.info(`Auth env vars set for connection: ${slug}`)
    }

    // Reset cached summarization client so it picks up new credentials/base URL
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
    return `Authentication cancelled for ${result.sourceSlug}.`
  }
  return `Authentication failed for ${result.sourceSlug}: ${result.error || 'Unknown error'}`
}

/**
 * Complete an auth request and send result back to agent
 * This updates the auth message status and sends a faked user message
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

  // Create faked user message with result
  const resultContent = this.formatAuthResultMessage(result)

  // Clear pending auth state
  managed.pendingAuthRequestId = undefined
  managed.pendingAuthRequest = undefined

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
  // Use empty arrays for attachments since this is a system-generated message
  await this.sendMessage(sessionId, resultContent, [], [], {})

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
 * Handle credential input from the UI (for non-OAuth auth)
 * Called when user submits credentials via the inline form
 */
export async function handleCredentialInput(
  this: SessionManager,
  sessionId: string,
  requestId: string,
  response: import('@nexgile/shared/protocol').CredentialResponse,
): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed?.pendingAuthRequest) {
    sessionLog.warn(`Cannot handle credential input - no pending auth request for session ${sessionId}`)
    return
  }

  const request = managed.pendingAuthRequest as CredentialAuthRequest
  if (request.requestId !== requestId) {
    sessionLog.warn(`Credential request ID mismatch: expected ${request.requestId}, got ${requestId}`)
    return
  }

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
    // Store credentials using existing workspace ID extraction pattern
    const credManager = getCredentialManager()
    // Extract workspace ID from root path (last segment of path)
    const wsId = basename(managed.workspace.rootPath) || managed.workspace.id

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
 * Attempt auth retry: refresh token, destroy agent, resend last message.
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

  // Emit lightweight info so the user sees progress instead of a scary red error
  this.sendEvent({
    type: 'info',
    sessionId,
    message: 'Token expired, refreshing session…',
    timestamp: this.monotonic(),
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
        managed.authRetryInProgress = false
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
  if (managed?.pendingAuthRequest && managed.pendingAuthRequest.requestId === requestId) {
    sessionLog.info(`Credential response (unified flow) for ${requestId}: cancelled=${response.cancelled}`)
    await this.handleCredentialInput(sessionId, requestId, response)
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
