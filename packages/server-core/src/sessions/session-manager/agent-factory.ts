/**
 * Agent creation for a session (getOrCreateAgent) and the callbacks wired onto it.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { runSlashCommandForAgent } from './slash-command-files'
import { runSecurityScanForAgent } from './security-scan-tool'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { createGoalHandler } from './editor-commands'
import { onlyGivenOnPages } from './data-pages'
import { idleAgentEnded, makeRoomForAgent } from './idle-agents'
import { goOnWithOwnTurn } from './own-turns'
import { BACKGROUND_SUBAGENT_REFUSAL, EXPLORE_MODE_SLUG, getModeBySlug, isPlanningModeSlug } from '@nexgile/shared/modes'
import { loadSessionModesFor } from '@nexgile/shared/modes/session-prompt'
import { resolveMemoryPolicyForSession, formatMemoryForAgent } from '@nexgile/shared/memory'
import { getWorkspaceAllowedDirs, judgeOfPlaces } from '@nexgile/server-core/handlers'
import { readAllowedAttachment } from '../../handlers/allowed-files'
import { join } from 'path'
import { writeFile, mkdir } from 'fs/promises'
import { randomUUID } from 'node:crypto'
import {
  type AgentEvent,
  getPermissionMode,
  setPermissionMode,
  clampPermissionMode,
  hydratePreviousPermissionMode,
  getPermissionModeDiagnostics,
  mergeSessionScopedToolCallbacks,
  getSessionScopedToolCallbacks,
  getThreadCommandEnv,
  getThreadReportCallbacks,
  AbortReason,
  type BrowserPaneFns,
} from '@nexgile/shared/agent'
import { resolveBackendContext, createBackendFromResolvedContext } from '@nexgile/shared/agent/backend'
import { joinedEnv } from '@nexgile/shared/agent/secret-output'
import type { PermissionRisk } from '@nexgile/core/types'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import {
  getSessionPath as getSessionStoragePath,
  sessionPersistenceQueue,
  type SessionStatus,
} from '@nexgile/shared/sessions'
import { loadWorkspaceSources, loadAllSources, getSourcesBySlugs, isSourceUsable, loadSourceConfig } from '@nexgile/shared/sources'
import { isSourceForProject } from '@nexgile/shared/mcp-config'
import { isProjectMcpApproved } from '@nexgile/shared/mcp-config/project-files'
import { skillMcpRefusal } from '@nexgile/shared/skills/skill-mcp'
import { isMcpServersEnabled, MCP_SERVERS_DISABLED_MESSAGE } from '@nexgile/shared/mcp-config/servers-enabled'
import { listTaskSlugs, parseTaskSpec, uniqueTaskSlug } from '@nexgile/shared/tasks'
import { createTaskFromSpec, resolveCreateTaskProjectId } from '../../tasks'
import { buildPagesToolCallbacks } from '../../pages/tool-callbacks'
import { buildArtifactToolCallbacks } from '../../artifacts/tool-callbacks'
import { artifactSessionFacts } from '../../artifacts/session-facts'
import { artifactPromptPlace } from '../../artifacts/provenance'
import { getArtifactsPolicy, getArtifactsPolicyState } from '@nexgile/shared/config/storage'
import { artifactTypeRefusal } from '@nexgile/shared/artifacts/policy'
import { getSessionReadScope, isThreadSession } from '@nexgile/shared/agent'
import { buildPrWatchToolCallbacks } from '../../pr-watch/tool-callbacks'
import { getPrAutoFixMonitor, getPrWatchRegistry } from '../../handlers/rpc/pr-watch'
import { buildDecisionToolCallbacks } from '../../decisions/tool-callbacks'
import { buildMcpSourceToolCallbacks } from '../../sources/mcp-source-tool-callbacks'
import { toolMetadataStore } from '@nexgile/shared/interceptor'
import { McpClientPool, McpPoolServer } from '@nexgile/shared/mcp'
import { type FileAttachment, generateMessageId, DEFAULT_BROWSER_SESSION } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import { checkPlanReviewToolUse, isPlanUnchangedSinceKept } from './plan-execution'
import { perf } from '@nexgile/shared/utils'
import { loadAllSkills } from '@nexgile/shared/skills'
import { getUtilityModel } from '@nexgile/shared/config'
import { isCodeGraphOffered } from '@nexgile/shared/code-graph'
import { isCodeHistoryOffered } from '@nexgile/shared/code-history'
import { largeFileHost, largeFileText } from '@nexgile/shared/large-files'
import { buildAutoModeHost } from './auto-mode-host'
import { buildSubagentModelPicker } from '../../decisions/subagent-models'
import { assessPermissionRisks } from '../../decisions/permission-risks'
import { loadLabelConfig } from '@nexgile/shared/labels/storage'
import { extractLabelId, resolveSessionLabels } from '@nexgile/shared/labels'
import { loadStatusConfig } from '@nexgile/shared/statuses/storage'
import { buildBackendRuntimeSignature, buildRestartRequiredSignature } from '../runtime-config'
import { forChat } from '@nexgile/shared/rule-sets/in-force'
import { validateArchiveTarget } from '../archive-guards'
import { spawnedSessionOptions, spawnRequestError } from '../spawn-options'
import { answerCodeGraph, getCodeGraphAccess } from '../../services/code-graph'
import { answerCodeHistory, getCodeHistoryAccess } from '../../services/code-history'
import { answerRepositoryWiki } from './repository-wiki'
import { answerComputers, sayInChat } from './computers'
import { answerDatabases } from './databases'
import { askCompanyMap } from './map-questions'
import { lookAt3dModel } from '../../services/model-pictures'
import { usePhone } from './phone-tool'
import { runGit } from '../../services/git'
import { settleSpecApprovalAnswer, settleSpecWorkflowChoice } from './spec-request'
import { delegateMessageTask, delegateNewParallelTasks, delegateNewTask, isBackgroundSubtask, lookAtThreadBranchesOf, threadBranchesOf, installWaitsForPerson, waitForBackgroundSubtasks } from './delegation'
import { startBatchWorkers } from './batch'
import { teamToolCallbacksFor } from './agent-teams'
import { branchStartTotals } from '../turn-usage'
import { releaseBrowserOwnershipOnForcedStop } from '@nexgile/server-core/domain'
import { resizeImageForAPI } from '@nexgile/server-core/services'
import { _platform, sessionLog, buildBackendHostRuntimeContext } from './runtime'
import { AGENT_FLAGS, DEFAULT_TOKEN_USAGE } from './constants'
import { editorServerRefusal } from './editor-servers'
import { buildServersFromSources, sessionProjectRoot, sourcesForSession } from './source-servers'
import { refuseWithoutSignIn, sourceTurnOf } from './own-sign-ins'
import { type AgentInstance, type ManagedSession, isAttendedSession, resolveSupportsBranching } from './managed-session'
import { showsPromptSuggestions } from './prompt-suggestions'
import { carryClaudeTurnAnchors } from './turn-anchors'
import { finishToolsOfPause } from './turn-helpers'
import type { SessionManager } from '../SessionManager'
import { sourcesOnForSession, isSourceOnForSession, skillCheckForSession, skillRefusalForSession } from './project-tools'
import { noteBrowserTextOnly } from './browser-text-only'
import { runSpecCheckpoint } from './spec-checkpoint'
import { checkAttemptCompletion, completeTopLevelTask } from './attempt-completion'
import { windowsVisibleTo } from './browser-window-scope'
import { sourceIsOn, toolsAvailable } from './source-activation'
import { worksForOf } from './turn-persons'
import { clockZoneOf } from './whose-clock'
import { moveNoteOf, moveNoteTold } from './moves'
import { forgetWhatWasTold, standingContextOf } from './standing-context'
import { agentCloudEnv } from './cloud-sign-in'
import { agentSecretsEnv } from './own-secrets'
import { agentGitEnv } from './person-git'
import { agentShellEnv, appsSecrets } from './shell-env'
import { editorCallbacks } from './editor'
import { readProjectFile } from '@nexgile/shared/agent/project-files'

/** What the tools of a workstream answer in a session outside one. Told only "not bound", an agent searched the disk for a way in. */
const NO_WORKSTREAM = 'This session is in no workstream (project). Tell the person: they can put it into one from the session\'s menu, under Workstreams, and ask again. Do not write to the workstream\'s own files instead.'

/**
 * Get or create agent for a session (lazy loading)
 * Creates the appropriate backend agent based on LLM connection.
 *
 * Provider resolution order:
 * 1. session.llmConnection (locked after first message)
 * 2. workspace.defaults.defaultLlmConnection
 * 3. global defaultLlmConnection
 * 4. fallback: no connection configured
 */
export async function getOrCreateAgent(this: SessionManager, managed: ManagedSession): Promise<AgentInstance> {
  await idleAgentEnded(managed)
  // Refresh runtime config in-place when the connection has drifted since
  // the agent was created. May null out `managed.agent` if the in-place
  // refresh fails, in which case the create branch below rebuilds it.
  await this.tryRefreshAgentRuntime(managed, 'send-path refresh')
  // Chats that nobody works in give their memory back before this one takes it
  await makeRoomForAgent.call(this, managed)

  const workspaceConfig = loadWorkspaceConfig(managed.workspace.rootPath)
  const backendContext = forChat(managed.id, () => resolveBackendContext({
    sessionConnectionSlug: managed.llmConnection,
    workspaceDefaultConnectionSlug: workspaceConfig?.defaults?.defaultLlmConnection,
    managedModel: managed.model,
  }))
  const connection = backendContext.connection
  const sigInput = {
    connection,
    provider: backendContext.provider,
    authType: backendContext.authType,
    resolvedModel: backendContext.resolvedModel,
  }
  const runtimeSignature = buildBackendRuntimeSignature(sigInput)
  const restartSignature = forChat(managed.id, () => buildRestartRequiredSignature(sigInput))

  if (!managed.agent) {
    const end = perf.start('agent.create', { sessionId: managed.id })

    // Lock the connection after first resolution
    // This ensures the session always uses the same provider
    if (connection && !managed.connectionLocked) {
      managed.llmConnection = connection.slug
      managed.connectionLocked = true
      sessionLog.info(`Locked session ${managed.id} to connection "${connection.slug}"`)
      this.persistSession(managed)

      // Keep renderer session capabilities in sync when auto-locking the connection.
      this.sendEvent({
        type: 'connection_changed',
        sessionId: managed.id,
        connectionSlug: connection.slug,
        supportsBranching: resolveSupportsBranching(managed),
      }, managed.workspace.id)
    }

    const provider = backendContext.provider
    if (connection) {
      sessionLog.info(`Using LLM connection "${connection.slug}" (${connection.providerType}) for session ${managed.id}`)
    } else {
      sessionLog.warn(`No LLM connection found for session ${managed.id}, using default anthropic provider`)
    }

    // Set session directory for tool metadata cross-process sharing.
    // The SDK subprocess reads NEXGILE_SESSION_DIR to write tool-metadata.json;
    // the main process reads it via toolMetadataStore.setSessionDir().
    const sessionDirForMetadata = getSessionStoragePath(managed.workspace.rootPath, managed.id)
    process.env.NEXGILE_SESSION_DIR = sessionDirForMetadata
    toolMetadataStore.setSessionDir(sessionDirForMetadata)

    // Set up agentReady promise so title generation can await agent creation
    managed.agentReady = new Promise<void>(r => { managed.agentReadyResolve = r })

    // ============================================================
    // Common setup: sources, MCP pool, session config
    // ============================================================

    const sessionPath = getSessionStoragePath(managed.workspace.rootPath, managed.id)
    const enabledSlugs = managed.enabledSourceSlugs || []
    // Project tools (PRJ-08): the agent is told only of sources the project has on
    const allSources = sourcesOnForSession(managed, loadAllSources(managed.workspace.rootPath))
    const enabledSources = sourcesForSession(managed, allSources.filter(s => enabledSlugs.includes(s.config.slug))).filter(isSourceUsable)

    // Build server configs for enabled sources
    const { mcpServers, apiServers } = await buildServersFromSources(enabledSources, sessionPath, managed.tokenRefreshManager, undefined, sourceTurnOf.call(this, managed))

    // Create centralized MCP client pool (all backends use it)
    managed.mcpPool = new McpClientPool({
      debug: (msg) => sessionLog.debug(msg),
      workspaceRootPath: managed.workspace.rootPath,
      sessionPath,
      // Local MCP servers run in the session sandbox when Settings > Sandbox says so (issue #11)
      sandbox: { sessionId: managed.id, workingDirectory: () => managed.workingDirectory },
    })
    // A message waits for its tool servers to start: the chat says which, instead of blaming the model
    managed.mcpPool.onWaiting = (slugs) => {
      const names = slugs.map(slug => loadSourceConfig(managed.workspace.rootPath, slug)?.name || slug)
      this.sendEvent({ type: 'status', sessionId: managed.id, message: names.join(', '), statusType: 'waiting_for_tools' }, managed.workspace.id)
    }
    // An MCP server's request for input (MCP-07): hooks, then a form in the chat
    managed.mcpPool.onElicitation = (request, signal) => this.answerMcpElicitation(managed, request, signal)
    // Withdrawn project MCP approval (MCP-03): the server stops at its next call.
    managed.mcpPool.callGuard = (slug) => {
      // A server a skill started (MCP-11): the skills policy or Enable MCP Servers may have turned it off since
      if (managed.mcpPool?.isSkillServer(slug)) return skillMcpRefusal()
      // One that the person's editor brought (CLI-3)
      if (managed.mcpPool?.isBroughtServer(slug)) return editorServerRefusal(managed, slug)
      // A server of the app itself (the specs of a Cowork workspace, CWK-1): no source
      if (managed.mcpPool?.isOwnServer(slug)) return isMcpServersEnabled() ? null : MCP_SERVERS_DISABLED_MESSAGE
      const sourceConfig = loadSourceConfig(managed.workspace.rootPath, slug)
      // Enable MCP Servers off (MCP-04): a call that reaches the pool anyway is refused
      if (sourceConfig?.type === 'mcp' && !isMcpServersEnabled()) return MCP_SERVERS_DISABLED_MESSAGE
      const projectMcp = sourceConfig?.projectMcp
      if (!projectMcp) return null
      // In a worktree the session runs what the worktree declares
      const folder = isSourceForProject(sourceConfig!, sessionProjectRoot(managed)) ? sessionProjectRoot(managed) : projectMcp.projectRoot
      if (isProjectMcpApproved(folder)) return null
      return `The MCP servers of ${folder} are not approved (${projectMcp.file} changed, or approval was withdrawn). Review them in Sources to use "${projectMcp.name}" again.`
    }

    // Backends that run as external subprocesses need an HTTP pool server
    let poolServerUrl: string | undefined
    if (backendContext.capabilities.needsHttpPoolServer) {
      managed.poolServer = new McpPoolServer(managed.mcpPool, { debug: (msg) => sessionLog.debug(msg) })
      managed.mcpPool.onToolsChanged = () => managed.poolServer?.notifyToolsChanged()
      poolServerUrl = await managed.poolServer.start()
      await managed.mcpPool.sync(mcpServers) // Ensure pool has tools before SDK connects
    }

    // Per-session env overrides
    const miniModel = connection ? getUtilityModel(connection, managed.model) : undefined
    // A project's variables and secrets (PRJ-07) reach every command its sessions run
    // (Bash, scripts, dev servers): the agent's subprocess inherits them. Reserved names
    // can't be set by a project, so the app's own entries below always win. Values are
    // never logged.
    let projectEnv: Record<string, string> = {}
    // ART-35: the project's own "Create artifacts automatically" (undefined inherits the app's)
    let projectArtifactsAutoCreate: boolean | undefined
    if (managed.projectId) {
      try {
        const { loadProjectById, loadProjectEnv } = await import('@nexgile/shared/projects')
        const project = loadProjectById(managed.workspace.rootPath, managed.projectId)
        if (typeof project?.config.artifactsAutoCreate === 'boolean') projectArtifactsAutoCreate = project.config.artifactsAutoCreate
        if (project?.config.environment) {
          const { getCredentialManager } = await import('@nexgile/shared/credentials')
          projectEnv = await loadProjectEnv(getCredentialManager(), managed.workspace.id, project.config)
          sessionLog.info(`Project environment for ${managed.id}: ${Object.keys(projectEnv).length} variable(s)`)
        }
      } catch (error) {
        sessionLog.warn(`Could not load the project environment for ${managed.id}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    managed.projectEnv = projectEnv
    // THR-05: a thread's commands run with its git hooks folder, so every commit it makes ends
    // with its `Nexgile-Thread:` trailer (the repository's own hooks still run first).
    const threadEnv = getThreadCommandEnv(managed.id) ?? {}
    const envOverrides: Record<string, string> = {
      ...joinedEnv(appsSecrets(), agentShellEnv(managed), projectEnv, threadEnv),
      NEXGILE_WORKSPACE_PATH: managed.workspace.rootPath,
      // Pass mini model to SDK subprocess so built-in tools like WebFetch
      // use the correct model for summarization (instead of hardcoded Haiku)
      ...(miniModel ? { ANTHROPIC_DEFAULT_HAIKU_MODEL: miniModel } : {}),
    }
    Object.assign(envOverrides, agentGitEnv.call(this, managed, envOverrides), agentCloudEnv.call(this, managed), agentSecretsEnv.call(this, managed))
    managed.envOverrides = envOverrides

    // ============================================================
    // Common session + callback config (identical for all backends)
    // ============================================================

    const sessionConfig = {
      id: managed.id,
      workspaceRootPath: managed.workspace.rootPath,
      sdkSessionId: managed.sdkSessionId,
      branchFromSdkSessionId: managed.branchContextStrategy === 'sdk-fork' ? managed.branchFromSdkSessionId : undefined,
      branchFromSessionPath: managed.branchContextStrategy === 'sdk-fork' ? managed.branchFromSessionPath : undefined,
      branchFromSdkCwd: managed.branchContextStrategy === 'sdk-fork' ? managed.branchFromSdkCwd : undefined,
      branchFromSdkTurnId: managed.branchContextStrategy === 'sdk-fork' ? managed.branchFromSdkTurnId : undefined,
      branchFromMessageId: managed.branchFromMessageId,
      createdAt: managed.lastMessageAt,
      lastUsedAt: managed.lastMessageAt,
      workingDirectory: managed.workingDirectory,
      additionalDirectories: managed.additionalDirectories,
      sdkCwd: managed.sdkCwd,
      model: managed.model,
      llmConnection: managed.llmConnection,
      permissionMode: managed.permissionMode,
      previousPermissionMode: managed.previousPermissionMode,
      projectId: managed.projectId,
      memoryEnabled: managed.memoryEnabled,
      memoryReadOnly: managed.memoryReadOnly,
      // A sub-task knows its parent: its mode's skills: are preloaded, hooks see it as a sub-task
      parentSessionId: managed.parentSessionId,
    }

    const onSdkSessionIdUpdate = (sdkSessionId: string) => {
      managed.sdkSessionId = sdkSessionId
      // Retire branch-only fork metadata now that child session is established
      if (managed.branchFromSdkSessionId) {
        sessionLog.info(`Branch fork established for ${managed.id}: child=${sdkSessionId}, retiring parent fork metadata (parent=${managed.branchFromSdkSessionId})`)
        const startTotals = branchStartTotals(this.branchParent(managed), managed.branchFromSdkSessionId)
        if (startTotals) managed.tokenUsage = { ...(managed.tokenUsage ?? DEFAULT_TOKEN_USAGE), lastRunningTotals: startTotals }
        if (provider === 'anthropic') {
          const own = getSessionStoragePath(managed.workspace.rootPath, managed.id)
          try {
            carryClaudeTurnAnchors(managed.branchFromSessionPath ?? own, own, managed.branchFromSdkSessionId, sdkSessionId, new Set(managed.messages.map(({ id }) => id)))
          } catch (error) {
            sessionLog.warn(`The places of the replies of ${managed.id} could not be kept:`, error)
          }
        }
        managed.branchFromSdkSessionId = undefined
        managed.branchFromSdkCwd = undefined
        managed.branchFromSdkTurnId = undefined
      } else {
        sessionLog.info(`SDK session ID captured for ${managed.id}: ${sdkSessionId}`)
      }
      this.persistSession(managed)
      sessionPersistenceQueue.flush(managed.id)
    }

    const onSdkSessionIdCleared = () => {
      managed.sdkSessionId = undefined
      forgetWhatWasTold(managed)
      sessionLog.info(`SDK session ID cleared for ${managed.id} (resume recovery)`)
      this.persistSession(managed)
      sessionPersistenceQueue.flush(managed.id)
    }

    const onBranchForkInvalidated = () => {
      managed.sdkSessionId = undefined
      managed.branchFromSdkSessionId = undefined
      managed.branchFromSdkCwd = undefined
      managed.branchFromSdkTurnId = undefined
      sessionLog.info(`Branch fork invalidated for ${managed.id}: cleared all fork metadata`)
      this.persistSession(managed)
      sessionPersistenceQueue.flush(managed.id)
    }

    const getRecoveryMessages = () => {
      const said = managed.messages
        .filter(m => m.role === 'user' || m.role === 'assistant')
        .filter(m => !m.isIntermediate && !m.isQueued)
      // The one that is being sent reaches the model as the message itself
      if (said.at(-1)?.role === 'user') said.pop()
      return said.map(m => ({
        type: m.role as 'user' | 'assistant',
        content: m.content,
      }))
    }

    const getBranchFallbackMessages = () => {
      if (!managed.branchFromMessageId) return []
      return managed.messages
        .filter(m => m.role === 'user' || m.role === 'assistant')
        .filter(m => !m.isIntermediate)
        .map(m => ({
          type: m.role as 'user' | 'assistant',
          content: m.content,
        }))
    }

    const getBranchSeedMessages = () => {
      if (managed.branchContextStrategy !== 'seeded-fresh-session') return []
      if (managed.branchSeedApplied) return []

      // Only the transcript up to the branch point: the prompt being sent now (already in
      // managed.messages) reaches the model as the message itself, not again inside the seed.
      const cutoff = managed.branchFromMessageId
        ? managed.messages.findIndex(m => m.id === managed.branchFromMessageId)
        : -1
      const seedMessages = (cutoff >= 0 ? managed.messages.slice(0, cutoff + 1) : managed.messages)
        .filter(m => m.role === 'user' || m.role === 'assistant')
        .filter(m => !m.isIntermediate)

      return seedMessages.map(m => ({
        type: m.role as 'user' | 'assistant',
        content: m.content,
      }))
    }

    const markBranchSeedApplied = () => {
      if (managed.branchContextStrategy !== 'seeded-fresh-session') return
      if (managed.branchSeedApplied) return
      managed.branchSeedApplied = true
      sessionLog.info('Branch seed context applied', {
        sessionId: managed.id,
        strategy: managed.branchContextStrategy,
      })
    }

    const getTransferredSessionSummary = () => {
      const summary = managed.transferredSessionSummaryApplied ? null : (managed.transferredSessionSummary ?? null)
      sessionLog.info(`[transfer-context] getTransferredSessionSummary for ${managed.id}: applied=${managed.transferredSessionSummaryApplied}, has_summary=${!!managed.transferredSessionSummary}, returning=${summary ? `${summary.length} chars` : 'null'}`)
      return summary
    }

    const markTransferredSessionSummaryApplied = () => {
      if (managed.transferredSessionSummaryApplied || !managed.transferredSessionSummary) return
      managed.transferredSessionSummaryApplied = true
      this.persistSession(managed)
      sessionLog.info('Transferred session summary applied', {
        sessionId: managed.id,
      })
    }

    // ============================================================
    // Construct backend via factory
    // ============================================================

    managed.agent = createBackendFromResolvedContext({
      context: backendContext,
      hostRuntime: buildBackendHostRuntimeContext(),
      coreConfig: {
      workspace: managed.workspace,
      miniModel,
      thinkingLevel: managed.thinkingLevel,
      session: sessionConfig,
      onSdkSessionIdUpdate,
      onSdkSessionIdCleared,
      onBranchForkInvalidated,
      getRecoveryMessages,
      getBranchFallbackMessages,
      getBranchSeedMessages,
      markBranchSeedApplied,
      getTransferredSessionSummary,
      markTransferredSessionSummaryApplied,
      getClockZone: () => clockZoneOf.call(this, managed),
      getMoveNote: () => moveNoteOf(managed, provider === 'pi'),
      showsPromptSuggestions: () => showsPromptSuggestions(managed),
      getStandingContext: maxChars => standingContextOf(managed, maxChars),
      markMoveNoteTold: () => moveNoteTold.call(this, managed),
      mcpPool: managed.mcpPool,
      poolServerUrl,
      envOverrides,
      // Claude-specific
      isHeadless: !AGENT_FLAGS.defaultModesEnabled,
      skipConfigWatcher: true, // Server owns workspace-level ConfigWatcher — don't duplicate in agents
      automationSystem: this.automationSystems.get(managed.workspace.rootPath),
      systemPromptPreset: managed.systemPromptPreset,
      agentProfile: managed.codingMode ? 'coding' : undefined,
      agentId: managed.agentId,
      modeSlug: managed.modeSlug,
      // ## Artifacts (ART-14): the app's policy and where the session runs (chat, project chat,
      // thread, scheduled or automation run), read when the system prompt is first built.
      artifactsPrompt: () => {
        const state = getArtifactsPolicyState()
        const typesNarrowed = state.managed.includes('allowedTypes') || state.typesOff.length > 0
        return {
          // ART-35: a project's override of Create artifacts automatically (never over the organisation's)
          policy: getArtifactsPolicy(projectArtifactsAutoCreate),
          ...(projectArtifactsAutoCreate !== undefined ? { projectAutoCreate: projectArtifactsAutoCreate } : {}),
          place: artifactPromptPlace(artifactSessionFacts(managed)),
          // ART-37: the organisation's types, when it limits them; ART-35: the person's Types allowed
          ...(typesNarrowed
            ? { allowedTypes: state.allowedTypes, allowedTypesBy: state.managed.includes('allowedTypes') ? 'organisation' as const : 'settings' as const }
            : {}),
        }
      },
      // Project tools (PRJ-08): skills switched off for the session's project, read live
      isSkillAllowed: skillCheckForSession(managed),
      // Mode availability (SKL-09): a skill limited to other modes says so when refused
      skillRefusal: skillRefusalForSession(managed),
      debugMode: _platform?.isDebugMode ? { enabled: true, logFilePath: _platform.getLogFilePath?.() } : undefined,
      enable1MContext: await (async () => { const { getEnable1MContext } = await import('@nexgile/shared/config/storage'); return getEnable1MContext(); })(),
      autoCompactWindow: await (async () => { const { getAutoCompactWindow } = await import('@nexgile/shared/config/storage'); return getAutoCompactWindow(); })(),
      // Image resize callback — prevents oversized images from entering conversation history
      onImageResize: async (filePath: string, maxSizeBytes: number): Promise<string | null> => {
        try {
          const buffer = await readProjectFile(filePath)
          const result = await resizeImageForAPI(buffer, { maxSizeBytes })
          if (!result) return null

          // Write to session tmp directory (cleaned up with session)
          const sessionTmpDir = join(sessionPath, 'tmp')
          await mkdir(sessionTmpDir, { recursive: true })
          const ext = result.format === 'jpeg' ? 'jpg' : 'png'
          const outPath = join(sessionTmpDir, `resized-${randomUUID()}.${ext}`)
          await writeFile(outPath, result.buffer)

          sessionLog.info(`Image resized for Read: ${(buffer.length / 1024 / 1024).toFixed(1)}MB → ${(result.buffer.length / 1024 / 1024).toFixed(1)}MB (→ ${result.width}×${result.height})`)
          return outPath
        } catch (err) {
          sessionLog.error('Image resize failed:', err)
          return null
        }
      },
      // Source configs for postInit() — backends set up their own bridge/config
      initialSources: {
        enabledSources,
        mcpServers,
        apiServers,
        enabledSlugs,
      },
      },
    }) as AgentInstance

    sessionLog.info(`Created ${provider} agent for session ${managed.id} (model: ${backendContext.resolvedModel})${managed.sdkSessionId ? ' (resuming)' : ''}`)

    // ============================================================
    // Post-construction: debug callback, auth callback, postInit()
    // ============================================================

    managed.agent.onDebug = (msg: string) => {
      const marker = '__PERMISSION_BLOCK__'
      if (msg.includes(marker)) {
        const idx = msg.indexOf(marker)
        const payloadRaw = msg.slice(idx + marker.length)
        try {
          const payload = JSON.parse(payloadRaw) as {
            sessionId: string
            toolName: string
            effectiveMode: string
            modeVersion: number
            changedBy: string
            changedAt: string
            reason: string
          }
          sessionLog.info('Tool blocked by permission mode', payload)
          return
        } catch {
          // fall through to plain logging when payload parsing fails
        }
      }

      sessionLog.info(msg)
    }

    // Unified auth callback — replaces per-backend onChatGptAuthRequired/onGithubAuthRequired
    managed.agent.onBackendAuthRequired = (reason: string) => {
      sessionLog.warn(`Backend auth required for session ${managed.id}: ${reason}`)
      this.sendEvent({
        type: 'info',
        sessionId: managed.id,
        message: `Authentication required: ${reason}`,
        level: 'error',
      }, managed.workspace.id)
    }

    // Run post-init (auth injection) — each backend handles its own
    const postInitResult = await managed.agent.postInit()
    if (postInitResult.authWarning) {
      sessionLog.warn(`Auth warning for session ${managed.id}: ${postInitResult.authWarning}`)
      this.sendEvent({
        type: 'info',
        sessionId: managed.id,
        message: postInitResult.authWarning,
        level: postInitResult.authWarningLevel || 'error',
      }, managed.workspace.id)
    }

    // Wire up large response handling in the MCP pool (all backends)
    if (managed.mcpPool && managed.agent) {
      managed.mcpPool.setSummarizeCallback(managed.agent.getSummarizeCallback())
    }

    // Computer use (desktop apps by screen): the tool is offered only while the setting is on,
    // but the callbacks are registered whenever the desktop host exists so turning it on mid-session works.
    this.registerComputerUseFns(managed)
    // Dev servers in named terminals (issue #30)
    this.registerDevServerFns(managed)

    // Wire up browser pane tools — merge BrowserPaneFns into session callbacks
    // so browser_* tools can delegate to BrowserPaneManager.
    //
    // Always register when EITHER a local BPM is set OR an RPC server is
    // available (which lets `getBrowserPaneManagerForSession` lazily build a
    // RemoteBrowserPaneManager). Calls fail per-method with
    // BROWSER_NO_CAPABLE_CLIENT if no desktop client is connected, instead
    // of "tool unavailable".
    sessionLog.info('[browser-pane] BPF gate check', {
      sessionId: managed.id,
      hasLocalBpm: !!this.browserPaneManager,
      hasRpcServer: !!this.rpcServer,
    })
    if (this.browserPaneManager || this.rpcServer) {
      const sid = managed.id
      // A branch builds its agent before it joins `sessions`, so name its workspace
      const bpm = this.getBrowserPaneManagerForSession(sid, managed.workspace.id)
      if (!bpm) {
        throw new Error('Browser pane manager unavailable despite passing the gate — this is a bug.')
      }
      sessionLog.info('[browser-pane] BPF block resolved BPM', {
        sessionId: sid,
        bpmKind: this.browserPaneManager === bpm ? 'local' : 'remote',
      })

      const workspaceId = managed.workspace.id
      // One set of functions per browser session the agent names (BRW-02; "main" by default), each
      // driving that session's own browser.
      const builtInFnsBySession = new Map<string, BrowserPaneFns>()
      const builtInBrowserFnsFor = (browserSession: string): BrowserPaneFns => {
        const cached = builtInFnsBySession.get(browserSession)
        if (cached) return cached
        const fns = createBuiltInBrowserFns(browserSession)
        builtInFnsBySession.set(browserSession, fns)
        return fns
      }
      const createBuiltInBrowserFns = (browserSession: string): BrowserPaneFns => {
      const inThisSession = (w: { browserSession?: string }) => (w.browserSession ?? DEFAULT_BROWSER_SESSION) === browserSession
      // The browsers this chat may list and reach: all of them on the desktop, its own in the cloud (RUN-06)
      const listWindows = async () => windowsVisibleTo(await bpm.listInstancesAsync(), sid, bpm.chatScoped)
      const resolveSessionBrowserInstance = async (toolName: string, options?: { show?: boolean }): Promise<string> => {
        const instanceId = await bpm.createForSessionAsync(sid, {
          show: options?.show ?? false,
          workspaceId,
          browserSession,
        })
        const info = await bpm.getInstanceAsync(instanceId)
        sessionLog.info(`[browser-pane] tool target resolved: ${toolName} session=${sid} browserSession=${browserSession} instance=${instanceId} ownerType=${info?.ownerType ?? 'unknown'} ownerSessionId=${info?.ownerSessionId ?? 'none'} visible=${info?.isVisible ?? false}`)
        return instanceId
      }

      const resolveLifecycleWindowTarget = async (command: 'release' | 'close' | 'hide', requestedInstanceId?: string) => {
        const windows = await listWindows()

        if (windows.length === 0) {
          return { windows, reason: 'No browser windows are available. Use "open" first.' }
        }

        const validateTarget = (target: (typeof windows)[number] | undefined) => {
          if (!target) {
            return { ok: false as const, reason: `Browser window "${requestedInstanceId}" not found. Use "windows" to list available windows.` }
          }

          if (target.boundSessionId && target.boundSessionId !== sid) {
            return { ok: false as const, reason: `Browser window "${target.id}" is locked to session ${target.boundSessionId}.` }
          }

          if (!target.boundSessionId && target.ownerSessionId && target.ownerSessionId !== sid) {
            return { ok: false as const, reason: `Browser window "${target.id}" is currently owned by session ${target.ownerSessionId}.` }
          }

          return { ok: true as const, target }
        }

        if (requestedInstanceId) {
          const validated = validateTarget(windows.find((w) => w.id === requestedInstanceId))
          if (!validated.ok) {
            return { windows, reason: validated.reason }
          }
          return { windows, target: validated.target }
        }

        const fallbackTarget = windows.find((w) => w.boundSessionId === sid && inThisSession(w))
          ?? windows.find((w) => w.ownerSessionId === sid && inThisSession(w))

        if (!fallbackTarget) {
          return { windows, reason: `No ${command} target is currently associated with this session. Use "windows", then "${command} <id>".` }
        }

        const validated = validateTarget(fallbackTarget)
        if (!validated.ok) {
          return { windows, reason: validated.reason }
        }

        return { windows, target: validated.target }
      }

      return {
          openPanel: async (options) => {
            const instanceId = options?.background
              ? await bpm.createForSessionAsync(sid, { show: false, workspaceId, browserSession })
              : await bpm.focusBoundForSessionAsync(sid, { workspaceId, browserSession })
            const info = await bpm.getInstanceAsync(instanceId)
            sessionLog.info(`[browser-pane] route decision: browser_open session=${sid} instance=${instanceId} background=${options?.background ?? false} ownerType=${info?.ownerType ?? 'unknown'} ownerSessionId=${info?.ownerSessionId ?? 'none'} visible=${info?.isVisible ?? false}`)
            return { instanceId }
          },
          navigate: async (url) => {
            const instanceId = await resolveSessionBrowserInstance('browser_navigate')
            return bpm.navigate(instanceId, url)
          },
          snapshot: async () => {
            const instanceId = await resolveSessionBrowserInstance('browser_snapshot')
            return bpm.getAccessibilitySnapshot(instanceId)
          },
          click: async (ref, options) => {
            const instanceId = await resolveSessionBrowserInstance('browser_click')
            return bpm.clickElement(instanceId, ref, options)
          },
          clickAt: async (x, y) => {
            const instanceId = await resolveSessionBrowserInstance('browser_click_at')
            return bpm.clickAtCoordinates(instanceId, x, y)
          },
          drag: async (x1, y1, x2, y2) => {
            const instanceId = await resolveSessionBrowserInstance('browser_drag')
            return bpm.drag(instanceId, x1, y1, x2, y2)
          },
          fill: async (ref, value) => {
            const instanceId = await resolveSessionBrowserInstance('browser_fill')
            return bpm.fillElement(instanceId, ref, value)
          },
          type: async (text) => {
            const instanceId = await resolveSessionBrowserInstance('browser_type')
            return bpm.typeText(instanceId, text)
          },
          select: async (ref, value) => {
            const instanceId = await resolveSessionBrowserInstance('browser_select')
            return bpm.selectOption(instanceId, ref, value)
          },
          setClipboard: async (text) => {
            const instanceId = await resolveSessionBrowserInstance('browser_set_clipboard')
            return bpm.setClipboard(instanceId, text)
          },
          getClipboard: async () => {
            const instanceId = await resolveSessionBrowserInstance('browser_get_clipboard')
            return bpm.getClipboard(instanceId)
          },
          screenshot: async (options) => {
            const instanceId = await resolveSessionBrowserInstance('browser_screenshot')
            return bpm.screenshot(instanceId, options)
          },
          screenshotRegion: async (options) => {
            const instanceId = await resolveSessionBrowserInstance('browser_screenshot_region')
            return bpm.screenshotRegion(instanceId, options)
          },
          getConsoleLogs: async (options) => {
            const instanceId = await resolveSessionBrowserInstance('browser_console')
            return bpm.getConsoleLogs(instanceId, options)
          },
          windowResize: async (options) => {
            const instanceId = await resolveSessionBrowserInstance('browser_window_resize')
            return bpm.windowResize(instanceId, options.width, options.height)
          },
          getNetworkLogs: async (options) => {
            const instanceId = await resolveSessionBrowserInstance('browser_network')
            return bpm.getNetworkLogs(instanceId, options)
          },
          waitFor: async (options) => {
            const instanceId = await resolveSessionBrowserInstance('browser_wait')
            return bpm.waitFor(instanceId, options)
          },
          sendKey: async (options) => {
            const instanceId = await resolveSessionBrowserInstance('browser_key')
            return bpm.sendKey(instanceId, options)
          },
          getDownloads: async (options) => {
            const instanceId = await resolveSessionBrowserInstance('browser_downloads')
            return bpm.getDownloads(instanceId, options)
          },
          upload: async (ref, filePaths) => {
            const instanceId = await resolveSessionBrowserInstance('browser_upload')
            return bpm.uploadFile(instanceId, ref, filePaths).then(() => {})
          },
          scroll: async (direction, amount) => {
            const instanceId = await resolveSessionBrowserInstance('browser_scroll')
            return bpm.scroll(instanceId, direction, amount)
          },
          goBack: async () => {
            const instanceId = await resolveSessionBrowserInstance('browser_back')
            return bpm.goBack(instanceId)
          },
          goForward: async () => {
            const instanceId = await resolveSessionBrowserInstance('browser_forward')
            return bpm.goForward(instanceId)
          },
          evaluate: async (expression) => {
            const instanceId = await resolveSessionBrowserInstance('browser_evaluate')
            return bpm.evaluate(instanceId, expression)
          },
          focusWindow: async (targetInstanceId) => {
            const windows = await listWindows()
            if (windows.length === 0) {
              throw new Error('No browser windows available to focus. Use "open" first.')
            }

            const target = targetInstanceId
              ? windows.find(w => w.id === targetInstanceId)
              : windows.find(w => (w.boundSessionId === sid || w.ownerSessionId === sid) && inThisSession(w))

            if (!target) {
              if (targetInstanceId) {
                throw new Error(`Browser window "${targetInstanceId}" not found. Use "windows" to list available windows.`)
              }
              throw new Error('No browser window is currently bound to this session. Use "open --foreground" to create or reuse one.')
            }

            const availableToSession = !target.boundSessionId || target.boundSessionId === sid
            if (!availableToSession) {
              throw new Error(`Browser window "${target.id}" is locked to session ${target.boundSessionId}.`)
            }

            if (!target.boundSessionId) {
              bpm.bindSession(target.id, sid, { workspaceId })
            }

            bpm.focus(target.id)
            const focused = await bpm.getInstanceAsync(target.id)
            return {
              instanceId: target.id,
              title: focused?.title ?? target.title,
              url: focused?.currentUrl ?? target.url,
            }
          },
          releaseControl: async (requestedInstanceId) => {
            if (requestedInstanceId === 'all') {
              const before = await listWindows()
              const beforeActive = before.filter((w) => !!w.agentControlActive).length
              bpm.clearAgentControl(sid)
              const after = await listWindows()
              const afterActive = after.filter((w) => !!w.agentControlActive).length
              const released = afterActive < beforeActive

              sessionLog.info(`[browser-pane] lifecycle release-all session=${sid} overlays=${beforeActive}->${afterActive}`)

              return {
                action: released ? 'released' : 'noop',
                requestedInstanceId,
                affectedIds: released ? before.filter((w) => !!w.agentControlActive).map((w) => w.id) : [],
                reason: released ? undefined : 'No active overlay was found for this session.',
              }
            }

            const resolution = await resolveLifecycleWindowTarget('release', requestedInstanceId)
            if (!resolution.target) {
              sessionLog.info(`[browser-pane] lifecycle release session=${sid} requested=${requestedInstanceId ?? 'auto'} result=noop reason=${resolution.reason}`)
              return {
                action: 'noop',
                requestedInstanceId,
                affectedIds: [],
                reason: resolution.reason,
              }
            }

            const result = bpm.clearAgentControlForInstance(resolution.target.id, sid)
            const action = result.released ? 'released' : 'noop'
            sessionLog.info(`[browser-pane] lifecycle release session=${sid} requested=${requestedInstanceId ?? 'auto'} resolved=${resolution.target.id} result=${action} reason=${result.reason ?? 'none'}`)

            return {
              action,
              requestedInstanceId,
              resolvedInstanceId: resolution.target.id,
              affectedIds: result.released ? [resolution.target.id] : [],
              reason: result.reason,
            }
          },
          closeWindow: async (requestedInstanceId) => {
            const resolution = await resolveLifecycleWindowTarget('close', requestedInstanceId)
            if (!resolution.target) {
              sessionLog.info(`[browser-pane] lifecycle close session=${sid} requested=${requestedInstanceId ?? 'auto'} result=noop reason=${resolution.reason}`)
              return {
                action: 'noop',
                requestedInstanceId,
                affectedIds: [],
                reason: resolution.reason,
              }
            }

            bpm.destroyInstance(resolution.target.id)
            sessionLog.info(`[browser-pane] lifecycle close session=${sid} requested=${requestedInstanceId ?? 'auto'} resolved=${resolution.target.id} result=closed`)

            return {
              action: 'closed',
              requestedInstanceId,
              resolvedInstanceId: resolution.target.id,
              affectedIds: [resolution.target.id],
            }
          },
          hideWindow: async (requestedInstanceId) => {
            const resolution = await resolveLifecycleWindowTarget('hide', requestedInstanceId)
            if (!resolution.target) {
              sessionLog.info(`[browser-pane] lifecycle hide session=${sid} requested=${requestedInstanceId ?? 'auto'} result=noop reason=${resolution.reason}`)
              return {
                action: 'noop',
                requestedInstanceId,
                affectedIds: [],
                reason: resolution.reason,
              }
            }

            bpm.hide(resolution.target.id)
            sessionLog.info(`[browser-pane] lifecycle hide session=${sid} requested=${requestedInstanceId ?? 'auto'} resolved=${resolution.target.id} result=hidden`)

            return {
              action: 'hidden',
              requestedInstanceId,
              resolvedInstanceId: resolution.target.id,
              affectedIds: [resolution.target.id],
            }
          },
          listWindows: async () => {
            return listWindows()
          },
          detectChallenge: async () => {
            const instanceId = await resolveSessionBrowserInstance('browser_detect_challenge')
            return bpm.detectSecurityChallenge(instanceId)
          },
          forSession: (name) => builtInBrowserFnsFor(name),
          takeSessionEnd: (options) => bpm.takeBrowserSessionEndAsync(sid, browserSession, options),
          takeover: (action) => bpm.browserTakeoverAsync(sid, browserSession, action),
          takePageHealth: () => bpm.takePageHealthAsync(sid, browserSession),
          recordStep: (action) => bpm.browserStepAsync(sid, browserSession, action),
          pageCards: (action) => bpm.pageCardsAsync(sid, browserSession, action),
          recording: (action) => bpm.browserRecordingAsync(sid, browserSession, action),
          emulation: (action) => bpm.browserEmulationAsync(sid, browserSession, action),
          redactSecrets: (text) => bpm.redactBrowserSecretsAsync(sid, text),
          pageTool: (request) => bpm.browserPageToolAsync(sid, browserSession, request),
          ...(bpm.checkPageEdits && {
            pageEdits: {
              onPage: async () => {
                const own = (await listWindows()).find(one => (one.boundSessionId ?? one.ownerSessionId) === sid && (one.browserSession || DEFAULT_BROWSER_SESSION) === browserSession)
                return own ? bpm.pageEditsOnPage?.(own.id) ?? 0 : 0
              },
              check: async () => bpm.checkPageEdits!(await resolveSessionBrowserInstance('browser_check_edits')),
            },
          }),
        }
      }
      sessionLog.info('[browser-pane] BPF registering browserPaneFns', { sessionId: sid })
      const builtInBrowserFns = builtInBrowserFnsFor(DEFAULT_BROWSER_SESSION)
      // Each command asks the host which browser to use, so a switch in Settings (built-in browser
      // or the user's Chrome through the extension, issue #75) applies to running sessions too.
      const routedBrowserFns = new Proxy(builtInBrowserFns, {
        get: (target, prop) => Reflect.get(this.browserPaneFnsOverride?.(sid) ?? target, prop),
      })
      mergeSessionScopedToolCallbacks(sid, { browserPaneFns: routedBrowserFns })
    }

    // Signal that the agent instance is ready (unblocks title generation)
    managed.agentReadyResolve?.()

    // Set up permission handler to forward requests to renderer
    // Guarded mode's host hooks: the optional AI model check (toggle `guardedMode`, attended
    // sessions only) and whether anyone can answer a prompt. The built-in rules screen every
    // Guarded-mode session; in unattended ones (automations, task runs, hidden/mini sessions) a
    // flagged call is blocked instead of prompting.
    // Auto mode (Claude Code's auto, Cowork's Automatically approve): its reviewer for this chat,
    // and whether anyone can answer a prompt (automations and task runs refuse instead)
    managed.agent.guardedModeCheck = {
      reviewer: buildAutoModeHost(managed),
      isAttended: () => isAttendedSession(managed),
      // A project thread's install of a runtime or system package asks the person, never the
      // reviewer; so does a sub-task's the thread waits for, whose asks show on the thread (THR-22).
      // Not in a workspace's own container: nothing of a person's computer changes there, and the reviewer decides it as in a chat of the same workspace
      asksBeforeInstalls: () => installWaitsForPerson(managed.id),
      // HND-07: so does a push or a git history change, except the thread's landing push of its own branch
      threadBranches: () => threadBranchesOf(managed.id),
      lookAtThreadBranches: () => lookAtThreadBranchesOf(managed.id),
    }
    // Subagent model choice (decision model, toggle `subagentModels`): the Claude agent asks it
    // for Agent calls that name no model; no answer leaves the Settings default in charge.
    managed.agent.subagentModelPicker = buildSubagentModelPicker({
      sessionId: managed.id,
      log: (line) => sessionLog.info(line),
    })

    managed.agent.onPermissionRequest = (request: {
      requestId: string;
      toolName: string;
      command?: string;
      description: string;
      arguments?: import('@nexgile/core/types').PermissionArgument[];
      change?: import('@nexgile/core/types').PermissionFileChange;
      type?: 'bash' | 'file_write' | 'mcp_mutation' | 'api_mutation' | 'admin_approval' | 'supervised_review' | 'skill_commands';
      appName?: string;
      reason?: string;
      impact?: string;
      requiresSystemPrompt?: boolean;
      rememberForMinutes?: number;
      commandHash?: string;
      approvalTtlSeconds?: number;
      canRemember?: boolean;
      alwaysAsk?: 'deletion' | 'protected_path' | 'own_rights' | 'rules';
      denyRule?: import('@nexgile/shared/agent/modes').PermissionRule;
      allowRule?: import('@nexgile/shared/agent/modes').PermissionRule;
      offerAcceptEdits?: boolean;
      offerAutoMode?: boolean;
      autoModeRisk?: 'irreversible' | 'outside_workspace' | 'external' | 'unchecked';
      reviewToolCallIds?: string[];
      reviewFiles?: string[];
      skillCommands?: string[];
      skillCommandsOf?: 'skill' | 'command';
      skillName?: string;
    }) => {
      sessionLog.info(`Permission request for session ${managed.id}:`, request.command)
      // Nobody can approve anything for a background sub-task: refused at once (Coding Agent G3)
      if (isBackgroundSubtask(managed.id)) {
        sessionLog.info(`Delegation: background sub-task ${managed.id} asked to run ${request.toolName}; declined`)
        managed.agent?.declinePermission?.(request.requestId, BACKGROUND_SUBAGENT_REFUSAL)
        return
      }
      // hooks.json PermissionRequest / Notification hooks (MSH-12) run beside the card
      // A folder's skill commands card (SKL-07) is the person's alone: no hook answers it
      if (request.type !== 'supervised_review' && request.type !== 'skill_commands') {
        managed.agent?.notePermissionRequest?.({ requestId: request.requestId, toolName: request.toolName, ...(request.command ? { command: request.command } : {}), ...(request.type ? { type: request.type } : {}) })
      }
      let brokerMetadata: {
        commandHash?: string
        approvalTtlSeconds?: number
      } = {}

      if (request.type === 'admin_approval' && request.command) {
        const brokerRequest = this.privilegedExecutionBroker.createRequest({
          requestId: request.requestId,
          sessionId: managed.id,
          command: request.command,
          reason: request.reason,
          impact: request.impact,
          approvalTtlSeconds: request.approvalTtlSeconds,
        })

        brokerMetadata = {
          commandHash: brokerRequest.commandHash,
          approvalTtlSeconds: brokerRequest.approvalTtlSeconds,
        }
      }

      const effectiveCommandHash = brokerMetadata.commandHash ?? request.commandHash

      this.pendingPermissionRequests.set(request.requestId, {
        sessionId: managed.id,
        type: request.type,
        commandHash: effectiveCommandHash,
        toolName: request.toolName,
        denyRule: request.denyRule,
        allowRule: request.allowRule,
        autoModeRisk: request.autoModeRisk,
        command: request.command,
        description: request.description,
        arguments: request.arguments,
        change: request.change,
        alwaysAsk: request.alwaysAsk,
        at: new Date().toISOString(),
      })

      if (request.type === 'admin_approval' && effectiveCommandHash && this.hasActiveAdminRememberApproval(managed.id, effectiveCommandHash)) {
        const brokerResult = this.privilegedExecutionBroker.resolveApproval(request.requestId, true, {
          expectedCommandHash: effectiveCommandHash,
        })

        this.pendingPermissionRequests.delete(request.requestId)

        if (brokerResult.ok) {
          this.privilegedExecutionBroker.auditEvent('privileged_auto_approved_remember_window', {
            sessionId: managed.id,
            requestId: request.requestId,
            commandHash: effectiveCommandHash,
          })
          const liveAgent = managed.agent
          if (liveAgent) {
            liveAgent.respondToPermission(request.requestId, true, false)
            return
          }
        }

        sessionLog.warn(`Remember-window auto-approval skipped for ${request.requestId}: ${brokerResult.reason}`)
      }

      const emitPrompt = (risks?: PermissionRisk[] | null) => {
        const pending = this.pendingPermissionRequests.get(request.requestId)
        const displayedRequest = {
          ...request,
          ...brokerMetadata,
          ...(risks && risks.length > 0 ? { risks } : {}),
          sessionId: managed.id,
        }
        if (pending) pending.request = displayedRequest
        this.sendEvent({
          type: 'permission_request',
          sessionId: managed.id,
          request: displayedRequest,
        }, managed.workspace.id)
      }

      // Admin prompts already explain reason and impact; everything else may get risk badges
      // from the decision model (toggle `riskBadges`). The prompt waits for them (bounded by the
      // background deadline). It is dropped if, meanwhile, the request was answered, the session
      // was stopped or deleted, or the agent was rebuilt; the agent side is then denied so nothing
      // waits on it. A new turn alone does not drop it: keep-alive background agents still wait.
      // A Supervised-mode review (#35) is not a tool call: no risk badges.
      if (request.type === 'admin_approval' || request.type === 'supervised_review' || request.type === 'skill_commands' || !this.decisionFeatureActive('riskBadges')) {
        emitPrompt()
      } else {
        const askedIn = { agent: managed.agent, stopEpoch: managed.stopEpoch ?? 0 }
        void assessPermissionRisks(
          { toolName: request.toolName, description: request.description, command: request.command },
          { sessionId: managed.id, log: (line) => sessionLog.info(line) },
        ).catch(() => null).then((risks) => {
          if (!this.pendingPermissionRequests.has(request.requestId)) return
          const stale = managed.agent !== askedIn.agent || (managed.stopEpoch ?? 0) !== askedIn.stopEpoch
            || this.sessions.get(managed.id) !== managed
          if (stale) {
            this.pendingPermissionRequests.delete(request.requestId)
            try {
              askedIn.agent?.respondToPermission(request.requestId, false, false)
            } catch (e) {
              sessionLog.warn(`Denying dropped permission request ${request.requestId} failed:`, e)
            }
            sessionLog.info(`Permission request ${request.requestId} dropped: stopped or rebuilt while risk badges were computed`)
            return
          }
          emitPrompt(risks)
        })
      }
    }

    // Note: Credential requests now flow through onAuthRequest (unified auth flow)
    // The legacy onCredentialRequest callback has been removed from CraftAgent
    // Auth refresh for mid-session token expiry is handled by the error handler in sendMessage
    // which destroys/recreates the agent to get fresh credentials

    // Set up mode change handlers
    managed.agent.onPermissionModeChange = (mode) => {
      if (managed.permissionMode === mode) {
        return
      }

      managed.permissionMode = mode
      const diagnostics = getPermissionModeDiagnostics(managed.id)
      managed.previousPermissionMode = diagnostics.previousPermissionMode
      sessionLog.info('Permission mode changed (agent callback)', {
        sessionId: managed.id,
        permissionMode: mode,
        modeVersion: diagnostics.modeVersion,
        changedBy: diagnostics.lastChangedBy,
        changedAt: diagnostics.lastChangedAt,
      })
      this.sendEvent({
        type: 'permission_mode_changed',
        sessionId: managed.id,
        permissionMode: managed.permissionMode,
        modeVersion: diagnostics.modeVersion,
        changedBy: diagnostics.lastChangedBy,
        changedAt: diagnostics.lastChangedAt,
        previousPermissionMode: diagnostics.previousPermissionMode,
        transitionDisplay: diagnostics.transitionDisplay,
      }, managed.workspace.id)
    }

    // A browser screenshot the model could not see (BRW-15): the chat says so once
    managed.agent.onBrowserTextOnly = (model) => {
      noteBrowserTextOnly.call(this, managed, model)
    }

    // A skill's or command's `!` commands (SKL-07): the "Ran 2 commands for git-context" row
    managed.agent.onSkillCommandsRan = (ran) => {
      const message: Message = {
        id: `skillcommands-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        role: 'info',
        content: `Ran ${ran.entries.filter(entry => entry.notRun === undefined).length} of ${ran.entries.length} commands for ${ran.of === 'command' ? '/' : ''}${ran.name}`,
        timestamp: this.monotonic(),
        skillCommandsRan: ran,
      }
      managed.messages.push(message)
      this.persistSession(managed)
      this.sendEvent({ type: 'skill_commands_ran', sessionId: managed.id, message }, managed.workspace.id)
    }

    // Wire up onPlanSubmitted to add plan message to conversation
    managed.agent.onPlanSubmitted = async (planPath) => {
      sessionLog.info(`Plan submitted for session ${managed.id}:`, planPath)
      try {
        // Read the plan file content
        const planContent = (await readProjectFile(planPath)).toString('utf-8')

        // Mark the SubmitPlan tool message as completed (it won't get a tool_result due to forceAbort)
        const submitPlanMsg = managed.messages.find(
          m => (m.toolName?.includes('SubmitPlan') || m.toolName?.includes('plan_exit')) && m.toolStatus === 'executing'
        )
        if (submitPlanMsg) {
          submitPlanMsg.toolStatus = 'completed'
          submitPlanMsg.content = 'Plan submitted for review'
          submitPlanMsg.toolResult = 'Plan submitted for review'
        }

        // Create a plan message
        const planMessage = {
          id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          role: 'plan' as const,
          content: planContent,
          timestamp: this.monotonic(),
          planPath,
          // A planning mode's plan (MSH-02 plan_exit) offers Proceed / Review / Start a new session
          ...(isPlanningModeSlug(managed.modeSlug) ? { planExit: true } : {}),
        }

        // Add to session messages
        managed.messages.push(planMessage)

        // Update lastMessageRole for badge display
        managed.lastMessageRole = 'plan'

        // Send event to renderer
        this.sendEvent({
          type: 'plan_submitted',
          sessionId: managed.id,
          message: planMessage,
        }, managed.workspace.id)

        // Interrupt execution - plan presentation is a stopping point
        // The user needs to review and respond before continuing
        if (managed.isProcessing && managed.agent) {
          sessionLog.info(`Interrupting for plan submission in session ${managed.id}`)
          managed.agent.interruptForHandoff(AbortReason.PlanSubmitted)
          this.recoverPendingSteers(managed)
          finishToolsOfPause(managed.messages)
          this.setProcessing(managed, false)

          // Release browser overlay + session binding because the agent is no longer running.
          // Plan submission pauses execution until user review, so browser ownership should not remain locked.
          await releaseBrowserOwnershipOnForcedStop(
            (sid) => this.getBrowserPaneManagerForSession(sid),
            managed.id,
            error => sessionLog.warn(`The browser of ${managed.id} keeps its marks:`, error),
          )

          // Send complete event so renderer knows processing stopped (include tokenUsage for real-time updates)
          this.sendEvent({ type: 'complete', sessionId: managed.id, tokenUsage: managed.tokenUsage, backgroundTasksAlive: this.keepBackgroundTasksAlive }, managed.workspace.id)

          // Persist session state
          this.persistSession(managed)
        }
      } catch (error) {
        sessionLog.error(`Failed to read plan file:`, error)
      }
    }

    // Wire up onAuthRequest to add auth message to conversation and pause execution
    managed.agent.onAuthRequest = (request) => {
      sessionLog.info(`Auth request for session ${managed.id}:`, request.type, request.sourceSlug)

      // Create auth-request message
      const authMessage: Message = {
        id: generateMessageId(),
        role: 'auth-request',
        content: this.getAuthRequestDescription(request),
        timestamp: this.monotonic(),
        authRequestId: request.requestId,
        authRequestType: request.type,
        authSourceSlug: request.sourceSlug,
        authSourceName: request.sourceName,
        authStatus: 'pending',
        // Copy type-specific fields for credentials
        ...(request.type === 'credential' && {
          authCredentialMode: request.mode,
          authLabels: request.labels,
          authDescription: request.description,
          authHint: request.hint,
          authHeaderName: request.headerName,
          authHeaderNames: request.headerNames,
          authSourceUrl: request.sourceUrl,
          authPasswordRequired: request.passwordRequired,
        }),
      }

      // Add to session messages
      managed.messages.push(authMessage)

      // Store pending auth request for later resolution
      managed.pendingAuthRequestId = request.requestId
      managed.pendingAuthRequest = request

      // Interrupt execution (like SubmitPlan)
      if (managed.isProcessing && managed.agent) {
        sessionLog.info(`Interrupting for auth request in session ${managed.id}`)
        managed.agent.interruptForHandoff(AbortReason.AuthRequest)
        this.recoverPendingSteers(managed)
        finishToolsOfPause(managed.messages)
        this.setProcessing(managed, false)

        // Release browser overlay + session binding because the agent is paused awaiting user auth.
        void releaseBrowserOwnershipOnForcedStop(
          (sid) => this.getBrowserPaneManagerForSession(sid),
          managed.id,
          error => sessionLog.warn(`The browser of ${managed.id} keeps its marks:`, error),
        )

        // Send complete event so renderer knows processing stopped (include tokenUsage for real-time updates)
        this.sendEvent({ type: 'complete', sessionId: managed.id, tokenUsage: managed.tokenUsage, backgroundTasksAlive: this.keepBackgroundTasksAlive }, managed.workspace.id)
      }

      // Emit auth_request event to renderer
      this.sendEvent({
        type: 'auth_request',
        sessionId: managed.id,
        message: authMessage,
        request: request,
      }, managed.workspace.id)

      // Persist session state
      this.persistSession(managed)

      // OAuth flow is client-driven via performOAuth() (preload).
      // The UI calls window.electronAPI.performOAuth() when user clicks "Sign in".
    }

    // hooks.json agent hooks with `newChat` (OpenCode extension, MSH-20) start a chat, one for each file
    managed.agent.onHookStartChat = request => this.startHookChat(managed, request)

    // Wire up onSpawnSession to create independent sessions from agent tool calls
    managed.agent.onSpawnSession = async (request) => {
      sessionLog.info(`Spawn session request from session ${managed.id}:`, request.name || '(unnamed)')

      // The model picks the child's mode; it may be as strict as it likes but never looser
      // than this session's effective mode, or an Ask session could spawn an Execute child
      // without a prompt.
      const parentMode = getPermissionMode(managed.id)
      const permissionMode = clampPermissionMode(request.permissionMode, parentMode)
      if (request.permissionMode && permissionMode !== request.permissionMode) {
        sessionLog.warn(`Spawn session: lowered requested mode ${request.permissionMode} to ${permissionMode} (parent ${managed.id} runs in ${parentMode})`)
      }

      // A delegated mode (MSH-02): any listed mode, or the Explore helper; never the
      // coordinator or Greenfield, which only the app starts
      if (request.modeSlug) {
        const mode = getModeBySlug(request.modeSlug, loadSessionModesFor({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory }))
        if (!mode) throw new Error(`Unknown mode: ${request.modeSlug}`)
        if (mode.hidden && mode.slug !== EXPLORE_MODE_SLUG) throw new Error(`The ${mode.name} mode cannot be delegated to`)
      }

      const invalid = await spawnRequestError(request, (dir) => runGit(dir, ['rev-parse', '--show-toplevel']))
      if (invalid) throw new Error(invalid)

      const session = await this.createSession(managed.workspace.id, {
        ...spawnedSessionOptions(request, managed),
        permissionMode,
        // Nobody watches a session an automation, task or CLI run spawns either.
        unattended: !isAttendedSession(managed) || undefined,
      }, { worksFor: worksForOf(managed) })

      // Build FileAttachment[] from paths (if any)
      let fileAttachments: FileAttachment[] | undefined
      if (request.attachments?.length) {
        const attachments: FileAttachment[] = []
        for (const a of request.attachments) {
          try {
            const extraDirs = getWorkspaceAllowedDirs(managed.workspace.id)
            const childFolder = request.worktreePath ?? request.workingDirectory
            if (childFolder) extraDirs.push(childFolder)
            const attachment = await readAllowedAttachment(a.path, extraDirs, judgeOfPlaces)
            if (attachment) {
              if (a.name) attachment.name = a.name
              attachments.push(attachment)
            } else {
              sessionLog.warn(`Spawn session: attachment not found: ${a.path}`)
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            sessionLog.warn(`Spawn session: blocked attachment path ${a.path}: ${message}`)
          }
        }
        if (attachments.length > 0) fileAttachments = attachments
      }

      // (session_created is emitted by createSession above.)

      // Fire and forget — send the message but don't await completion
      this.sendMessage(session.id, request.prompt, fileAttachments).catch(err => {
        sessionLog.error(`Failed to send message to spawned session ${session.id}:`, err)
      })

      return {
        sessionId: session.id,
        name: session.name || request.name || session.id,
        status: 'started' as const,
        connection: session.llmConnection,
        model: session.model,
        workingDirectory: session.workingDirectory,
        codingMode: session.codingMode === true,
      }
    }

    // Wire up session self-management tools (set_session_labels, set_session_status, etc.)
    mergeSessionScopedToolCallbacks(managed.id, {
      setSessionLabelsFn: async (sessionId: string | undefined, labels: string[]) => {
        await this.setSessionLabels(sessionId ?? managed.id, labels)
      },
      setSessionStatusFn: async (sessionId: string | undefined, status: string) => {
        await this.setSessionStatus(sessionId ?? managed.id, status as SessionStatus)
      },
      // switch_mode (MSH-02): this session only; hidden modes are refused
      switchModeFn: async (modeSlug: string) => this.switchSessionModeFromAgent(managed.id, modeSlug),
      // ask_followup_question / ask_questions: the chat shows the question; the call waits for the answer
      askUserFn: async (question) => {
        const answer = await this.askUserQuestion(managed, question)
        // Spec mode's workflow question (Coding Agent "Ask"): the spec is created for the workflow picked
        if (question.kind === 'followup' && managed.specWorkflowChoice && (answer.action === 'answer' || answer.action === 'unanswered')) {
          const note = settleSpecWorkflowChoice.call(this, managed, answer.action === 'answer' ? answer.text : undefined)
          if (note) return { ...answer, note }
        }
        // An answer that approves the spec document the question asked about records the approval,
        // as a chat reply does (Spec mode's checkpoint cards approve on their own)
        if (question.kind === 'followup' && !question.spec && answer.action === 'answer' && answer.text) {
          const note = settleSpecApprovalAnswer.call(this, managed, question, answer.text)
          if (note) return { ...answer, note }
        }
        return answer
      },
      specCheckpointFn: (params) => runSpecCheckpoint.call(this, managed, params),
      // attempt_completion in every chat: the Coding Agent's checks, then the result is the answer
      checkCompletionFn: (result) => checkAttemptCompletion.call(this, managed, result),
      completeTaskFn: (result) => completeTopLevelTask.call(this, managed, result),
      // plan_exit refuses a plan kept for planning and unchanged since (Coding Agent `planKeptAt`)
      planUnchangedSinceKeptFn: (planPath) => isPlanUnchangedSinceKept(managed, planPath),
      checkPlanReviewToolUseFn: (toolName, input) => checkPlanReviewToolUse(managed, toolName, input),
      // new_task / new_parallel_tasks (MSH-07): child sessions of this one, in the named modes
      delegation: {
        newTask: (task) => delegateNewTask.call(this, managed.id, task),
        newParallelTasks: (input) => delegateNewParallelTasks.call(this, managed.id, input),
        messageTask: (input) => delegateMessageTask.call(this, managed.id, input),
        waitForBackground: () => waitForBackgroundSubtasks(managed.id),
      },
      // Agent Teams' team_message / team_tasks: the team registry, membership checked per call
      team: teamToolCallbacksFor(this, managed.id),
      runSlashCommandFn: (name: string, args: string) => runSlashCommandForAgent.call(this, managed, name, args),
      // batch_start_workers (MSH-09): the workers of this chat's approved /batch plan
      startBatchWorkersFn: (input) => startBatchWorkers(this, managed, input.units),
      // security_scan (MSH-08): the diff scan `/security-review` calls, on this session's project
      securityScanFn: async (args: { scope: string; base?: string | null; commit?: string | null }) =>
        runSecurityScanForAgent(managed.id, resolveNexgileProjectRoot({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory }), args),
      // nxgraph_*: the repository's code graph, less what the agent may not read
      codeGraphFn: async (tool, args) => {
        const access = getCodeGraphAccess()
        if (!access || !isCodeGraphOffered()) return 'The code graph is turned off. Use the search and read tools for this.'
        return await answerCodeGraph(access, { tool, args, folder: managed.workingDirectory, workspaceRootPath: managed.workspace.rootPath, only: getSessionReadScope(managed.id) })
      },
      // code_history (DBR-3): the commits that changed some lines, less what the agent may not read
      codeHistoryFn: async (args) => {
        const access = getCodeHistoryAccess()
        if (!access || !isCodeHistoryOffered()) return 'The history of lines is turned off here. Say that you cannot look up why the code is as it is.'
        return await answerCodeHistory(access, { args, folder: managed.workingDirectory, workspaceRootPath: managed.workspace.rootPath, only: getSessionReadScope(managed.id) })
      },
      // read_repository_wiki (WIS-3): the pages about the workspace's repository, for the person the turn works for
      repositoryWikiFn: (args) => answerRepositoryWiki(this.repositoryWikiHost, managed, args),
      // computer_* (CLI-7): folders of the own computer of the person whose chat it is, and who writes in it now
      computersFn: (tool, args) => answerComputers(this.computersHost, managed, tool, args, { of: id => this.sessions.get(id), say: (words, notice) => sayInChat.call(this, managed, words, notice), keep: async () => { this.persistSession(managed); await this.flushSession(managed.id) } }),
      // database_* (WIS-4): the organisation's databases, asked by the platform for the person the turn works for
      // company_map_ask (USE-2): the company map, asked in words from somebody's own computer with its sign-in at Nexgile Cloud
      databasesFn: (tool, args) => tool === 'company_map_ask' ? askCompanyMap(this.mapQuestionsHost, managed, args) : answerDatabases(this.databasesHost, managed, tool, args, id => this.sessions.get(id), question => this.askUserQuestion(managed, question)),
      // fetch_large_file (RPO-11): the content of a file kept in Git LFS, from the repository's own host
      fetchLargeFileFn: async (path) => {
        const host = largeFileHost()
        const folder = managed.workingDirectory
        if (!host || !folder) return largeFileText({ ok: false, reason: 'off' })
        return largeFileText(host.offered() ? await host.fetch({ folder, path }) : { ok: false, reason: 'off' })
      },
      // save_in_editor (CLI-3), and the texts that the engine reads and changes there
      ...editorCallbacks(managed),
      // look_at_3d_model (SHW-8): pictures of a model in this chat's folders
      lookAt3dModelFn: args => lookAt3dModel(args, {
        folders: [managed.workingDirectory, ...(managed.additionalDirectories ?? []), getSessionStoragePath(managed.workspace.rootPath, managed.id)],
        workspaceRootPath: managed.workspace.rootPath,
        seesImages: getSessionScopedToolCallbacks(managed.id)?.browserModelVision?.()?.seesImages,
      }),
      // phone_tool (MCH-8): the phones of this cloud workspace
      phoneToolFn: args => usePhone(this.phoneToolHost, managed, args),
      // run_journeys (BRW-09): the project's own Playwright Test in this session's folder; the run's
      // reports and traces go in the session's folder, never the project
      runJourneysFn: async (args) => {
        const cwd = managed.workingDirectory
        if (!cwd) return { ok: false as const, error: 'This chat has no folder: journeys are rerun from the e2e folder of the chat\'s folder.' }
        const { attachJourneyPictures, JOURNEY_PICTURE_MODES, runJourneys } = await import('@nexgile/shared/journeys')
        const outcome = await runJourneys(args, {
          cwd,
          runsDir: join(getSessionStoragePath(managed.workspace.rootPath, managed.id), 'journey-runs'),
          // In the cloud the rerun runs in this chat's sandbox (RUN-18)
          sessionId: managed.id,
        })
        if (!outcome.ok) return { ok: false as const, error: outcome.error }
        // THR-14: a thread's own reruns are its recordings (the journeys that passed, with video and trace)
        try {
          const thread = getThreadReportCallbacks(managed.id)
          thread?.journeysRan?.(outcome.result)
          // A thread keeps its newest runs, and every run an open report of it still shows.
          if (thread) {
            const { pruneJourneyRuns } = await import('@nexgile/shared/journeys')
            pruneJourneyRuns(join(getSessionStoragePath(managed.workspace.rootPath, managed.id), 'journey-runs'), { keep: thread.shownRecordings?.() ?? [] })
          }
        } catch {
          // A thread's recordings never fail the rerun.
        }
        // The Tester's second look: the final screenshot of each passing journey
        if (!managed.modeSlug || !JOURNEY_PICTURE_MODES.has(managed.modeSlug)) return { ok: true as const, text: outcome.text }
        const vision = getSessionScopedToolCallbacks(managed.id)?.browserModelVision?.()
        const answer = attachJourneyPictures(outcome, { seesImages: vision ? vision.seesImages : undefined })
        return { ok: true as const, text: answer.text, ...(answer.images ? { images: answer.images } : {}) }
      },
      // archive_session — archive/unarchive ANOTHER session by ID. Scoped to the
      // invoking session's workspace and blocked mid-turn (guard logic lives in
      // archive-guards.ts so it is unit-testable); delegates to the existing
      // archive/unarchive methods (which persist + emit events).
      archiveSessionFn: async (sessionId: string, archived: boolean) => {
        const target = this.sessions.get(sessionId)
        const guardError = validateArchiveTarget(
          target ? { workspaceId: target.workspace.id, isProcessing: target.isProcessing } : undefined,
          managed.workspace.id,
          sessionId,
          archived
        )
        if (guardError) throw new Error(guardError)
        if (archived) {
          await this.archiveSession(sessionId)
        } else {
          await this.unarchiveSession(sessionId)
        }
      },
      // create_task — create a Task (board card + task.yaml + orchestrator session)
      // WITHOUT running it. Spec building happens here (not in session-tools-core,
      // which must stay dependency-free of @nexgile/shared); the creation flow
      // itself is createTaskFromSpec, shared verbatim with the tasks:create RPC.
      createTaskFn: async (input) => {
        const ws = managed.workspace
        // Match spawn_session: an explicit project wins, otherwise keep newly
        // captured work in the project that owns the invoking session.
        const projectId = resolveCreateTaskProjectId(input.projectId, managed.projectId)
        // Slug is derived from the title and must never overwrite an existing task
        // (unlike the TaskEditor, where re-saving the same slug is the edit flow).
        const slug = uniqueTaskSlug(input.title, new Set(listTaskSlugs(ws.rootPath)))

        // Fail-soft reference checks: unknown slugs warn, they don't block creation
        // (matching the finish() philosophy in the tasks:create handler).
        const warnings: string[] = []
        if (input.sources?.length) {
          const available = new Set(loadWorkspaceSources(ws.rootPath).map(s => s.config.slug))
          const missing = input.sources.filter(s => !available.has(s))
          if (missing.length) warnings.push(`Unknown sources (kept in the spec, but they don't exist in this workspace): ${missing.join(', ')}`)
        }
        if (input.skills?.length) {
          // loadAllSkills matches dispatch-time [skill:slug] resolution (global + workspace).
          const available = new Set(loadAllSkills(ws.rootPath).map(s => s.slug))
          const missing = input.skills.filter(s => !available.has(s))
          if (missing.length) warnings.push(`Unknown skills (kept in the spec, but they don't exist in this workspace): ${missing.join(', ')}`)
        }

        // A spec requires ≥1 node; synthesize the single executable node from the
        // description. Multi-node DAG authoring stays with the TaskEditor/generate flow.
        const parsed = parseTaskSpec({
          id: slug,
          title: input.title,
          goal: input.description,
          ...(input.acceptanceCriteria ? { acceptance_criteria: input.acceptanceCriteria } : {}),
          ...(projectId ? { project: projectId } : {}),
          ...(input.workingDirectory ? { cwd: input.workingDirectory } : {}),
          ...(input.sources?.length ? { sources: input.sources } : {}),
          ...(input.skills?.length ? { skills: input.skills } : {}),
          ...(input.model || input.llmConnection
            ? { defaults: { ...(input.model ? { model: input.model } : {}), ...(input.llmConnection ? { llmConnection: input.llmConnection } : {}) } }
            : {}),
          nodes: [{ id: 'main', title: input.title, prompt: input.description }],
        })
        if (!parsed.success) {
          throw new Error(`Invalid task spec: ${parsed.error.issues.map(i => i.message).join('; ')}`)
        }

        const created = await createTaskFromSpec(this, ws.id, ws.rootPath, parsed.data)
        return { ...created, warnings: [...warnings, ...created.warnings] }
      },
      // project_memory_append — one O_APPEND write per note, so sessions sharing a
      // project never drop each other's notes (rewriting MEMORY.md from a
      // session-start snapshot did). The project is read at call time.
      // The note's type (decision, convention, …) goes in the heading so the memory view shows it.
      appendProjectMemoryFn: async (input) => {
        if (!managed.projectId) throw new Error(NO_WORKSTREAM)
        const { loadProjectById, appendProjectMemoryEntry } = await import('@nexgile/shared/projects')
        const { formatProjectMemoryHeading } = await import('@nexgile/shared/memory')
        const project = loadProjectById(managed.workspace.rootPath, managed.projectId)
        if (!project) throw new Error(`Project ${managed.projectId} not found.`)
        // AUT-8: what somebody said in a channel is kept with their name
        const { getThreadsService, threadsServiceStarted } = await import('../../threads/service')
        const asked = threadsServiceStarted() ? getThreadsService().coordinatorIfStarted?.channelWords(managed.id) : undefined
        const heading = formatProjectMemoryHeading(new Date(), `${managed.name || managed.id}${asked ? `, from ${asked.name}` : ''}`, input.type)
        const kept = appendProjectMemoryEntry(managed.workspace.rootPath, project.config.slug, heading, input.note)
        asked?.kept()
        return kept
      },
      // project_library_save (PRJ-05) — a file the session made, copied into its project's
      // Library with the session's name. Only from where the session works or its own folder.
      saveToProjectLibraryFn: async (input) => {
        if (!managed.projectId) throw new Error(NO_WORKSTREAM)
        const { loadProjectById, saveSessionOutputToLibrary } = await import('@nexgile/shared/projects')
        const project = loadProjectById(managed.workspace.rootPath, managed.projectId)
        if (!project) throw new Error(`Project ${managed.projectId} not found.`)
        const sessionDir = getSessionStoragePath(managed.workspace.rootPath, managed.id)
        const baseDir = managed.workingDirectory || sessionDir
        const { entry, replaced, version, unchanged } = saveSessionOutputToLibrary(managed.workspace.rootPath, project.config.slug, {
          path: input.path,
          baseDir,
          allowedRoots: [managed.workingDirectory ?? '', sessionDir],
          sessionId: managed.id,
          sessionName: managed.name || managed.id,
        })
        return { name: entry.name, path: entry.absolutePath, replaced, version, unchanged }
      },
      // Memory policy, read live: the app memory mode, this session's memory switch, the
      // project's "Use account memory" switch, and sub-agent read-only (KR-105, CW-44, CW-59, KR-106).
      getMemoryPolicyFn: () => resolveMemoryPolicyForSession(managed.workspace.rootPath, {
        projectId: managed.projectId,
        memoryEnabled: managed.memoryEnabled,
        memoryReadOnly: managed.memoryReadOnly,
      }),
      // memory_read — fresh from disk, as far as the policy allows. A sub-agent shares its
      // parent's project (spawn_session inherits it), so it reads the parent's memory.
      readMemoryFn: async (input) => {
        const policy = resolveMemoryPolicyForSession(managed.workspace.rootPath, {
          projectId: managed.projectId,
          memoryEnabled: managed.memoryEnabled,
          memoryReadOnly: managed.memoryReadOnly,
        })
        return {
          text: formatMemoryForAgent({
            policy,
            workspaceRootPath: managed.workspace.rootPath,
            projectId: managed.projectId,
            scope: input.scope,
          }),
        }
      },
      // update_folder_instructions — the folder instructions steering file in the
      // session's project root (working directory → workspace default → workspace
      // folder), resolved at call time so a working-directory change applies.
      updateFolderInstructionsFn: async (input) => {
        const { resolveNexgileProjectRoot } = await import('@nexgile/shared/nexgile-project')
        const { updateFolderInstructions } = await import('@nexgile/shared/steering')
        const projectRoot = resolveNexgileProjectRoot({
          workspaceRootPath: managed.workspace.rootPath,
          workingDirectory: managed.workingDirectory,
        })
        const result = updateFolderInstructions(projectRoot, input)
        this.broadcastSteeringChanged(managed.workspace.id)
        return result
      },
      // Pages tools (list_pages/get_page/create_page/update_page/
      // write_page_data/delete_page) — grouped callbacks bound to the
      // invoking session's workspace. Storage flows are shared with the
      // pages RPC handlers; after each mutation we poke the watcher (Linux
      // atomic-rename workaround) and broadcast pages:changed, exactly like
      // those handlers do.
      pages: onlyGivenOnPages(managed, buildPagesToolCallbacks({
        workspaceId: managed.workspace.id,
        workspaceRootPath: managed.workspace.rootPath,
        log: (message: string) => sessionLog.info(message),
        onPagesMutated: async (pageSlug: string) => {
          this.notifyConfigFileChange(managed.workspace.rootPath, `artifacts/${pageSlug}/page.json`)
          const { loadWorkspacePages } = await import('@nexgile/shared/pages')
          this.broadcastPagesChanged(managed.workspace.id, loadWorkspacePages(managed.workspace.rootPath))
        },
        onContentChanged: (pageSlug: string) => {
          this.enqueuePageThumbnail(managed.workspace.id, managed.workspace.rootPath, pageSlug)
        },
        // ART-10: a page the agent makes is an html artifact; its provenance is this session's.
        artifactFacts: () => artifactSessionFacts(managed),
      })),
      // Artifact tools (ART-13): create/update/read/list/delete_artifact and write_artifact_data,
      // through the one ArtifactService. Provenance is read from this session at each call.
      artifacts: onlyGivenOnPages(managed, buildArtifactToolCallbacks({
        workspace: { id: managed.workspace.id, rootPath: managed.workspace.rootPath },
        facts: () => artifactSessionFacts(managed),
        workingDirectory: () => managed.workingDirectory,
        // ART-40: what this session was sent; a comment whose reference is in it was given to it
        conversationText: () => managed.messages.filter(m => m.role === 'user').map(m => m.content ?? '').join('\n'),
        // ART-62: the dashboard check names a figure of the person's request the dashboard left out
        requestText: () => [...managed.messages].reverse().find(m => m.role === 'user' && (m.content ?? '').trim())?.content ?? '',
        // ART-24: a refusal names the owning chat or thread by its title
        ownerLabel: (owner) => {
          if (owner.kind === 'user') return undefined
          const session = this.sessions.get(owner.sessionId)
          return session?.name || undefined
        },
        // Same rule as a question's: a thread, a background sub-task or a run nobody watches cannot confirm.
        isAttended: () => isAttendedSession(managed) && !isThreadSession(managed.id) && !isBackgroundSubtask(managed.id),
        onPageDataWritten: (slug) => {
          this.notifyConfigFileChange(managed.workspace.rootPath, `artifacts/${slug}/page.json`)
        },
        // ART-14/37: with artifacts turned off, or a type the organisation does not allow, the tools
        // write nothing, as the prompt says.
        policy: (type) => artifactTypeRefusal(getArtifactsPolicyState(), type),
        // ART-36: export_artifact follows the same policy as the Export menu
        exportPolicy: () => getArtifactsPolicyState(),
        sessionName: () => managed.name || undefined,
        // ART-20: the one look at each visual artifact; the pictures only for a model that sees images
        renderCheck: {
          enabled: () => getArtifactsPolicyState().renderCheck,
          seesImages: () => getSessionScopedToolCallbacks(managed.id)?.browserModelVision?.()?.seesImages,
        },
        confirm: async (question, yes, no) => {
          const answer = await this.askUserQuestion(managed, {
            kind: 'followup',
            question,
            suggestions: [{ answer: yes }, { answer: no }],
            approval: true,
          })
          return answer.action === 'answer' && answer.text?.trim() === yes
        },
      })),
      // Threads (THR-03): start_thread / list_threads of a project's coordinator. Looked up per
      // call: only a session the coordinator is running has them (Coordinator mode offers them).
      threads: {
        startThread: async (input) => (await coordinatorToolsFor(managed.id)).startThread(input),
        listThreads: async (input) => (await coordinatorToolsFor(managed.id)).listThreads(input),
        // The coordinator's follow-up to a thread, and stopping or resolving one.
        messageThread: async (input) => (await coordinatorToolsFor(managed.id)).messageThread!(input),
        stopThread: async (input) => (await coordinatorToolsFor(managed.id)).stopThread!(input),
        resolveThread: async (input) => (await coordinatorToolsFor(managed.id)).resolveThread!(input),
        // THR-08: Suggested threads, the Plan for a big ask, and Decision cards.
        proposeThreads: async (input) => (await coordinatorToolsFor(managed.id)).proposeThreads!(input),
        planThreads: async (input) => (await coordinatorToolsFor(managed.id)).planThreads!(input),
        // PRQ-10: a stack of pull requests.
        stackThreads: async (input) => (await coordinatorToolsFor(managed.id)).stackThreads!(input),
        askPerson: async (input) => (await coordinatorToolsFor(managed.id)).askPerson!(input),
        // THR-17: several attempts at one task.
        startAttempts: async (input) => (await coordinatorToolsFor(managed.id)).startAttempts!(input),
        // THR-03: what the coordinator can change when asked: the instructions and the folder.
        changeInstructions: async (input) => (await coordinatorToolsFor(managed.id)).changeInstructions!(input),
        addFolder: async (input) => (await coordinatorToolsFor(managed.id)).addFolder!(input),
        removeFolder: async (input) => (await coordinatorToolsFor(managed.id)).removeFolder!(input),
        // THR-20: the project's scheduled tasks.
        scheduleTask: async (input) => (await coordinatorToolsFor(managed.id)).scheduleTask!(input),
        // THR-24: Setup recommendations for a new or continued project.
        recommendSetup: async (input) => (await coordinatorToolsFor(managed.id)).recommendSetup!(input),
      },
      // Plugins (plugin_validate) — the "create plugin" flow (#62): validate the folder the agent
      // wrote under {workspace}/plugins/{name}, register it (create its sources) and tell the UI.
      plugins: {
        register: async (name: string) => {
          const plugins = await import('@nexgile/shared/plugins')
          const { loadAllSkills } = await import('@nexgile/shared/skills')
          const { loadWorkspaceSources } = await import('@nexgile/shared/sources')
          const root = managed.workspace.rootPath
          const path = plugins.getPluginPath(root, name)
          const result = plugins.registerPlugin(root, name)
          if (result.success) {
            this.broadcastPluginsChanged(managed.workspace.id, plugins.loadInstalledPlugins(root))
            this.broadcastSkillsChanged(managed.workspace.id, loadAllSkills(root))
            this.broadcastSourcesChanged(managed.workspace.id, loadWorkspaceSources(root))
          }
          const plugin = result.plugin
          return {
            success: result.success,
            path,
            issues: result.issues,
            error: result.error,
            summary: plugin ? {
              skills: plugin.skills.map(s => s.invocationName),
              commands: plugin.commands.map(c => c.invocationName),
              agents: plugin.agents.map(a => a.invocationName),
              sources: plugin.sources.map(src => src.workspaceSlug ?? src.name),
              keywords: plugin.activation.keywords,
            } : undefined,
            security: result.scan ? {
              verdict: result.scan.verdict,
              findings: result.scan.findings
                .filter(f => f.severity !== 'info')
                .map(f => ({ severity: f.severity, file: f.file, line: f.line, message: f.message })),
              pendingReview: !!result.needsReview,
              blockedByPolicy: result.blockedByPolicy,
            } : undefined,
          }
        },
      },
      // MCP source resources & prompts (source_list_resources/source_read_resource/
      // source_list_prompts/source_get_prompt). Pool and enabled sources are read
      // at call time: getOrCreateAgent replaces the pool when it recreates the agent.
      mcpSources: buildMcpSourceToolCallbacks({
        getPool: () => managed.mcpPool,
        getEnabledSourceSlugs: () => managed.enabledSourceSlugs,
      }),
      // Decision model (`decide`) — always wired; the callback re-checks the
      // Settings switch, the feature toggle and the key on every call, so an
      // agent that still advertises the tool after the user disabled it gets
      // a clear "not enabled" answer instead of a stale client.
      decide: buildDecisionToolCallbacks({
        sessionId: managed.id,
        log: (message: string) => sessionLog.info(message),
      }),
      // PR watcher tools (pr_status/pr_bind/pr_unbind/pr_set_auto_merge) — Coding mode. Bound to the
      // invoking session; the registry (handlers/rpc/pr-watch) owns the GitHub credentials and the
      // watcher, so tokens never reach the agent. getRegistry resolves the current instance at call
      // time (it is recreated when the RPC handlers re-register).
      prWatch: buildPrWatchToolCallbacks({
        sessionId: managed.id,
        sessionManager: this,
        getRegistry: getPrWatchRegistry,
        getAutoFixMonitor: getPrAutoFixMonitor,
      }),
      getSessionInfoFn: (sessionId?: string) => {
        const targetId = sessionId ?? managed.id
        const session = this.sessions.get(targetId)
        if (!session) return null
        return {
          id: session.id,
          name: session.name ?? session.id,
          labels: session.labels ?? [],
          status: session.sessionStatus ?? 'todo',
          permissionMode: session.permissionMode ?? 'ask',
          createdAt: session.createdAt ?? 0,
          workingDirectory: session.workingDirectory,
          projectId: session.projectId,
          parentSessionId: session.parentSessionId,
          llmConnection: session.llmConnection,
          model: session.model,
          isActive: session.agent != null,
          task: this.taskInfoForSession(session),
        }
      },
      listSessionsFn: (options) => {
        const DEFAULT_LIMIT = 20
        const MAX_LIMIT = 100
        const limit = Math.min(options?.limit ?? DEFAULT_LIMIT, MAX_LIMIT)
        const offset = options?.offset ?? 0

        let sessions = this.getSessions(managed.workspace.id)

        // Filter
        if (options?.status) {
          sessions = sessions.filter(s => s.sessionStatus === options.status)
        }
        if (options?.label) {
          // By label id: valued entries (`priority::3`) carry the id before the separator
          sessions = sessions.filter(s => s.labels?.some(entry => entry === options.label || extractLabelId(entry) === options.label))
        }
        if (options?.search) {
          const needle = options.search.toLowerCase()
          sessions = sessions.filter(s => s.name?.toLowerCase().includes(needle))
        }

        // Sort
        const sortBy = options?.sortBy ?? 'recent'
        if (sortBy === 'recent') {
          sessions.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
        } else if (sortBy === 'name') {
          sessions.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
        } else if (sortBy === 'status') {
          sessions.sort((a, b) => (a.sessionStatus ?? '').localeCompare(b.sessionStatus ?? ''))
        }

        const total = sessions.length

        // Paginate
        const page = sessions.slice(offset, offset + limit)

        return {
          total,
          returned: page.length,
          sessions: page.map(s => ({
            id: s.id,
            name: s.name ?? s.id,
            labels: s.labels ?? [],
            status: s.sessionStatus ?? 'todo',
            createdAt: s.createdAt ?? 0,
            projectId: s.projectId,
            parentSessionId: s.parentSessionId,
            taskSlug: s.taskSlug,
          })),
        }
      },
      listBackgroundTasksFn: (sessionId?: string) => {
        const targetId = sessionId ?? managed.id
        const now = Date.now()
        return this.listBackgroundTasks(targetId).map((t) => {
          // No known start (someone else's task, or an unseen launch): report that instead of "0 s".
          if (t.untracked || t.startUnknown) {
            return {
              taskId: t.taskId,
              ...(t.intent ? { intent: t.intent } : {}),
              ...(t.kind ? { kind: t.kind } : {}),
              status: t.status,
              completedAt: t.completedAt,
              ...(t.untracked ? { untracked: true } : {}),
            }
          }
          // Prefer wall-clock elapsed; running tasks tick off startTime, terminal
          // tasks freeze at completion. Fall back to the last progress value.
          const anchorEnd = t.status === 'running' ? now : (t.completedAt ?? now)
          const wallElapsed = Math.max(0, Math.round((anchorEnd - t.startTime) / 1000))
          return {
            taskId: t.taskId,
            intent: t.intent,
            ...(t.kind ? { kind: t.kind } : {}),
            status: t.status,
            startTime: t.startTime,
            elapsedSeconds: t.elapsedSeconds ?? wallElapsed,
            completedAt: t.completedAt,
          }
        })
      },
      resolveLabelsFn: (labels: string[]) => {
        const labelConfig = loadLabelConfig(managed.workspace.rootPath)
        return resolveSessionLabels(labels, labelConfig.labels)
      },
      resolveStatusFn: (status: string) => {
        const statusConfig = loadStatusConfig(managed.workspace.rootPath)
        const allStatuses = statusConfig.statuses
        const available = allStatuses.map(s => s.id)

        // Exact ID match
        const byId = allStatuses.find(s => s.id === status)
        if (byId) return { resolved: byId.id, available, category: byId.category }
        // Case-insensitive label → ID
        const byLabel = allStatuses.find(s => s.label.toLowerCase() === status.toLowerCase())
        if (byLabel) return { resolved: byLabel.id, available, category: byLabel.category }

        return { resolved: null, available }
      },
      sendAgentMessageFn: (sessionId: string, message: string, attachments?: Array<{ path: string; name?: string }>) =>
        this.deliverAgentMessage(managed, sessionId, message, attachments),
      activateSourceInSessionFn: async (sourceSlug: string) => {
        const cb = managed.agent?.onSourceActivationRequest
        if (!cb) {
          return { ok: false, reason: 'Agent has no activation callback wired' }
        }
        const ok = await cb(sourceSlug).catch((error: unknown) => error instanceof Error ? error : new Error(String(error)))
        if (ok instanceof Error) return { ok: false, reason: ok.message }
        if (!ok) {
          return {
            ok: false,
            reason: 'Activation failed — source may be unusable (disabled/unauthenticated) or server build failed. Check session logs.',
          }
        }
        // A folder brings no tools, so nothing waits for the next turn
        if (toolsAvailable(getSourcesBySlugs(managed.workspace.rootPath, [sourceSlug])[0]) === 'immediate') return { ok: true, availability: 'immediate' as const }
        // Both backends show new tools from the next turn on: Claude sets each turn's
        // MCP servers on its keep-alive query at turn start (a per-turn query gets them
        // at creation); Pi picks up new proxy tool defs on the next handlePrompt
        // (`toolsChanged` flag in pi-agent-server). Mark a pending restart on the agent —
        // ClaudeAgent/PiAgent consume it after the next tool_result, yield
        // source_activated, and end the turn (Claude's keep-alive query is stopped like
        // a user Stop, so its background agents survive). The `source_activated` handler
        // in this class then schedules a server-side resend of the original user message
        // with a "[{slug} activated]" suffix — a new turn with the tools live
        // (craft-agents-oss#804).
        const userMessage = managed.agent?.getCurrentTurnUserMessage?.() ?? ''
        if (userMessage) {
          managed.agent?.setPendingSourceActivationRestart({ sourceSlug, userMessage })
        }
        return { ok: true, availability: 'next-turn' as const }
      },
    })

    // WS2 keep-alive: forward background task events that arrive BETWEEN turns
    // (idle — no chat() generator consuming) into the normal event pipeline, so
    // the running-task registry + renderer chips reflect a completion even when
    // it lands while the session is idle. During a turn these events flow through
    // the chat() generator as usual; this only covers the idle gap. No-op unless
    // the backend supports a persistent cross-turn query (Claude keep-alive).
    managed.agent.setBackgroundEventSink?.((event: AgentEvent) => {
      void this.processEvent(managed, event)
    })
    managed.agent.setOwnTurnSink?.(() => goOnWithOwnTurn.call(this, managed))

    // Wire up onSourceActivationRequest to auto-enable sources when agent tries to use them
    managed.agent.onSourceActivationRequest = async (sourceSlug: string): Promise<boolean> => {
      sessionLog.info(`Source activation request for session ${managed.id}:`, sourceSlug)

      const workspaceRootPath = managed.workspace.rootPath

      // Check if source is already enabled
      if (managed.enabledSourceSlugs?.includes(sourceSlug)) {
        sessionLog.info(`Source ${sourceSlug} already in enabledSourceSlugs, checking server status`)
        // Source is in the list but server might not be active (e.g., build failed previously)
      }

      // A source switched off for the session's project is not turned on (PRJ-08)
      if (!isSourceOnForSession(managed, sourceSlug)) {
        sessionLog.warn(`Source ${sourceSlug} is switched off for this session's project`)
        return false
      }

      // Load the source to check if it exists and is ready
      const sources = sourcesForSession(managed, getSourcesBySlugs(workspaceRootPath, [sourceSlug]))
      if (sources.length === 0) {
        sessionLog.warn(`Source ${sourceSlug} not found for this session's folder`)
        return false
      }

      const source = sources[0]

      // Check if source is usable (enabled and authenticated if auth is required)
      if (!isSourceUsable(source)) {
        sessionLog.warn(`Source ${sourceSlug} is not usable (disabled or requires authentication)`)
        return false
      }

      // Track whether we added this slug (for rollback on failure)
      const slugSet = new Set(managed.enabledSourceSlugs || [])
      const wasAlreadyEnabled = slugSet.has(sourceSlug)

      // Add to enabled sources if not already there
      if (!wasAlreadyEnabled) {
        slugSet.add(sourceSlug)
        managed.enabledSourceSlugs = Array.from(slugSet)
        sessionLog.info(`Added source ${sourceSlug} to session enabled sources`)
      }

      // Build server configs for all enabled sources
      const allEnabledSources = sourcesForSession(managed, getSourcesBySlugs(workspaceRootPath, managed.enabledSourceSlugs || []))
      // Pass session path so large API responses can be saved to session folder
      const sessionPath = getSessionStoragePath(workspaceRootPath, managed.id)
      const { mcpServers, apiServers, errors } = await buildServersFromSources(allEnabledSources, sessionPath, managed.tokenRefreshManager, managed.agent?.getSummarizeCallback(), sourceTurnOf.call(this, managed))

      if (errors.length > 0) {
        sessionLog.warn(`Source build errors during auto-enable:`, errors)
      }

      // Check if our target source was built successfully
      const sourceBuilt = sourceIsOn(source, { mcpServers, apiServers })
      if (!sourceBuilt) {
        // The person has to sign in first (CTL-7): it stays on, and is there once they did
        await refuseWithoutSignIn.call(this, managed, source)
        sessionLog.warn(`Source ${sourceSlug} failed to build`)
        // Only remove if WE added it (not if it was already there)
        if (!wasAlreadyEnabled) {
          slugSet.delete(sourceSlug)
          managed.enabledSourceSlugs = Array.from(slugSet)
        }
        return false
      }

      // Apply source servers to the agent
      const intendedSlugs = allEnabledSources
        .filter(isSourceUsable)
        .map(s => s.config.slug)

      await managed.agent!.setSourceServers(mcpServers, apiServers, intendedSlugs)

      sessionLog.info(`Auto-enabled source ${sourceSlug} for session ${managed.id}`)

      // Persist session with updated enabled sources
      this.persistSession(managed)

      // Notify renderer of source change
      this.sendEvent({
        type: 'sources_changed',
        sessionId: managed.id,
        enabledSourceSlugs: managed.enabledSourceSlugs || [],
      }, managed.workspace.id)

      return true
    }

    // NOTE: Source reloading is now handled by ConfigWatcher callbacks
    // which detect filesystem changes and update all affected sessions.
    // See setupConfigWatcher() for the full reload logic.

    // Apply session-scoped permission mode to the newly created agent
    // This ensures the UI toggle state is reflected in the agent before first message
    if (managed.permissionMode) {
      setPermissionMode(managed.id, managed.permissionMode, { changedBy: 'restore' })
      if (managed.previousPermissionMode) {
        hydratePreviousPermissionMode(managed.id, managed.previousPermissionMode)
      }
      managed.agent!.setPermissionMode(managed.permissionMode)
      const diagnostics = getPermissionModeDiagnostics(managed.id)
      sessionLog.info('Applied permission mode to agent', {
        sessionId: managed.id,
        permissionMode: managed.permissionMode,
        modeVersion: diagnostics.modeVersion,
        changedBy: diagnostics.lastChangedBy,
        changedAt: diagnostics.lastChangedAt,
      })
    }
    // Supervised mode (#35) lives on the agent; a rebuilt agent gets it back.
    managed.agent!.setSupervised(managed.supervised === true)
    // `/goal` (MSH-09): the judge reads the session's goal at each completion
    managed.agent!.setGoalHandler(createGoalHandler(managed))
    managed.backendRuntimeSignature = runtimeSignature
    managed.backendRestartSignature = restartSignature
    end()
  }
  return managed.agent
}

/** The Threads tools of a project's coordinator session (THR-03); throws for any other session. */
async function coordinatorToolsFor(sessionId: string): Promise<import('@nexgile/session-tools-core').ThreadsToolCallbacks> {
  const { getThreadsService, threadsServiceStarted } = await import('../../threads/service')
  const tools = threadsServiceStarted() ? getThreadsService().coordinatorIfStarted?.toolCallbacksFor(sessionId) : null
  if (!tools) throw new Error('This chat is not a project\'s coordinator')
  return tools
}

