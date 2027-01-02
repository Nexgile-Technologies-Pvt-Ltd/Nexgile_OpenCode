// Export ClaudeAgent (renamed from CraftAgent) and backward-compatible aliases
export * from './claude-agent.ts';
export * from './conversation-summary.ts';
export { setSideUsageListener, type SideTokens, type SideUsage } from './side-usage.ts';

// Export PiAgent for direct use
export { PiAgent, PiBackend } from './pi-agent.ts';
export * from './errors.ts';
export * from './options.ts';

// Export session-scoped-tools - tools scoped to a specific session
export {
  // Session-scoped tools provider
  getSessionScopedTools,
  cleanupSessionScopedTools,
  // Plan file management
  getSessionPlansDir,
  getLastPlanFilePath,
  clearPlanFileState,
  isPathInPlansDir,
  // Callback registry for session-scoped tool notifications
  registerSessionScopedToolCallbacks,
  unregisterSessionScopedToolCallbacks,
  mergeSessionScopedToolCallbacks,
  getSessionScopedToolCallbacks,
  setOfficeToolCallbacks,
  getOfficeToolCallbacks,
  setThreadReportCallbacks,
  getThreadReportCallbacks,
  isThreadSession,
  threadHasRunSteps,
  threadLooksIntoAlarm,
  threadMeasures,
  sessionReadsReviews,
  threadTriesOut,
  setTryOutCallbacks,
  getTryOutCallbacks,
  sessionTriesOut,
  setSessionUnwatched,
  isUnwatchedSession,
  setSessionForSpecsAgent,
  isSpecsAgentSession,
  mistakeLimitOf,
  SPECS_AGENT_MISTAKE_LIMIT,
  setSessionKeptApart,
  isSessionKeptApart,
  setSessionPromptOnly,
  isPromptOnlySession,
  setSessionVerbatim,
  isVerbatimSession,
  setSessionReadScope,
  getSessionReadScope,
  setSessionHelpers,
  getSessionHelpers,
  setSessionIsHelper,
  getSessionAsHelper,
  setDelegatedCompletionCallbacks,
  getDelegatedCompletionCallbacks,
  isDelegatedTaskSession,
  setDelegatedTurnCap,
  noteDelegatedModelTurn,
  isDelegatedTurnCapReached,
  setThreadCommandEnv,
  getThreadCommandEnv,
  setThreadMergeGrant,
  getThreadMergeGrant,
  setThreadApprovals,
  getThreadApprovals,
  setThreadBranches,
  getThreadBranches,
  lookAtThreadBranches,
  setThreadFolderAccess,
  getThreadFolderAccess,
  setThreadReviewRequest,
  getThreadReviewRequest,
  forgetThreadSessions,
  type ThreadReviewRequest,
  type SessionReadScope,
  // Types
  type SessionScopedToolCallbacks,
  type BrowserPaneFns,
  // Auth request types (unified auth flow)
  type AuthRequest,
  type AuthRequestType,
  type AuthResult,
  type CredentialAuthRequest,
  type McpOAuthAuthRequest,
  type GoogleOAuthAuthRequest,
  type SlackOAuthAuthRequest,
  type MicrosoftOAuthAuthRequest,
  type CredentialInputMode,
} from './session-scoped-tools.ts';

// Export mode-manager - Centralized mode management
export {
  // Permission Mode API (primary)
  getPermissionMode,
  setPermissionMode,
  cyclePermissionMode,
  subscribeModeChanges,
  PERMISSION_MODE_ORDER,
  DEFAULT_PERMISSION_MODES,
  PERMISSION_MODE_CONFIG,
  availablePermissionModes,
  PERMISSION_MODE_PICKER_ORDER,
  permissionModeCycle,
  isManualPermissionMode,
  planExecutionMode,
  parsePermissionMode,
  isAutonomousPermissionMode,
  isPermissionMode,
  clampPermissionMode,
  type PermissionMode,
  getModeState,
  hydratePreviousPermissionMode,
  getPermissionModeDiagnostics,
  initializeModeState,
  cleanupModeState,
  // Tool blocking (centralized)
  shouldAllowToolInMode,
  isReadOnlyMcpToolWithConfig,
  blockWithReason,
  // Session state (lightweight per-message injection)
  getSessionState,
  formatSessionState,
  // Mode manager singleton (for advanced use cases)
  modeManager,
  // Default Explore mode patterns (for UI display)
  SAFE_MODE_CONFIG,
  // Types
  type ModeState,
  type ModeCallbacks,
  type ModeConfig,
  type PermissionModeChangedBy,
} from './mode-manager.ts';
export { noteToolsThatChange, saysItChanges } from './tools-that-change.ts';

// Export plan types and permission mode messages
export type { Plan, PlanStep, PlanState, PlanReviewRequest, PlanReviewResult } from './plan-types.ts';
export { PERMISSION_MODE_MESSAGES, PERMISSION_MODE_PROMPTS } from './plan-types.ts';

// Smart intent detection (question vs action) - browser-safe
export {
  detectMessageIntent,
  isConfidentQuestion,
  INTENT_QUESTION_MIN_CONFIDENCE,
  QUESTION_TURN_REMINDER,
  type MessageIntent,
  type IntentDetection,
} from './intent.ts';

// Export thinking-levels - extended reasoning configuration
export {
  type ThinkingLevel,
  type ThinkingLevelDefinition,
  THINKING_LEVELS,
  DEFAULT_THINKING_LEVEL,
  getThinkingTokens,
  getThinkingLevelNameKey,
  isValidThinkingLevel,
} from './thinking-levels.ts';

// Export permissions-config - customizable permissions per workspace/source (permissions.json)
export {
  // Parser and validation
  parsePermissionsJson,
  validatePermissionsConfig,
  PermissionsConfigSchema,
  // Storage functions
  loadWorkspacePermissionsConfig,
  loadSourcePermissionsConfig,
  getWorkspacePermissionsPath,
  getSourcePermissionsPath,
  // Raw load/save (for CLI CRUD)
  loadRawWorkspacePermissions,
  loadRawSourcePermissions,
  saveWorkspacePermissions,
  saveSourcePermissions,
  // Permission rules (issue #13)
  addPermissionRule,
  setConnectorToolRule,
  setWorkspacePermissionPreset,
  removePermissionRule,
  // App-level default permissions (at ~/.nexgile-opencode/permissions/)
  getAppPermissionsDir,
  ensureDefaultPermissions,
  loadDefaultPermissions,
  // Cache singleton
  permissionsConfigCache,
  // Types
  type ApiEndpointRule,
  type CompiledApiEndpointRule,
  type PermissionsCustomConfig,
  type PermissionsConfigFile,
  type MergedPermissionsConfig,
  type PermissionsContext,
} from './permissions-config.ts';
export {
  PERMISSION_PRESET_RULES,
  describePermissionRule,
  evaluatePermissionRules,
  suggestDenyRule,
  type CompiledPermissionRule,
  type PermissionRuleDecision,
  permissionRuleBlockReason,
} from './core/permission-rules.ts';
export { protectedPathReason } from './core/always-ask.ts';

// Export BaseAgent - shared abstract class for all agent backends
export {
  BaseAgent,
  // Mini agent configuration (centralized for all backends)
  type MiniAgentConfig,
  MINI_AGENT_TOOLS,
  MINI_AGENT_MCP_KEYS,
} from './base-agent.ts';

// Export backend abstraction - unified interface for AI agents
// This module enables switching between Claude (Anthropic) and Pi agents
export {
  // Factory (createAgent is the preferred name, createBackend is kept for backward compat)
  createBackend,
  createAgent,
  detectProvider,
  getAvailableProviders,
  // Types
  type AgentBackend,
  type AgentProvider,
  type BackendConfig,
  type PermissionCallback,
  type PlanCallback,
  type AuthCallback,
  type SourceChangeCallback,
  type SourceActivationCallback,
  type ChatOptions,
  type RecoveryMessage,
  type SdkMcpServerConfig as BackendMcpServerConfig,
  // Enums
  AbortReason as BackendAbortReason,
} from './backend/index.ts';

// Export core utilities for shared agent logic
export * from './core/index.ts';

// The output limit of side requests with a short answer (auto mode's review, a thread's check)
export { LLM_QUERY_CLEANUP_MS, LONG_SIDE_REQUEST_MAX_TOKENS, NO_ANSWER_WITHIN_LIMIT, SIDE_REQUEST_MAX_TOKENS, type LLMQueryOptions, type LLMQueryResult } from './llm-tool.ts';

// Export browser tool name normalization helpers
export {
  LEGACY_BROWSER_TOOL_ALIASES,
  normalizeCanonicalBrowserToolName,
  normalizeBrowserToolName,
  isCanonicalBrowserToolName,
  isBrowserToolNameOrAlias,
} from './browser-tool-names.ts';

// Keep passwords typed with browser_tool fill out of stored tool inputs
export {
  passwordFillRefs,
  redactBrowserToolInput,
  redactBrowserPasswordFills,
} from './browser-tool-redaction.ts';

// Export PowerShell validator root setter (for Electron startup on Windows)
export { setPowerShellValidatorRoot } from './powershell-validator.ts';

// WS2 keep-alive: shared flag resolver + pushable streaming-input utility.
export {
  resolveKeepBackgroundTasksAlive,
  createPushableInputStream,
  type PushableInputStream,
} from './backend/claude/persistent-input.ts';

// Guarded-mode risk check seam (the host implements the check; see core/guarded-mode.ts)
export type { GuardedModeCheck, GuardedModeCall, GuardedModeRisk, GuardedModeVerdict } from './core/guarded-mode.ts';
// Subagent model choice seam (Settings default + optional host picker; see core/subagent-model.ts)
export type { SubagentModelPicker, SubagentTask } from './core/subagent-model.ts';

// Threads in auto mode: refusals for prompts nobody will answer (computer use asks from the session layer)
export { threadAutoModeRefusal } from './core/thread-approval-rules.ts';
