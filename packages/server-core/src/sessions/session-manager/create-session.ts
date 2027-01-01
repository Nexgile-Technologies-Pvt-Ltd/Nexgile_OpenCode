/**
 * Session creation.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { clampPermissionMode, setPermissionMode, parsePermissionMode, hydratePreviousPermissionMode, type PermissionMode } from '@nexgile/shared/agent'
import { inheritSessionLimits } from '@nexgile/shared/agent/session-limits'
import { resolveSessionConnection, resolveBackendContext } from '@nexgile/shared/agent/backend'
import { getDefaultThinkingLevel, resolveNewSessionThinkingLevel } from '@nexgile/shared/config'
import { getWorkspaceByNameOrId, loadConfigDefaults } from '@nexgile/shared/config'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import {
  loadSession as loadStoredSession,
  saveSession as saveStoredSession,
  createSession as createStoredSession,
  deleteSession as deleteStoredSession,
  getSessionPath as getSessionStoragePath,
  sessionPersistenceQueue,
  type StoredSession,
  type StoredMessage,
} from '@nexgile/shared/sessions'
import type { Session } from '@nexgile/shared/protocol'
import { normalizePath } from '@nexgile/shared/utils'
import { getMiniModel } from '@nexgile/shared/config'
import { normalizeAgentId } from '@nexgile/shared/agents'
import { normalizeSessionModeSlug } from '@nexgile/shared/modes'
import { rollbackFailedBranchCreation } from '@nexgile/server-core/domain'
import { validCostLimit } from './chat-cost-limit'
import { sessionLog } from './runtime'
import { resolveSessionCustomAgent, withAgentSources } from './custom-agent-settings'
import { getPiTurnAnchor, copyPiTurnAnchorsForBranch, isClaudeMessageUuid, getClaudeTurnAnchor } from './turn-anchors'
import { createManagedSession, managedToSession } from './managed-session'
import type { SessionManager } from '../SessionManager'
import { agentTelemetry, telemetryContext } from '../../telemetry'
import { getManagedSettings, isModelAllowed, modelNotAllowedMessage, permittedPermissionMode } from '@nexgile/shared/managed-settings'
import { forWorkFrom, saidBySets } from '@nexgile/shared/rule-sets/in-force'
import { noteRefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { isAutoModel } from '@nexgile/shared/agent/model-router'
import { rememberedEffortFor } from '@nexgile/shared/agent/thinking-levels'
import { getAllowedConnectionModel as getUtilityModelFallback } from '@nexgile/shared/config'
import { sourceSlugsOnForSession } from './project-tools'
import { isScheduled } from '../../artifacts/provenance'
import { ofTheChatBefore } from '../../look-back/recorder'
import { comesFrom, fromPerson, nobodySince, setWorksFor, spendingOf, worksForOf, type SessionWork } from './turn-persons'
import { getLlmConnection } from '@nexgile/shared/config'
import { getLastSessionChoice, type LastSessionChoice } from '@nexgile/shared/config/storage'
import { takesProjectSessionDefaults, type ProjectSessionDefaults } from '@nexgile/shared/projects/session-defaults'

/** PRJ-09: the defaults of the project a new session is bound to; a connection that no longer exists is left out, with its model. */
async function projectSessionDefaultsFor(workspaceRootPath: string, projectId: string | undefined): Promise<ProjectSessionDefaults | undefined> {
  if (!projectId) return undefined
  const { loadProjectById, normalizeProjectSessionDefaults } = await import('@nexgile/shared/projects')
  const defaults = normalizeProjectSessionDefaults(loadProjectById(workspaceRootPath, projectId)?.config.sessionDefaults)
  if (!defaults) return undefined
  if (defaults.llmConnection && !getLlmConnection(defaults.llmConnection)) {
    const { llmConnection: _gone, model: _itsModel, ...rest } = defaults
    return Object.keys(rest).length ? rest : undefined
  }
  return defaults
}

/**
 * COW-04: the model and effort last chosen in a chat, for a new chat. None when new chats always
 * start on the defaults, when the connection no longer exists, or when the project picks another
 * connection. A model the connection no longer lists is left out.
 */
function rememberedSessionChoice(projectConnection: string | undefined): LastSessionChoice | undefined {
  const last = getLastSessionChoice()
  if (!last?.llmConnection) return undefined
  const connection = getLlmConnection(last.llmConnection)
  if (!connection) return undefined
  if (projectConnection && projectConnection !== last.llmConnection) return undefined
  const listed = connection.models?.map(m => typeof m === 'string' ? m : m.id)
  const model = last.model && (isAutoModel(last.model) || !listed?.length || listed.includes(last.model)) ? last.model : undefined
  // The effort last picked with that model, else the one last picked (Claude Code's modelSettings, effortLevel)
  const thinkingLevel = rememberedEffortFor(last, model ?? connection.defaultModel)
  return { llmConnection: last.llmConnection, ...(model ? { model } : {}), ...(thinkingLevel ? { thinkingLevel } : {}) }
}

export async function createSession(
  this: SessionManager,
  workspaceId: string,
  options?: import('@nexgile/shared/protocol').CreateSessionOptions,
  /** `permissionModeAtMost`: a looser mode, wherever it comes from, is lowered to this one. */
  internal?: { id?: string; emitCreatedEvent?: boolean; startedBy?: string; worksFor?: string; triggeredBy?: import('./managed-session').ManagedSession['triggeredBy']; permissionModeAtMost?: PermissionMode; work?: SessionWork },
): Promise<Session> {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) {
    throw new Error(`Workspace ${workspaceId} not found`)
  }

  // Get new session defaults from workspace config (with global fallback)
  // Options.permissionMode overrides the workspace default (used by EditPopover for auto-execute)
  const workspaceRootPath = workspace.rootPath
  const wsConfig = loadWorkspaceConfig(workspaceRootPath)
  const globalDefaults = loadConfigDefaults()

  // PRJ-09: the project's defaults for new sessions (Project Settings → New sessions) sit between
  // the caller's choices and the workspace's. They are copied onto the session, so a later change
  // to them leaves this session alone. A model or thinking level chosen for the project's own
  // connection is not given to a session the caller put on another one.
  const projectDefaults = takesProjectSessionDefaults(options)
    ? await projectSessionDefaultsFor(workspaceRootPath, options?.projectId ?? (
      (options?.parentSessionId ?? options?.branchFromSessionId)
        ? this.sessions.get((options?.parentSessionId ?? options?.branchFromSessionId)!)?.projectId
        : undefined))
    : undefined
  // COW-04: a new chat starts on the model and effort last chosen in a chat (unless Settings > AI
  // says to always start on the defaults). Only for a chat the user starts with no choice of its
  // own: not a subtask, branch, hidden or unattended session. A project's connection, model or
  // effort comes first. Project chats and threads never inherit a regular chat's last pick.
  const remembered = takesProjectSessionDefaults(options) && !options?.projectId && !options?.parentSessionId && !options?.unattended
    && !options?.llmConnection && !options?.model
    ? rememberedSessionChoice(projectDefaults?.llmConnection)
    : undefined
  const sessionConnectionSlug = options?.llmConnection ?? projectDefaults?.llmConnection ?? remembered?.llmConnection
  const projectChoicesApply = !!projectDefaults && (!options?.llmConnection || options.llmConnection === projectDefaults.llmConnection)

  // Read permission mode from workspace config, fallback to global defaults
  // Callers may pass canonical names (`craft run --mode execute`); an unknown mode would
  // otherwise fall through to Explore's checks, so it is rejected.
  const requestedPermissionMode = options?.permissionMode ? parsePermissionMode(options.permissionMode) : undefined
  if (options?.permissionMode && !requestedPermissionMode) {
    throw new Error(`Invalid permission mode: ${String(options.permissionMode)}. Valid values: explore, ask, guarded, execute`)
  }
  // CTL-6: what this work comes from, whose sets of rules hold for it from its first moment
  const { triggeredBy } = internal ?? {}
  const inheritFromSessionId = options?.parentSessionId ?? options?.branchFromSessionId
  const maker = inheritFromSessionId ? this.sessions.get(inheritFromSessionId) : undefined
  const from = [...new Set([
    ...internal?.work?.from ?? [],
    ...(maker ? comesFrom(maker) : []),
    ...(triggeredBy?.automationId ? [`task:${triggeredBy.automationId}`] : []),
    ...(triggeredBy?.startId ? ['door:address'] : []),
  ])]
  const underRules = <T>(read: () => T): T => forWorkFrom([...from, ...fromPerson(internal?.worksFor)], read)
  // An organization's managed default (issue #79) takes precedence over the workspace and app defaults.
  // Whoever asks for Bypass permissions gets Auto where the organization forbids it.
  const resolvedPermissionMode = underRules(() => permittedPermissionMode(getManagedSettings(), requestedPermissionMode
    ?? getManagedSettings().defaultPermissionMode
    ?? projectDefaults?.permissionMode
    ?? wsConfig?.defaults?.permissionMode
    ?? globalDefaults.workspaceDefaults.permissionMode))
  const atMost = (mode: PermissionMode): PermissionMode => (internal?.permissionModeAtMost ? clampPermissionMode(mode, internal.permissionModeAtMost) : mode)
  const defaultPermissionMode = atMost(resolvedPermissionMode)

  const userDefaultWorkingDir = wsConfig?.defaults?.workingDirectory || undefined
  // Resolve thinking level with caller-first precedence, matching permissionMode above:
  //   caller override → the profile's reasoning effort (PRV-03) → workspace default → global default.
  // Unknown inputs are ignored.
  const defaultThinkingLevel = resolveNewSessionThinkingLevel({
    requested: options?.thinkingLevel
      ?? (projectChoicesApply ? projectDefaults?.thinkingLevel : undefined)
      ?? remembered?.thinkingLevel,
    profile: resolveSessionConnection(sessionConnectionSlug, wsConfig?.defaults?.defaultLlmConnection),
    workspaceDefault: wsConfig?.defaults?.thinkingLevel,
    appDefault: getDefaultThinkingLevel(),
  })
  // Get default model from workspace config (used when no session-specific model is set)
  // (PRJ-09: the project's model; none when the project picks a connection but no model, as the
  // workspace's model may belong to another connection.)
  const defaultModel = (projectChoicesApply ? projectDefaults?.model : undefined)
    ?? remembered?.model
    ?? ((projectDefaults?.llmConnection || remembered?.llmConnection) && !options?.llmConnection ? undefined : wsConfig?.defaults?.model)
  // Get default enabled sources from workspace config
  const defaultEnabledSourceSlugs = options?.enabledSourceSlugs ?? wsConfig?.defaults?.enabledSourceSlugs

  // Resolve model tier hints ('fast' / 'default') to actual model IDs.
  // EditPopover uses tier hints instead of hardcoded Anthropic model names
  // so the right model is selected regardless of the active LLM provider.
  let resolvedModelOption = options?.model || defaultModel
  if (resolvedModelOption === 'fast' || resolvedModelOption === 'default') {
    const tierConnection = resolveSessionConnection(
      sessionConnectionSlug,
      wsConfig?.defaults?.defaultLlmConnection,
    )
    if (tierConnection) {
      resolvedModelOption = resolvedModelOption === 'fast'
        ? (getMiniModel(tierConnection) ?? tierConnection.defaultModel ?? defaultModel)
        : (tierConnection.defaultModel ?? defaultModel)
    } else {
      resolvedModelOption = defaultModel
    }
  }

  // Managed settings (issue #79): a default model the organization's allow-list excludes gives way to
  // an allowed model of the same connection; a model the caller asked for by name is refused.
  const managedModelSettings = underRules(getManagedSettings)
  if (managedModelSettings.allowedModels) {
    const modelConnection = resolveSessionConnection(sessionConnectionSlug, wsConfig?.defaults?.defaultLlmConnection)
    const candidate = resolvedModelOption || modelConnection?.defaultModel
    if (candidate && !isAutoModel(candidate) && !isModelAllowed(managedModelSettings, candidate)) {
      const askedByName = !!options?.model && options.model !== 'fast' && options.model !== 'default'
      if (askedByName) {
        const sets = underRules(() => saidBySets(null, 'models'))
        if (sets) noteRefusedWork({ by: 'rules', what: 'models', from: [...from, ...fromPerson(internal?.worksFor)] })
        throw new Error(`${modelNotAllowedMessage(managedModelSettings, candidate)!.replace(/\.$/, '')}${sets}.`)
      }
      const allowed = modelConnection ? underRules(() => getUtilityModelFallback(modelConnection)) : undefined
      if (allowed) resolvedModelOption = allowed
    }
  }

  // Resolve backend target early for branching policy checks.
  const targetBackendContext = resolveBackendContext({
    sessionConnectionSlug,
    workspaceDefaultConnectionSlug: wsConfig?.defaults?.defaultLlmConnection,
    managedModel: resolvedModelOption,
  })
  const targetProviderType = targetBackendContext.connection?.providerType
    ?? (targetBackendContext.provider === 'pi' ? 'pi' : 'anthropic')
  const targetPiAuthProvider = targetBackendContext.connection?.piAuthProvider

  // Resolve working directory from options:
  // - 'user_default' or undefined: Use workspace's configured default
  // - 'none': No working directory (empty string means session folder only)
  // - Absolute path: Use as-is
  let resolvedWorkingDir: string | undefined
  if (options?.workingDirectory === 'none') {
    resolvedWorkingDir = undefined  // No working directory
  } else if (options?.workingDirectory === 'user_default' || options?.workingDirectory === undefined) {
    resolvedWorkingDir = userDefaultWorkingDir
  } else {
    resolvedWorkingDir = options.workingDirectory
  }

  // Resolve project binding. When a projectId is provided and the project has a
  // workingDirectory configured, inherit it (only when the caller didn't pass an
  // explicit override). This lets "+ New session in {project}" reuse the project's
  // bound directory without duplicating logic on the renderer side.
  // Subtasks and branches inherit their parent's / source's project when the caller didn't
  // bind one explicitly — a child of a project-bound task belongs to that project (board
  // quick-add passes none), and so does a branch, so project-scoped filtering sees the whole
  // family.
  const inheritedProjectId = inheritFromSessionId
    ? this.sessions.get(inheritFromSessionId)?.projectId
    : undefined
  const requestedProjectId = options?.projectId ?? inheritedProjectId
  let resolvedProjectId: string | undefined
  if (requestedProjectId) {
    const { loadProjectById } = await import('@nexgile/shared/projects')
    const project = loadProjectById(workspaceRootPath, requestedProjectId)
    if (!project) {
      // An EXPLICIT binding to a missing project is a caller bug; an inherited one
      // (parent's project deleted since) just no-ops rather than failing the child.
      if (options?.projectId) {
        throw new Error(`Project ${options.projectId} not found in workspace ${workspaceId}`)
      }
    } else {
      resolvedProjectId = project.config.id
      if (
        (options?.workingDirectory === undefined || options?.workingDirectory === 'user_default') &&
        project.config.workingDirectory
      ) {
        resolvedWorkingDir = project.config.workingDirectory
      }
    }
  }

  // Validate branch request up-front so branch metadata is only set for valid branches.
  // This prevents creating sessions that claim to be branched but don't have copied history.
  // A branch keeps its parent's coding mode: an SDK fork carries the parent's pinned system prompt.
  let branchSourceCodingMode: boolean | undefined
  let branchSourceAgentId: string | undefined
  let branchSourceModeSlug: string | undefined
  let validatedBranch: {
    sourceSessionId: string
    sourceMessageId: string
    sourceSession: StoredSession
    branchIdx: number
    branchContextStrategy: 'sdk-fork' | 'seeded-fresh-session'
    branchFromSdkSessionId?: string
    branchFromSessionPath?: string
    branchFromSdkCwd?: string
    branchFromSdkTurnId?: string
    sourceProvider?: 'anthropic' | 'pi'
  } | undefined

  if (options?.branchFromSessionId || options?.branchFromMessageId) {
    if (!options.branchFromSessionId || !options.branchFromMessageId) {
      sessionLog.warn('Branch validation failed: missing branchFromSessionId or branchFromMessageId', {
        workspaceId,
        branchFromSessionId: options.branchFromSessionId,
        branchFromMessageId: options.branchFromMessageId,
      })
      throw new Error('Invalid branch request: both branchFromSessionId and branchFromMessageId are required')
    }

    const sourceManaged = this.sessions.get(options.branchFromSessionId)
    if (sourceManaged) {
      if (sourceManaged.workspace.rootPath !== workspaceRootPath) {
        sessionLog.warn('Branch validation failed: source session belongs to different workspace', {
          workspaceId,
          targetWorkspaceRootPath: workspaceRootPath,
          sourceWorkspaceRootPath: sourceManaged.workspace.rootPath,
          branchFromSessionId: options.branchFromSessionId,
        })
        throw new Error('Invalid branch request: source session belongs to a different workspace')
      }

      // Flush source session to disk to ensure latest message list is available for branch copy.
      this.persistSession(sourceManaged)
      await sessionPersistenceQueue.flush(sourceManaged.id)
    }

    const sourceSession = loadStoredSession(workspaceRootPath, options.branchFromSessionId)
    branchSourceCodingMode = sourceManaged?.codingMode ?? sourceSession?.codingMode
    branchSourceAgentId = sourceManaged?.agentId ?? sourceSession?.agentId
    branchSourceModeSlug = sourceManaged?.modeSlug ?? sourceSession?.modeSlug
    if (!sourceSession) {
      sessionLog.warn('Branch validation failed: source session not found on disk', {
        workspaceId,
        branchFromSessionId: options.branchFromSessionId,
      })
      throw new Error(`Invalid branch request: source session ${options.branchFromSessionId} not found`)
    }

    const sourceBackendContext = resolveBackendContext({
      sessionConnectionSlug: sourceManaged?.llmConnection || sourceSession.llmConnection,
      workspaceDefaultConnectionSlug: wsConfig?.defaults?.defaultLlmConnection,
      managedModel: sourceManaged?.model || sourceSession.model,
    })
    const sourceProviderType = sourceBackendContext.connection?.providerType
      ?? (sourceBackendContext.provider === 'pi' ? 'pi' : 'anthropic')
    const sourcePiAuthProvider = sourceBackendContext.connection?.piAuthProvider

    const providerMismatch = sourceBackendContext.provider !== targetBackendContext.provider
    const providerTypeMismatch = sourceProviderType !== targetProviderType
    const piAuthProviderMismatch =
      sourceBackendContext.provider === 'pi' && sourcePiAuthProvider !== targetPiAuthProvider

    if (providerMismatch || providerTypeMismatch || piAuthProviderMismatch) {
      sessionLog.warn('Branch validation failed: source and target providers are incompatible', {
        workspaceId,
        branchFromSessionId: options.branchFromSessionId,
        sourceProvider: sourceBackendContext.provider,
        sourceProviderType,
        sourcePiAuthProvider,
        targetProvider: targetBackendContext.provider,
        targetProviderType,
        targetPiAuthProvider,
      })
      throw new Error('Branching is only supported within the same provider/backend. Switch this panel connection and try again.')
    }

    const branchIdx = sourceSession.messages.findIndex(m => m.id === options.branchFromMessageId)
    if (branchIdx === -1) {
      sessionLog.warn('Branch validation failed: message not found in source session', {
        workspaceId,
        branchFromSessionId: options.branchFromSessionId,
        branchFromMessageId: options.branchFromMessageId,
      })
      throw new Error(`Invalid branch request: message ${options.branchFromMessageId} not found in source session`)
    }

    // New branches always use strict provider-level SDK fork semantics.
    // Seeded mode remains only for legacy sessions created before strict fork was enforced.
    const branchContextStrategy: 'sdk-fork' | 'seeded-fresh-session' = 'sdk-fork'

    const branchFromSdkSessionId = branchContextStrategy === 'sdk-fork'
      ? (sourceManaged?.sdkSessionId || sourceSession.sdkSessionId)
      : undefined
    const branchFromSessionPath = branchContextStrategy === 'sdk-fork'
      ? getSessionStoragePath(workspaceRootPath, options.branchFromSessionId)
      : undefined
    // Capture parent's sdkCwd so the child SDK subprocess can find the parent's
    // session file (stored under ~/.claude/projects/{cwd-hash}/).
    const branchFromSdkCwd = branchContextStrategy === 'sdk-fork'
      ? (sourceManaged?.sdkCwd || sourceSession.sdkCwd)
      : undefined

    // Provider-native branch anchor at branch point.
    // - Claude: assistant message UUID (resumeSessionAt), but only when anchor lineage
    //   matches the parent SDK session being resumed.
    // - Pi: session entry ID loaded from sidecar (pi-turn-anchors.json)
    const branchMessage = sourceSession.messages[branchIdx]
    let branchFromSdkTurnId: string | undefined
    if (branchContextStrategy === 'sdk-fork') {
      if (sourceBackendContext.provider === 'pi') {
        if (branchFromSessionPath) {
          branchFromSdkTurnId = await getPiTurnAnchor(branchFromSessionPath, options.branchFromMessageId)
          if (!branchFromSdkTurnId) {
            sessionLog.warn('Pi branch anchor missing: falling back to full-history fork for this branch', {
              workspaceId,
              branchFromSessionId: options.branchFromSessionId,
              branchFromMessageId: options.branchFromMessageId,
            })
          }
        }
      } else if (sourceBackendContext.provider === 'anthropic') {
        if (branchFromSessionPath && branchFromSdkSessionId) {
          const anchor = await getClaudeTurnAnchor(branchFromSessionPath, options.branchFromMessageId)
          if (!anchor) {
            sessionLog.warn('Claude branch anchor missing: falling back to full-history fork for this branch', {
              workspaceId,
              branchFromSessionId: options.branchFromSessionId,
              branchFromMessageId: options.branchFromMessageId,
            })
          } else if (!anchor.sdkMessageUuid || !isClaudeMessageUuid(anchor.sdkMessageUuid)) {
            sessionLog.warn('Claude branch anchor malformed: falling back to full-history fork for this branch', {
              workspaceId,
              branchFromSessionId: options.branchFromSessionId,
              branchFromMessageId: options.branchFromMessageId,
              anchorSdkSessionId: anchor.sdkSessionId,
            })
          } else if (anchor.sdkSessionId !== branchFromSdkSessionId) {
            sessionLog.warn('Claude branch anchor lineage mismatch: falling back to full-history fork for this branch', {
              workspaceId,
              branchFromSessionId: options.branchFromSessionId,
              branchFromMessageId: options.branchFromMessageId,
              anchorSdkSessionId: anchor.sdkSessionId,
              parentSdkSessionId: branchFromSdkSessionId,
            })
          } else {
            branchFromSdkTurnId = anchor.sdkMessageUuid
          }
        }
      } else {
        branchFromSdkTurnId = branchMessage?.turnId
      }
    }

    if (branchContextStrategy === 'sdk-fork' && !branchFromSdkSessionId) {
      sessionLog.warn('Branch validation failed: sdk-fork requires parent SDK session ID', {
        workspaceId,
        branchFromSessionId: options.branchFromSessionId,
        sourceProvider: sourceBackendContext.provider,
        targetProvider: targetBackendContext.provider,
      })
      throw new Error('Cannot create branch yet: parent session SDK context is not initialized. Send one message in the parent session and try again.')
    }

    validatedBranch = {
      sourceSessionId: options.branchFromSessionId,
      sourceMessageId: options.branchFromMessageId,
      sourceSession,
      branchIdx,
      branchContextStrategy,
      branchFromSdkSessionId,
      branchFromSessionPath,
      branchFromSdkCwd,
      branchFromSdkTurnId,
      sourceProvider: sourceBackendContext.provider,
    }

    sessionLog.info('Branch validation succeeded', {
      workspaceId,
      branchFromSessionId: validatedBranch.sourceSessionId,
      branchFromMessageId: validatedBranch.sourceMessageId,
      branchContextStrategy: validatedBranch.branchContextStrategy,
      branchFromSdkSessionId: !!validatedBranch.branchFromSdkSessionId,
      copiedMessageCount: validatedBranch.branchIdx + 1,
    })
  }

  // Use storage layer to create and persist the session
  const storedSession = await createStoredSession(workspaceRootPath, {
    id: internal?.id,
    name: options?.name,
    permissionMode: defaultPermissionMode,
    workingDirectory: resolvedWorkingDir,
    hidden: options?.hidden,
    sessionStatus: options?.sessionStatus,
    // Automations, spawn_session and task flows hand in labels unvalidated: store them canonical
    labels: this.canonicalLabels(workspaceRootPath, options?.labels),
    isFlagged: options?.isFlagged,
    projectId: resolvedProjectId,
    // Only the caller knows a child's project was chosen apart from its parent's (a spawn_session
    // that names one); a project passed for any other reason (a task's own) doesn't make one.
    projectOverride: options?.projectOverride && inheritFromSessionId ? true : undefined,
    parentSessionId: options?.parentSessionId,
    taskSlug: options?.taskSlug,
    taskRunId: options?.taskRunId,
    taskNodeId: options?.taskNodeId,
    taskDraft: options?.taskDraft,
    // Memory: the session switch (off only when asked) and sub-agent read-only access.
    memoryEnabled: options?.memoryEnabled,
    memoryReadOnly: options?.memoryReadOnly,
    costLimitUsd: validCostLimit(options?.costLimitUsd),
    // Persist only an EXPLICIT selection (e.g. a task's spec.sources on its subtasks).
    // The workspace-default fallback stays dynamic — freezing it into the header would
    // pin every ordinary session to the defaults as of its creation time.
    enabledSourceSlugs: options?.enabledSourceSlugs,
    // Cloud runner (RUN-06): the member who created it over RPC; a subtask or branch keeps its parent's
    startedBy: internal?.startedBy ?? (inheritFromSessionId ? this.sessions.get(inheritFromSessionId)?.startedBy : undefined),
    // An automation's chat says so from its first write, so that a run whose app was killed right then is found again (AUT-1)
    triggeredBy: internal?.triggeredBy,
  })
  // AUT-6: a session that another one starts gets no more secrets than that one
  inheritSessionLimits(inheritFromSessionId, storedSession.id)

  // Branch: copy messages from source session up to and including the branch point
  if (validatedBranch) {
    const branchedStored = loadStoredSession(workspaceRootPath, storedSession.id)
    if (!branchedStored) {
      throw new Error(`Failed to load newly created session ${storedSession.id} for branch copy`)
    }

    const sourceMessages = ofTheChatBefore(validatedBranch.sourceSession.messages.slice(0, validatedBranch.branchIdx + 1))

    // Re-map embedded paths: source messages were loaded with expandSessionPath(sourceDir),
    // so they contain absolute paths to the *source* session directory. When saved to the
    // branch session, makeSessionPathPortable uses the *branch* dir — which won't match.
    // Fix: replace source dir paths with branch dir paths so tokenization works on save.
    const sourceDir = normalizePath(getSessionStoragePath(workspaceRootPath, validatedBranch.sourceSessionId))
    const branchDir = normalizePath(getSessionStoragePath(workspaceRootPath, storedSession.id))
    if (sourceDir !== branchDir) {
      branchedStored.messages = sourceMessages.map(m => {
        const json = JSON.stringify(m)
        if (!json.includes(sourceDir)) return m
        return JSON.parse(json.replaceAll(sourceDir, branchDir)) as StoredMessage
      })
    } else {
      branchedStored.messages = sourceMessages
    }

    branchedStored.branchFromMessageId = validatedBranch.sourceMessageId
    if (validatedBranch.branchContextStrategy === 'sdk-fork') {
      branchedStored.branchFromSdkSessionId = validatedBranch.branchFromSdkSessionId
      branchedStored.branchFromSessionPath = validatedBranch.branchFromSessionPath
      branchedStored.branchFromSdkCwd = validatedBranch.branchFromSdkCwd
      branchedStored.branchFromSdkTurnId = validatedBranch.branchFromSdkTurnId
    } else {
      delete branchedStored.branchFromSdkSessionId
      delete branchedStored.branchFromSessionPath
      delete branchedStored.branchFromSdkCwd
      delete branchedStored.branchFromSdkTurnId
    }
    await saveStoredSession(branchedStored)

    // Propagate the Pi turn-anchor sidecar into the branch so a downstream
    // branch can still resolve anchors for messages copied here from the
    // source. Without this step, branch-of-branch silently falls back to
    // full-history fork — see craft-agents-oss#782.
    if (
      validatedBranch.branchContextStrategy === 'sdk-fork' &&
      validatedBranch.sourceProvider === 'pi'
    ) {
      try {
        await copyPiTurnAnchorsForBranch(
          sourceDir,
          branchDir,
          branchedStored.messages.map((m) => m.id),
        )
      } catch (err) {
        sessionLog.warn('Failed to copy Pi turn-anchors sidecar to branch', {
          err,
          sourceSessionId: validatedBranch.sourceSessionId,
          branchSessionId: storedSession.id,
        })
      }
    }
  }

  // Resolve connection/provider/auth/model using the provider-agnostic backend resolver.
  // Reuse precomputed target context so branch validation and session construction share the same target identity.
  const resolvedContext = targetBackendContext
  const resolvedModel = resolvedContext.resolvedModel

  // Log mini agent session creation
  if (options?.systemPromptPreset === 'mini' || options?.model) {
    sessionLog.info(`🤖 Creating mini agent session: model=${resolvedModel}, systemPromptPreset=${options?.systemPromptPreset}`)
  }

  const isBranch = !!validatedBranch

  // Agent: branch source → caller → the workspace's default agent (E9-7; not for mini or sub-sessions)
  const agentId = normalizeAgentId(validatedBranch
    ? branchSourceAgentId
    : options?.agentId ?? (options?.systemPromptPreset === 'mini' || options?.parentSessionId ? undefined : wsConfig?.defaults?.agentId))
  // A custom agent brings its model, permission mode and sources (unless the caller set them)
  const customAgent = validatedBranch ? null : resolveSessionCustomAgent(workspaceRootPath, resolvedWorkingDir, agentId)

  const managed = createManagedSession(storedSession, workspace, {
    permissionMode: defaultPermissionMode,
    workingDirectory: resolvedWorkingDir,
    model: resolvedModel,
    llmConnection: sessionConnectionSlug ?? (options?.model ? resolvedContext.connection?.slug : undefined),
    thinkingLevel: defaultThinkingLevel,
    // Coding mode: branch source → caller → workspace default. Stored only when on, so default sessions stay unchanged.
    // Not for a quick edit of the settings (mini): the Coding profile has no config_validate, which its prompt tells it to use.
    codingMode: (validatedBranch
      ? branchSourceCodingMode
      : options?.codingMode ?? (options?.systemPromptPreset === 'mini' ? undefined : wsConfig?.defaults?.codingMode)) || undefined,
    // Agent (e.g. the Spec agent or a custom agent). Stored only when not the default agent.
    agentId,
    // Mode (MSH-01): branch source → caller → Code
    modeSlug: normalizeSessionModeSlug(validatedBranch ? branchSourceModeSlug : options?.modeSlug),
    systemPromptPreset: options?.systemPromptPreset,
    enabledSourceSlugs: defaultEnabledSourceSlugs,
    branchFromMessageId: validatedBranch?.sourceMessageId,
    branchContextStrategy: validatedBranch?.branchContextStrategy,
    branchFromSdkSessionId: validatedBranch?.branchFromSdkSessionId,
    branchFromSessionPath: validatedBranch?.branchFromSessionPath,
    branchFromSdkCwd: validatedBranch?.branchFromSdkCwd,
    branchFromSdkTurnId: validatedBranch?.branchFromSdkTurnId,
    branchSeedApplied: validatedBranch ? validatedBranch.branchContextStrategy === 'sdk-fork' : undefined,
    messagesLoaded: !isBranch,  // Branched sessions: lazy-load messages from JSONL
  })
  if (options?.unattended) managed.unattended = true
  // A subtask works for the person whose request made it, who need not be the one who started its parent (CWK-1)
  const behind = maker ? worksForOf(maker) : triggeredBy ? nobodySince(isScheduled(triggeredBy.event) ? 'schedule' : 'event') : undefined
  setWorksFor(managed, internal?.worksFor ?? behind, from.length > 0 ? { ...(internal?.work ?? { kind: spendingOf(managed, id => this.sessions.get(id)).work }), from } : internal?.work)
  // A project's thread or coordinator keeps the mode its project chose (never a branch of one)
  if (options?.modeLocked && !validatedBranch) managed.modeLocked = true
  if (customAgent) {
    if (customAgent.permissions?.mode && !options?.permissionMode) managed.permissionMode = atMost(underRules(() => permittedPermissionMode(getManagedSettings(), customAgent.permissions!.mode!)))
    if (customAgent.model && !options?.model) managed.model = customAgent.model
    if (!options?.enabledSourceSlugs) managed.enabledSourceSlugs = withAgentSources(managed.enabledSourceSlugs, customAgent)
    sessionLog.info(`Session ${storedSession.id}: custom agent "${customAgent.id}" (${customAgent.scope})`)
  }
  // Project MCP files (MCP-03): watch the session's folder; its approved servers join a new session.
  this.watchSessionProjectMcp(managed, { enableApproved: !options?.enabledSourceSlugs && !validatedBranch })
  // Project tools (PRJ-08): a source switched off for the project is not turned on in its sessions
  if (resolvedProjectId && managed.enabledSourceSlugs?.length) {
    managed.enabledSourceSlugs = sourceSlugsOnForSession({ workspace: { rootPath: workspaceRootPath }, projectId: resolvedProjectId }, managed.enabledSourceSlugs)
  }

  // Eagerly load messages for branched sessions so the renderer gets the full
  // conversation immediately (needed for scroll-to-bottom on panel open)
  if (isBranch) {
    await this.ensureMessagesLoaded(managed)

    const requiresBranchPreflight = managed.branchContextStrategy === 'sdk-fork'
    if (requiresBranchPreflight) {
      // Enforce branch correctness at creation time.
      // A branch is only valid if backend context can be established now,
      // not deferred to the first user message.
      try {
        await this.getOrCreateAgent(managed)
        await managed.agent!.ensureBranchReady()
      } catch (error) {
        sessionLog.warn('Branch creation failed during backend preflight handshake', {
          workspaceId,
          sessionId: storedSession.id,
          branchFromSessionId: validatedBranch?.sourceSessionId,
          branchFromMessageId: validatedBranch?.sourceMessageId,
          branchContextStrategy: managed.branchContextStrategy,
          error: error instanceof Error ? error.message : String(error),
        })

        await rollbackFailedBranchCreation({
          managed,
          workspaceRootPath,
          sessionId: storedSession.id,
          deleteFromRuntimeSessions: (id) => {
            const m = this.sessions.get(id)
            if (m?.autoRetryTimer) {
              clearTimeout(m.autoRetryTimer)
              m.autoRetryTimer = undefined
            }
            if (m) m.autoRetryPending = undefined
            this.sessions.delete(id)
            this.remoteBpms.delete(id)
          },
          deleteStoredSession: async (root, id) => {
            await sessionPersistenceQueue.drop(id)
            return deleteStoredSession(root, id)
          },
        })

        throw new Error(
          `Could not create branch: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
  }

  // Initialize mode-manager state immediately to avoid UI/enforcement races
  // before the agent instance is lazily created.
  setPermissionMode(storedSession.id, managed.permissionMode ?? 'ask', { changedBy: 'restore' })
  if (managed.previousPermissionMode) {
    hydratePreviousPermissionMode(storedSession.id, managed.previousPermissionMode)
  }

  this.sessions.set(storedSession.id, managed)

  // Initialize session metadata in AutomationSystem for diffing
  const automationSystem = this.automationSystems.get(workspaceRootPath)
  if (automationSystem) {
    automationSystem.setInitialSessionMetadata(storedSession.id, {
      permissionMode: storedSession.permissionMode,
      labels: storedSession.labels,
      isFlagged: storedSession.isFlagged,
      sessionStatus: storedSession.sessionStatus,
      sessionName: managed.name,
    })
  }

  // Reserved "Task" label: task flows opt in so the tile (and its subtasks, which inherit the
  // parent's number) are filterable as tasks from the moment they exist. Applied before the
  // created-event so the renderer hydrates the label with the rest of the metadata. Fail-soft:
  // a label problem must never abort session creation.
  if (options?.applyTaskLabel) {
    try {
      await this.applyTaskLabel(storedSession.id, { parentSessionId: options?.parentSessionId })
    } catch (error) {
      sessionLog.warn('Failed to apply Task label to new session', {
        sessionId: storedSession.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // Announce by default so the renderer hydrates full metadata (name, parentSessionId, …)
  // instead of fabricating a titleless "New Chat" from the first streamed event. Emitted at
  // the very end so a thrown branch-preflight failure above never announces an orphan.
  this.persistSession(managed)
  await this.flushSession(managed.id)
  if (internal?.emitCreatedEvent !== false) {
    this.notifySessionCreated(workspaceId, storedSession.id)
  }

  agentTelemetry().sessionStarted(telemetryContext(managed), isBranch ? 'branch' : options?.parentSessionId ? 'subsession' : 'user')

  return managedToSession(managed, isBranch ? { messages: managed.messages } : undefined)
}

/**
 * Announce a session to the renderer so it hydrates full metadata (name, parentSessionId, …)
 * instead of fabricating a "New Chat" placeholder from the first streamed event.
 *
 * `createSession` calls this by default, so server-side creators get it for free. Use it
 * directly only for sessions built outside `createSession` (e.g. the SessionBundle import
 * path, which assembles a ManagedSession by hand) or to leave out the client that created it
 * (`exclude`, a client id: the `sessions:create` RPC). The renderer handler is idempotent.
 */
export function notifySessionCreated(this: SessionManager, workspaceId: string, sessionId: string, options: { exclude?: string } = {}): void {
  this.sendEvent({ type: 'session_created', sessionId }, workspaceId, options.exclude)
}
