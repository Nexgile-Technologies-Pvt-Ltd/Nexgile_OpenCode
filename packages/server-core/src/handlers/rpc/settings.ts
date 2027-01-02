import { existsSync, readFileSync, mkdirSync } from 'node:fs'
import { saveFileSync } from '@nexgile/shared/utils/files'
import { dirname } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getPreferencesPath, getSessionDraft, setSessionDraft, deleteSessionDraft, getAllSessionDrafts, getWorkspaceByNameOrId, getDefaultThinkingLevel, setDefaultThinkingLevel } from '@nexgile/shared/config'
import { isValidThinkingLevel, normalizeThinkingLevel, THINKING_LEVEL_IDS } from '@nexgile/shared/agent/thinking-levels'

const VALID_THINKING_LEVELS_LIST = THINKING_LEVEL_IDS.map(id => `'${id}'`).join(', ')
import { getWorkspaceOrThrow } from '@nexgile/server-core/handlers'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { authorOf } from '../message-author'
import { requestClientOpenFileDialog } from '@nexgile/server-core/transport'
import { isValidWorkingDirectory } from '../../utils/path-validation'
import { notesEmptied, noteWritten } from './memory-tidy'
import { rememberModelPick } from './session-choice'
import { getThreadsService, threadsServiceStarted } from '../../threads/service'
import { normalizeModeProfiles } from '@nexgile/shared/modes'
import { invalidWorkspaceSetting } from './workspace-setting-values'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.workspace.SETTINGS_GET,
  RPC_CHANNELS.workspace.SETTINGS_UPDATE,
  RPC_CHANNELS.preferences.READ,
  RPC_CHANNELS.preferences.WRITE,
  RPC_CHANNELS.drafts.GET,
  RPC_CHANNELS.drafts.SET,
  RPC_CHANNELS.drafts.DELETE,
  RPC_CHANNELS.drafts.GET_ALL,
  RPC_CHANNELS.input.GET_AUTO_CAPITALISATION,
  RPC_CHANNELS.input.SET_AUTO_CAPITALISATION,
  RPC_CHANNELS.input.GET_SEND_MESSAGE_KEY,
  RPC_CHANNELS.input.SET_SEND_MESSAGE_KEY,
  RPC_CHANNELS.input.GET_SPELL_CHECK,
  RPC_CHANNELS.input.SET_SPELL_CHECK,
  RPC_CHANNELS.input.GET_PROMPT_SUGGESTIONS,
  RPC_CHANNELS.input.SET_PROMPT_SUGGESTIONS,
  RPC_CHANNELS.input.GET_AGENT_REACTIONS,
  RPC_CHANNELS.input.SET_AGENT_REACTIONS,
  RPC_CHANNELS.input.GET_PROMPT_HINTS,
  RPC_CHANNELS.input.SET_PROMPT_HINTS,
  RPC_CHANNELS.input.GET_VOICE_ENGINES,
  RPC_CHANNELS.input.TRANSCRIBE_VOICE,
  RPC_CHANNELS.power.GET_KEEP_AWAKE,
  RPC_CHANNELS.appearance.GET_RICH_TOOL_DESCRIPTIONS,
  RPC_CHANNELS.appearance.SET_RICH_TOOL_DESCRIPTIONS,
  RPC_CHANNELS.caching.GET_EXTENDED_PROMPT_CACHE,
  RPC_CHANNELS.caching.SET_EXTENDED_PROMPT_CACHE,
  RPC_CHANNELS.caching.GET_ENABLE_1M_CONTEXT,
  RPC_CHANNELS.caching.SET_ENABLE_1M_CONTEXT,
  RPC_CHANNELS.sessions.GET_MODEL,
  RPC_CHANNELS.sessions.SET_MODEL,
  RPC_CHANNELS.settings.GET_DEFAULT_THINKING_LEVEL,
  RPC_CHANNELS.settings.SET_DEFAULT_THINKING_LEVEL,
  RPC_CHANNELS.settings.GET_AUTO_COMPACT_WINDOW,
  RPC_CHANNELS.settings.SET_AUTO_COMPACT_WINDOW,
  RPC_CHANNELS.settings.GET_TERMINAL_COMMAND_TIMEOUT,
  RPC_CHANNELS.settings.SET_TERMINAL_COMMAND_TIMEOUT,
  RPC_CHANNELS.settings.GET_TERMINAL_PROFILES,
  RPC_CHANNELS.settings.SET_DEFAULT_TERMINAL_PROFILE,
  RPC_CHANNELS.settings.GET_NEW_SESSION_MODEL_CHOICE,
  RPC_CHANNELS.settings.SET_NEW_SESSION_MODEL_CHOICE,
  RPC_CHANNELS.settings.GET_MODEL_CHOICE,
  RPC_CHANNELS.settings.SET_MODEL_CHOICE,
  RPC_CHANNELS.settings.GET_SUBAGENT_MODEL,
  RPC_CHANNELS.settings.SET_SUBAGENT_MODEL,
  RPC_CHANNELS.settings.GET_HOOK_MODEL,
  RPC_CHANNELS.settings.SET_HOOK_MODEL,
  RPC_CHANNELS.settings.GET_INTENT_DETECTION,
  RPC_CHANNELS.settings.SET_INTENT_DETECTION,
  RPC_CHANNELS.settings.GET_DELEGATION_AUTO_APPROVALS,
  RPC_CHANNELS.settings.SET_DELEGATION_AUTO_APPROVALS,
  RPC_CHANNELS.settings.GET_AUTO_MODE,
  RPC_CHANNELS.settings.SET_AUTO_MODE,
  RPC_CHANNELS.settings.GET_SPINNER_VERBS,
  RPC_CHANNELS.settings.SET_SPINNER_VERBS,
  RPC_CHANNELS.settings.GET_SPEC_DEFAULT_WORKFLOW,
  RPC_CHANNELS.settings.SET_SPEC_DEFAULT_WORKFLOW,
  RPC_CHANNELS.tools.GET_BROWSER_TOOL_ENABLED,
  RPC_CHANNELS.tools.SET_BROWSER_TOOL_ENABLED,
  RPC_CHANNELS.tools.GET_CODE_GRAPH_SETTINGS,
  RPC_CHANNELS.tools.SET_CODE_GRAPH_ENABLED,
  RPC_CHANNELS.memory.GET_OVERVIEW,
  RPC_CHANNELS.memory.SET_SETTINGS,
  RPC_CHANNELS.memory.DELETE_ENTRY,
  RPC_CHANNELS.memory.GET_PROJECT,
  RPC_CHANNELS.memory.UPDATE_ENTRY,
  RPC_CHANNELS.memory.CLEAR_PROJECT,
  RPC_CHANNELS.tools.GET_COMPUTER_USE_SETTINGS,
  RPC_CHANNELS.tools.SET_COMPUTER_USE_SETTINGS,
  RPC_CHANNELS.tools.GET_COMPUTER_USE_STATUS,
  RPC_CHANNELS.settings.GET_NETWORK_PROXY,
  RPC_CHANNELS.settings.GET_BROWSER_SITE_POLICY,
  RPC_CHANNELS.settings.GET_MCP_APPROVED_ENV_VARS,
  RPC_CHANNELS.settings.SET_MCP_APPROVED_ENV_VARS,
  RPC_CHANNELS.dialog.OPEN_FOLDER,
  RPC_CHANNELS.agentIgnore.GET_SETTINGS,
  RPC_CHANNELS.agentIgnore.SET_SETTINGS,
  RPC_CHANNELS.agentIgnore.SAVE_GLOBAL_FILE,
  RPC_CHANNELS.rtk.GET_ENABLED,
  RPC_CHANNELS.rtk.SET_ENABLED,
  RPC_CHANNELS.rtk.GET_STATUS,
  RPC_CHANNELS.rtk.GET_GAIN,
] as const

export function registerSettingsHandlers(server: RpcServer, deps: HandlerDeps): void {
  // ============================================================
  // Settings - Default Thinking Level (App-Level)
  // ============================================================

  server.handle(RPC_CHANNELS.settings.GET_DEFAULT_THINKING_LEVEL, async () => {
    return getDefaultThinkingLevel()
  })

  server.handle(RPC_CHANNELS.settings.SET_DEFAULT_THINKING_LEVEL, async (_ctx, level: string) => {
    if (!isValidThinkingLevel(level)) {
      throw new Error(`Invalid thinking level: ${level}. Valid values: ${VALID_THINKING_LEVELS_LIST}`)
    }
    const success = setDefaultThinkingLevel(level)
    if (!success) {
      throw new Error('Failed to persist default thinking level')
    }
    return { success: true }
  })

  // Claude auto-compact window (tokens); null = the SDK default. Applies to new and restarted sessions.
  server.handle(RPC_CHANNELS.settings.GET_AUTO_COMPACT_WINDOW, async () => {
    const { getAutoCompactWindow } = await import('@nexgile/shared/config/storage')
    return getAutoCompactWindow() ?? null
  })

  server.handle(RPC_CHANNELS.settings.SET_AUTO_COMPACT_WINDOW, async (_ctx, tokens: number | null) => {
    if (tokens !== null && !(Number.isInteger(tokens) && tokens >= 100_000 && tokens <= 1_000_000)) {
      throw new Error(`Invalid auto-compact window: ${tokens}. Use 100000–1000000 tokens, or null for the default.`)
    }
    const { setAutoCompactWindow } = await import('@nexgile/shared/config/storage')
    setAutoCompactWindow(tokens)
  })

  // Terminal command timeout (KR-44), seconds; null = no limit. Read on every tool call, so it
  // applies to running sessions too.
  server.handle(RPC_CHANNELS.settings.GET_TERMINAL_COMMAND_TIMEOUT, async () => {
    const { getTerminalCommandTimeoutSeconds } = await import('@nexgile/shared/config/storage')
    return getTerminalCommandTimeoutSeconds()
  })

  server.handle(RPC_CHANNELS.settings.SET_TERMINAL_COMMAND_TIMEOUT, async (_ctx, seconds: number | null) => {
    const { setTerminalCommandTimeoutSeconds } = await import('@nexgile/shared/config/storage')
    setTerminalCommandTimeoutSeconds(seconds)
  })

  // Default terminal profile (#32): the installed shells and the choice (null = Automatic). New
  // terminals and new chats use it.
  server.handle(RPC_CHANNELS.settings.GET_TERMINAL_PROFILES, async () => {
    const { getDefaultTerminalProfileId } = await import('@nexgile/shared/config/storage')
    const { listTerminalProfiles } = await import('@nexgile/shared/terminal/default-profile')
    return {
      platform: process.platform,
      profiles: listTerminalProfiles().map(({ id, label, path, family }) => ({ id, label, path, family })),
      selected: getDefaultTerminalProfileId(),
    }
  })

  server.handle(RPC_CHANNELS.settings.SET_DEFAULT_TERMINAL_PROFILE, async (_ctx, id: string | null) => {
    const { setDefaultTerminalProfileId } = await import('@nexgile/shared/config/storage')
    const { isTerminalProfileId } = await import('@nexgile/shared/terminal/profiles')
    const { listTerminalProfiles } = await import('@nexgile/shared/terminal/default-profile')
    if (id !== null) {
      if (!isTerminalProfileId(id)) throw new Error(`Unknown terminal profile: ${String(id)}`)
      if (!listTerminalProfiles().some(profile => profile.id === id)) throw new Error(`Terminal profile not installed: ${id}`)
    }
    setDefaultTerminalProfileId(id)
  })

  // COW-04: a new chat starts on the last model and effort chosen ('last') or always on the defaults
  server.handle(RPC_CHANNELS.settings.GET_NEW_SESSION_MODEL_CHOICE, async () => {
    const { getNewSessionModelChoice } = await import('@nexgile/shared/config/storage')
    return getNewSessionModelChoice()
  })

  server.handle(RPC_CHANNELS.settings.SET_NEW_SESSION_MODEL_CHOICE, async (_ctx, choice: string) => {
    if (choice !== 'last' && choice !== 'default') throw new Error(`Invalid new session model choice: ${String(choice)}. Valid values: last, default`)
    const { setNewSessionModelChoice } = await import('@nexgile/shared/config/storage')
    setNewSessionModelChoice(choice)
  })

  // COW-04: the model and effort last picked, which new chats start on (null: none, the defaults stand)
  server.handle(RPC_CHANNELS.settings.GET_MODEL_CHOICE, async () => {
    const { getLastSessionChoice } = await import('@nexgile/shared/config/storage')
    return getLastSessionChoice() ?? null
  })

  // A pick in a model chip that has no chat of its own (the project chat's, for its coordinator or
  // a thread that has not started): saved as the default new chats start on, as a chat's pick is
  // (Claude Code saves a pick as the default). Chats already open keep their own.
  server.handle(RPC_CHANNELS.settings.SET_MODEL_CHOICE, async (_ctx, choice: { llmConnection?: unknown; model?: unknown; thinkingLevel?: unknown }) => {
    const { getLlmConnection } = await import('@nexgile/shared/config')
    const { rememberLastSessionChoice } = await import('@nexgile/shared/config/storage')
    const llmConnection = typeof choice?.llmConnection === 'string' && choice.llmConnection.trim() ? choice.llmConnection.trim() : undefined
    const connection = llmConnection ? getLlmConnection(llmConnection) : null
    if (!llmConnection || !connection) throw new Error(`Unknown AI connection: ${String(choice?.llmConnection)}`)
    const model = typeof choice?.model === 'string' && choice.model.trim() ? choice.model.trim().slice(0, 200) : undefined
    const thinkingLevel = choice?.thinkingLevel === undefined ? undefined : normalizeThinkingLevel(choice.thinkingLevel)
    if (choice?.thinkingLevel !== undefined && !thinkingLevel) throw new Error(`Invalid thinking level: ${String(choice.thinkingLevel)}`)
    // The effort is kept for its model too (Claude Code's modelSettings)
    const effortFor = model ?? connection.defaultModel
    rememberLastSessionChoice({
      llmConnection,
      model,
      ...(thinkingLevel ? { thinkingLevel, ...(effortFor ? { effortFor } : {}) } : {}),
    })
  })

  // Default model for Claude subagents; null = the session's model.
  server.handle(RPC_CHANNELS.settings.GET_SUBAGENT_MODEL, async () => {
    const { getSubagentModel } = await import('@nexgile/shared/config/storage')
    return getSubagentModel() ?? null
  })

  server.handle(RPC_CHANNELS.settings.SET_SUBAGENT_MODEL, async (_ctx, model: string | null) => {
    const { SUBAGENT_MODELS, setSubagentModel } = await import('@nexgile/shared/config/storage')
    if (model !== null && !(SUBAGENT_MODELS as readonly string[]).includes(model)) {
      throw new Error(`Invalid subagent model: ${model}. Valid values: ${SUBAGENT_MODELS.join(', ')}, or null`)
    }
    setSubagentModel(model as typeof SUBAGENT_MODELS[number] | null)
  })

  // Model of prompt and verifier hooks (MSH-13): 'fast' (the connection's utility model) or 'session'.
  server.handle(RPC_CHANNELS.settings.GET_HOOK_MODEL, async () => {
    const { getHookModel } = await import('@nexgile/shared/config/storage')
    return getHookModel()
  })

  server.handle(RPC_CHANNELS.settings.SET_HOOK_MODEL, async (_ctx, model: string | null) => {
    const { HOOK_MODELS, setHookModel } = await import('@nexgile/shared/config/storage')
    if (model !== null && !(HOOK_MODELS as readonly string[]).includes(model)) {
      throw new Error(`Invalid hook model: ${model}. Valid values: ${HOOK_MODELS.join(', ')}, or null`)
    }
    setHookModel(model as typeof HOOK_MODELS[number] | null)
  })

  // Smart intent detection: questions are answered without changes (default on).
  server.handle(RPC_CHANNELS.settings.GET_INTENT_DETECTION, async () => {
    const { getIntentDetectionEnabled } = await import('@nexgile/shared/config/storage')
    return getIntentDetectionEnabled()
  })

  server.handle(RPC_CHANNELS.settings.SET_INTENT_DETECTION, async (_ctx, enabled: boolean) => {
    if (typeof enabled !== 'boolean') throw new Error('Intent detection: expected true or false')
    const { setIntentDetectionEnabled } = await import('@nexgile/shared/config/storage')
    setIntentDetectionEnabled(enabled)
  })

  // Always allow mode switch / sub-tasks (the Coding Agent's alwaysAllowModeSwitch, alwaysAllowSubtasks; default off)
  server.handle(RPC_CHANNELS.settings.GET_DELEGATION_AUTO_APPROVALS, async () => {
    const { getDelegationAutoApprovals } = await import('@nexgile/shared/config/storage')
    return getDelegationAutoApprovals()
  })

  server.handle(RPC_CHANNELS.settings.SET_DELEGATION_AUTO_APPROVALS, async (_ctx, update: { modeSwitch?: unknown; subtasks?: unknown }) => {
    if (!update || typeof update !== 'object') throw new Error('Mode switch and sub-task approvals: expected { modeSwitch?, subtasks? }')
    const { setDelegationAutoApprovals } = await import('@nexgile/shared/config/storage')
    setDelegationAutoApprovals({
      ...(typeof update.modeSwitch === 'boolean' ? { modeSwitch: update.modeSwitch } : {}),
      ...(typeof update.subtasks === 'boolean' ? { subtasks: update.subtasks } : {}),
    })
  })

  // Auto mode's reviewer (Claude Code's auto mode; Cowork's Automatically approve)
  server.handle(RPC_CHANNELS.settings.GET_AUTO_MODE, async () => {
    const { getAutoModeSettings } = await import('@nexgile/shared/config/storage')
    return getAutoModeSettings()
  })

  server.handle(RPC_CHANNELS.settings.SET_AUTO_MODE, async (_ctx, update: unknown) => {
    if (!update || typeof update !== 'object') throw new Error('Auto mode: expected { connection?, model?, timeoutMs?, environmentNotes? }')
    const raw = update as Record<string, unknown>
    const { setAutoModeSettings } = await import('@nexgile/shared/config/storage')
    return setAutoModeSettings({
      ...('connection' in raw ? { connection: typeof raw.connection === 'string' ? raw.connection : null } : {}),
      ...('model' in raw ? { model: typeof raw.model === 'string' ? raw.model : null } : {}),
      ...('timeoutMs' in raw ? { timeoutMs: typeof raw.timeoutMs === 'number' ? raw.timeoutMs : null } : {}),
      ...(typeof raw.environmentNotes === 'string' ? { environmentNotes: raw.environmentNotes } : {}),
    })
  })

  // The live line's words while the agent works (Claude Code's spinnerVerbs: append to or replace its list)
  server.handle(RPC_CHANNELS.settings.GET_SPINNER_VERBS, async () => {
    const { getSpinnerVerbsSetting } = await import('@nexgile/shared/config/storage')
    return getSpinnerVerbsSetting() ?? null
  })

  server.handle(RPC_CHANNELS.settings.SET_SPINNER_VERBS, async (_ctx, value: unknown) => {
    if (value !== null && (typeof value !== 'object' || !Array.isArray((value as { verbs?: unknown }).verbs))) {
      throw new Error("Working words: expected { mode: 'append' | 'replace', verbs: string[] } or null")
    }
    const { setSpinnerVerbsSetting } = await import('@nexgile/shared/config/storage')
    return setSpinnerVerbsSetting(value as { mode: 'append' | 'replace'; verbs: string[] } | null) ?? null
  })

  // New spec workflow (the Coding Agent's specDefaultWorkflow; default "ask")
  server.handle(RPC_CHANNELS.settings.GET_SPEC_DEFAULT_WORKFLOW, async () => {
    const { getSpecDefaultWorkflow } = await import('@nexgile/shared/config/storage')
    return getSpecDefaultWorkflow()
  })

  server.handle(RPC_CHANNELS.settings.SET_SPEC_DEFAULT_WORKFLOW, async (_ctx, workflow: unknown) => {
    const { isSpecDefaultWorkflow } = await import('@nexgile/shared/modes')
    if (!isSpecDefaultWorkflow(workflow)) throw new Error('New spec workflow: expected ask, requirements-first, design-first or quick')
    const { setSpecDefaultWorkflow } = await import('@nexgile/shared/config/storage')
    setSpecDefaultWorkflow(workflow)
  })

  // ============================================================
  // Settings - Model (Session-Specific)
  // ============================================================

  // Get session-specific model
  server.handle(RPC_CHANNELS.sessions.GET_MODEL, async (_ctx, sessionId: string, _workspaceId: string): Promise<string | null> => {
    const session = await deps.sessionManager.getSession(sessionId)
    return session?.model ?? null
  })

  // Set session-specific model (and optionally connection)
  server.handle(RPC_CHANNELS.sessions.SET_MODEL, async (_ctx, sessionId: string, workspaceId: string, model: string | null, connection?: string) => {
    await deps.sessionManager.updateSessionModel(sessionId, workspaceId, model, connection)
    const session = await deps.sessionManager.getSession(sessionId)
    // COW-04: the next new chat starts on it; as Claude Code, the model brings back its last effort
    rememberModelPick(deps.sessionManager, session)
    // A thread's chat that moved: the thread's profile follows what it runs on now
    if (connection && session && threadsServiceStarted()) {
      getThreadsService().followSessionProfile(workspaceId, sessionId, { connection: session.llmConnection, model: session.model })
    }
    deps.platform.logger.info(`Session ${sessionId} model updated to: ${model}${connection ? ` (connection: ${connection})` : ''}`)
  })

  // Open native folder dialog for selecting working directory (routed to client)
  server.handle(RPC_CHANNELS.dialog.OPEN_FOLDER, async (ctx) => {
    const result = await requestClientOpenFileDialog(server, ctx.clientId, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Select Working Directory',
    })
    return result.canceled ? null : result.filePaths[0]
  })

  // ============================================================
  // Workspace Settings (per-workspace configuration)
  // ============================================================

  // Get workspace settings (model, permission mode, working directory, credential strategy)
  server.handle(RPC_CHANNELS.workspace.SETTINGS_GET, async (_ctx, workspaceId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) {
      deps.platform.logger.error(`Workspace not found: ${workspaceId}`)
      return null
    }

    // Load workspace config
    const { loadWorkspaceConfig } = await import('@nexgile/shared/workspaces')
    const config = loadWorkspaceConfig(workspace.rootPath)

    return {
      name: config?.name,
      model: config?.defaults?.model,
      permissionMode: config?.defaults?.permissionMode,
      cyclablePermissionModes: config?.defaults?.cyclablePermissionModes,
      thinkingLevel: normalizeThinkingLevel(config?.defaults?.thinkingLevel),
      codingMode: config?.defaults?.codingMode === true,
      workingDirectory: config?.defaults?.workingDirectory,
      localMcpEnabled: config?.localMcpServers?.enabled ?? true,
      defaultLlmConnection: config?.defaults?.defaultLlmConnection,
      enabledSourceSlugs: config?.defaults?.enabledSourceSlugs ?? [],
      chatStarters: config?.chatStarters ?? [],
      workflowsEnabled: config?.workflows?.enabled ?? true,
      // Profile per mode (MSH-04)
      modeProfiles: normalizeModeProfiles(config?.modeProfiles),
      lockProfileAcrossModes: config?.lockProfileAcrossModes === true,
    }
  })

  // Update a workspace setting
  server.handle(RPC_CHANNELS.workspace.SETTINGS_UPDATE, async (ctx, workspaceId: string, key: string, value: unknown) => {
    const workspace = getWorkspaceOrThrow(workspaceId)
    const normalizedValue = key === 'workingDirectory' && typeof value === 'string'
      ? value.trim()
      : value

    // Validate key is a known workspace setting
    const validKeys = ['name', 'model', 'enabledSourceSlugs', 'permissionMode', 'cyclablePermissionModes', 'thinkingLevel', 'codingMode', 'workingDirectory', 'localMcpEnabled', 'defaultLlmConnection', 'chatStarters', 'workflowsEnabled', 'lockProfileAcrossModes', 'modeProfiles']
    if (!validKeys.includes(key)) {
      throw new Error(`Invalid workspace setting key: ${key}. Valid keys: ${validKeys.join(', ')}`)
    }

    const invalid = invalidWorkspaceSetting(key, normalizedValue)
    if (invalid) throw new Error(invalid)

    // Validate defaultLlmConnection exists before saving
    if (key === 'defaultLlmConnection' && normalizedValue !== undefined && normalizedValue !== null) {
      const { getLlmConnection } = await import('@nexgile/shared/config/storage')
      if (!getLlmConnection(normalizedValue as string)) {
        throw new Error(`LLM connection "${normalizedValue}" not found`)
      }
    }

    if (key === 'workingDirectory' && normalizedValue !== undefined && normalizedValue !== null) {
      const validation = isValidWorkingDirectory(String(normalizedValue))
      if (!validation.valid) {
        throw new Error(validation.reason!)
      }
    }

    const { CHOSEN_CYCLE_VERSION, loadWorkspaceConfig, saveWorkspaceConfig } = await import('@nexgile/shared/workspaces')
    const config = loadWorkspaceConfig(workspace.rootPath)
    if (!config) {
      throw new Error(`Failed to load workspace config: ${workspaceId}`)
    }

    // Handle 'name' specially - it's a top-level config property, not in defaults
    if (key === 'name') {
      config.name = String(normalizedValue).trim()
    } else if (key === 'localMcpEnabled') {
      // Store in localMcpServers.enabled (top-level, not in defaults)
      config.localMcpServers = config.localMcpServers || { enabled: true }
      config.localMcpServers.enabled = Boolean(normalizedValue)
    } else if (key === 'codingMode') {
      // Stored only when on, so workspaces that never enable it keep an unchanged config
      config.defaults = config.defaults || {}
      if (normalizedValue === true) config.defaults.codingMode = true
      else delete config.defaults.codingMode
    } else if (key === 'workflowsEnabled') {
      // Top-level; stored only when off, so workspaces that never change it keep an unchanged config
      if (normalizedValue === false) config.workflows = { enabled: false }
      else delete config.workflows
    } else if (key === 'lockProfileAcrossModes') {
      // Top-level; stored only when on, so workspaces that never lock keep an unchanged config
      if (normalizedValue === true) config.lockProfileAcrossModes = true
      else delete config.lockProfileAcrossModes
    } else if (key === 'modeProfiles') {
      // Profile per mode (MSH-04), set from Settings → Modes → API Configuration (MSH-05)
      const profiles = normalizeModeProfiles(normalizedValue)
      if (Object.keys(profiles).length > 0) config.modeProfiles = profiles
      else delete config.modeProfiles
    } else if (key === 'chatStarters') {
      // Top-level field, not in defaults
      config.chatStarters = (normalizedValue as Array<{ label: string; prompt: string }> | undefined) ?? []
    } else {
      // Update the setting in defaults
      config.defaults = config.defaults || {}
      ;(config.defaults as Record<string, unknown>)[key] = normalizedValue
      if (key === 'cyclablePermissionModes') config.permissionDefaultsVersion = CHOSEN_CYCLE_VERSION
    }

    // Save the config
    saveWorkspaceConfig(workspace.rootPath, config)
    // who made the change has it on the screen already
    pushTyped(server, RPC_CHANNELS.workspace.SETTINGS_CHANGED, { to: 'all', exclude: ctx.clientId }, workspace.id)
    deps.platform.logger.info(`Workspace setting updated: ${key} = ${JSON.stringify(normalizedValue)}`)
  })

  // ============================================================
  // User Preferences
  // ============================================================

  // Read user preferences file
  server.handle(RPC_CHANNELS.preferences.READ, async () => {
    const path = getPreferencesPath()
    if (!existsSync(path)) {
      return { content: '{}', exists: false, path }
    }
    return { content: readFileSync(path, 'utf-8'), exists: true, path }
  })

  // Write user preferences file (validates JSON before saving)
  server.handle(RPC_CHANNELS.preferences.WRITE, async (_, content: string) => {
    try {
      JSON.parse(content) // Validate JSON
      const path = getPreferencesPath()
      mkdirSync(dirname(path), { recursive: true })
      saveFileSync(path, content)
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  // ============================================================
  // Session Drafts (persisted input text): in a cloud workspace each member's own (`authorOf`)
  // ============================================================

  // Get draft for a session (text + attachment refs)
  server.handle(RPC_CHANNELS.drafts.GET, async (ctx, sessionId: string) => {
    return getSessionDraft(sessionId, authorOf(ctx.principal)?.id)
  })

  // Set draft for a session (empty drafts are cleared)
  server.handle(RPC_CHANNELS.drafts.SET, async (ctx, sessionId: string, draft: import('@nexgile/shared/config').SessionDraft) => {
    setSessionDraft(sessionId, draft, authorOf(ctx.principal)?.id)
  })

  // Delete draft for a session
  server.handle(RPC_CHANNELS.drafts.DELETE, async (ctx, sessionId: string) => {
    deleteSessionDraft(sessionId, authorOf(ctx.principal)?.id)
  })

  // Get all drafts (for loading on app start)
  server.handle(RPC_CHANNELS.drafts.GET_ALL, async (ctx) => {
    return getAllSessionDrafts(authorOf(ctx.principal)?.id)
  })

  // ============================================================
  // Input Settings
  // ============================================================

  // Get auto-capitalisation setting
  const broadcastInputSettings = async () => {
    const { getAutoCapitalisation, getSpellCheck, getSendMessageKey, getPromptHintsEnabled } = await import('@nexgile/shared/config/storage')
    server.push(RPC_CHANNELS.input.SETTINGS_CHANGED, { to: 'all' }, {
      autoCapitalisation: getAutoCapitalisation(),
      spellCheck: getSpellCheck(),
      sendMessageKey: getSendMessageKey(),
      promptHints: getPromptHintsEnabled(),
    })
  }

  server.handle(RPC_CHANNELS.input.GET_AUTO_CAPITALISATION, async () => {
    const { getAutoCapitalisation } = await import('@nexgile/shared/config/storage')
    return getAutoCapitalisation()
  })

  // Set auto-capitalisation setting
  server.handle(RPC_CHANNELS.input.SET_AUTO_CAPITALISATION, async (_ctx, enabled: boolean) => {
    const { setAutoCapitalisation } = await import('@nexgile/shared/config/storage')
    setAutoCapitalisation(enabled)
    await broadcastInputSettings()
  })

  // Get send message key setting
  server.handle(RPC_CHANNELS.input.GET_SEND_MESSAGE_KEY, async () => {
    const { getSendMessageKey } = await import('@nexgile/shared/config/storage')
    return getSendMessageKey()
  })

  // Set send message key setting
  server.handle(RPC_CHANNELS.input.SET_SEND_MESSAGE_KEY, async (_ctx, key: 'enter' | 'cmd-enter') => {
    const { setSendMessageKey } = await import('@nexgile/shared/config/storage')
    setSendMessageKey(key)
    await broadcastInputSettings()
  })

  // Get spell check setting
  server.handle(RPC_CHANNELS.input.GET_SPELL_CHECK, async () => {
    const { getSpellCheck } = await import('@nexgile/shared/config/storage')
    return getSpellCheck()
  })

  // Set spell check setting
  server.handle(RPC_CHANNELS.input.SET_SPELL_CHECK, async (_ctx, enabled: boolean) => {
    const { setSpellCheck } = await import('@nexgile/shared/config/storage')
    setSpellCheck(enabled)
    await broadcastInputSettings()
  })

  // Suggest next message: the grey guess in the empty message box after a reply
  server.handle(RPC_CHANNELS.input.GET_PROMPT_SUGGESTIONS, async () => {
    const { getPromptSuggestionsEnabled } = await import('@nexgile/shared/config/storage')
    return getPromptSuggestionsEnabled()
  })

  server.handle(RPC_CHANNELS.input.SET_PROMPT_SUGGESTIONS, async (_ctx, enabled: boolean) => {
    const { setPromptSuggestionsEnabled } = await import('@nexgile/shared/config/storage')
    setPromptSuggestionsEnabled(enabled)
  })

  // Agent reactions: the agent reacts to the person's messages with one emoji
  server.handle(RPC_CHANNELS.input.GET_AGENT_REACTIONS, async () => {
    const { getAgentReactionsEnabled } = await import('@nexgile/shared/config/storage')
    return getAgentReactionsEnabled()
  })

  server.handle(RPC_CHANNELS.input.SET_AGENT_REACTIONS, async (_ctx, enabled: boolean) => {
    const { setAgentReactionsEnabled } = await import('@nexgile/shared/config/storage')
    setAgentReactionsEnabled(enabled)
  })

  // Hints for a first message that leaves out something important (EVR-6)
  server.handle(RPC_CHANNELS.input.GET_PROMPT_HINTS, async () => {
    const { getPromptHintsEnabled } = await import('@nexgile/shared/config/storage')
    return getPromptHintsEnabled()
  })

  server.handle(RPC_CHANNELS.input.SET_PROMPT_HINTS, async (_ctx, enabled: boolean) => {
    const { setPromptHintsEnabled } = await import('@nexgile/shared/config/storage')
    setPromptHintsEnabled(enabled)
    await broadcastInputSettings()
  })

  // Voice input: the connections that can transcribe speech (the mic's menu)
  let speechless: import('@nexgile/server-core/services').SpeechlessAddresses | undefined
  const speechlessAddresses = async () => {
    const { SpeechlessAddresses } = await import('@nexgile/server-core/services')
    return speechless ??= new SpeechlessAddresses()
  }

  server.handle(RPC_CHANNELS.input.GET_VOICE_ENGINES, async (ctx) => {
    const { getLlmConnections, getDefaultLlmConnection } = await import('@nexgile/shared/config')
    const { dictationPlace, listVoiceEngines, voiceMeter, withBudgetEnds } = await import('@nexgile/server-core/services')
    const connections = getLlmConnections()
    return withBudgetEnds(listVoiceEngines(connections, getDefaultLlmConnection(), await speechlessAddresses(), dictationPlace()), connections, authorOf(ctx.principal)?.id ?? null, voiceMeter())
  })

  // Voice input: one recording to text, through the chosen connection's speech-to-text endpoint
  server.handle(RPC_CHANNELS.input.TRANSCRIBE_VOICE, async (ctx, request: import('@nexgile/server-core/services').VoiceTranscriptionRequest) => {
    const { getLlmConnections, getDefaultLlmConnection } = await import('@nexgile/shared/config')
    const { getCredentialManager } = await import('@nexgile/shared/credentials')
    const { dictationPlace, transcribeVoice, voiceMeter } = await import('@nexgile/server-core/services')
    const result = await transcribeVoice(request ?? { audioBase64: '', mimeType: '' }, {
      connections: getLlmConnections(),
      defaultSlug: getDefaultLlmConnection(),
      getApiKey: slug => getCredentialManager().getLlmApiKey(slug),
      speechless: await speechlessAddresses(),
      place: dictationPlace(),
      person: authorOf(ctx.principal)?.id ?? null,
      meter: voiceMeter(),
    })
    if (!result.ok) deps.platform.logger.warn(`[voice] transcription failed (${result.code}): ${result.message}`)
    return result
  })

  // ============================================================
  // Power Settings
  // ============================================================

  // Get keep awake while running setting
  server.handle(RPC_CHANNELS.power.GET_KEEP_AWAKE, async () => {
    const { getKeepAwakeWhileRunning } = await import('@nexgile/shared/config/storage')
    return getKeepAwakeWhileRunning()
  })

  // ============================================================
  // Appearance Settings
  // ============================================================

  // Get rich tool descriptions setting
  server.handle(RPC_CHANNELS.appearance.GET_RICH_TOOL_DESCRIPTIONS, async () => {
    const { getRichToolDescriptions } = await import('@nexgile/shared/config/storage')
    return getRichToolDescriptions()
  })

  // Set rich tool descriptions setting
  server.handle(RPC_CHANNELS.appearance.SET_RICH_TOOL_DESCRIPTIONS, async (_ctx, enabled: boolean) => {
    const { setRichToolDescriptions } = await import('@nexgile/shared/config/storage')
    setRichToolDescriptions(enabled)
  })

  // ============================================================
  // Prompt Caching Settings
  // ============================================================

  // Get extended prompt cache (1h TTL) setting
  server.handle(RPC_CHANNELS.caching.GET_EXTENDED_PROMPT_CACHE, async () => {
    const { getExtendedPromptCache } = await import('@nexgile/shared/config/storage')
    return getExtendedPromptCache()
  })

  // Set extended prompt cache (1h TTL) setting
  server.handle(RPC_CHANNELS.caching.SET_EXTENDED_PROMPT_CACHE, async (_ctx, enabled: boolean) => {
    const { setExtendedPromptCache } = await import('@nexgile/shared/config/storage')
    setExtendedPromptCache(enabled)
  })

  // Get 1M context window setting
  server.handle(RPC_CHANNELS.caching.GET_ENABLE_1M_CONTEXT, async () => {
    const { getEnable1MContext } = await import('@nexgile/shared/config/storage')
    return getEnable1MContext()
  })

  // Set 1M context window setting
  server.handle(RPC_CHANNELS.caching.SET_ENABLE_1M_CONTEXT, async (_ctx, enabled: boolean) => {
    const { setEnable1MContext } = await import('@nexgile/shared/config/storage')
    setEnable1MContext(enabled)
  })

  // ============================================================
  // Agent ignore files (E6-4)
  // ============================================================

  // Which ignore files the agent honours, plus the global ignore file's content
  server.handle(RPC_CHANNELS.agentIgnore.GET_SETTINGS, async () => {
    const { getAgentIgnoreSettings } = await import('@nexgile/shared/config/storage')
    const { readAgentIgnoreSettingsView } = await import('@nexgile/shared/ignore')
    return readAgentIgnoreSettingsView(getAgentIgnoreSettings())
  })

  // Update the ignore file names and/or the global file toggle
  server.handle(RPC_CHANNELS.agentIgnore.SET_SETTINGS, async (_ctx, patch: { files?: unknown; globalFile?: unknown }) => {
    const { setAgentIgnoreSettings } = await import('@nexgile/shared/config/storage')
    const { readAgentIgnoreSettingsView } = await import('@nexgile/shared/ignore')
    return readAgentIgnoreSettingsView(setAgentIgnoreSettings(patch ?? {}))
  })

  // Write the global ignore file (<config dir>/nexgileignore)
  server.handle(RPC_CHANNELS.agentIgnore.SAVE_GLOBAL_FILE, async (_ctx, content: string) => {
    const { getAgentIgnoreSettings } = await import('@nexgile/shared/config/storage')
    const { readAgentIgnoreSettingsView, writeGlobalIgnoreFile } = await import('@nexgile/shared/ignore')
    writeGlobalIgnoreFile(typeof content === 'string' ? content : '')
    return readAgentIgnoreSettingsView(getAgentIgnoreSettings())
  })

  // ============================================================
  // RTK Token-Optimization Settings
  // ============================================================

  // Get rtk Bash-output compression setting
  server.handle(RPC_CHANNELS.rtk.GET_ENABLED, async () => {
    const { getRtkEnabled } = await import('@nexgile/shared/config/storage')
    return getRtkEnabled()
  })

  // Set rtk Bash-output compression setting
  server.handle(RPC_CHANNELS.rtk.SET_ENABLED, async (_ctx, enabled: boolean) => {
    const { setRtkEnabled } = await import('@nexgile/shared/config/storage')
    setRtkEnabled(enabled)
  })

  // Detect rtk installation (used by Settings UI to swap install prompt ↔ toggle)
  server.handle(RPC_CHANNELS.rtk.GET_STATUS, async (_ctx, opts?: { forceRecheck?: boolean }) => {
    const { getRtkStatus } = await import('@nexgile/shared/agent')
    return getRtkStatus(opts)
  })

  // Token-savings summary from `rtk gain --format json` (efficiency meter)
  server.handle(RPC_CHANNELS.rtk.GET_GAIN, async () => {
    const { getRtkGain } = await import('@nexgile/shared/agent')
    return getRtkGain()
  })

  // ============================================================
  // Tools Settings
  // ============================================================

  server.handle(RPC_CHANNELS.tools.GET_BROWSER_TOOL_ENABLED, async () => {
    const { getBrowserToolEnabled } = await import('@nexgile/shared/config/storage')
    return getBrowserToolEnabled()
  })

  server.handle(RPC_CHANNELS.tools.SET_BROWSER_TOOL_ENABLED, async (_ctx, enabled: boolean) => {
    const { setBrowserToolEnabled } = await import('@nexgile/shared/config/storage')
    setBrowserToolEnabled(enabled)
  })

  // The code graph tools: on/off, shown only where this host can keep code graphs
  server.handle(RPC_CHANNELS.tools.GET_CODE_GRAPH_SETTINGS, async () => {
    const { getCodeGraphEnabled, isCodeGraphAvailable } = await import('@nexgile/shared/code-graph')
    return { available: isCodeGraphAvailable(), enabled: getCodeGraphEnabled() }
  })

  server.handle(RPC_CHANNELS.tools.SET_CODE_GRAPH_ENABLED, async (_ctx, enabled: boolean) => {
    if (typeof enabled !== 'boolean') throw new Error('enabled must be a boolean')
    const { setCodeGraphEnabled } = await import('@nexgile/shared/code-graph')
    setCodeGraphEnabled(enabled)
    // Off: a build ends and the graphs are deleted; they are made again when it is turned on and asked about
    if (!enabled) (await import('../../services/code-graph')).getCodeGraphAccess()?.graphs.clear()
  })

  // Computer use: on/off, background-window vs Full control, allowed and blocked apps
  server.handle(RPC_CHANNELS.tools.GET_COMPUTER_USE_SETTINGS, async () => {
    const { getComputerUseSettings } = await import('@nexgile/shared/computer-use')
    return getComputerUseSettings()
  })

  server.handle(RPC_CHANNELS.tools.SET_COMPUTER_USE_SETTINGS, async (_ctx, patch: Partial<import('@nexgile/shared/computer-use/types').ComputerUseSettings>) => {
    const { setComputerUseSettings } = await import('@nexgile/shared/computer-use')
    return setComputerUseSettings(patch ?? {})
  })

  // Whether it can work on this machine (Settings shows what is missing); never opens an OS prompt
  server.handle(RPC_CHANNELS.tools.GET_COMPUTER_USE_STATUS, async () => {
    return deps.sessionManager.getComputerUseStatus()
  })

  // ============================================================
  // Memory (Settings → Memory: KR-104, KR-105, CW-45)
  // ============================================================

  // Memory view: settings, global (account) memory and each project's memory, read fresh
  // from disk on every call (the view's Refresh button calls it again).
  server.handle(RPC_CHANNELS.memory.GET_OVERVIEW, async (_ctx, workspaceId: string | null) => {
    const { getMemoryOverview } = await import('@nexgile/shared/memory')
    const workspace = workspaceId ? getWorkspaceByNameOrId(workspaceId) : null
    return getMemoryOverview(workspace?.rootPath)
  })

  server.handle(RPC_CHANNELS.memory.SET_SETTINGS, async (
    _ctx,
    _workspaceId: string | null,
    patch: Partial<import('@nexgile/shared/memory').MemorySettings>,
  ) => {
    const { setMemorySettings } = await import('@nexgile/shared/memory')
    return setMemorySettings(patch ?? {})
  })

  server.handle(RPC_CHANNELS.memory.DELETE_ENTRY, async (
    _ctx,
    workspaceId: string | null,
    input: { scope: import('@nexgile/shared/memory').MemoryScope; id: string; projectId?: string },
  ) => {
    if (!input || typeof input.id !== 'string' || (input.scope !== 'global' && input.scope !== 'project')) {
      throw new Error('Invalid memory entry')
    }
    const { deleteMemoryEntry } = await import('@nexgile/shared/memory')
    const workspace = workspaceId ? getWorkspaceByNameOrId(workspaceId) : null
    return deleteMemoryEntry(workspace?.rootPath, input)
  })

  // Memory section of a project's page (PRJ-03): its entries, edit, clear. The project is
  // named by id, so a call can only ever read or change that one project's MEMORY.md.
  server.handle(RPC_CHANNELS.memory.GET_PROJECT, async (_ctx, workspaceId: string, projectId: string) => {
    if (typeof projectId !== 'string' || !projectId) throw new Error('Invalid project')
    const { getProjectMemoryView } = await import('@nexgile/shared/memory')
    const workspace = getWorkspaceByNameOrId(workspaceId)
    return workspace ? getProjectMemoryView(workspace.rootPath, projectId) : null
  })

  server.handle(RPC_CHANNELS.memory.UPDATE_ENTRY, async (
    ctx,
    workspaceId: string,
    // `putBack`: the note was deleted while the person changed it, and they keep their words as a note of their own
    input: { projectId: string; id: string; content: string; putBack?: boolean },
  ) => {
    if (!input || typeof input.projectId !== 'string' || typeof input.id !== 'string' || typeof input.content !== 'string') {
      throw new Error('Invalid memory entry')
    }
    const { updateMemoryEntry } = await import('@nexgile/shared/memory')
    const workspace = getWorkspaceByNameOrId(workspaceId)
    const entry = updateMemoryEntry(workspace?.rootPath, input)
    if (entry) noteWritten(workspaceId, input.projectId, entry.id, ctx.principal)
    return entry
  })

  server.handle(RPC_CHANNELS.memory.CLEAR_PROJECT, async (_ctx, workspaceId: string, projectId: string) => {
    if (typeof projectId !== 'string' || !projectId) throw new Error('Invalid project')
    const { clearProjectMemoryById } = await import('@nexgile/shared/memory')
    const workspace = getWorkspaceByNameOrId(workspaceId)
    const count = clearProjectMemoryById(workspace?.rootPath, projectId)
    notesEmptied(workspaceId, projectId)
    return count
  })

  // ============================================================
  // Network Proxy Settings
  // ============================================================

  // Get network proxy settings
  server.handle(RPC_CHANNELS.settings.GET_NETWORK_PROXY, async () => {
    const { getNetworkProxySettings } = await import('@nexgile/shared/config/storage')
    return getNetworkProxySettings()
  })

  // Built-in browser site allow-list / block-list (issue #16). Saving is GUI-only: the Electron
  // main process enforces it on the browser session.
  server.handle(RPC_CHANNELS.settings.GET_BROWSER_SITE_POLICY, async () => {
    const { getBrowserSitePolicy } = await import('@nexgile/shared/config/storage')
    return getBrowserSitePolicy()
  })

  // Approved variables for ${VAR} expansion in MCP source config (issue #17). New connections
  // read the list when they start; null resets it to the default list.
  server.handle(RPC_CHANNELS.settings.GET_MCP_APPROVED_ENV_VARS, async () => {
    const { getMcpApprovedEnvVarSettings } = await import('@nexgile/shared/config/storage')
    return getMcpApprovedEnvVarSettings()
  })

  server.handle(RPC_CHANNELS.settings.SET_MCP_APPROVED_ENV_VARS, async (_ctx, variables: string[] | null) => {
    const { setMcpApprovedEnvVars } = await import('@nexgile/shared/config/storage')
    const saved = setMcpApprovedEnvVars(variables)
    deps.platform.logger.info(`MCP config variables: ${saved.isDefault ? 'default list' : `${saved.variables.length} approved`}`)
    return saved
  })
}
