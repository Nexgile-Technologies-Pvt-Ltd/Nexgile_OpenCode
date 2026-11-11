/**
 * Session export/import and remote session transfer.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { setPermissionMode, hydratePreviousPermissionMode } from '@nexgile/shared/agent'
import { resolveSessionConnection } from '@nexgile/shared/agent/backend'
import { getLlmConnection, getLlmConnections } from '@nexgile/shared/config'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import {
  getSessionPath as getSessionStoragePath,
  ensureSessionDir,
  getSessionFilePath,
  generateSessionId,
  sessionPersistenceQueue,
  writeSessionJsonl,
  serializeSession,
  validateBundle,
  type SessionBundle,
  type DispatchMode,
  type StoredSession,
} from '@nexgile/shared/sessions'
import { loadWorkspaceSources } from '@nexgile/shared/sources'
import { restoreFiles } from '@nexgile/shared/utils/bundle-files'
import type { RemoteSessionTransferPayload, ImportRemoteSessionTransferResult } from '@nexgile/shared/protocol'
import { storedToMessage } from '@nexgile/core/types'
import { sessionLog } from './runtime'
import { DEFAULT_TOKEN_USAGE } from './constants'
import { createManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

export async function exportRemoteSessionTransfer(this: SessionManager, sessionId: string, workspaceId: string): Promise<RemoteSessionTransferPayload | null> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    sessionLog.warn(`[dispatch] Cannot export remote transfer: ${sessionId} not found`)
    return null
  }

  if (managed.workspace.id !== workspaceId) {
    sessionLog.warn(`[dispatch] Session ${sessionId} does not belong to workspace ${workspaceId}`)
    return null
  }

  if (managed.isProcessing) {
    sessionLog.warn(`[dispatch] Cannot export remote transfer ${sessionId}: still processing`)
    return null
  }

  this.persistSession(managed)
  await sessionPersistenceQueue.flush(sessionId)

  const summary = await this.generateSessionHandoffSummary(managed)
  if (!summary) {
    sessionLog.warn(`[dispatch] Failed to generate remote transfer summary for ${sessionId}`)
    return null
  }

  return {
    sourceSessionId: managed.id,
    name: managed.name,
    sessionStatus: managed.sessionStatus,
    labels: managed.labels,
    permissionMode: managed.permissionMode,
    summary,
  }
}

export async function importRemoteSessionTransfer(
  this: SessionManager,
  workspaceId: string,
  payload: RemoteSessionTransferPayload,
): Promise<ImportRemoteSessionTransferResult> {
  if (!payload || typeof payload !== 'object' || typeof payload.summary !== 'string' || !payload.summary.trim()) {
    throw new Error('Invalid remote session transfer payload')
  }

  const session = await this.createSession(workspaceId, {
    name: payload.name,
    permissionMode: payload.permissionMode,
    sessionStatus: payload.sessionStatus,
    labels: payload.labels,
  })

  const managed = this.sessions.get(session.id)
  if (!managed) {
    throw new Error(`Transferred session ${session.id} was not created`)
  }

  managed.transferredSessionSummary = payload.summary.trim()
  managed.transferredSessionSummaryApplied = false
  this.persistSession(managed)
  await sessionPersistenceQueue.flush(session.id)

  return { sessionId: session.id }
}

/**
 * Export a session as a portable SessionBundle.
 *
 * Steps:
 * 1. Validate session exists and resolve its workspace
 * 2. If session is processing, refuse (caller must stop it first)
 * 3. Flush pending persistence writes
 * 4. Serialize session directory into a bundle
 */
export async function exportSession(this: SessionManager, sessionId: string, workspaceId: string): Promise<SessionBundle | null> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    sessionLog.warn(`[dispatch] Cannot export session: ${sessionId} not found`)
    return null
  }

  if (managed.workspace.id !== workspaceId) {
    sessionLog.warn(`[dispatch] Session ${sessionId} does not belong to workspace ${workspaceId}`)
    return null
  }

  if (managed.isProcessing) {
    sessionLog.warn(`[dispatch] Cannot export session ${sessionId}: still processing`)
    return null
  }

  // Flush pending writes to ensure JSONL is up to date
  this.persistSession(managed)
  await sessionPersistenceQueue.flush(sessionId)

  const bundle = serializeSession(managed.workspace.rootPath, sessionId)
  if (!bundle) {
    sessionLog.error(`[dispatch] Failed to serialize session ${sessionId}`)
    return null
  }

  return bundle
}

/**
 * Import a session bundle into a target workspace.
 *
 * Steps:
 * 1. Validate bundle structure and target workspace
 * 2. Generate new session ID (fork) or use original (move)
 * 3. Create session directory and write JSONL + files
 * 4. Register session in-memory
 * 5. Emit session_created event
 * 6. Return new session ID and compatibility warnings
 */
export async function importSession(
  this: SessionManager,
  workspaceId: string,
  bundle: SessionBundle,
  mode: DispatchMode,
): Promise<{ sessionId: string; warnings?: string[] }> {
  sessionLog.info(`[import] Starting import: workspaceId=${workspaceId}, mode=${mode}, bundleSessionId=${bundle?.session?.header?.id ?? 'unknown'}, files=${bundle?.files?.length ?? 0}`)

  if (!validateBundle(bundle)) {
    throw new Error('Invalid session bundle')
  }

  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) {
    throw new Error(`Workspace ${workspaceId} not found`)
  }

  sessionLog.info(`[import] Target workspace: "${workspace.name}" at ${workspace.rootPath}`)

  const warnings: string[] = []
  const workspaceRootPath = workspace.rootPath

  // Determine session ID
  const sessionId = mode === 'move'
    ? bundle.session.header.id
    : generateSessionId(workspaceRootPath)

  // Check for ID collision on move
  if (mode === 'move' && this.sessions.has(sessionId)) {
    throw new Error(`Session ${sessionId} already exists in target workspace`)
  }

  // Create session directory with all subdirectories
  const sessionDir = ensureSessionDir(workspaceRootPath, sessionId)

  // Build the stored session from bundle data
  const header = bundle.session.header
  const storedSession: StoredSession = {
    id: sessionId,
    workspaceRootPath,
    sdkSessionId: header.sdkSessionId, // Preserved initially; fork logic below may clear it
    // Always regenerate sdkCwd for the target workspace.
    // The source sdkCwd points to a path on the originating server
    // which doesn't exist here (cross-server transfer).
    sdkCwd: getSessionStoragePath(workspaceRootPath, sessionId),
    name: header.name,
    createdAt: header.createdAt,
    lastUsedAt: Date.now(),
    lastMessageAt: header.lastMessageAt,
    isFlagged: header.isFlagged,
    permissionMode: header.permissionMode,
    previousPermissionMode: header.previousPermissionMode,
    sessionStatus: header.sessionStatus,
    labels: this.canonicalLabels(workspaceRootPath, header.labels),
    enabledSourceSlugs: header.enabledSourceSlugs,
    workingDirectory: header.workingDirectory,
    model: header.model,
    llmConnection: header.llmConnection,
    connectionLocked: header.connectionLocked,
    thinkingLevel: header.thinkingLevel,
    // Keeps the SDK session (and its pinned prompt/tool profile) when not forked, so the mode travels with it
    codingMode: header.codingMode,
    agentId: header.agentId,
    modeSlug: header.modeSlug,
    hidden: header.hidden,
    transferredSessionSummary: header.transferredSessionSummary,
    transferredSessionSummaryApplied: header.transferredSessionSummaryApplied,
    messages: bundle.session.messages,
    tokenUsage: header.tokenUsage ?? DEFAULT_TOKEN_USAGE,
  }

  // Fork-specific: set up SDK branching if branchInfo provided
  if (mode === 'fork' && bundle.branchInfo) {
    storedSession.branchFromSdkSessionId = bundle.branchInfo.sdkSessionId
    storedSession.branchFromSdkTurnId = bundle.branchInfo.sdkTurnId
    storedSession.branchFromSdkCwd = bundle.branchInfo.sdkCwd
  }

  // Fork-specific: clear sharing state and attempt resume-first strategy
  if (mode === 'fork') {
    storedSession.sharedUrl = undefined
    storedSession.sharedId = undefined

    // Resume-first: try to find a compatible LLM connection on the target workspace.
    // If found and the session has an sdkSessionId, preserve it for API-level resume.
    // If not, clear SDK state and fall back to transferred session summary.
    const sourceProviderType = header.llmConnection
      ? getLlmConnection(header.llmConnection)?.providerType
      : undefined
    const compatibleConnection = sourceProviderType
      ? this.findCompatibleLlmConnection(workspaceRootPath, sourceProviderType)
      : null

    if (compatibleConnection && storedSession.sdkSessionId) {
      // Resume path: compatible credentials exist — preserve SDK session ID
      sessionLog.info(`[import] Fork: compatible ${sourceProviderType} connection "${compatibleConnection}" found — preserving sdkSessionId for resume`)
      storedSession.llmConnection = compatibleConnection
      storedSession.connectionLocked = false
    } else {
      // Summary path: no compatible connection or no SDK session — clear for fresh start
      if (storedSession.llmConnection) {
        sessionLog.info(`[import] Fork: no compatible ${sourceProviderType ?? 'unknown'} connection — clearing, will use summary context`)
      }
      storedSession.sdkSessionId = undefined
      storedSession.llmConnection = undefined
      storedSession.connectionLocked = false
    }
    // Clear thinking level so the session inherits the workspace default
    storedSession.thinkingLevel = undefined
    // Clear working directory — the source path won't exist on a different server.
    // The user can set a new cwd after the session is transferred.
    storedSession.workingDirectory = undefined
  }

  // Check source compatibility (before writing JSONL so fixes are persisted)
  if (storedSession.enabledSourceSlugs?.length) {
    const availableSources = loadWorkspaceSources(workspaceRootPath)
    const availableSlugs = new Set(availableSources.map(s => s.config.slug))
    const missingSources = storedSession.enabledSourceSlugs.filter(s => !availableSlugs.has(s))
    if (missingSources.length > 0) {
      sessionLog.warn(`[import] Sources not available: ${missingSources.join(', ')}`)
      warnings.push(`Sources not available in target workspace: ${missingSources.join(', ')}`)
    }
  }

  // Check LLM connection compatibility for move mode (fork already cleared above)
  if (mode === 'move' && storedSession.llmConnection) {
    sessionLog.info(`[import] Checking LLM connection: "${storedSession.llmConnection}"`)
    const conn = resolveSessionConnection(storedSession.llmConnection, undefined)
    if (!conn) {
      sessionLog.warn(`[import] LLM connection "${storedSession.llmConnection}" not found — clearing to use default`)
      warnings.push(`LLM connection "${storedSession.llmConnection}" not found in target — session will use default`)
      storedSession.llmConnection = undefined
      storedSession.connectionLocked = false
    } else {
      sessionLog.info(`[import] LLM connection "${storedSession.llmConnection}" resolved OK`)
    }
  } else if (mode === 'move' && !storedSession.llmConnection) {
    sessionLog.info('[import] No LLM connection in bundle — will use default')
  }

  // Write JSONL file (after compatibility checks so remapped values are persisted)
  const sessionFile = getSessionFilePath(workspaceRootPath, sessionId)
  sessionLog.info(`[import] Writing JSONL: ${sessionFile} (llmConnection=${storedSession.llmConnection ?? 'default'}, messages=${storedSession.messages.length})`)
  writeSessionJsonl(sessionFile, storedSession)

  // Write all bundle files (attachments, plans, data, downloads, etc.)
  // Uses restoreFiles() for path traversal, size, and base64 validation.
  restoreFiles(sessionDir, bundle.files)

  // Register in-memory — pass session metadata without messages to avoid
  // StoredMessage[] vs Message[] type mismatch, then convert messages separately
  const { messages: bundleMessages, ...sessionMeta } = storedSession
  const managed = createManagedSession(sessionMeta, workspace, {
    messagesLoaded: true,
    workingDirectory: storedSession.workingDirectory,
  })
  managed.messages = bundleMessages.map(storedToMessage)

  setPermissionMode(sessionId, managed.permissionMode ?? 'ask', { changedBy: 'restore' })
  if (managed.previousPermissionMode) {
    hydratePreviousPermissionMode(sessionId, managed.previousPermissionMode)
  }

  this.sessions.set(sessionId, managed)

  // Initialize automation metadata
  const automationSystem = this.automationSystems.get(workspaceRootPath)
  if (automationSystem) {
    automationSystem.setInitialSessionMetadata(sessionId, {
      permissionMode: storedSession.permissionMode,
      labels: storedSession.labels,
      isFlagged: storedSession.isFlagged,
      sessionStatus: storedSession.sessionStatus,
      sessionName: managed.name,
    })
  }

  // Built by hand (not via createSession), so announce it explicitly.
  this.notifySessionCreated(workspaceId, sessionId)

  sessionLog.info(`[import] Complete: sessionId=${sessionId}, transferredSummary=${managed.transferredSessionSummary ? `${managed.transferredSessionSummary.length} chars` : 'none'}, applied=${managed.transferredSessionSummaryApplied}, warnings=${warnings.length > 0 ? warnings.join('; ') : 'none'}`)
  return { sessionId, warnings: warnings.length > 0 ? warnings : undefined }
}

/**
 * Find an LLM connection on this server that matches the given provider type.
 * Checks workspace default first, then falls back to any matching connection.
 */
export function findCompatibleLlmConnection(this: SessionManager, workspaceRootPath: string, providerType: string): string | null {
  const wsConfig = loadWorkspaceConfig(workspaceRootPath)
  const defaultSlug = wsConfig?.defaults?.defaultLlmConnection
  if (defaultSlug) {
    const conn = getLlmConnection(defaultSlug)
    if (conn?.providerType === providerType) return defaultSlug
  }
  // Fall back: any connection with matching provider type
  const connections = getLlmConnections()
  const match = connections.find(c => c.providerType === providerType)
  return match?.slug ?? null
}
