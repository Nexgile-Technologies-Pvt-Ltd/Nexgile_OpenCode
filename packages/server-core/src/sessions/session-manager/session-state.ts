/**
 * Per-session settings: flags, archive, status, connection, sources, labels, thinking level, coding mode, working directory, model, and deletion.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { unregisterSessionScopedToolCallbacks, AbortReason } from '@nexgile/shared/agent'
import { resolveSessionConnection, resolveBackendContext, cleanupSourceRuntimeArtifacts } from '@nexgile/shared/agent/backend'
import { getAllowedConnectionModel, getLlmConnection, assertAllowedInEdition, canSwitchClaudeAccount } from '@nexgile/shared/config'
import { isValidWorkingDirectory } from '../../utils/path-validation'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import {
  deleteSession as deleteStoredSession,
  updateSessionMetadata,
  getSessionPath as getSessionStoragePath,
  sessionPersistenceQueue,
  type SessionStatus,
} from '@nexgile/shared/sessions'
import { loadAllSources, getSourcesBySlugs, isSourceUsable } from '@nexgile/shared/sources'
import { invalidateSkillsCache } from '@nexgile/shared/skills'
import { invalidateContextFileCache } from '@nexgile/shared/prompts/system'
import type { ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import { clearActiveCheckpointTurn } from '@nexgile/shared/checkpoints'
import { offerComputers } from '@nexgile/shared/computers/offered'
import { areDatabasesOffered } from '@nexgile/shared/databases/offered'
import { normalizeAgentId } from '@nexgile/shared/agents'
import { getModeBySlug, listedModes, getAllModes, normalizeSessionModeSlug, isBuiltInExploreHelper, exploreHelperSwitchRefusal } from '@nexgile/shared/modes'
import { loadSessionModesFor } from '@nexgile/shared/modes/session-prompt'
import { agentIsMidWork } from './agent-runtime'
import { sessionLog } from './runtime'
import { applyModeProfile, rememberModeProfile, type ModeProfileOutcome } from './mode-profiles'
import { resolveSessionCustomAgent, withAgentSources } from './custom-agent-settings'
import { buildServersFromSources, sourcesForSession } from './source-servers'
import { sourceTurnOf } from './own-sign-ins'
import { hasConversationStarted, resolveSupportsBranching, type ManagedSession } from './managed-session'
import { connectionModelWindow, connectionSwitchRefusal } from './connection-switch'
import { validCostLimit } from './chat-cost-limit'
import { translated } from './project-usage'
import { getModelContextWindow, getModelDisplayName } from '@nexgile/shared/config/models'
import { generateMessageId } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import type { SessionManager } from '../SessionManager'
import { isAutoModel, withoutAutoModel } from '@nexgile/shared/agent/model-router'
import { getManagedSettings, isModelAllowed, modelNotAllowedMessage } from '@nexgile/shared/managed-settings'
import { normalizeAdditionalDirectories } from '@nexgile/shared/protocol'
import { sourcesOnForSession, sourceSlugsOnForSession } from './project-tools'
import { forgetTurnPersons } from './turn-persons'
import { stopComputerCalls } from './computers'
import { stopDatabaseQuestions } from './databases'
import { setTurnFromOwner } from '@nexgile/shared/agent/owner-settings-guard'
import { removeRecord } from '@nexgile/shared/agent/engine-records'
import { setSharedChatTurn } from '@nexgile/shared/agent/shared-chat-guard'

export async function flagSession(this: SessionManager, sessionId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    managed.isFlagged = true
    // Persist in-memory state directly to avoid race with pending queue writes
    this.persistSession(managed)
    await this.flushSession(managed.id)
    // Notify all windows for this workspace
    this.sendEvent({ type: 'session_flagged', sessionId }, managed.workspace.id)
    // Workaround: Bun's fs.watch({ recursive: true }) on Linux doesn't track
    // directories created after the watcher started.
    // https://github.com/oven-sh/bun/issues/15939
    const watcher = this.configWatchers.get(managed.workspace.rootPath)
    watcher?.notifyFileChange(`sessions/${sessionId}/session.jsonl`)
  }
}

export async function unflagSession(this: SessionManager, sessionId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    managed.isFlagged = false
    // Persist in-memory state directly to avoid race with pending queue writes
    this.persistSession(managed)
    await this.flushSession(managed.id)
    // Notify all windows for this workspace
    this.sendEvent({ type: 'session_unflagged', sessionId }, managed.workspace.id)
    // Workaround: Bun's fs.watch({ recursive: true }) on Linux doesn't track
    // directories created after the watcher started.
    // https://github.com/oven-sh/bun/issues/15939
    const watcher = this.configWatchers.get(managed.workspace.rootPath)
    watcher?.notifyFileChange(`sessions/${sessionId}/session.jsonl`)
  }
}

export async function archiveSession(this: SessionManager, sessionId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    sessionLog.warn(`archiveSession: unknown session ${sessionId} — no-op`)
  }
  if (managed) {
    managed.isArchived = true
    managed.archivedAt = Date.now()
    // Persist in-memory state directly to avoid race with pending queue writes
    this.persistSession(managed)
    await this.flushSession(managed.id)
    // Notify all windows for this workspace
    this.sendEvent({ type: 'session_archived', sessionId }, managed.workspace.id)
    this.emitUnreadSummaryChanged()
  }
}

export async function unarchiveSession(this: SessionManager, sessionId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    sessionLog.warn(`unarchiveSession: unknown session ${sessionId} — no-op`)
  }
  if (managed) {
    managed.isArchived = false
    managed.archivedAt = undefined
    // Persist in-memory state directly to avoid race with pending queue writes
    this.persistSession(managed)
    await this.flushSession(managed.id)
    // Notify all windows for this workspace
    this.sendEvent({ type: 'session_unarchived', sessionId }, managed.workspace.id)
    this.emitUnreadSummaryChanged()
  }
}

export async function setSessionStatus(this: SessionManager, sessionId: string, sessionStatus: SessionStatus): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    managed.sessionStatus = sessionStatus
    this.setMetadataWriteGuard(managed)
    // Persist in-memory state directly to avoid race with pending queue writes
    this.persistSession(managed)
    await this.flushSession(managed.id)
    // Notify all windows for this workspace
    this.sendEvent({ type: 'session_status_changed', sessionId, sessionStatus }, managed.workspace.id)
    // Workaround: Bun's fs.watch({ recursive: true }) on Linux doesn't track
    // directories created after the watcher started.
    // https://github.com/oven-sh/bun/issues/15939
    const watcher = this.configWatchers.get(managed.workspace.rootPath)
    watcher?.notifyFileChange(`sessions/${sessionId}/session.jsonl`)
  }
}

/**
 * Set the LLM connection for a session. Any connection can be chosen before the first
 * message; after it the connection is locked, except for an explicit `switchAccount` to
 * another Claude subscription account that can continue the chat (OSS #1155).
 */
export async function setSessionConnection(this: SessionManager, sessionId: string, connectionSlug: string, switchAccount = false): Promise<void> {
  if (switchAccount) return switchClaudeAccount.call(this, sessionId, connectionSlug)

  // Serialized with sends, so a first message can't be admitted while the connection changes.
  await this.sendInSlot(this.reserveAdmission(sessionId), async () => {
    const managed = this.sessions.get(sessionId)
    if (!managed) {
      sessionLog.warn(`setSessionConnection: session ${sessionId} not found`)
      throw new Error(`Session ${sessionId} not found`)
    }

    // Messages load lazily: a started session whose messages aren't loaded would look empty.
    await this.ensureMessagesLoaded(managed)
    if (managed.messages.length > 0 || hasConversationStarted(managed)) {
      sessionLog.warn(`setSessionConnection: cannot change connection after session has started (${sessionId})`)
      throw new Error('Cannot change connection after session has started')
    }

    const connection = getLlmConnection(connectionSlug)
    if (!connection) {
      sessionLog.warn(`setSessionConnection: connection "${connectionSlug}" not found`)
      throw new Error(`LLM connection "${connectionSlug}" not found`)
    }

      managed.llmConnection = connectionSlug
      const modelChanged = !!connection.defaultModel && !!managed.model
        && !connection.models?.some(model => (typeof model === 'string' ? model : model.id) === managed.model)
      if (modelChanged) managed.model = connection.defaultModel
      // Picking a profile binds it to the session's mode (MSH-04)
      rememberModeProfile.call(this, managed, connectionSlug)
      // A profile carries its reasoning effort (PRV-03): choosing it sets the session's level,
      // which the session's thinking picker can still change afterwards.
      const { getProfileReasoningEffort } = await import('@nexgile/shared/config/profile-settings')
      const profileThinkingLevel = getProfileReasoningEffort(connection)
      if (profileThinkingLevel) {
        managed.thinkingLevel = profileThinkingLevel
        managed.agent?.setThinkingLevel(profileThinkingLevel)
      }
      // Persist in-memory state directly to avoid race with pending queue writes
      this.persistSession(managed)
      await this.flushSession(managed.id)
      sessionLog.info(`Set LLM connection for session ${sessionId} to ${connectionSlug}`)

      // Notify UI that connection changed (triggers capabilities refresh)
      this.sendEvent({
        type: 'connection_changed',
        sessionId,
        connectionSlug,
        supportsBranching: resolveSupportsBranching(managed),
        ...(profileThinkingLevel ? { thinkingLevel: profileThinkingLevel } : {}),
      }, managed.workspace.id)
      if (modelChanged) this.sendEvent({ type: 'session_model_changed', sessionId, model: managed.model ?? null }, managed.workspace.id)
  })
}

/**
 * Move a started chat to another Claude subscription account (OSS #1155), e.g. when the
 * current one hit its usage limit. The transcript (SDK session id), model and draft stay;
 * the next turn runs on the new account. Refused while the chat has work in flight, or
 * when the account can't continue it (`canSwitchClaudeAccount`).
 */
async function switchClaudeAccount(this: SessionManager, sessionId: string, connectionSlug: string): Promise<void> {
  const target = getLlmConnection(connectionSlug)
  if (!target) throw new Error(`LLM connection "${connectionSlug}" not found`)
  if (this.sessions.get(sessionId)?.llmConnection === connectionSlug) return

  // Before taking the admission slot: this may refresh the token over the network, and
  // the user's sends would wait on a slot held meanwhile. It reads the connection's own
  // sign-in, including the legacy slot a default connection may run on.
  const token = await this.getClaudeAccountToken(connectionSlug)
  if (!token.accessToken) {
    throw new Error(token.transientRefreshError
      ? `Couldn't refresh the sign-in of ${target.name}: ${token.transientRefreshError}`
      : `${target.name} is not signed in`)
  }

  await this.sendInSlot(this.reserveAdmission(sessionId), async () => {
    const managed = this.sessions.get(sessionId)
    if (!managed) throw new Error(`Session ${sessionId} not found`)
    if (managed.llmConnection === connectionSlug) return

    const busy = accountSwitchBlocker.call(this, managed)
    if (busy) {
      sessionLog.info(`switchClaudeAccount: refused for ${sessionId}: ${busy}`)
      throw new Error(busy)
    }

    // The model the chat runs now (normalized, else its connection's default), so the new
    // account continues with it instead of switching to its own default.
    const workspaceConfig = loadWorkspaceConfig(managed.workspace.rootPath)
    const { connection: current, resolvedModel } = resolveBackendContext({
      sessionConnectionSlug: managed.llmConnection,
      workspaceDefaultConnectionSlug: workspaceConfig?.defaults?.defaultLlmConnection,
      managedModel: managed.model,
    })
    if (!canSwitchClaudeAccount(current, target, resolvedModel)) {
      throw new Error(`${target.name} can't continue this chat`)
    }

    // A keep-alive agent keeps its CLI, started with the old account's credentials, open
    // between turns. Dispose it at once: the next turn starts a CLI with the new account and
    // resumes the same SDK session (transcripts don't depend on the account).
    if (managed.agent) await this.disposeManagedAgentRuntime(managed, 'Claude account switch')

    const previousSlug = managed.llmConnection
    const modelChanged = managed.model !== resolvedModel
    managed.llmConnection = connectionSlug
    managed.model = resolvedModel
    this.persistSession(managed)
    await this.flushSession(managed.id)
    sessionLog.info(`Switched session ${sessionId} from connection ${previousSlug} to ${connectionSlug} (model ${resolvedModel})`)

    this.sendEvent({
      type: 'connection_changed',
      sessionId,
      connectionSlug,
      supportsBranching: resolveSupportsBranching(managed),
    }, managed.workspace.id)
    if (modelChanged) {
      this.sendEvent({ type: 'session_model_changed', sessionId, model: resolvedModel }, managed.workspace.id)
    }
  })
}

/** Why the chat can't switch accounts now, or null: a switch replaces the agent, which would cut off work in flight. */
function accountSwitchBlocker(this: SessionManager, managed: ManagedSession): string | null {
  if (managed.isProcessing || managed.isAsyncOperationOngoing || managed.pendingActivationResend || managed.autoRetryTimer) {
    return 'Wait for the chat to finish before switching accounts'
  }
  if (managed.messageQueue.length > 0 || managed.pendingQueueReplays) {
    return 'Wait for the queued messages to be sent before switching accounts'
  }
  if (managed.pendingHandoffSummary) {
    return 'Wait for the handoff summary before switching accounts'
  }
  if (this.keepBackgroundTasksAlive && [...managed.backgroundTaskRegistry.values()].some(task => task.status === 'running')) {
    return 'Stop the running background tasks before switching accounts'
  }
  return null
}

/** The connection's own Claude sign-in, refreshed when expired (a test seam). */
export async function getClaudeAccountToken(connectionSlug: string): Promise<{ accessToken: string | null; transientRefreshError?: string }> {
  const { getValidClaudeOAuthToken } = await import('@nexgile/shared/auth')
  return getValidClaudeOAuthToken(connectionSlug)
}

// ============================================
// Session Sources
// ============================================

/**
 * Update session's enabled sources
 * If agent exists, builds and applies servers immediately.
 * Otherwise, servers will be built fresh on next message.
 */
export async function setSessionSources(this: SessionManager, sessionId: string, sourceSlugs: string[]): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    throw new Error(`Session not found: ${sessionId}`)
  }

  const workspaceRootPath = managed.workspace.rootPath
  sessionLog.info(`Setting sources for session ${sessionId}:`, sourceSlugs)
  // Project tools (PRJ-08): a source switched off for the session's project stays off
  sourceSlugs = sourceSlugsOnForSession(managed, sourceSlugs)

  // Clean up credential cache for sources being disabled (security)
  // This removes decrypted tokens from disk when sources are no longer active
  const previousSlugs = new Set(managed.enabledSourceSlugs || [])
  const newSlugs = new Set(sourceSlugs)
  const disabledSlugs = [...previousSlugs].filter(prevSlug => !newSlugs.has(prevSlug))
  if (disabledSlugs.length > 0) {
    try {
      await cleanupSourceRuntimeArtifacts(workspaceRootPath, disabledSlugs)
    } catch (err) {
      sessionLog.warn(`Failed to clean up source runtime artifacts: ${err}`)
    }
  }

  // Store the selection
  managed.enabledSourceSlugs = sourceSlugs

  // If agent exists, build and apply servers immediately
  const { agent } = managed
  if (agent) {
    const sources = sourcesForSession(managed, getSourcesBySlugs(workspaceRootPath, sourceSlugs))
    // Pass session path so large API responses can be saved to session folder
    const sessionPath = getSessionStoragePath(workspaceRootPath, sessionId)
    const { mcpServers, apiServers, errors } = await buildServersFromSources(sources, sessionPath, managed.tokenRefreshManager, agent.getSummarizeCallback(), managed.isProcessing ? sourceTurnOf.call(this, managed) : undefined)
    if (errors.length > 0) {
      sessionLog.warn(`Source build errors:`, errors)
    }

    // An idle agent may have given its memory back while the servers were built (idle-agents.ts): the next one reads what is chosen now
    if (managed.agent === agent) {
      // Set all sources for context (agent sees full list with descriptions, including built-ins)
      const allSources = sourcesOnForSession(managed, loadAllSources(workspaceRootPath))
      agent.setAllSources(allSources)

      // Set active source servers (tools are only available from these)
      const intendedSlugs = sources.filter(isSourceUsable).map(s => s.config.slug)

      await agent.setSourceServers(mcpServers, apiServers, intendedSlugs)

      sessionLog.info(`Applied ${Object.keys(mcpServers).length} MCP + ${Object.keys(apiServers).length} API sources to active agent (${allSources.length} total)`)
    }
  }

  // Persist the session with updated sources
  this.persistSession(managed)

  // Notify renderer of the source change
  this.sendEvent({
    type: 'sources_changed',
    sessionId,
    enabledSourceSlugs: sourceSlugs,
  }, managed.workspace.id)

  sessionLog.info(`Session ${sessionId} sources updated: ${sourceSlugs.length} sources`)
}

/**
 * Get the enabled source slugs for a session
 */
export function getSessionSources(this: SessionManager, sessionId: string): string[] {
  const managed = this.sessions.get(sessionId)
  return managed?.enabledSourceSlugs ?? []
}

/**
 * Update the working directory for a session.
 *
 * If no messages have been sent yet (no SDK interaction), also updates sdkCwd
 * so the SDK will use the new path for transcript storage. This prevents the
 * confusing "bash shell runs from a different directory" warning when the user
 * changes the working directory before their first message.
 */
export function updateWorkingDirectory(this: SessionManager, sessionId: string, path: string): void {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    const validation = isValidWorkingDirectory(path)
    if (!validation.valid) {
      sessionLog.warn(`Session ${sessionId}: rejected working directory "${path}" — ${validation.reason}`)
      this.sendEvent({
        type: 'working_directory_error',
        sessionId,
        error: validation.reason!,
      }, managed.workspace.id)
      return
    }

    managed.workingDirectory = path
    // Project MCP files (MCP-03): the new folder's servers; approved ones join while the session is new.
    this.watchSessionProjectMcp(managed, { enableApproved: managed.messages.length === 0 })

    // Invalidate filesystem caches that depend on working directory
    invalidateContextFileCache(path)
    invalidateSkillsCache()

    // Check if we can also update sdkCwd (safe if no SDK interaction yet)
    // Conditions: no messages sent AND no agent created yet (no SDK session)
    const shouldUpdateSdkCwd =
      managed.messages.length === 0 &&
      !managed.sdkSessionId &&
      !managed.agent

    if (shouldUpdateSdkCwd) {
      managed.sdkCwd = path
      sessionLog.info(`Session ${sessionId}: sdkCwd updated to ${path} (no prior interaction)`)
    }

    // Also update the agent's session config if agent exists
    if (managed.agent) {
      managed.agent.updateWorkingDirectory(path)
      // If agent exists but conditions still allow sdkCwd update (edge case),
      // update the agent's sdkCwd as well
      if (shouldUpdateSdkCwd) {
        managed.agent.updateSdkCwd(path)
      }
    }

    // An extra folder the new working directory contains is no longer an extra folder (E2-10)
    const extras = managed.additionalDirectories ?? []
    const keptExtras = normalizeAdditionalDirectories(path, extras)
    const extrasChanged = keptExtras.length !== extras.length
    if (extrasChanged) {
      managed.additionalDirectories = keptExtras.length > 0 ? keptExtras : undefined
      managed.agent?.updateAdditionalDirectories(keptExtras)
    }

    this.persistSession(managed)
    // Notify renderer of the working directory change
    this.sendEvent({ type: 'working_directory_changed', sessionId, workingDirectory: path }, managed.workspace.id)
    if (extrasChanged) {
      this.sendEvent({ type: 'session_metadata_changed', sessionId, changes: { additionalDirectories: keptExtras } }, managed.workspace.id)
    }
  }
}

/**
 * Set a session's extra folders (multi-root, E2-10): the folders it works in besides its working
 * directory. Replaces the list. A folder that does not exist is refused (the whole change is, so
 * the user sees why); repeats and folders inside another session folder are left out. The agent
 * reads the list on every tool call, so it can use the folders from its next step; the Claude
 * backend restarts its long-lived query before its next turn so the SDK and its sandbox see them.
 * Returns the folders kept.
 */
export function setSessionAdditionalDirectories(this: SessionManager, sessionId: string, dirs: string[]): string[] {
  const managed = this.sessions.get(sessionId)
  if (!managed) throw new Error(`Session not found: ${sessionId}`)
  if (!Array.isArray(dirs) || dirs.some(d => typeof d !== 'string')) {
    throw new Error('Expected a list of folder paths')
  }
  for (const dir of dirs) {
    const validation = isValidWorkingDirectory(dir)
    if (!validation.valid) {
      this.sendEvent({ type: 'working_directory_error', sessionId, error: validation.reason! }, managed.workspace.id)
      throw new Error(validation.reason)
    }
  }
  const next = normalizeAdditionalDirectories(managed.workingDirectory, dirs)
  const previous = managed.additionalDirectories ?? []
  if (next.length === previous.length && next.every((d, i) => d === previous[i])) return next
  managed.additionalDirectories = next.length > 0 ? next : undefined
  managed.agent?.updateAdditionalDirectories(next)
  for (const dir of next) invalidateContextFileCache(dir)

  sessionLog.info(`Session ${sessionId}: ${next.length} extra folder(s)`)
  this.persistSession(managed)
  this.sendEvent({ type: 'session_metadata_changed', sessionId, changes: { additionalDirectories: next } }, managed.workspace.id)
  return next
}

/**
 * Update the model for a session
 * Pass null to clear the session-specific model (will use global config)
 * @param connection - Optional LLM connection slug (only applied if not already locked)
 */
export async function updateSessionModel(this: SessionManager, sessionId: string, workspaceId: string, model: string | null, connection?: string, { remember = true }: { remember?: boolean } = {}): Promise<void> {
  sessionLog.info(`[updateSessionModel] sessionId=${sessionId}, model=${model}, connection=${connection}`)
  // Managed settings (issue #79): a model the organization's allow-list excludes cannot be picked.
  const managedSettings = getManagedSettings(sessionId)
  if (model && !isAutoModel(model) && !isModelAllowed(managedSettings, model)) {
    throw new Error(modelNotAllowedMessage(managedSettings, model)!)
  }
  // PRV-07: nor a model the build's edition leaves out
  if (model && !isAutoModel(model)) assertAllowedInEdition(null, model)
  const managed = this.sessions.get(sessionId)
  if (managed) {
    if (managed.workspace.id !== workspaceId) throw new Error('Session belongs to another workspace')
    // A manual model pick, including callers that omit the slug, stops following Settings.
    if (!connection && model && !managed.connectionLocked) {
      connection = resolveSessionConnection(managed.llmConnection,
        loadWorkspaceConfig(managed.workspace.rootPath)?.defaults?.defaultLlmConnection)?.slug
    }
    const previousConnection = resolveSessionConnection(managed.llmConnection,
      loadWorkspaceConfig(managed.workspace.rootPath)?.defaults?.defaultLlmConnection)?.slug
    const connectionChanged = !!connection && connection !== managed.llmConnection && !managed.connectionLocked
    const recovering = !!connection && !!managed.llmConnection && !getLlmConnection(managed.llmConnection)
    // A chat that started moves to another provider's model in place, keeping its conversation
    // (between Pi connections; connection-switch.ts)
    if (connection && managed.connectionLocked && !recovering && managed.llmConnection && connection !== managed.llmConnection) {
      await switchSessionConnection.call(this, managed, connection, model, remember)
      return
    }
    if (connection && (recovering || !managed.connectionLocked)) {
      const target = getLlmConnection(connection)
      if (!target) throw new Error(`LLM connection "${connection}" not found`)
      assertAllowedInEdition(target, model ?? target.defaultModel)
      if (recovering) {
        if (managed.isProcessing || agentIsMidWork(managed)) {
          throw new Error('Stop the current response before replacing its connection.')
        }
        await this.ensureMessagesLoaded(managed)
        await this.disposeManagedAgentRuntime(managed, 'replacing a removed connection')
        // A different provider cannot resume the old SDK conversation. Keep the visible
        // transcript and carry recent context using the existing transfer-context mechanism.
        const transcript = managed.messages
          .filter(message => (message.role === 'user' || message.role === 'assistant') && !message.isIntermediate)
          .map(message => `${message.role}: ${message.content}`).join('\n\n')
        const context = [managed.transferredSessionSummary, transcript].filter(Boolean).join('\n\n')
        managed.transferredSessionSummary = context ? context.slice(-32_000) : undefined
        managed.transferredSessionSummaryApplied = false
        managed.sdkSessionId = undefined
        managed.branchFromSdkSessionId = undefined
        managed.branchFromSdkCwd = undefined
        managed.branchFromSdkTurnId = undefined
        managed.branchFromSessionPath = undefined
        managed.branchContextStrategy = undefined
        managed.branchSeedApplied = undefined
        managed.llmConnection = connection
        managed.model = model ?? target.defaultModel
        if (remember) rememberModeProfile.call(this, managed, connection)
        this.setMetadataWriteGuard(managed)
        this.persistSession(managed)
        await this.flushSession(sessionId)
        this.sendEvent({ type: 'connection_changed', sessionId, connectionSlug: connection,
          supportsBranching: resolveSupportsBranching(managed) }, managed.workspace.id)
        this.sendEvent({ type: 'session_model_changed', sessionId, model: managed.model ?? null }, managed.workspace.id)
        return
      }
      if (connection !== previousConnection) {
        const { getProfileReasoningEffort } = await import('@nexgile/shared/config/profile-settings')
        const effort = getProfileReasoningEffort(target)
        if (effort) managed.thinkingLevel = effort
      }
    }
    managed.model = model ?? undefined
    // Also update connection if provided and not already locked
    if (connection && !managed.connectionLocked) {
      managed.llmConnection = connection
    }
    // Picking a model of the session's profile binds that profile to the session's mode (MSH-04)
    if (remember && connection && managed.llmConnection === connection) {
      rememberModeProfile.call(this, managed, connection)
    }
    // Persist to disk (include connection if it was updated)
    this.setMetadataWriteGuard(managed)
    this.persistSession(managed)
    await this.flushSession(sessionId)
    // Update agent model if it already exists (takes effect on next query)
    if (managed.agent) {
      // Fallback chain: session model > workspace default > connection default
      const wsConfig = loadWorkspaceConfig(managed.workspace.rootPath)
      const sessionConn = resolveSessionConnection(managed.llmConnection, wsConfig?.defaults?.defaultLlmConnection)
      // "Auto" sets the agent's model per turn (startAutoModelRoute); until then the default stands in.
      const chosen = withoutAutoModel(model ?? undefined) ?? withoutAutoModel(wsConfig?.defaults?.model)
      // Where nobody chose one, the default one or one that the rules allow (CTL-6)
      const effectiveModel = chosen ?? (sessionConn && getAllowedConnectionModel(sessionConn, sessionId)) ?? sessionConn?.defaultModel!
      sessionLog.info(`[updateSessionModel] Calling agent.setModel(${effectiveModel}) [agent exists=${!!managed.agent}, connectionLocked=${managed.connectionLocked}]`)
      managed.agent.setModel(effectiveModel)
    } else {
      sessionLog.info(`[updateSessionModel] No agent yet, model will apply on next agent creation`)
    }
    // Notify renderer of the model change
    if (connectionChanged && connection) {
      this.sendEvent({ type: 'connection_changed', sessionId, connectionSlug: connection,
        supportsBranching: resolveSupportsBranching(managed), thinkingLevel: managed.thinkingLevel }, managed.workspace.id)
    }
    this.sendEvent({ type: 'session_model_changed', sessionId, model }, managed.workspace.id)
    sessionLog.info(`Session ${sessionId} model updated to: ${model ?? '(global config)'}`)
  }
}

/**
 * Moves a chat that started to `connection`, another provider's model, in place (see
 * connection-switch.ts): refused across engines, while a reply runs, and when the conversation is
 * larger than the new model's window. The running agent is closed: the chat's next message starts a
 * process on the new connection, which reloads the same conversation from the chat's folder. A
 * notice in the chat says which model answers from here.
 */
async function switchSessionConnection(this: SessionManager, managed: ManagedSession, connection: string, model: string | null, remember: boolean): Promise<void> {
  const target = getLlmConnection(connection)
  if (!target) throw new Error(`LLM connection "${connection}" not found`)
  assertAllowedInEdition(target, model ?? target.defaultModel)
  const current = managed.llmConnection ? getLlmConnection(managed.llmConnection) : null
  // "Auto" picks per request: the connection's default stands in for the window check
  const checkedModel = withoutAutoModel(model ?? undefined) ?? target.defaultModel
  const usage = managed.tokenUsage?.contextUsage
  const usedTokens = usage && usage.usedTokens !== null && !usage.isStale ? usage.usedTokens : undefined
  const targetWindow = checkedModel ? (connectionModelWindow(target, checkedModel) ?? getModelContextWindow(checkedModel)) : undefined
  const refusal = connectionSwitchRefusal({
    current,
    target,
    processing: managed.isProcessing || agentIsMidWork(managed),
    usedTokens,
    targetWindow,
  })
  if (refusal) throw new Error(refusal)

  await this.ensureMessagesLoaded(managed)
  // The next message starts a process on the new connection, which reloads this conversation
  await this.disposeManagedAgentRuntime(managed, 'switching to another connection')
  const { getProfileReasoningEffort } = await import('@nexgile/shared/config/profile-settings')
  const effort = getProfileReasoningEffort(target)
  if (effort) managed.thinkingLevel = effort
  const from = managed.llmConnection
  managed.llmConnection = connection
  managed.model = model ?? target.defaultModel
  if (remember) rememberModeProfile.call(this, managed, connection)

  // Which model answers from here, in the chat, named as the model chip names it
  // (useModelPickerState): its listed name, a bare id as written, else the catalog's name
  const withoutPiPrefix = (value: string) => (value.startsWith('pi/') ? value.slice(3) : value)
  const listed = managed.model ? (target.models ?? []).find(m => (typeof m === 'string' ? m : m.id) === managed.model) : undefined
  const shownModel = !managed.model
    ? target.name
    : isAutoModel(managed.model)
      ? 'Auto'
      : listed === undefined
        ? withoutPiPrefix(getModelDisplayName(managed.model))
        : typeof listed === 'string'
          ? withoutPiPrefix(listed)
          : listed.name ?? withoutPiPrefix(listed.id)
  const content = translated('chat.modelSwitched', `Switched to ${shownModel} (${target.name}).`, { model: shownModel, connection: target.name })
  const notice: Message = {
    id: generateMessageId(),
    role: 'info',
    content,
    timestamp: this.monotonic(),
    infoLevel: 'info',
  }
  managed.messages.push(notice)
  this.setMetadataWriteGuard(managed)
  this.persistSession(managed)
  await this.flushSession(managed.id)
  sessionLog.info(`[updateSessionModel] Session ${managed.id} moved from connection "${from}" to "${connection}" (model ${managed.model ?? '(default)'})`)
  this.sendEvent({ type: 'connection_changed', sessionId: managed.id, connectionSlug: connection,
    supportsBranching: resolveSupportsBranching(managed), thinkingLevel: managed.thinkingLevel }, managed.workspace.id)
  this.sendEvent({ type: 'session_model_changed', sessionId: managed.id, model: managed.model ?? null }, managed.workspace.id)
  this.sendEvent({ type: 'info', sessionId: managed.id, message: content, level: 'info', timestamp: notice.timestamp }, managed.workspace.id)
}

/** The engine keeps a record of each chat in a folder of its own, which goes with the chat. Not while a branch of it that was not used yet begins from it. */
async function forgetEngineRecord(this: SessionManager, id: string | undefined): Promise<void> {
  if (!id || [...this.sessions.values()].some(other => other.branchFromSdkSessionId === id || other.sdkSessionId === id)) return
  await removeRecord(id)
  // A program that is just ending may write its last lines after that
  setTimeout(() => { void removeRecord(id) }, 5_000).unref()
}

export async function deleteSession(this: SessionManager, sessionId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    sessionLog.warn(`Cannot delete session: ${sessionId} not found`)
    return
  }

  // Get workspace slug before deleting
  const workspaceRootPath = managed.workspace.rootPath

  stopDatabaseQuestions(sessionId)
  stopComputerCalls(sessionId)
  offerComputers(sessionId, false)
  // If processing is in progress, force-abort via Query.close() and wait for cleanup
  if (managed.isProcessing && managed.agent) {
    managed.agent.forceAbort(AbortReason.UserStop)
    // Brief wait for the query to finish tearing down before we delete session files.
    // Prevents file corruption from overlapping writes during rapid delete operations.
    await new Promise(resolve => setTimeout(resolve, 100))
  }

  // Clean up delta flush timers to prevent orphaned timers
  const timer = this.deltaFlushTimers.get(sessionId)
  if (timer) {
    clearTimeout(timer)
    this.deltaFlushTimers.delete(sessionId)
  }
  this.pendingDeltas.delete(sessionId)
  this.clearAdminRememberApprovalsForSession(sessionId)
  this.clearPendingPermissionRequestsForSession(sessionId)
  this.disposeComputerUse(sessionId)

  // Cancel any pending persistence write (session is being deleted, no need to save)
  sessionPersistenceQueue.cancel(sessionId)

  // Clean up session-scoped tool callbacks to prevent memory accumulation
  unregisterSessionScopedToolCallbacks(sessionId)
  setTurnFromOwner(sessionId, undefined)
  setSharedChatTurn(sessionId, undefined)
  clearActiveCheckpointTurn(sessionId)

  // Destroy browser instances bound to this session
  const sessionBpm = this.getBrowserPaneManagerForSession(sessionId)
  if (sessionBpm) {
    sessionBpm.destroyForSession(sessionId)
  }
  // Drop the per-session remote bridge + host-client pin on destroy.
  this.remoteBpms.delete(sessionId)
  this.browserHostByCanvas.delete(sessionId)

  // Dispose agent to clean up ConfigWatchers, event listeners, MCP connections
  if (managed.agent) {
    managed.agent.dispose()
  }

  // Stop pool server (HTTP MCP server for external SDK subprocesses)
  if (managed.poolServer) {
    managed.poolServer.stop().catch(err => {
      sessionLog.warn(`Failed to stop pool server for ${sessionId}: ${err instanceof Error ? err.message : err}`)
    })
  }

  // Cancel any pending source-activation auto-retry timer (craft-agents-oss#804).
  if (managed.autoRetryTimer) {
    clearTimeout(managed.autoRetryTimer)
    managed.autoRetryTimer = undefined
  }
  managed.autoRetryPending = undefined

  this.sessions.delete(sessionId)
  forgetTurnPersons(sessionId)
  this.personGitHost?.forget(sessionId)
  this.cloudSignInHost?.forget(sessionId)
  this.ownSecretsHost?.forget(sessionId)
  this.ownSignInsHost?.stopWaiting(sessionId)

  // Clean up session metadata in AutomationSystem (prevents memory leak)
  const automationSystem = this.automationSystems.get(workspaceRootPath)
  if (automationSystem) {
    automationSystem.removeSessionMetadata(sessionId)
  }

  // Delete from disk too, once what is being written of it is over
  await sessionPersistenceQueue.drop(sessionId)
  if (!deleteStoredSession(workspaceRootPath, sessionId)) sessionLog.warn(`Files of the deleted session ${sessionId} are left: another program holds them`)
  await forgetEngineRecord.call(this, managed.sdkSessionId)

  // Notify all windows for this workspace that the session was deleted
  this.sendEvent({ type: 'session_deleted', sessionId }, managed.workspace.id)
  this.emitUnreadSummaryChanged()

  // Clean up attachments directory (handled by deleteStoredSession for workspace-scoped storage)
  sessionLog.info(`Deleted session ${sessionId}`)
}

/**
 * Set labels for a session (additive tags, many-per-session).
 * Labels are IDs referencing workspace labels/config.json.
 */
export async function setSessionLabels(this: SessionManager, sessionId: string, labels: string[]): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    managed.labels = this.canonicalLabels(managed.workspace.rootPath, labels) ?? []
    this.setMetadataWriteGuard(managed)

    this.sendEvent({
      type: 'labels_changed',
      sessionId: managed.id,
      labels: managed.labels,
    }, managed.workspace.id)
    // Persist in-memory state directly to avoid race with pending queue writes
    this.persistSession(managed)
    await this.flushSession(managed.id)
    // Workaround: Bun's fs.watch({ recursive: true }) on Linux doesn't track
    // directories created after the watcher started.
    // https://github.com/oven-sh/bun/issues/15939
    const watcher = this.configWatchers.get(managed.workspace.rootPath)
    watcher?.notifyFileChange(`sessions/${sessionId}/session.jsonl`)
  }
}

/**
 * Set the thinking level for a session. See {@link ThinkingLevel} for valid values.
 * This is sticky and persisted across messages.
 */
export function setSessionThinkingLevel(this: SessionManager, sessionId: string, level: ThinkingLevel): void {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    // Update thinking level in managed session
    managed.thinkingLevel = level

    // Update the agent's thinking level if it exists
    if (managed.agent) {
      managed.agent.setThinkingLevel(level)
    }

    sessionLog.info(`Session ${sessionId}: thinking level set to ${level}`)
    // Persist to disk
    this.persistSession(managed)
    // Every window's effort picker for this chat follows (the app's model choice sets it from another chat)
    this.sendEvent({ type: 'session_thinking_level_changed', sessionId, thinkingLevel: level }, managed.workspace.id)
  }
}

/**
 * Turn coding mode on or off: the lean coding system prompt and session-tool profile.
 * Only before the conversation starts (see {@link hasConversationStarted}); after that the UI
 * offers to continue in a new session instead, so this throws.
 */
export function setSessionCodingMode(this: SessionManager, sessionId: string, enabled: boolean): void {
  const managed = this.sessions.get(sessionId)
  if (!managed || !!managed.codingMode === enabled) return
  if (hasConversationStarted(managed)) {
    throw new Error('Coding mode is fixed once a session has messages. Continue in a new session to switch it.')
  }

  // Stored only when on, so sessions that never use it keep an unchanged header
  managed.codingMode = enabled || undefined
  managed.agent?.setAgentProfile(enabled ? 'coding' : 'default')

  sessionLog.info(`Session ${sessionId}: coding mode ${enabled ? 'on' : 'off'}`)
  this.persistSession(managed)
  this.sendEvent({ type: 'coding_mode_changed', sessionId, codingMode: enabled }, managed.workspace.id)
}

/**
 * Turn memory on or off for one session (CW-44). Unlike coding mode this works mid-session:
 * the agent reads the session's memory policy live, so from the next turn the memory tools
 * are offered or withheld and a per-turn notice tells the model what changed (the system
 * prompt itself stays pinned). Stored only when off.
 */
/**
 * Turn Supervised mode on or off for one session (#35). Takes effect at the agent's next step,
 * also in a run that is already going. Stored only when on.
 */
export function setSessionSupervised(this: SessionManager, sessionId: string, enabled: boolean): void {
  const managed = this.sessions.get(sessionId)
  if (!managed || (managed.supervised === true) === enabled) return
  managed.supervised = enabled ? true : undefined
  managed.agent?.setSupervised(enabled)

  sessionLog.info(`Session ${sessionId}: supervised mode ${enabled ? 'on' : 'off'}`)
  this.persistSession(managed)
  this.sendEvent({ type: 'session_metadata_changed', sessionId, changes: { supervised: enabled } }, managed.workspace.id)
}

/** What the chat may cost, or null for no limit of its own. It counts from the next request of the agent, also in a running turn. */
export function setSessionCostLimit(this: SessionManager, sessionId: string, usd: number | null): void {
  const managed = this.sessions.get(sessionId)
  const next = validCostLimit(usd)
  if (!managed || managed.costLimitUsd === next) return
  managed.costLimitUsd = next

  sessionLog.info(`Session ${sessionId}: cost limit ${next ?? 'off'}`)
  this.persistSession(managed)
  this.sendEvent({ type: 'session_metadata_changed', sessionId, changes: { costLimitUsd: next ?? null } }, managed.workspace.id)
}

export function setSessionMemoryEnabled(this: SessionManager, sessionId: string, enabled: boolean): void {
  const managed = this.sessions.get(sessionId)
  if (!managed || (managed.memoryEnabled !== false) === enabled) return
  managed.memoryEnabled = enabled ? undefined : false

  sessionLog.info(`Session ${sessionId}: memory ${enabled ? 'on' : 'off'}`)
  this.persistSession(managed)
  this.sendEvent({ type: 'session_metadata_changed', sessionId, changes: { memoryEnabled: enabled } }, managed.workspace.id)
}

/**
 * Switch the session's mode (MSH-01). Tool calls are checked against it at once; the tools the
 * model is offered and the role prompt follow from the next request. Once the conversation
 * started the system prompt is pinned, so the next turn carries a one-time notice with the
 * new mode's role and instructions (see send-message.ts, `pendingModeSwitch`). Independent of
 * the permission level. Hidden modes can be set by code (delegation, Threads), not by the picker.
 */
export function setSessionMode(this: SessionManager, sessionId: string, modeSlug: string, options?: { allowHidden?: boolean; allowLocked?: boolean }): Promise<ModeProfileOutcome | undefined> {
  const managed = this.sessions.get(sessionId)
  if (!managed) return Promise.resolve(undefined)
  const next = normalizeSessionModeSlug(modeSlug)
  // A project's thread or coordinator keeps the mode its project chose (the picker, a command
  // file's `mode:`); only the app's own steps (a Plan thread's approved plan) move it on.
  if (managed.modeLocked && !options?.allowLocked && managed.modeSlug !== next) {
    throw new Error(MODE_LOCKED_REFUSAL)
  }
  // Custom modes of the session's folder and Global (MSH-05) count too
  const mode = getModeBySlug(next, loadSessionModesFor({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory }))
  if (!mode) throw new Error(`Unknown mode: ${modeSlug}`)
  // Hidden modes (Explore, Coordinator, Greenfield) are only started by the app (MSH-02)
  if (mode.hidden && !options?.allowHidden) throw new Error(`The ${mode.name} mode cannot be switched to`)
  if (managed.modeSlug === next) return Promise.resolve(undefined)

  const previous = managed.modeSlug
  managed.modeSlug = next
  managed.agent?.setModeSlug(next)
  if (hasConversationStarted(managed)) managed.pendingModeSwitch = true

  sessionLog.info(`Session ${sessionId}: mode set to ${next}`)
  this.persistSession(managed)
  this.sendEvent({ type: 'mode_changed', sessionId, modeSlug: next }, managed.workspace.id)

  // Profile per mode (MSH-04): the mode's last profile follows, unless the workspace locks it
  return applyModeProfile.call(this, managed, next, previous).catch((error) => {
    sessionLog.warn(`Session ${sessionId}: could not apply the ${next} mode's profile:`, error)
    return undefined
  })
}

/** Why a project's thread or coordinator keeps its mode (shown on the picker's refusal). */
export const MODE_LOCKED_REFUSAL = "This is a project's thread: its project chose its mode, so it cannot be switched. Ask the project's chat for a thread in another mode instead."

/** What `switch_mode` tells a thread's agent: stay in the mode and say what it could not do. */
export function MODE_LOCKED_AGENT_REFUSAL(modeSlug: string | undefined): string {
  return `This session is a project's thread and its mode (${normalizeSessionModeSlug(modeSlug)}) is fixed: switch_mode is refused here. Keep working in this mode. If the task needs what this mode cannot do (for example, changing files in Chat), finish with report_to_project and say so under could_not_reach, so the project's coordinator can start a thread that can.`
}

/**
 * THR: keep a project's thread (or coordinator) in the mode its project chose, from now on:
 * stored on the session and told to every window, whose composer then shows no mode picker.
 */
export function lockSessionMode(this: SessionManager, sessionId: string): void {
  const managed = this.sessions.get(sessionId)
  if (!managed || managed.modeLocked) return
  managed.modeLocked = true
  sessionLog.info(`Session ${sessionId}: mode locked (${normalizeSessionModeSlug(managed.modeSlug)})`)
  this.persistSession(managed)
  this.sendEvent({ type: 'session_metadata_changed', sessionId, changes: { modeLocked: true } }, managed.workspace.id)
}

/**
 * The agent's `switch_mode` (MSH-02): refuses hidden and unknown modes, switches, and has
 * the task continue in the new mode once the current turn completes.
 */
export function switchSessionModeFromAgent(
  this: SessionManager,
  sessionId: string,
  modeSlug: string,
): { ok: true; slug: string; name: string; unchanged?: boolean } | { ok: false; error: string } {
  const managed = this.sessions.get(sessionId)
  if (!managed) return { ok: false, error: 'Session not found.' }
  if (managed.modeLocked) return { ok: false, error: MODE_LOCKED_AGENT_REFUSAL(managed.modeSlug) }
  const customModes = loadSessionModesFor({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory })
  const hasDatabases = areDatabasesOffered()
  const listed = listedModes(getAllModes(customModes), { databases: hasDatabases }).map(mode => mode.slug).join(', ')
  const mode = getModeBySlug(normalizeSessionModeSlug(modeSlug), customModes)
  if (!mode) return { ok: false, error: `Unknown mode "${modeSlug}". Modes you can switch to: ${listed}.` }
  // The Explore helper is delegated to with new_task, never switched to (MSH-07)
  if (isBuiltInExploreHelper(mode.slug, customModes)) return { ok: false, error: exploreHelperSwitchRefusal() }
  if (mode.hidden) {
    return { ok: false, error: `The ${mode.name} mode ("${mode.slug}") is hidden and cannot be switched to. Modes you can switch to: ${listed}.` }
  }
  if (managed.modeSlug === mode.slug) return { ok: true, slug: mode.slug, name: mode.name, unchanged: true }
  if (mode.onlyWith === 'databases' && !hasDatabases) return { ok: false, error: `The ${mode.name} mode needs a database that this person may ask, and there is none. Modes you can switch to: ${listed}.` }
  void setSessionMode.call(this, sessionId, mode.slug)
  if (managed.isProcessing) managed.pendingModeContinuation = { slug: mode.slug, name: mode.name }
  return { ok: true, slug: mode.slug, name: mode.name }
}

/**
 * Switch the agent the session runs as (agents/builtin.ts; null or 'default' = the default agent).
 * Applies from the next turn: the agent's system-prompt section is built from `agentId`. Once the
 * conversation started the system prompt is pinned (Claude records it once per SDK session), so
 * the next turn also carries a one-time notice with the new agent's instructions
 * (see send-message.ts, `pendingAgentSwitch`).
 */
export function setSessionAgent(this: SessionManager, sessionId: string, agentId: string | null): void {
  const managed = this.sessions.get(sessionId)
  if (!managed) return
  // Any id is stored: ids other than the built-in ones name custom agents (resolved elsewhere);
  // an id nothing knows adds no prompt section, so it behaves like the default agent.
  const next = normalizeAgentId(agentId)
  if (managed.agentId === next) return

  managed.agentId = next
  managed.agent?.setAgentId(next)
  if (hasConversationStarted(managed)) managed.pendingAgentSwitch = true

  sessionLog.info(`Session ${sessionId}: agent set to ${next ?? 'default'}`)
  this.persistSession(managed)
  this.sendEvent({ type: 'agent_changed', sessionId, agentId: next ?? null }, managed.workspace.id)

  // A custom agent (E9-7) brings its permission mode, model and sources
  const customAgent = resolveSessionCustomAgent(managed.workspace.rootPath, managed.workingDirectory, next)
  if (customAgent) {
    if (customAgent.permissions?.mode && customAgent.permissions.mode !== managed.permissionMode) {
      this.setSessionPermissionMode(sessionId, customAgent.permissions.mode)
    }
    if (customAgent.model && customAgent.model !== managed.model) {
      void this.updateSessionModel(sessionId, managed.workspace.id, customAgent.model).catch(error =>
        sessionLog.warn(`Session ${sessionId}: could not switch to the agent's model ${customAgent.model}:`, error))
    }
    const sources = withAgentSources(managed.enabledSourceSlugs, customAgent)
    if (sources && sources.length !== (managed.enabledSourceSlugs?.length ?? 0)) {
      void this.setSessionSources(sessionId, sources).catch(error =>
        sessionLog.warn(`Session ${sessionId}: could not turn on the agent's sources:`, error))
    }
  }
}
