// =============================================================================
// Protocol re-exports (channels, DTOs, events, wire types)
// =============================================================================
export * from '@nexgile/shared/protocol'

// =============================================================================
// Package re-exports (convenience for renderer imports)
// =============================================================================

// Core types
import type {
  Message as CoreMessage,
  MessageRole as CoreMessageRole,
  TypedError,
  TokenUsage as CoreTokenUsage,
  WorkspaceInfo as CoreWorkspaceInfo,
  Workspace as CoreWorkspace,
  SessionMetadata as CoreSessionMetadata,
  StoredAttachment as CoreStoredAttachment,
  ContentBadge,
  ToolDisplayMeta,
  AnnotationV1,
} from '@nexgile/core/types';

// Mode types from dedicated subpath export (avoids pulling in SDK)
import type { PermissionMode } from '@nexgile/shared/agent/modes';
export type { PermissionMode };
export { PERMISSION_MODE_CONFIG } from '@nexgile/shared/agent/modes';

// Thinking level types
import type { ThinkingLevel } from '@nexgile/shared/agent/thinking-levels';
import type { ProfileErrorCode } from '@nexgile/shared/config/profile-settings';
export type { ThinkingLevel };
export { THINKING_LEVELS, DEFAULT_THINKING_LEVEL } from '@nexgile/shared/agent/thinking-levels';

export type {
  CoreMessage as Message,
  CoreMessageRole as MessageRole,
  TypedError,
  CoreTokenUsage as TokenUsage,
  CoreWorkspaceInfo as WorkspaceInfo,
  CoreWorkspace as Workspace,
  CoreSessionMetadata as SessionMetadata,
  CoreStoredAttachment as StoredAttachment,
  ContentBadge,
  ToolDisplayMeta,
  AnnotationV1,
};

// Auth types for onboarding
import type { AuthState, SetupNeeds } from '@nexgile/shared/auth/types';
import type { AuthType } from '@nexgile/shared/config/types';
import type { SandboxSettings, SandboxSettingsPatch, SandboxSettingsView, SandboxStatus } from '@nexgile/shared/sandbox';
export type { SandboxSettings, SandboxSettingsPatch, SandboxSettingsView, SandboxStatus };
import type { NotificationKind, NotificationTypeSettings } from '@nexgile/shared/config/notification-types';

/** A text file the renderer asks the main process to save where the user picks. */
/** Settings → AI → Terminal: the shells installed on this machine and the default one (#32). */
export interface TerminalProfilesInfo {
  platform: string
  profiles: Array<{ id: string; label: string; path: string; family: 'posix' | 'powershell' | 'cmd' | 'wsl' }>
  /** The chosen profile; null = Automatic */
  selected: string | null
}

export interface SaveTextFileOptions {
  /** Suggested file name, e.g. "my-chat.md" */
  defaultFileName: string
  content: string
  /** Dialog title */
  title?: string
  /** File type filters, e.g. [{ name: 'Markdown', extensions: ['md'] }] */
  filters?: Array<{ name: string; extensions: string[] }>
  /** `base64`: `content` is a binary file's bytes in base64 (an .xlsx export). Default utf8 text. */
  encoding?: 'utf8' | 'base64'
}
export interface SavePdfFileOptions {
  /** Suggested file name, e.g. "my-chat.pdf" */
  defaultFileName: string
  /** A complete HTML document (an offline export), printed to PDF */
  html: string
  /** Dialog title */
  title?: string
  /** Use the document's `@page` size with no margins (a slide deck, one slide a page) instead of A4 */
  cssPageSize?: boolean
}
export type { AuthState, SetupNeeds, AuthType };

// Credential health types
import type { CredentialHealthStatus, CredentialHealthIssue, CredentialHealthIssueType } from '@nexgile/shared/credentials/types';
export type { CredentialHealthStatus, CredentialHealthIssue, CredentialHealthIssueType };

// Source types for session source selection
import type { LoadedSource, FolderSourceConfig, SourceConnectionStatus } from '@nexgile/shared/sources/types';
export type { LoadedSource, FolderSourceConfig, SourceConnectionStatus };

// Skill types
import type { LoadedSkill, SkillMetadata } from '@nexgile/shared/skills/types';
import type { SkillOverrideScope, SkillOverrideState } from '@nexgile/shared/skills/overrides';
import type { SkillCreateLocation, SkillsSettingsView } from '@nexgile/shared/skills/settings-view';
import type { CustomAgentsListing, NewCustomAgentInput } from '@nexgile/shared/custom-agents/types';
export type { LoadedSkill, SkillMetadata };
import type {
  LoadedPlugin,
  PluginCustomizationPatch,
  PluginInstallResult,
  PluginValidationResult,
  PluginUpdateStatus,
  SlashInvocation,
  SlashInvocationResolution,
} from '@nexgile/shared/plugins/types';
export type { LoadedPlugin, PluginCustomizationPatch, PluginInstallResult, PluginUpdateStatus, PluginValidationResult, SlashInvocation, SlashInvocationResolution };
import type {
  CatalogEntry,
  CatalogInstallResult,
  CatalogListing,
  CatalogListingEntry,
  CatalogRegistryStatus,
  CatalogSettingsView,
  McpMarketplacePage,
  McpMarketplaceQuery,
  McpInstallInfo,
  McpInstallOutcome,
  McpInstallRequest,
  McpInstalledItem,
  MarketplacesView,
} from '@nexgile/shared/catalog/types';
import type { MarketplaceInstallState, SkillDetailResult, SkillInstallRequest, SkillInstallResult, SkillResolveUrlResult, SkillsMarketplacePage, SkillsMarketplaceQuery } from '@nexgile/shared/skills/marketplace/types';
import type { SkillScanProgressEvent } from '@nexgile/shared/skills/skill-scan';
import type { SkillsPolicySummary } from '@nexgile/shared/skills/skills-policy';
export type { CatalogEntry, CatalogInstallResult, CatalogListing, CatalogListingEntry, CatalogRegistryStatus, CatalogSettingsView, MarketplacesView };
import type { McpInstallPreview, McpInstallResult, ProjectMcpReview } from '@nexgile/shared/mcp-config/types';
export type { McpInstallPreview, McpInstallResult, ProjectMcpReview };
import type { SteeringFile, SteeringFileInput, SteeringInclusion, SteeringListResult, SteeringScope } from '@nexgile/shared/steering/types';
export type { SteeringFile, SteeringFileInput, SteeringInclusion, SteeringListResult, SteeringScope };
import type {
  ClaudeCodeSyncSettingsPatch,
  ClaudeCodeSyncSide,
  ClaudeCodeSyncStatus,
} from '@nexgile/shared/claude-code-sync/types';
export type { ClaudeCodeSyncSettingsPatch, ClaudeCodeSyncSide, ClaudeCodeSyncStatus };

// Agent ignore settings (E6-4)
import type { AgentIgnoreSettingsView } from '@nexgile/shared/ignore';
export type { AgentIgnoreSettingsView };
// Hook types (renderer-safe: types only)
import type { HookScope, HookFileScope, LoadedHook } from '@nexgile/shared/hooks/types';
import type { HooksListResult, HookDetailResult, SaveHookPayload, HookRunResponse, HookTrustResult, HookTrustItem } from '@nexgile/shared/protocol';
export type { HookScope, HookFileScope, LoadedHook, HooksListResult, HookDetailResult, SaveHookPayload, HookRunResponse, HookTrustResult, HookTrustItem };

// Resource bundle types (cross-workspace export/import)
import type { ExportResourcesOptions, ExportResult, ResourceImportMode, ResourceBundle, ResourceImportResult } from '@nexgile/shared/resources';
import type { ReviewAction, TurnReview } from '@nexgile/shared/review';
export type { ExportResourcesOptions, ExportResult, ResourceImportMode, ResourceBundle, ResourceImportResult };

// LLM connection types
import type { LlmConnection, LlmConnectionWithStatus, LlmAuthType, LlmProviderType, NetworkProxySettings, BackgroundSettings } from '@nexgile/shared/config';
export type { LlmConnection, LlmConnectionWithStatus, LlmAuthType, LlmProviderType, NetworkProxySettings, BackgroundSettings };
import type { BrowserSitePolicy } from '@nexgile/shared/config/browser-site-policy';
export type { BrowserSitePolicy };
import type { McpApprovedEnvVarSettings } from '@nexgile/shared/config/mcp-env-expansion';
export type { McpApprovedEnvVarSettings };
import type {
  DecisionLayerFeature,
  DecisionLayerSettings,
  DecisionLayerSettingsPatch,
  DecisionLayerStatus,
  DecisionProviderId,
  DecisionServerProbe,
  DecisionTestResult,
  DecisionToggleUsage,
} from '@nexgile/shared/decisions';
export type { DecisionLayerFeature, DecisionLayerSettings, DecisionLayerSettingsPatch, DecisionLayerStatus, DecisionProviderId, DecisionServerProbe, DecisionTestResult, DecisionToggleUsage };

// =============================================================================
// GUI-only types (not used by server/handler code)
// =============================================================================

/**
 * Browser toolbar window IPC channels (preload <-> BrowserPaneManager).
 * Kept separate from RPC_CHANNELS because these are scoped to toolbar windows.
 */
export const BROWSER_TOOLBAR_CHANNELS = {
  NAVIGATE: 'browser-toolbar:navigate',
  GO_BACK: 'browser-toolbar:go-back',
  GO_FORWARD: 'browser-toolbar:go-forward',
  RELOAD: 'browser-toolbar:reload',
  STOP: 'browser-toolbar:stop',
  OPEN_MENU: 'browser-toolbar:open-menu',
  HIDE: 'browser-toolbar:hide',
  BRING_BACK: 'browser-toolbar:bring-back',
  DESTROY: 'browser-toolbar:destroy',
  STATE_UPDATE: 'browser-toolbar:state-update',
  THEME_COLOR: 'browser-toolbar:theme-color',
} as const

/** Tool icon mapping entry from tool-icons.json (with icon resolved to data URL) */
export interface ToolIconMapping {
  id: string
  displayName: string
  /** Data URL of the icon (e.g., data:image/png;base64,...); missing when its file is not there or cannot be read */
  iconDataUrl?: string
  commands: string[]
}

// Browser pane creation options and the empty-state launch: RUN-14 moved them to the protocol's DTOs, so
// server-core's browser pane handler can name them. They are exported above (`export *`).
import type { BrowserPaneCreateOptions, BrowserEmptyStateLaunchPayload, BrowserEmptyStateLaunchResult } from '@nexgile/shared/protocol'

// Cookie import (issue #74): kept in a file without imports so end-to-end tests can use it
export type { CookieImportBrowser, CookieImportSource, CookieImportRequest, CookieImportResult } from './cookie-import-types'
import type { CookieImportSource, CookieImportRequest, CookieImportResult } from './cookie-import-types'
export type { AgentBrowserChoice, ChromeBrowserStatus } from './chrome-browser-types'
export type { BrowserSettings, BrowserSettingsState } from '@nexgile/shared/config/browser-settings'
import type { BrowserSettings, BrowserSettingsState } from '@nexgile/shared/config/browser-settings'
export type { BrowserProjectFileInfo, BrowserProjectFileState } from '@nexgile/shared/config/browser-project-file'
import type { BrowserProjectFileInfo } from '@nexgile/shared/config/browser-project-file'
import type { BrowserEnvironmentKind } from '@nexgile/shared/config/browser-project-file'

/** A saved sign-in as Settings > Browser lists it (no cookies). */
export interface BrowserSavedSignIn {
  folder: string
  environment: string
  kind: BrowserEnvironmentKind
  session: string
  savedAt: number
  expiresAt: number
  cookies: number
  sites: string[]
}

/** "Which browser will be used?" */
export interface BrowserEngineCheck {
  browser: AgentBrowserChoice
  chromiumVersion: string
  chromeConnected: boolean
  useSystemChrome: boolean
}
import type { AgentBrowserChoice, ChromeBrowserStatus } from './chrome-browser-types'
export type { RecordedStep, RecordedTarget, RecordingMode, WorkflowRecordingStatus, SaveWorkflowRequest, SaveWorkflowResult, SaveJourneyTestRequest, SaveJourneyTestResult } from './browser-workflow-types'
import type { RecordedStep, RecordingMode, WorkflowRecordingStatus, SaveWorkflowRequest, SaveWorkflowResult, SaveJourneyTestRequest, SaveJourneyTestResult } from './browser-workflow-types'

export type TransportMode = 'local' | 'remote'

export type TransportConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'failed'

export type TransportConnectionErrorKind =
  | 'auth'
  | 'protocol'
  | 'timeout'
  | 'network'
  | 'server'
  | 'unknown'

export interface TransportConnectionError {
  kind: TransportConnectionErrorKind
  message: string
  code?: string
}

export interface TransportCloseInfo {
  code?: number
  reason?: string
  wasClean?: boolean
}

export interface TransportConnectionState {
  mode: TransportMode
  status: TransportConnectionStatus
  url: string
  attempt: number
  nextRetryInMs?: number
  lastError?: TransportConnectionError
  lastClose?: TransportCloseInfo
  /** Largest message the connected server accepts (from handshake_ack); absent for older servers */
  maxMessageBytes?: number
  /** The person of this connection, from handshake_ack; absent where the server names none (a local workspace) */
  member?: import('@nexgile/shared/protocol').ConnectionMember
  updatedAt: number
}

// =============================================================================
// ElectronAPI — type-safe IPC API exposed to renderer
// =============================================================================

// Re-import types for ElectronAPI
import type { WorkspaceInfo, Workspace, SessionMetadata, StoredAttachment as StoredAttachmentType } from '@nexgile/core/types';

// Import protocol types used by ElectronAPI (they come through the `export *` above,
// but we need them in scope for the interface definition)
import type {
  Session,
  UnreadSummary,
  CreateSessionOptions,
  TaskValidationResultDto,
  TaskCreateRequest,
  TaskCreateResult,
  TaskGenerateRequest,
  TaskGenerateAck,
  TaskGenerateResult,
  TaskRunRequest,
  TaskRunSnapshotDto,
  TaskGetResult,
  TaskResultsDto,
  WorkflowListDto,
  WorkflowRunDetailDto,
  WorkflowStartRequest,
  WorkflowStartResult,
  FileAttachment,
  SendMessageOptions,
  SessionEvent,
  PermissionResponseOptions,
  CredentialResponse,
  SessionCommand,
  ShareResult,
  RefreshTitleResult,
  ProjectMoveResult,
  FileSearchResult,
  SessionSearchResult,
  LlmConnectionSetup,
  TestLlmConnectionParams,
  TestLlmConnectionResult,
  SkillFile,
  SessionFile,
  OAuthResult,
  McpToolsResult,
  GitBashStatus,
  ClaudeOAuthResult,
  UpdateInfo,
  WorkspaceSettings,
  PermissionModeState,
  BrowserInstanceInfo,
  TerminalInfo,
  TerminalOutput,
  TerminalSummary,
  TerminalSize,
  TypedPart,
  DebugBreakpointResult,
  DebugEvaluateResult,
  DebugLaunchConfigsResult,
  DebugOutput,
  DebugScope,
  DebugSessionState,
  DebugSourceBreakpoint,
  DebugStartRequest,
  DebugStepCommand,
  DebugVariable,
  LspContentChange,
  LspFileDiagnostics,
  LspAnswer,
  LspAskRequest,
  LspOpenResult,
  LspRootState,
  LspServerStatus,
  LspTextDocument,
  DeepLinkNavigation,
  TestAutomationPayload,
  TestAutomationResult,
  CreateProjectScheduleInput,
  UpdateProjectScheduleInput,
  WindowCloseRequest,
  DirectoryListingResult,
  RemoteSessionTransferPayload,
  ImportRemoteSessionTransferResult,
  BackgroundTaskOutput,
  StopBackgroundTaskResult,
  LogsInfo,
  ExportLogsResult,
  ModelChoice,
} from '@nexgile/shared/protocol'
import type { OutputLogChannel, OutputLogEntry } from '@nexgile/shared/output-logs'

/** Native window material the renderer may paint translucently over (see ThemeContext data-vibrancy). */
/** How saved credentials are protected, shown in Settings > App > Privacy (issue #10). */
export interface CredentialStorageStatus {
  mode: 'os-keychain' | 'machine-key' | 'locked'
  store?: string
  reason?: 'not-registered' | 'no-secret-store' | 'disabled' | 'key-unavailable'
}

/** Crash reporting consent state shown in the consent prompt and Settings (issue #8). */
export interface CrashReportingStatus {
  consent: 'granted' | 'denied' | 'unset'
  /** False when this build has no Nexgile Sentry DSN, so nothing could be sent. */
  available: boolean
  privacyPolicyUrl: string
  /** The install's random crash report ID, only while crash reports are on (DSK-08) */
  crashReportId?: string
}

export type WindowVibrancy = 'under-window' | 'mica'

export type BrowserPanelMenuAction = 'reload' | 'copyLink' | 'openExternal' | 'importCookies'

export interface ElectronAPI {
  sessionPopupName?: string
  /** Desktop: dictation in every language is switched on, NEXGILE_FEATURE_DICTATION_LANGUAGES (EVR-3). */
  isDictationOn?: boolean
  revealSessionPopup(name: string): void
  showBrowserPanelMenu(x: number, y: number, hasTab: boolean, hasUrl: boolean): Promise<BrowserPanelMenuAction | null>
  // Session management
  getSessions(): Promise<Session[]>
  getUnreadSummary(): Promise<UnreadSummary>
  markAllSessionsRead(workspaceId: string): Promise<void>
  getSessionMessages(sessionId: string): Promise<Session | null>
  /** One session without its messages (servers before `sessions:getMetadata` reject it). */
  getSessionMetadata(sessionId: string): Promise<Session | null>
  createSession(workspaceId: string, options?: CreateSessionOptions): Promise<Session>
  /** `ifUnused`: only when nobody has written in it; `kept` says that somebody has (servers before it delete the chat). */
  deleteSession(sessionId: string, options?: { ifUnused?: boolean }): Promise<{ kept: true } | void>
  sendMessage(sessionId: string, message: string, attachments?: FileAttachment[], storedAttachments?: StoredAttachmentType[], options?: SendMessageOptions): Promise<void>
  cancelProcessing(sessionId: string, silent?: boolean): Promise<void>
  /** A background task's output so far (shell tail, or an agent's latest message + steps); null when there is none */
  getBackgroundTaskOutput(sessionId: string, taskId: string, kind?: 'agent' | 'shell' | 'workflow'): Promise<BackgroundTaskOutput | null>
  /** Stop one background task (shell, agent or workflow); the stopped status arrives as a task_completed event */
  stopBackgroundTask(sessionId: string, taskId: string): Promise<StopBackgroundTaskResult>

  // Tasks (Conductor)
  validateTask(workspaceId: string, yaml: string): Promise<TaskValidationResultDto>
  createTask(workspaceId: string, req: TaskCreateRequest): Promise<TaskCreateResult>
  generateTask(workspaceId: string, req: TaskGenerateRequest): Promise<TaskGenerateAck>
  /** Async generate result (or error), keyed by orchestratorSessionId. Subscribe before/after generateTask. */
  onTaskGenerated(callback: (workspaceId: string, result: TaskGenerateResult) => void): () => void
  runTask(workspaceId: string, req: TaskRunRequest): Promise<TaskRunSnapshotDto>
  pauseTask(workspaceId: string, slug: string, runId: string): Promise<void>
  resumeTask(workspaceId: string, slug: string, runId: string): Promise<void>
  stopTask(workspaceId: string, slug: string, runId: string): Promise<void>
  getTask(workspaceId: string, slug: string, runId?: string): Promise<TaskGetResult>
  listTasks(workspaceId: string): Promise<string[]>
  getTaskResults(workspaceId: string, slug: string, runId?: string): Promise<TaskResultsDto>
  // Workflows view (task.yaml runs): list + search, one run's step tree, start, approval gates, recipes
  listWorkflows(workspaceId: string, query?: string): Promise<WorkflowListDto>
  getWorkflowRun(workspaceId: string, slug: string, runId: string): Promise<WorkflowRunDetailDto | null>
  startWorkflow(workspaceId: string, req: WorkflowStartRequest): Promise<WorkflowStartResult>
  decideWorkflowApproval(workspaceId: string, slug: string, runId: string, nodeId: string, decision: 'approved' | 'rejected', note?: string): Promise<void>
  installWorkflowRecipe(workspaceId: string, recipeId: string): Promise<{ slug: string }>

  respondToPermission(sessionId: string, requestId: string, allowed: boolean, alwaysAllow: boolean, options?: PermissionResponseOptions): Promise<boolean>
  respondToCredential(sessionId: string, requestId: string, response: CredentialResponse): Promise<boolean>
  /** Answer an MCP server's request for input (MCP-07); false when it is no longer waiting */
  respondToElicitation(sessionId: string, requestId: string, answer: import('@nexgile/shared/protocol').McpElicitationAnswer): Promise<boolean>
  /** Answer the agent's question (ask_followup_question / ask_questions). False when it is no longer waiting */
  respondToUserQuestion(sessionId: string, requestId: string, answer: import('@nexgile/shared/protocol').UserQuestionAnswer): Promise<boolean>

  // Consolidated session command handler
  sessionCommand(sessionId: string, command: Extract<SessionCommand, { type: 'planPreviewEdit' }>): Promise<import('@nexgile/shared/protocol').PlanPreviewEditResult>
  sessionCommand(sessionId: string, command: Extract<SessionCommand, { type: 'markPendingPlanExecutionDispatched' }>): Promise<boolean>
  sessionCommand(sessionId: string, command: Extract<SessionCommand, { type: 'continueInNewSession' }>): Promise<{ sessionId: string }>
  sessionCommand(sessionId: string, command: Extract<SessionCommand, { type: 'listCheckpoints' }>): Promise<import('@nexgile/shared/protocol').SessionCheckpoint[]>
  sessionCommand(sessionId: string, command: Extract<SessionCommand, { type: 'previewCheckpointRestore' }>): Promise<import('@nexgile/shared/protocol').CheckpointRestorePreview>
  sessionCommand(sessionId: string, command: Extract<SessionCommand, { type: 'restoreCheckpoint' | 'revertLatestTurn' | 'editCheckpointMessage' }>): Promise<import('@nexgile/shared/protocol').CheckpointRestoreOutcome>
  /** Mode switch (MSH-04): what happened to the session's profile (undefined when the mode did not change) */
  sessionCommand(sessionId: string, command: Extract<SessionCommand, { type: 'setMode' }>): Promise<import('@nexgile/shared/modes').ModeProfileOutcome | undefined>
  /** Multi-root (E2-10): returns the folders the session kept */
  sessionCommand(sessionId: string, command: Extract<SessionCommand, { type: 'setAdditionalDirectories' }>): Promise<{ dirs: string[] }>
  /** Editor commands (MSH-09): the result for the request's kind */
  sessionCommand<K extends import('@nexgile/shared/protocol').EditorCommandRequest['kind']>(sessionId: string, command: { type: 'editorCommand'; request: Extract<import('@nexgile/shared/protocol').EditorCommandRequest, { kind: K }> }): Promise<import('@nexgile/shared/protocol').EditorCommandResultMap[K]>
  /** `undefined` from a server older than project families (it moved only `sessionId`). */
  sessionCommand(sessionId: string, command: Extract<SessionCommand, { type: 'setProjectId' | 'restoreProjectIds' }>): Promise<ProjectMoveResult | undefined>
  sessionCommand(sessionId: string, command: Exclude<SessionCommand, { type: 'planPreviewEdit' | 'markPendingPlanExecutionDispatched' | 'continueInNewSession' | 'listCheckpoints' | 'previewCheckpointRestore' | 'restoreCheckpoint' | 'revertLatestTurn' | 'setAdditionalDirectories' | 'editorCommand' | 'setProjectId' | 'restoreProjectIds' }>): Promise<void | ShareResult | RefreshTitleResult | { count: number }>

  // Server info (the embedded local server's home directory)
  getServerHomeDir(): Promise<string>

  // App lifecycle
  removeWorkspace(workspaceId: string): Promise<boolean>
  /** Default zoom for app windows in percent (Electron only; Appearance settings). */
  getDefaultZoomLevel?(): Promise<number>
  /** Saves and applies the default zoom; resolves to the stored (snapped) level. */
  setDefaultZoomLevel?(level: number): Promise<number>
  /** Nexgile Assist, the system-wide helper (internally `crafty`; Electron on macOS only; see `shared/crafty.ts`). */
  crafty?: import('./crafty').CraftyApi

  // Session transfer between local workspaces (main-process orchestrated)
  transferSessionToWorkspace(sessionId: string, targetWorkspaceId: string, sessionIndex?: number, sessionCount?: number): Promise<{ sessionId: string }>
  onTransferProgress(callback: (progress: { sessionIndex: number; sessionCount: number; chunkSent: number; chunkTotal: number }) => void): () => void

  /** A chat to take along: as Markdown, as an HTML document, or the path of its folder (see `chatCopy`, which also asks an older server). */
  getSessionCopy(sessionId: string, as: 'markdown'): Promise<{ success: true; markdown: string; fileName: string } | { success: false; error?: string }>
  getSessionCopy(sessionId: string, as: 'html'): Promise<{ success: true; html: string; baseName: string } | { success: false; error?: string }>
  getSessionCopy(sessionId: string, as: 'path'): Promise<{ success: true; path: string } | { success: false; error?: string }>

  // Session export/import (cross-workspace transfer)
  exportSession(sessionId: string): Promise<unknown>
  importSession(targetWorkspaceId: string, bundle: unknown, mode: 'move' | 'fork'): Promise<{ sessionId: string; warnings?: string[] }>
  exportRemoteSessionTransfer(sessionId: string): Promise<RemoteSessionTransferPayload>
  importRemoteSessionTransfer(targetWorkspaceId: string, payload: RemoteSessionTransferPayload): Promise<ImportRemoteSessionTransferResult>

  // Pending plan execution (for reload recovery)
  getPendingPlanExecution(sessionId: string): Promise<{ planPath: string; draftInputSnapshot?: string; awaitingCompaction: boolean; executionDispatched: boolean } | null>
  // Permission mode reconciliation
  getSessionPermissionModeState(sessionId: string): Promise<PermissionModeState | null>

  // Workspace management
  getWorkspaces(): Promise<Workspace[]>
  createWorkspace(folderPath: string, name: string): Promise<Workspace>
  checkWorkspaceSlug(slug: string): Promise<{ exists: boolean; path: string }>

  // Window management
  getWindowWorkspace(): Promise<string | null>
  getWindowMode(): Promise<string | null>
  openWorkspace(workspaceId: string): Promise<void>
  openSessionInNewWindow(workspaceId: string, sessionId: string): Promise<void>
  /**
   * Open in browser: the creation in the person's default browser (Chrome, Edge…), served by the
   * app from 127.0.0.1 (`main/artifact-web-server.ts`): a version, or the latest, followed.
   */
  openArtifactInBrowser(workspaceId: string, artifactId: string, options?: { version?: number }): Promise<void>
  /** From a creation open in the browser: show `route` in an app window of the same workspace. */
  showInMainWindow(route: string): Promise<void>
  switchWorkspace(workspaceId: string): Promise<void>
  closeWindow(): Promise<void>
  confirmCloseWindow(): Promise<void>
  /** Cancel a pending close request (renderer handled it by closing a modal/panel). */
  cancelCloseWindow(): Promise<void>
  /** Listen for close requests and receive source metadata. Returns cleanup function. */
  onCloseRequested(callback: (request: WindowCloseRequest) => void): () => void
  /** Show/hide macOS traffic light buttons (for fullscreen overlays) */
  setTrafficLightsVisible(visible: boolean): Promise<void>

  // Event listeners
  onSessionEvent(callback: (event: SessionEvent) => void): () => void
  onUnreadSummaryChanged(callback: (summary: UnreadSummary) => void): () => void

  // File operations
  fileExists(path: string): Promise<boolean>
  readFile(path: string): Promise<string>
  /** Read a file as binary data (Uint8Array) */
  readFileBinary(path: string): Promise<Uint8Array>
  /** Read a file as a data URL (data:{mime};base64,...) for binary preview (images, PDFs) */
  readFileDataUrl(path: string): Promise<string>
  /** Read an image file as a size-bounded preview data URL for lightweight thumbnail rendering. */
  readFilePreviewDataUrl(path: string, maxSize?: number): Promise<string>
  /** A file's size, change time and kind, without reading it (WEB-09: the web host checks a read's size first) */
  statFile(path: string): Promise<import('@nexgile/shared/protocol').FileStat>
  /** The file chooser; `{ purpose: 'library' }` for a project Library's pick (WEB-14: the web app checks its limits first) */
  openFileDialog(options?: import('@nexgile/shared/protocol').OpenFileDialogOptions): Promise<string[]>
  readFileAttachment(path: string): Promise<FileAttachment | null>
  /** Re-read a user-attached file by absolute path (bypasses workspace-dir validation).
   *  Used only by draft hydration for paths the user explicitly picked via OS dialog / drag. */
  readUserAttachment(path: string): Promise<FileAttachment | null>
  storeAttachment(sessionId: string, attachment: FileAttachment): Promise<import('../../../../packages/core/src/types/index.ts').StoredAttachment>
  /** Only in the browser: a file that is too large for one message goes to the workspace in parts, with a notice of its own. Answers its path there; null when it was not added, and the notice said why; undefined where there is no such way. */
  uploadLargeFile?(file: File): Promise<string | null | undefined>
  /** Only in the browser, with `cloud.folder_download`: a folder of the workspace as one .zip file, with a notice of its own. */
  downloadFolder?(path: string): Promise<void>
  generateThumbnail(base64: string, mimeType: string): Promise<string | null>
  /** A .docx, .xlsx or .pptx drawn as one read-only HTML page (no scripts, no network), cached by digest (ART-02 #235). */
  /** ART-05: a grant for a previewed page's folder (`nexgile-preview://<grant>/`), read-only. */
  grantHtmlPreviewFolder(folder: string): Promise<string>
  previewOfficeFile(path: string): Promise<{ ok: true; html: string; format: 'docx' | 'xlsx' | 'pptx'; parts: number; size: number } | { ok: false; code: 'unsupported' | 'too_large' | 'unreadable'; message: string }>
  /** Returns the absolute filesystem path for a File (only works for file-picker / OS-drag Files). */
  getFilePath(file: File): string | null

  // Filesystem search (for @ mention file selection)
  searchFiles(basePath: string, query: string): Promise<FileSearchResult[]>

  // Server filesystem browsing (remote mode)
  listServerDirectory(dirPath: string): Promise<DirectoryListingResult>
  // Debug: send renderer logs to main process log file
  debugLog(...args: unknown[]): void

  // Theme
  getSystemTheme(): Promise<boolean>
  /** Light or dark for this window's artifact frames (sandboxed pages), or null to follow the system (ART-12). */
  setArtifactFrameTheme(theme: 'light' | 'dark' | null): Promise<boolean>
  /** What the person typed into the artifact frame named `frameName` (ART-39); null when it cannot be read. */
  collectArtifactFrameFormState(frameName: string): Promise<import('@nexgile/shared/artifacts/form-state').FormState | null>
  /** Puts `state` back into the frame named `frameName`; null when it cannot be reached. */
  restoreArtifactFrameFormState(frameName: string, state: import('@nexgile/shared/artifacts/form-state').FormState): Promise<import('@nexgile/shared/artifacts/form-state').FormStateRestored | null>
  onSystemThemeChange(callback: (isDark: boolean) => void): () => void

  // System
  getVersions(): { node: string; chrome: string; electron: string }
  /** Returns the renderer host environment without going through RPC. */
  getRuntimeEnvironment(): 'electron' | 'web'
  /** Preload-local: the page answers the server's confirmations with its own dialog; null gives them back to the system's message box. */
  setConfirmDialogHandler?(handler: ((spec: import('@nexgile/server-core/transport/client').ConfirmDialogSpec) => Promise<{ response: number }>) | null): void
  /**
   * In a host without the system's folder dialog (the browser): the page answers `openFolderDialog` with its own browser
   * of the server's folders. Absent where the system's dialog is there.
   */
  setFolderDialogHandler?(handler: (() => Promise<string | null>) | null): void
  getHomeDir(): Promise<string>
  /** The app's own files and this workspace's that could not be read since the server started, and where each is kept (#2305). */
  getBrokenFiles(): Promise<Array<{ name: string; path: string; isReplaced: boolean; isOfEarlier?: true }>>
  isDebugMode(): Promise<boolean>

  // Transport connection status (preload-local, not RPC channels)
  getTransportConnectionState(): Promise<TransportConnectionState>
  onTransportConnectionStateChanged(callback: (state: TransportConnectionState) => void): () => void
  reconnectTransport(): Promise<void>
  /** Preload-local (HND-05): the active cloud workspace of this window, null for a local one. Absent in other hosts. */
  getActiveCloudWorkspace?(): import('@nexgile/core/types').CloudWorkspaceTarget | null
  /** Preload-local (HND-05): called after each switch with the cloud workspace, or null. */
  onActiveCloudWorkspaceChanged?(callback: (cloud: import('@nexgile/core/types').CloudWorkspaceTarget | null) => void): () => void
  /**
   * Preload-local (HND-05): who the person is in the active cloud workspace and their role there, null for a local
   * workspace and until the first connection. It changes with the workspace and with the connection's state.
   */
  getActiveCloudMember?(): import('@nexgile/shared/protocol').ConnectionMember | null

  /** Fired after a WebSocket reconnect. isStale=true means buffer was evicted — full refresh needed. */
  onReconnected(callback: (isStale: boolean) => void): () => void

  /** Check whether the server registered a handler for a given RPC channel. */
  isChannelAvailable(channel: string): boolean

  // Auto-update
  checkForUpdates(): Promise<UpdateInfo>
  getUpdateInfo(): Promise<UpdateInfo>
  installUpdate(): Promise<void>
  dismissUpdate(version: string): Promise<void>
  getDismissedUpdateVersion(): Promise<string | null>
  /** Published Nexgile releases, newest first, and the running version */
  listUpdateVersions(): Promise<{ currentVersion: string; versions: Array<{ version: string; date?: string; notes?: string }> }>
  /** Download a specific published release (e.g. an earlier one); then installUpdate() restarts into it */
  installUpdateVersion(version: string): Promise<UpdateInfo>
  /** Update channel and whether the organization's managed settings set it (issue #79) */
  getUpdateChannel(): Promise<{ channel: 'stable' | 'beta'; managed: boolean; updatesOff?: boolean }>
  setUpdateChannel(channel: 'stable' | 'beta'): Promise<{ channel: 'stable' | 'beta'; managed: boolean; updatesOff?: boolean }>
  onUpdateAvailable(callback: (info: UpdateInfo) => void): () => void
  onUpdateDownloadProgress(callback: (progress: number) => void): () => void

  // Output panel (Settings → Output) and log export
  listOutputLogs(channel: OutputLogChannel, options?: { afterSeq?: number; limit?: number }): Promise<OutputLogEntry[]>
  clearOutputLogs(channel: OutputLogChannel): Promise<void>
  onOutputLogsAppended(callback: (entries: OutputLogEntry[]) => void): () => void
  getLogsInfo(): Promise<LogsInfo>
  /** Write a debug zip of the logs to Downloads and reveal it */
  exportLogs(): Promise<ExportLogsResult>
  /** Open a log folder: `nexgile` = <config>/logs (default), `app` = main.log's folder. Returns the path. */
  openLogsFolder(which?: 'app' | 'nexgile'): Promise<string>
  /** Open the folder of licences and notices that ships with the app (DSK-14). Returns the error text, empty when it opened. */
  openNotices(): Promise<string>

  // Release notes
  getReleaseNotes(): Promise<string>
  getLatestReleaseVersion(): Promise<string | undefined>

  // System warnings (startup checks)
  getSystemWarnings(): Promise<{ vcredistMissing: boolean; downloadUrl?: string }>

  /** Native material behind this window (macOS vibrancy, Windows 11 22H2+ Mica); null when the window is opaque. */
  getWindowVibrancy(): WindowVibrancy | null

  // Shell operations
  openUrl(url: string): Promise<void>
  openFile(path: string): Promise<void>
  showInFolder(path: string): Promise<void>

  // Menu event listeners
  onMenuNewChat(callback: () => void): () => void
  /** ART-41: File → Open Shared Artifact… */
  onMenuOpenSharedArtifact(callback: () => void): () => void
  onMenuOpenSettings(callback: () => void): () => void
  onMenuKeyboardShortcuts(callback: () => void): () => void
  onMenuOpenOutput(callback: () => void): () => void
  onMenuToggleFocusMode(callback: () => void): () => void
  onMenuToggleSidebar(callback: () => void): () => void
  onMenuToggleSidebarPosition(callback: () => void): () => void
  onMenuToggleEditorPosition(callback: () => void): () => void

  // Deep link navigation listener (for external nexgilecode:// URLs)
  onDeepLinkNavigate(callback: (nav: DeepLinkNavigation) => void): () => void
  /** The window listens for deep links now: returns the links that arrived before it did (a link the app was launched with) */
  deepLinkListenerReady(): Promise<DeepLinkNavigation[]>

  // Bundled docs page to show in-app (pushed for Nexgile docs URLs and Help > Documentation)
  onOpenDocs(callback: (target: { filePath: string; anchor?: string }) => void): () => void

  // Auth
  showLogoutConfirmation(): Promise<boolean>
  showDeleteSessionConfirmation(name: string): Promise<boolean>
  logout(): Promise<void>

  // Credential health check (startup validation)
  getCredentialHealth(): Promise<CredentialHealthStatus>

  // Onboarding
  getAuthState(): Promise<AuthState>
  getSetupNeeds(): Promise<SetupNeeds>
  startWorkspaceMcpOAuth(mcpUrl: string): Promise<OAuthResult & { clientId?: string }>
  // Claude OAuth (two-step flow)
  startClaudeOAuth(): Promise<{ success: boolean; authUrl?: string; error?: string }>
  exchangeClaudeCode(code: string, connectionSlug: string): Promise<ClaudeOAuthResult>
  hasClaudeOAuthState(): Promise<boolean>
  clearClaudeOAuthState(): Promise<{ success: boolean }>
  /** Defer onboarding setup — user chose "Setup later" */
  deferSetup(): Promise<{ success: boolean }>

  // ChatGPT OAuth (for Codex chatgptAuthTokens mode)
  /**
   * Signs in to ChatGPT for the connection. On the desktop the tokens are stored when it answers. In the web app
   * (WEB-06) the browser cannot reach the sign-in's registered `localhost` address, so it answers `pastedAddress`
   * once the sign-in page opened: the person pastes the address it ended on into `completeChatGptOAuthFromUrl`.
   */
  startChatGptOAuth(connectionSlug: string): Promise<{ success: boolean; error?: string; pastedAddress?: { flowId: string } }>
  /** Finishes a ChatGPT sign-in from the address its last page ended on (RUN-11 step 6; the web app's flow). */
  completeChatGptOAuthFromUrl(flowId: string, pastedUrl: string): Promise<{ success: boolean; error?: string }>
  cancelChatGptOAuth(): Promise<{ success: boolean }>
  getChatGptAuthStatus(connectionSlug: string): Promise<{ authenticated: boolean; expiresAt?: number; hasRefreshToken?: boolean }>
  chatGptLogout(connectionSlug: string): Promise<{ success: boolean }>

  // GitHub Copilot OAuth
  startCopilotOAuth(connectionSlug: string): Promise<{ success: boolean; error?: string }>
  cancelCopilotOAuth(): Promise<{ success: boolean }>
  getCopilotAuthStatus(connectionSlug: string): Promise<{ authenticated: boolean }>
  copilotLogout(connectionSlug: string): Promise<{ success: boolean }>
  onCopilotDeviceCode(callback: (data: { userCode: string; verificationUri: string }) => void): () => void

  /** Unified LLM connection setup */
  setupLlmConnection(setup: LlmConnectionSetup): Promise<{ success: boolean; error?: string }>
  /** Unified connection test — spawns a lightweight agent subprocess to validate credentials */
  testLlmConnectionSetup(params: TestLlmConnectionParams): Promise<TestLlmConnectionResult>
  // Pi provider discovery (main process only — Pi SDK can't run in renderer)
  getPiApiKeyProviders(): Promise<Array<{ key: string; label: string; placeholder: string }>>
  getPiProviderBaseUrl(provider: string): Promise<string | undefined>
  getPiProviderModels(provider: string): Promise<{ models: Array<{ id: string; name: string; costInput: number; costOutput: number; contextWindow: number; reasoning: boolean }>; totalCount: number }>

  // Session-specific model (overrides global)
  getSessionModel(sessionId: string, workspaceId: string): Promise<string | null>
  setSessionModel(sessionId: string, workspaceId: string, model: string | null, connection?: string): Promise<void>

  // Workspace Settings (per-workspace configuration)
  getWorkspaceSettings(workspaceId: string): Promise<WorkspaceSettings | null>
  updateWorkspaceSetting<K extends keyof WorkspaceSettings>(workspaceId: string, key: K, value: WorkspaceSettings[K]): Promise<void>
  /** A setting was changed in another window, or by somebody else; this window tells its own parts itself */
  onWorkspaceSettingsChanged(callback: (workspaceId: string) => void): () => void

  // Folder dialog
  openFolderDialog(): Promise<string | null>
  /** Ask where to save a text file (native save dialog), then write it. Null when cancelled. */
  saveTextFile(options: SaveTextFileOptions): Promise<{ filePath: string } | null>
  /** Ask where to save a PDF and print the given HTML document to it (issue #4). Null when cancelled. */
  savePdfFile(options: SavePdfFileOptions): Promise<{ filePath: string } | null>
  /** Save the user's feedback on this computer and send it when a feedback endpoint is set (issue #89). */
  submitFeedback(input: import('@nexgile/shared/feedback').FeedbackInput): Promise<import('@nexgile/shared/feedback').FeedbackSubmitResult>
  /** Whether feedback is sent somewhere, or only saved on this computer. */
  getFeedbackStatus(): Promise<{ endpointConfigured: boolean; directory: string }>

  // User Preferences
  readPreferences(): Promise<{ content: string; exists: boolean; path: string }>
  writePreferences(content: string): Promise<{ success: boolean; error?: string }>

  // Session Drafts (persisted composer state — text + attachment refs)
  getDraft(sessionId: string): Promise<import('@nexgile/shared/config').SessionDraft | null>
  setDraft(sessionId: string, draft: import('@nexgile/shared/config').SessionDraft): Promise<void>
  deleteDraft(sessionId: string): Promise<void>
  getAllDrafts(): Promise<Record<string, import('@nexgile/shared/config').SessionDraft>>

  // Session Info Panel
  getSessionFiles(sessionId: string): Promise<SessionFile[]>
  getSessionNotes(sessionId: string): Promise<string>
  setSessionNotes(sessionId: string, content: string): Promise<void>
  watchSessionFiles(sessionId: string): Promise<void>
  unwatchSessionFiles(): Promise<void>
  onSessionFilesChanged(callback: (sessionId: string) => void): () => void

  // Sources
  getSources(workspaceId: string): Promise<LoadedSource[]>
  createSource(workspaceId: string, config: Partial<FolderSourceConfig>): Promise<FolderSourceConfig>
  deleteSource(workspaceId: string, sourceSlug: string): Promise<void>
  startSourceOAuth(workspaceId: string, sourceSlug: string): Promise<{ success: boolean; error?: string }>
  saveSourceCredentials(workspaceId: string, sourceSlug: string, credential: string): Promise<void>
  getSourcePermissionsConfig(workspaceId: string, sourceSlug: string): Promise<import('@nexgile/shared/agent').PermissionsConfigFile | null>
  getWorkspacePermissionsConfig(workspaceId: string): Promise<import('@nexgile/shared/agent').PermissionsConfigFile | null>
  getDefaultPermissionsConfig(): Promise<{ config: import('@nexgile/shared/agent').PermissionsConfigFile | null; path: string }>
  getMcpTools(workspaceId: string, sourceSlug: string): Promise<McpToolsResult>
  /** Per-tool connector permission (issue #13): allow / ask / deny, or null for the mode's default */
  setSourceToolPermission(workspaceId: string, sourceSlug: string, toolName: string, effect: 'allow' | 'ask' | 'deny' | null): Promise<{ success: boolean; error?: string }>
  /** Tests a source as the agent does after it added one, and stores what came out in the source */
  testSource(workspaceId: string, sourceSlug: string): Promise<import('@nexgile/shared/protocol').SourceTestOutcome>
  /** Trusted folders (issue #15): project config loads from them and commands run there without extra asking */
  listTrustedFolders(): Promise<Array<{ path: string; addedAt: string }>>
  addTrustedFolder(path: string): Promise<{ success: boolean; error?: string; folders?: Array<{ path: string; addedAt: string }> }>
  removeTrustedFolder(path: string): Promise<{ success: boolean; error?: string; folders?: Array<{ path: string; addedAt: string }> }>
  isFolderTrusted(path: string): Promise<boolean>
  /**
   * Why this folder can never be trusted (in the cloud: only a connected repository can), or null when it can be; with
   * `repository`, the connected repository a folder is in, whose trust it shares
   */
  getTrustRefusal(path: string, ask?: { repository: true }): Promise<string | null | import('@nexgile/shared/protocol').TrustThroughRepository>
  /** A folder was trusted, or is no longer, here or on another member's page */
  onTrustChanged(callback: () => void): () => void
  /** What trusting a connected repository's checkout would load; only in a cloud workspace */
  getRepositoryTrust(path: string): Promise<import('@nexgile/shared/protocol').TrustSummary>
  /** Trusts the checkout as it was shown: refused with `TRUST_STALE_HEAD` once it moved on from `headSha` */
  trustRepository(path: string, headSha: string): Promise<import('@nexgile/shared/protocol').TrustSummary>
  /** Workspace permission preset (issue #13), or null for none */
  setPermissionPreset(workspaceId: string, preset: 'strict' | 'balanced' | 'trusted' | null): Promise<{ success: boolean; error?: string }>
  removePermissionRule(workspaceId: string, rule: import('@nexgile/shared/agent/modes').PermissionRule): Promise<{ success: boolean; error?: string }>
  onWorkspacePermissionsChanged(callback: (workspaceId: string) => void): () => void

  // OAuth (server-owned credentials, client-orchestrated flow). One flow per workspace + source:
  // a call while another session's sign-in for the source is live waits for that one instead.
  // `restart` replaces the live sign-in (its browser window was closed or lost).
  // `onSignInLink`: the browser blocked the sign-in's window (web app, WEB-16), so the card shows this provider address
  // as a "Continue sign-in" link.
  performOAuth(args: { sourceSlug: string; sessionId?: string; authRequestId?: string; restart?: boolean; onSignInLink?: (authUrl: string) => void }): Promise<{ success: boolean; error?: string; email?: string }>
  /** Complete the source's running sign-in with a pasted code or redirect address (MCP-06). False when none is waiting or nothing usable was pasted. */
  submitOAuthCode(args: { sourceSlug: string; code: string }): Promise<boolean>
  /** Sign the source out: its grant is revoked at the provider where that is possible, and its tokens are deleted for every member. */
  oauthRevoke(args: { sourceSlug: string }): Promise<{ success: boolean }>
  /**
   * Which of these hosts a cloud workspace's network allow-list lets through (WEB-16, runner only: call it only when
   * `isChannelAvailable('cloud-workspace:check-egress')`). At most 20 hosts. `never`: the refused ones that no
   * organisation can allow either, for their port or because they are an IP address (absent from an older runner).
   */
  checkEgress(args: { hosts: string[] }): Promise<{ allowed: string[]; refused: string[]; never?: { host: string; why: 'port' | 'address' | 'workspace' }[] }>
  /**
   * RUN-11's provider policy of a cloud workspace (WEB-06, runner only: call it only when
   * `isChannelAvailable('cloud-workspace:get-provider-policy')`): the sign-ins offered now and whether members may add
   * the workspace's own AI connections.
   */
  getCloudProviderPolicy(): Promise<import('@nexgile/shared/config/provider-availability').CloudProviderPolicy>

  // Session content search (full-text search via ripgrep)
  searchSessionContent(workspaceId: string, query: string, searchId?: string): Promise<SessionSearchResult[]>

  // Sources change listener (live updates when sources are added/removed)
  onSourcesChanged(callback: (workspaceId: string, sources: LoadedSource[]) => void): () => void

  // Default permissions change listener (live updates when default.json changes)
  onDefaultPermissionsChanged(callback: () => void): () => void

  // Skills
  getSkills(workspaceId: string, workingDirectory?: string): Promise<LoadedSkill[]>
  /** The Skills Marketplace (SKL-01): Official and Community catalogs */
  searchSkillsMarketplace(workspaceId: string, query: SkillsMarketplaceQuery): Promise<SkillsMarketplacePage>
  /** Save (or with null, remove) the optional GitHub token the marketplace sends to GitHub */
  setSkillsMarketplaceGithubToken(token: string | null): Promise<{ githubToken: boolean }>
  /** Preview a catalog skill by key (SKL-02): SKILL.md, files, license, pinned commit; nothing installed */
  getSkillsMarketplaceDetail(key: string, workingDirectory?: string, requestId?: string): Promise<SkillDetailResult>
  /** Install, update or uninstall a marketplace skill in Global or Project (SKL-03) */
  installMarketplaceSkill(workspaceId: string, request: SkillInstallRequest): Promise<SkillInstallResult>
  updateMarketplaceSkill(workspaceId: string, request: SkillInstallRequest): Promise<SkillInstallResult>
  uninstallMarketplaceSkill(workspaceId: string, request: SkillInstallRequest): Promise<SkillInstallResult>
  /** Marketplace-installed skills; `checkRemote` asks GitHub for updates (Check for updates) */
  getMarketplaceSkillInstalls(workspaceId: string, options: { workingDirectory?: string; checkRemote?: boolean }): Promise<MarketplaceInstallState[]>
  /** Add from GitHub URL: a GitHub folder link → a catalog entry to preview */
  resolveSkillGithubUrl(url: string): Promise<SkillResolveUrlResult>
  /** Cancel the install scan (and downloads) of the request with this id (SKL-04) */
  cancelSkillScan(requestId: string): Promise<void>
  /** The progress line of a running preview, install or update (SKL-04) */
  onSkillScanProgress(callback: (event: SkillScanProgressEvent) => void): () => void
  /** The organisation's skills policy, with what it keeps out of this folder (SKL-04) */
  getSkillsPolicy(workspaceId: string, workingDirectory?: string): Promise<SkillsPolicySummary>
  /** Organisation skills (SKL-06): sync now, add one of your own repositories, remove one */
  syncOrgSkills(): Promise<import('@nexgile/shared/skills/org-skills-types').OrgSkillsState>
  addOrgSkillsRepository(input: import('@nexgile/shared/skills/org-skills-types').OrgSkillsRepositoryInput): Promise<{ ok: true; id: string } | { ok: false; error: import('@nexgile/shared/skills/org-skills-types').OrgSkillsError }>
  removeOrgSkillsRepository(id: string): Promise<{ ok: true } | { ok: false; error: import('@nexgile/shared/skills/org-skills-types').OrgSkillsError }>
  /** Publish to organisation (SAG-03): the skill folder, sent to the organisation's Skills Library with the cloud account */
  publishSkillToLibrary(workspaceId: string, request: import('@nexgile/shared/skills/library-publish-types').SkillPublishRequest): Promise<import('@nexgile/shared/skills/library-publish-types').SkillPublishResult>
  /** Install for me (SAG-03): the active skills of a Skills Library entry's organisation, and installing one for this person */
  getLibraryCatalog(orgId: string): Promise<import('@nexgile/shared/skills/library-install-types').LibraryCatalogResult>
  setLibraryInstallForMe(orgId: string, skillId: string, installed: boolean): Promise<import('@nexgile/shared/skills/library-install-types').LibraryInstallForMeResult>
  // Servers started by skills (MCP-11)
  listSkillMcpServers(workspaceId: string): Promise<import('@nexgile/shared/skills/skill-mcp-types').SkillMcpServerEntry[]>
  decideSkillMcp(decision: import('@nexgile/shared/skills/skill-mcp-types').SkillMcpDecision): Promise<number>
  onSkillMcpChanged(callback: (workspaceId: string) => void): () => void
  getSkillFiles?(workspaceId: string, skillSlug: string): Promise<SkillFile[]>
  deleteSkill(workspaceId: string, skillSlug: string): Promise<void>
  openSkillInEditor(workspaceId: string, skillSlug: string): Promise<void>
  openSkillInFinder(workspaceId: string, skillSlug: string): Promise<void>
  // Settings → Skills (SKL-05)
  getSkillsSettings(workspaceId: string, workingDirectory?: string): Promise<SkillsSettingsView | null>
  setSkillOverride(workspaceId: string, change: { name: string; scope: SkillOverrideScope; state: SkillOverrideState | null; previousScope?: SkillOverrideScope }): Promise<void>
  setSkillListBudget(budget: number | null): Promise<void>
  /** Settings → Skills: run the `!` commands of skills and commands (SKL-07) */
  setSkillShellEnabled(enabled: boolean): Promise<void>
  setSkillSuggestionsEnabled(enabled: boolean): Promise<void>
  createSkill(workspaceId: string, input: { name: string; description: string; location: SkillCreateLocation; workingDirectory?: string }): Promise<{ file: string }>
  deleteSkillAt(workspaceId: string, input: { slug: string; source: LoadedSkill['source']; workingDirectory?: string }): Promise<boolean>
  /** Mode availability (SKL-09): the modes a skill is offered in, none for Any mode */
  setSkillModes(workspaceId: string, input: { slug: string; source: LoadedSkill['source']; workingDirectory?: string; modeSlugs?: string[] }): Promise<boolean>

  // Skills change listener (live updates when skills are added/removed/modified)
  onSkillsChanged(callback: (workspaceId: string, skills: LoadedSkill[]) => void): () => void

  // Plugins (#62): packages bundling skills, sources, commands and agents
  listPlugins(workspaceId: string): Promise<LoadedPlugin[]>
  getPlugin(workspaceId: string, name: string): Promise<LoadedPlugin | null>
  /**
   * Install a plugin folder, or a skill folder (SKILL.md). Every install is security scanned (#66):
   * with findings, nothing is installed and the result has `needsReview`; repeat it with
   * `acceptScan: result.scan.contentHash` to install anyway.
   */
  installPluginFromFolder(workspaceId: string, folderPath: string, options?: { acceptScan?: string }): Promise<PluginInstallResult>
  uninstallPlugin(workspaceId: string, name: string): Promise<{ removed: boolean; removedSources: string[] }>
  setPluginEnabled(workspaceId: string, name: string, enabled: boolean): Promise<LoadedPlugin | null>
  updatePluginCustomization(workspaceId: string, name: string, patch: PluginCustomizationPatch): Promise<LoadedPlugin | null>
  validatePlugin(workspaceId: string, name: string): Promise<PluginValidationResult>
  openPluginFolder(workspaceId: string, name: string): Promise<void>
  /** Everything the `/` menu can run: plugin commands (`/plugin:command`) and skills (`/skill`) */
  listSlashInvocations(workspaceId: string, workingDirectory?: string): Promise<SlashInvocation[]>
  /** What `/name args` runs, or null when it is not a known command or skill */
  resolveSlashInvocation(workspaceId: string, text: string, workingDirectory?: string): Promise<SlashInvocationResolution | null>
  onPluginsChanged(callback: (workspaceId: string, plugins: LoadedPlugin[]) => void): () => void
  /** A command file folder changed (MSH-10) */
  onCommandFilesChanged(callback: (workspaceId: string) => void): () => void
  // Settings → Slash Commands (MSH-11)
  listSlashCommandsSettings(workspaceId: string, workingDirectory?: string): Promise<import('@nexgile/shared/slash-commands/command-names').SlashCommandsSettingsView>
  createCommandFile(workspaceId: string, workingDirectory: string | undefined, request: import('@nexgile/shared/slash-commands/commands').CreateCommandFileRequest): Promise<import('@nexgile/shared/slash-commands/commands').CreateCommandFileResult>
  deleteCommandFile(workspaceId: string, workingDirectory: string | undefined, path: string): Promise<import('@nexgile/shared/slash-commands/commands').DeleteCommandFileResult>
  setRunSlashCommandEnabled(enabled: boolean): Promise<void>
  // Plugin sources and updates (#63)
  /**
   * Install from a GitHub URL (`…/tree/{branch}/{folder}` picks a folder), a clone URL or a local
   * repository. `path` is the plugin folder inside the repository; `ref` a branch or tag.
   */
  installPluginFromGit(workspaceId: string, url: string, options?: { ref?: string; path?: string; acceptScan?: string }): Promise<PluginInstallResult>
  /** Install an uploaded `.zip` / `.plugin` file, sent as base64 */
  installPluginFromArchive(workspaceId: string, fileName: string, base64: string, options?: { acceptScan?: string }): Promise<PluginInstallResult>
  checkPluginUpdates(workspaceId: string, names?: string[]): Promise<PluginUpdateStatus[]>
  updatePlugin(workspaceId: string, name: string, options?: { acceptScan?: string }): Promise<PluginInstallResult>
  /** Accept the security scan of a plugin the agent registered and turn it on (#66) */
  approvePluginReview(workspaceId: string, name: string, contentHash: string): Promise<LoadedPlugin>
  /** What the organisation allows of plugins, and its list; null where nobody says anything (CTL-14) */
  listOrganizationPlugins(workspaceId: string): Promise<import('@nexgile/shared/plugins/types').OrganizationPlugins | null>
  installOrganizationPlugin(workspaceId: string, name: string, options?: { overwrite?: boolean }): Promise<PluginInstallResult>
  // Catalog (#63): plugins, MCP servers and APIs from registries
  /** User or workspace mcp.json (#69): its path, created with an empty server list when missing */
  openMcpConfigFile(workspaceId: string, scope: 'user' | 'workspace' | 'project', sessionId?: string): Promise<string>
  /** What a nexgilecode://mcp/install link would add (for the confirmation dialog) */
  previewMcpInstall(workspaceId: string, name?: string, config?: string): Promise<McpInstallPreview>
  /** Add the link's server to the chosen mcp.json; its source appears in Sources */
  installMcpServer(workspaceId: string, scope: 'user' | 'workspace', name?: string, config?: string): Promise<McpInstallResult>
  /** Project folders that declare MCP servers (.nexgile/mcp.json and other tools' files) and their approval (MCP-03) */
  listProjectMcp(workspaceId: string): Promise<ProjectMcpReview[]>
  /** Approve a folder's MCP servers as its files are now, or keep them disabled */
  decideProjectMcp(workspaceId: string, projectRoot: string, decision: 'approve' | 'disable'): Promise<ProjectMcpReview>
  onProjectMcpChanged(callback: (workspaceId: string) => void): () => void
  /** Marketplace install flow (MCP-02): what the install dialog shows, install, Installed tab, update, uninstall */
  getMcpMarketplaceInstallInfo(workspaceId: string, request: { registryId: string; entryId: string; sourceName?: string; sessionId?: string }): Promise<McpInstallInfo | null>
  installMcpFromMarketplace(workspaceId: string, request: McpInstallRequest): Promise<McpInstallOutcome>
  listMcpMarketplaceInstalled(workspaceId: string, options?: { sessionId?: string }): Promise<McpInstalledItem[]>
  updateMcpMarketplaceInstall(workspaceId: string, installId: string, accepted?: string): Promise<McpInstallOutcome>
  uninstallMcpMarketplaceInstall(workspaceId: string, installId: string): Promise<McpInstallOutcome>
  /** MCP Servers page (MCP-04): servers with status and counts, Enable MCP Servers, Refresh, Start / Retry, switch, Delete */
  listMcpServers(workspaceId: string, sessionId?: string): Promise<import('@nexgile/shared/mcp-config/servers').McpServersView>
  setMcpServersEnabled(workspaceId: string, enabled: boolean): Promise<void>
  /** Load tools when needed, Call MCP tools as code, Enable MCP Server Creation (MCP-09) */
  setMcpToolSettings(workspaceId: string, patch: Partial<import('@nexgile/shared/mcp-config/tool-settings').McpToolSettings>): Promise<import('@nexgile/shared/mcp-config/tool-settings').McpToolSettings>
  refreshMcpServers(workspaceId: string, sessionId?: string): Promise<void>
  startMcpServer(workspaceId: string, slug: string): Promise<import('@nexgile/shared/mcp-config/servers').McpServerActionResult>
  setMcpServerEnabled(workspaceId: string, slug: string, enabled: boolean): Promise<import('@nexgile/shared/mcp-config/servers').McpServerActionResult>
  deleteMcpServer(workspaceId: string, slug: string): Promise<import('@nexgile/shared/mcp-config/servers').McpServerActionResult>
  /** MCP Servers page (MCP-05): a server's Tools, Resources and Logs tabs and its Network Timeout. */
  getMcpServerDetail(workspaceId: string, slug: string): Promise<import('@nexgile/shared/mcp-config/servers').McpServerDetail>
  setMcpServerToolEnabled(workspaceId: string, slug: string, tool: string, enabled: boolean): Promise<import('@nexgile/shared/mcp-config/servers').McpServerActionResult>
  setMcpServerToolAlwaysAllow(workspaceId: string, slug: string, tool: string, allow: boolean): Promise<import('@nexgile/shared/mcp-config/servers').McpServerActionResult>
  setMcpServerTimeout(workspaceId: string, slug: string, seconds: number): Promise<import('@nexgile/shared/mcp-config/servers').McpServerActionResult>
  onMcpServersChanged(callback: (workspaceId: string) => void): () => void
  listCatalog(workspaceId: string, options?: { refresh?: boolean }): Promise<CatalogListing>
  installCatalogEntry(workspaceId: string, registryId: string, entryId: string, options?: { acceptScan?: string; sourceName?: string }): Promise<CatalogInstallResult>
  /** The MCP marketplace (MCP-01): live registries merged with the catalog's MCP servers */
  searchMcpMarketplace(workspaceId: string, query?: McpMarketplaceQuery): Promise<McpMarketplacePage>
  getCatalogSettings(): Promise<CatalogSettingsView>
  addCatalogRegistry(name: string, url: string): Promise<CatalogSettingsView>
  removeCatalogRegistry(registryId: string): Promise<CatalogSettingsView>
  setCatalogRegistryEnabled(registryId: string, enabled: boolean): Promise<CatalogSettingsView>
  // Plugin marketplaces from Git repositories (#64)
  listMarketplaces(): Promise<MarketplacesView>
  addMarketplace(input: string, options?: { ref?: string }): Promise<MarketplacesView>
  removeMarketplace(marketplaceId: string): Promise<MarketplacesView>
  setMarketplaceEnabled(marketplaceId: string, enabled: boolean): Promise<MarketplacesView>
  refreshMarketplaces(marketplaceId?: string): Promise<MarketplacesView>
  // Specs (.nexgile/specs/<name>/ of the project root for a working directory; see @nexgile/shared/specs)
  listSpecs(workspaceId: string, workingDirectory?: string): Promise<import('@nexgile/shared/specs/types').SpecsListResult | null>
  getSpec(workspaceId: string, name: string, workingDirectory?: string): Promise<import('@nexgile/shared/specs/types').SpecDetail | null>
  createSpec(workspaceId: string, input: import('@nexgile/shared/specs/types').CreateSpecInput): Promise<import('@nexgile/shared/specs/types').SpecSummary>
  deleteSpec(workspaceId: string, name: string, workingDirectory?: string): Promise<void>
  openSpecInEditor(workspaceId: string, name: string, kind?: import('@nexgile/shared/specs/types').SpecDocKind, workingDirectory?: string): Promise<void>
  openSpecInFinder(workspaceId: string, name: string, workingDirectory?: string): Promise<void>
  approveSpecPhase(workspaceId: string, name: string, phase: import('@nexgile/shared/specs/types').SpecDocKind, workingDirectory?: string): Promise<import('@nexgile/shared/specs/types').SpecPhaseApprovalResult>
  runSpecTasks(workspaceId: string, name: string, input?: import('@nexgile/shared/specs/types').SpecRunTasksInput): Promise<import('@nexgile/shared/specs/types').SpecRunTasksResult>
  syncSpecFiles(workspaceId: string, name: string, workingDirectory?: string): Promise<import('@nexgile/shared/specs/types').SpecSyncFilesStarted>
  onSpecsSynced(callback: (workspaceId: string, result: import('@nexgile/shared/specs/types').SpecSyncFilesResult) => void): () => void
  /** Property-based tests (E5-9): write the spec's properties.md and get the prompt for the agent turn */
  prepareSpecPropertyTests(workspaceId: string, name: string, workingDirectory?: string): Promise<import('@nexgile/shared/specs/types').SpecPropertyTestsPrepared>
  /** A Pre Task Execution hook stopped a spec task before it started (E7-4) */
  onSpecTaskStopped(callback: (workspaceId: string, event: import('@nexgile/shared/specs/types').SpecTaskStoppedEvent) => void): () => void
  stopSpecTasks(workspaceId: string, name: string, workingDirectory?: string): Promise<boolean>
  reopenSpecPhase(workspaceId: string, name: string, phase: import('@nexgile/shared/specs/types').SpecDocKind, workingDirectory?: string): Promise<import('@nexgile/shared/specs/types').SpecDetail | null>
  /** Live updates when files under a project's .nexgile/specs change */
  onSpecsChanged(callback: (workspaceId: string, projectRoot: string) => void): () => void
  // Steering files (E6-1). workingDirectory: the active session's, so the project root matches the session's
  listSteering(workspaceId: string, workingDirectory?: string | null): Promise<SteeringListResult>
  getSteering(workspaceId: string, workingDirectory: string | null | undefined, scope: SteeringScope, name: string): Promise<SteeringFile | null>
  createSteering(workspaceId: string, workingDirectory: string | null | undefined, scope: SteeringScope, input: SteeringFileInput): Promise<SteeringFile>
  /** `basedOn` (here and below): what the person began from. Somebody saved another one meanwhile: it fails with CHANGED_MEANWHILE, and nothing is written over */
  saveSteering(workspaceId: string, workingDirectory: string | null | undefined, scope: SteeringScope, name: string, input: SteeringFileInput, basedOn?: SteeringFileInput): Promise<SteeringFile>
  deleteSteering(workspaceId: string, workingDirectory: string | null | undefined, scope: SteeringScope, name: string): Promise<void>
  onSteeringChanged(callback: (workspaceId: string) => void): () => void
  // Claude Code sync (#65): skills and plugins kept in step with ~/.claude
  getClaudeCodeSyncStatus(workspaceId: string): Promise<ClaudeCodeSyncStatus>
  updateClaudeCodeSyncSettings(workspaceId: string, patch: ClaudeCodeSyncSettingsPatch): Promise<ClaudeCodeSyncStatus>
  syncClaudeCodeNow(workspaceId: string): Promise<ClaudeCodeSyncStatus>
  /** Settle a conflict by keeping Claude Code's ('claude') or the workspace's ('nexgile') copy */
  resolveClaudeCodeSyncConflict(workspaceId: string, key: string, keep: ClaudeCodeSyncSide): Promise<ClaudeCodeSyncStatus>
  /** Install anyway ('accept') or decline a Claude Code item held for a security review (#66) */
  reviewClaudeCodeSyncItem(workspaceId: string, key: string, decision: 'accept' | 'decline', contentHash: string): Promise<ClaudeCodeSyncStatus>
  onClaudeCodeSyncChanged(callback: (workspaceId: string, status: ClaudeCodeSyncStatus) => void): () => void
  // Custom agents (E9-7): built-in, user (~/.nexgile-opencode/agents) and workspace (.nexgile/agents)
  listCustomAgents(workspaceId: string, workingDirectory?: string): Promise<CustomAgentsListing>
  createCustomAgent(workspaceId: string, workingDirectory: string | undefined, input: NewCustomAgentInput): Promise<string>
  setDefaultCustomAgent(workspaceId: string, agentId: string, workingDirectory?: string): Promise<void>
  // Settings → Modes (MSH-05). `workingDirectory` picks the folder whose .nexgilemodes is read.
  listModes(workspaceId: string, workingDirectory?: string): Promise<import('@nexgile/shared/modes').ModesListing>
  /** A mode file or rules folder changed (MSH-06) */
  onModesChanged(callback: (workspaceId: string) => void): () => void
  /** Create (`isNew`) or change a custom mode in its file (config.source: global or the folder) */
  saveCustomMode(workspaceId: string, workingDirectory: string | undefined, slug: string, config: import('@nexgile/shared/modes').ModeConfig, options?: { isNew?: boolean }): Promise<import('@nexgile/shared/modes').ModeConfig>
  checkDeleteCustomMode(workspaceId: string, workingDirectory: string | undefined, slug: string): Promise<import('@nexgile/shared/modes').ModeDeleteCheck>
  deleteCustomMode(workspaceId: string, workingDirectory: string | undefined, slug: string): Promise<void>
  /** Change (null: reset) the texts of a built-in mode */
  saveModePrompt(slug: string, override: import('@nexgile/shared/modes').ModePromptOverride | null): Promise<import('@nexgile/shared/modes').ModePrompts>
  resetModePromptField(slug: string, field: import('@nexgile/shared/modes').ModePromptField): Promise<import('@nexgile/shared/modes').ModePrompts>
  /** Custom Instructions for All Modes */
  setGlobalModeInstructions(text: string): Promise<void>
  /** A mode as shareable YAML (with its rules folder's files) */
  exportMode(workspaceId: string, workingDirectory: string | undefined, slug: string): Promise<import('@nexgile/shared/modes').ModeExportResult>
  /** Pick an exported YAML file and import its modes as Global or folder modes */
  importModes(workspaceId: string, workingDirectory: string | undefined, source: import('@nexgile/shared/modes').CustomModeSource): Promise<import('@nexgile/shared/modes').ModeImportResult>
  /** The full system prompt a session in this folder gets in the mode */
  getModeSystemPrompt(workspaceId: string, workingDirectory: string | undefined, slug: string): Promise<string>
  modeRulesHaveContent(workspaceId: string, workingDirectory: string | undefined, slug: string): Promise<boolean>
  /** Create the modes file if missing and return its path (Edit Global / Folder Modes) */
  openModesConfig(workspaceId: string, workingDirectory: string | undefined, source: import('@nexgile/shared/modes').CustomModeSource): Promise<string>
  /** Create a rules file if missing and return its path: `rules-<slug>/rules.md` for a mode, `rules/rules.md` (slug null) for all modes */
  openModeRulesFile(workspaceId: string, workingDirectory: string | undefined, slug: string | null, scope: import('@nexgile/shared/modes').CustomModeSource): Promise<string>

  // Steering docs (E6-2): draft product.md / tech.md / structure.md, plus the prompt that refines them
  generateSteeringDocs(workspaceId: string, workingDirectory: string | undefined, options?: { overwrite?: boolean }): Promise<{ steeringDir: string; written: string[]; skipped: string[]; refinePrompt: string }>

  // Statuses (workspace-scoped)
  listStatuses(workspaceId: string): Promise<import('@nexgile/shared/statuses').StatusConfig[]>
  reorderStatuses(workspaceId: string, orderedIds: string[]): Promise<void>
  onStatusesChanged(callback: (workspaceId: string) => void): () => void

  // Labels (workspace-scoped)
  listLabels(workspaceId: string): Promise<import('@nexgile/shared/labels').LabelConfig[]>
  createLabel(workspaceId: string, input: import('@nexgile/shared/labels').CreateLabelInput): Promise<import('@nexgile/shared/labels').LabelConfig>
  deleteLabel(workspaceId: string, labelId: string): Promise<{ stripped: number }>
  onLabelsChanged(callback: (workspaceId: string) => void): () => void

  // LLM connections change listener
  onLlmConnectionsChanged(callback: () => void): () => void

  // Views (workspace-scoped, stored in views.json)
  listViews(workspaceId: string): Promise<import('@nexgile/shared/views').ViewConfig[]>
  saveViews(workspaceId: string, views: import('@nexgile/shared/views').ViewConfig[]): Promise<void>

  // Generic workspace image loading/saving
  readWorkspaceImage(workspaceId: string, relativePath: string): Promise<string>
  writeWorkspaceImage(workspaceId: string, relativePath: string, base64: string, mimeType: string): Promise<void>

  // Tool icon mappings
  getToolIconMappings(): Promise<ToolIconMapping[]>

  // Theme (app-level default)
  getAppTheme(): Promise<import('@config/theme').ThemeOverrides | null>
  loadPresetThemes(): Promise<import('@config/theme').PresetTheme[]>
  loadPresetTheme(themeId: string): Promise<import('@config/theme').PresetTheme | null>
  getColorTheme(): Promise<string>
  setColorTheme(themeId: string): Promise<void>
  getWorkspaceColorTheme(workspaceId: string): Promise<string | null>
  setWorkspaceColorTheme(workspaceId: string, themeId: string | null): Promise<void>
  getAllWorkspaceThemes(): Promise<Record<string, string | undefined>>

  // Theme change listeners
  onAppThemeChange(callback: (theme: import('@config/theme').ThemeOverrides | null) => void): () => void

  // Logo URL resolution
  getLogoUrl(serviceUrl: string, provider?: string): Promise<string | null>

  // Notifications
  /** `kind` picks the per-type switch that gates it (needs input, success, failure). */
  showNotification(title: string, body: string, workspaceId: string, sessionId: string, kind?: NotificationKind): Promise<void>
  getNotificationsEnabled(): Promise<boolean>
  setNotificationsEnabled(enabled: boolean): Promise<void>
  getNotificationTypes(): Promise<NotificationTypeSettings>
  setNotificationTypeEnabled(kind: NotificationKind, enabled: boolean): Promise<void>

  // Input settings
  onInputSettingsChanged(callback: (settings: import('@nexgile/shared/protocol').InputSettings) => void): () => void
  getAutoCapitalisation(): Promise<boolean>
  setAutoCapitalisation(enabled: boolean): Promise<void>
  getSendMessageKey(): Promise<'enter' | 'cmd-enter'>
  setSendMessageKey(key: 'enter' | 'cmd-enter'): Promise<void>
  getSpellCheck(): Promise<boolean>
  setSpellCheck(enabled: boolean): Promise<void>
  /** Suggest next message: after a reply the empty message box shows a guess at the next message */
  getPromptSuggestions(): Promise<boolean>
  setPromptSuggestions(enabled: boolean): Promise<void>
  /** Agent reactions: the agent reacts to the person's messages with one emoji its utility model picks */
  getAgentReactions(): Promise<boolean>
  setAgentReactions(enabled: boolean): Promise<void>
  /** Hints for a first message that leaves out something important (EVR-6) */
  getPromptHints(): Promise<boolean>
  setPromptHints(enabled: boolean): Promise<void>
  /** Voice input: the connections that can transcribe speech, the default connection first. */
  getVoiceEngines(): Promise<import('@nexgile/server-core/services').VoiceEngine[]>
  /** Voice input: one recording to text, through a connection's speech-to-text endpoint. */
  transcribeVoice(request: import('@nexgile/server-core/services').VoiceTranscriptionRequest): Promise<import('@nexgile/server-core/services').VoiceTranscriptionResult>

  // Power settings
  getKeepAwakeWhileRunning(): Promise<boolean>
  setKeepAwakeWhileRunning(enabled: boolean): Promise<void>

  // Privacy: crash reporting consent (issue #8)
  getCrashReportingStatus(): Promise<CrashReportingStatus>
  setCrashReportingConsent(consent: 'granted' | 'denied'): Promise<CrashReportingStatus>
  // How saved credentials are protected (issue #10)
  getCredentialStorageStatus(): Promise<CredentialStorageStatus | null>
  // Sandbox for agent commands and local MCP servers (issue #11); null where not supported
  getSandboxSettings(): Promise<SandboxSettingsView | null>
  /** Applies the given fields and returns the settings as they now stand. `allowedDomains: null` drops the person's own list. */
  setSandboxSettings(patch: SandboxSettingsPatch): Promise<SandboxSettingsView | null>
  getSandboxStatus(options?: { recheck?: boolean }): Promise<SandboxStatus | null>
  // Background running (tray / menu bar, launch at login, schedules with the window closed)
  getBackgroundSettings(): Promise<BackgroundSettings>
  /** Applies the given fields and returns the settings as they now stand. */
  setBackgroundSettings(patch: Partial<BackgroundSettings>): Promise<BackgroundSettings>

  // Keyboard shortcuts: user overrides in <config dir>/keybindings.json (KR-17)
  getKeybindings(): Promise<import('@nexgile/shared/keybindings').KeybindingsState>
  updateKeybinding(command: string, change: import('@nexgile/shared/keybindings').KeybindingChange): Promise<import('@nexgile/shared/keybindings').KeybindingsState>
  resetAllKeybindings(): Promise<import('@nexgile/shared/keybindings').KeybindingsState>
  /** Creates keybindings.json if needed and opens it in the default editor; resolves to its path. */
  openKeybindingsFile(): Promise<string>
  onKeybindingsChanged(callback: (state: import('@nexgile/shared/keybindings').KeybindingsState) => void): () => void

  // Code editor and terminal settings: <config dir>/editor-settings.json, VS Code setting names (#26)
  getEditorSettings(): Promise<import('@nexgile/shared/editor-settings').EditorSettingsState>
  /** Sets a setting (undefined resets it), optionally for one language only. */
  updateEditorSetting(key: string, value: unknown, languageId?: string): Promise<import('@nexgile/shared/editor-settings').EditorSettingsState>
  /** Creates editor-settings.json if needed and opens it in the default editor; resolves to its path. */
  openEditorSettingsFile(): Promise<string>
  onEditorSettingsChanged(callback: (state: import('@nexgile/shared/editor-settings').EditorSettingsState) => void): () => void
  // Import from a local VS Code install (#26)
  detectVsCode(): Promise<import('@nexgile/shared/vscode-import/types').VsCodeSourceStatus[]>
  /** Asks for a VS Code user folder; null when cancelled. */
  chooseVsCodeFolder(): Promise<import('@nexgile/shared/vscode-import/types').VsCodeSourceStatus | null>
  /** What importing from `userDir` would do; `appActions` are the app's action ids. */
  previewVsCodeImport(userDir: string, appActions: string[]): Promise<import('@nexgile/shared/vscode-import/types').VsCodeImportPreview>
  runVsCodeImport(userDir: string, appActions: string[], options: import('@nexgile/shared/vscode-import/types').VsCodeImportOptions): Promise<import('@nexgile/shared/vscode-import/types').VsCodeImportResult>

  // VS Code-compatible extensions (#67)
  getExtensionsState(): Promise<import('@nexgile/shared/extensions').ExtensionsState>
  /** Searches the registry in use (the policy's, the user's or Open VSX). */
  searchExtensions(query: string, offset?: number): Promise<import('@nexgile/shared/extensions').RegistrySearchResponse>
  /** Installs (or updates to) the registry's latest version, or `version`. */
  installExtension(id: string, version?: string): Promise<import('@nexgile/shared/extensions').ExtensionsState>
  /** Installs a .vsix: asks for the file unless a path is given; null when cancelled. */
  installExtensionVsix(path?: string): Promise<import('@nexgile/shared/extensions').ExtensionsState | null>
  uninstallExtension(id: string): Promise<import('@nexgile/shared/extensions').ExtensionsState>
  setExtensionEnabled(id: string, enabled: boolean): Promise<import('@nexgile/shared/extensions').ExtensionsState>
  /** The user's registry (null: Open VSX); refused while the policy sets one. */
  setExtensionRegistry(url: string | null): Promise<import('@nexgile/shared/extensions').ExtensionsState>
  /** The contributed color theme the code editor uses (null: the app's own). */
  setExtensionColorTheme(label: string | null): Promise<import('@nexgile/shared/extensions').ExtensionsState>
  /** Extensions installed in a local VS Code, VS Code Insiders or VSCodium. */
  listVsCodeExtensions(): Promise<Array<import('@nexgile/shared/extensions/vscode-extensions').VsCodeExtensionFolder & { installedVersion?: string; allowed: boolean }>>
  importVsCodeExtensions(paths: string[]): Promise<{ imported: number; failed: Array<{ id: string; error: string }>; state: import('@nexgile/shared/extensions').ExtensionsState }>
  getExtensionLog(id?: string): Promise<Array<{ time: string; extensionId?: string; channel: string; level: 'info' | 'warn' | 'error'; text: string }>>
  getExtensionContributions(): Promise<import('@nexgile/shared/extensions').ExtensionContributions>
  readExtensionGrammar(scopeName: string): Promise<{ path: string; content: string } | null>
  getExtensionTheme(label: string): Promise<import('@nexgile/shared/extensions').MonacoThemeData | null>
  /** Fires an activation event (onLanguage:x, ...). */
  activateExtensions(event: string): Promise<void>
  executeExtensionCommand(command: string, args: unknown[], editor?: import('@nexgile/shared/extensions').EditorSnapshot): Promise<import('@nexgile/shared/extensions').CommandResult>
  provideExtensionFeature(kind: import('@nexgile/shared/extensions').ProviderKind, handle: number, ...params: unknown[]): Promise<unknown>
  respondToExtension(id: number, answer: unknown): Promise<void>
  setExtensionWorkspaceFolders(folders: string[]): Promise<void>
  onExtensionsChanged(callback: (state: import('@nexgile/shared/extensions').ExtensionsState) => void): () => void
  onExtensionContributionsChanged(callback: (contributions: import('@nexgile/shared/extensions').ExtensionContributions) => void): () => void
  onExtensionRequest(callback: (request: import('@nexgile/shared/extensions').ExtensionWindowRequest) => void): () => void

  // Tools settings
  getBrowserToolEnabled(): Promise<boolean>
  // Remote agents running JavaScript in the local built-in browser (issue #9; default off)
  setBrowserToolEnabled(enabled: boolean): Promise<void>
  /** The code graph tools: whether this host can keep code graphs, and whether they are turned on. */
  getCodeGraphSettings(): Promise<{ available: boolean; enabled: boolean }>
  /** Off also deletes the graphs that were made. */
  setCodeGraphEnabled(enabled: boolean): Promise<void>
  getComputerUseSettings(): Promise<import('@nexgile/shared/computer-use/types').ComputerUseSettings>
  setComputerUseSettings(patch: Partial<import('@nexgile/shared/computer-use/types').ComputerUseSettings>): Promise<import('@nexgile/shared/computer-use/types').ComputerUseSettings>
  /** Whether computer use can work on this machine; `reason` names what is missing. */
  getComputerUseStatus(): Promise<{ supported: boolean; reason: string | null }>

  // Memory (Settings → Memory): the memory view, memory mode and sensitive-topics setting
  getMemoryOverview(workspaceId: string | null): Promise<import('@nexgile/shared/memory').MemoryOverview>
  setMemorySettings(workspaceId: string | null, patch: Partial<import('@nexgile/shared/memory').MemorySettings>): Promise<import('@nexgile/shared/memory').MemorySettings>
  deleteMemoryEntry(workspaceId: string | null, entry: { scope: import('@nexgile/shared/memory').MemoryScope; id: string; projectId?: string }): Promise<boolean>
  // Memory section of a project's page (PRJ-03)
  getProjectMemory(workspaceId: string, projectId: string): Promise<import('@nexgile/shared/memory').ProjectMemoryView | null>
  updateMemoryEntry(workspaceId: string, entry: { projectId: string; id: string; content: string; putBack?: true }): Promise<import('@nexgile/shared/memory').MemoryEntry | null>
  clearProjectMemory(workspaceId: string, projectId: string): Promise<number>
  /** WIS-7: what the look through the notes of a memory found and changed; null where notes are not looked through. */
  getMemoryTidy(workspaceId: string, scope: import('@nexgile/shared/memory/tidy/types').TidyScope): Promise<import('@nexgile/shared/memory/tidy/types').TidyView | null>
  lookMemoryTidy(workspaceId: string, scope: import('@nexgile/shared/memory/tidy/types').TidyScope): Promise<import('@nexgile/shared/memory/tidy/types').TidyView>
  /** `text`: the words of the person for a joined or corrected note; absent: the proposal as it is. */
  answerMemoryTidy(workspaceId: string, scope: import('@nexgile/shared/memory/tidy/types').TidyScope, findingId: string, answer: import('@nexgile/shared/memory/tidy/types').TidyAnswer, text?: string): Promise<import('@nexgile/shared/memory/tidy/types').TidyView>
  undoMemoryTidy(workspaceId: string, scope: import('@nexgile/shared/memory/tidy/types').TidyScope, changeId: string): Promise<import('@nexgile/shared/memory/tidy/types').TidyView>
  setMemoryTidy(workspaceId: string, scope: import('@nexgile/shared/memory/tidy/types').TidyScope, settings: import('@nexgile/shared/memory/tidy/types').TidyChoices): Promise<import('@nexgile/shared/memory/tidy/types').TidyView>
  /** `memory`: the id of the project, or `account`. */
  onMemoryTidyChanged(callback: (workspaceId: string, memory: string) => void): () => void
  /** WIS-6: the look back at a chat; null: there is none here. */
  getLookBack(workspaceId: string, sessionId: string): Promise<import('@nexgile/shared/look-back/types').LookBackView | null>
  /** Writes its words and proposals down, and asks a model where there is something to say. */
  makeLookBack(workspaceId: string, sessionId: string, options?: { language?: string; isAgain?: boolean }): Promise<import('@nexgile/shared/look-back/types').LookBackView>
  /** `target`: where the proposal goes to, as `targetOf` says it. `text`: the words that the person saw. */
  answerLookBack(workspaceId: string, sessionId: string, target: import('@nexgile/shared/look-back/types').LookBackTarget, proposalId: string, answer: 'take' | 'no', text?: string): Promise<import('@nexgile/shared/look-back/types').LookBackView>
  undoLookBack(workspaceId: string, target: import('@nexgile/shared/look-back/types').LookBackTarget, decisionId: string): Promise<void>
  getWorkstreamLookBack(workspaceId: string, projectId: string): Promise<import('@nexgile/shared/look-back/types').WorkstreamLookBack | null>
  getLookBackState(workspaceId: string): Promise<import('@nexgile/shared/look-back/types').LookBackState | null>
  setLookBackForAll(workspaceId: string, isForAll: boolean): Promise<import('@nexgile/shared/look-back/types').LookBackState>
  /** `sessionId`: null: what holds for the whole workspace. */
  onLookBackChanged(callback: (workspaceId: string, sessionId: string | null) => void): () => void

  // Appearance settings
  getRichToolDescriptions(): Promise<boolean>
  setRichToolDescriptions(enabled: boolean): Promise<void>

  // Prompt caching & context
  getExtendedPromptCache(): Promise<boolean>
  setExtendedPromptCache(enabled: boolean): Promise<void>
  getEnable1MContext(): Promise<boolean>
  setEnable1MContext(enabled: boolean): Promise<void>

  // Agent ignore files (.nexgileignore, global nexgileignore, agentIgnoreFiles)
  getAgentIgnoreSettings(): Promise<AgentIgnoreSettingsView>
  setAgentIgnoreSettings(patch: { files?: string[]; globalFile?: boolean }): Promise<AgentIgnoreSettingsView>
  saveGlobalIgnoreFile(content: string): Promise<AgentIgnoreSettingsView>

  // RTK token optimization
  getRtkEnabled(): Promise<boolean>
  setRtkEnabled(enabled: boolean): Promise<void>
  getRtkStatus(opts?: { forceRecheck?: boolean }): Promise<{ installed: boolean; path: string | null; version: string | null; outdated: boolean; minSafeVersion: string; foundPath: string | null; updateCommand: string }>
  getRtkGain(): Promise<{ totalCommands: number; totalInput: number; totalOutput: number; totalSaved: number; avgSavingsPct: number; totalTimeMs: number; avgTimeMs: number } | null>

  // Decision model (Jev / TypeSafe System One) — opt-in decision layer
  getDecisionLayerSettings(): Promise<DecisionLayerSettings>
  setDecisionLayerSettings(patch: DecisionLayerSettingsPatch): Promise<DecisionLayerSettings>
  getDecisionLayerStatus(): Promise<DecisionLayerStatus>
  setDecisionApiKey(provider: DecisionProviderId, apiKey: string): Promise<void>
  deleteDecisionApiKey(provider: DecisionProviderId): Promise<boolean>
  testDecisionConnection(options?: { settings?: DecisionLayerSettingsPatch; apiKey?: string }): Promise<DecisionTestResult>
  /** GET {baseUrl}/health of the configured local decision server (Laya / custom). Never rejects for network errors. */
  probeDecisionServer(options?: { baseUrl?: string }): Promise<DecisionServerProbe>
  /** Per-feature checks, failures and changes over the last 7 days (from decisions.jsonl). */
  getDecisionUsage(): Promise<Partial<Record<DecisionLayerFeature, DecisionToggleUsage>>>

  // Network proxy settings
  getNetworkProxySettings(): Promise<NetworkProxySettings | undefined>
  setNetworkProxySettings(settings: NetworkProxySettings): Promise<void>

  // Optional Nexgile account sign-in, used for licensing only (#82)
  getNexgileAccountStatus(): Promise<import('@nexgile/shared/account/types').NexgileAccountStatus>
  startNexgileSignIn(): Promise<import('@nexgile/shared/account/types').NexgileSignInResult>
  cancelNexgileSignIn(): Promise<import('@nexgile/shared/account/types').NexgileAccountStatus>
  signOutNexgileAccount(): Promise<import('@nexgile/shared/account/types').NexgileAccountStatus>
  checkNexgileLicense(): Promise<import('@nexgile/shared/account/types').NexgileAccountStatus>

  // Nexgile Cloud: the cloud account of this computer and this workspace's `nexgile-specs` source (HND-03)
  getCloudSpecsStatus(workspaceId: string): Promise<import('@nexgile/shared/cloud/types').CloudSpecsStatus>
  signInToCloudSpecs(workspaceId: string, address: string): Promise<import('@nexgile/shared/cloud/types').CloudSpecsSignInResult>
  cancelCloudSpecsSignIn(workspaceId: string): Promise<import('@nexgile/shared/cloud/types').CloudSpecsStatus>
  signOutCloudSpecs(workspaceId: string): Promise<import('@nexgile/shared/cloud/types').CloudSpecsStatus>
  signOutCloudAccount(workspaceId: string): Promise<import('@nexgile/shared/cloud/types').CloudSpecsStatus>
  setCloudAddress(workspaceId: string, address: string): Promise<import('@nexgile/shared/cloud/types').CloudSpecsStatus>
  /** A workspace's cloud status changed (null: the cloud account, so every workspace) */
  onCloudSpecsChanged(callback: (workspaceId: string | null) => void): () => void
  /** What a chat knows of Specs by itself, for whoever asks (CWK-1). */
  getCoworkSpecs(workspaceId: string, sessionId: string | null): Promise<import('@nexgile/shared/specs/cowork-specs').CoworkSpecs>
  setCoworkSpecs(workspaceId: string, on: boolean, sessionId: string | null): Promise<import('@nexgile/shared/specs/cowork-specs').CoworkSpecs>
  findCoworkSpecs(workspaceId: string, sessionId: string | null, words: string): Promise<import('@nexgile/shared/specs/cowork-specs').CoworkSpecsFound[]>
  onCoworkSpecsChanged(callback: () => void): () => void
  /** The cloud workspaces the computer's cloud account may open, per organisation (HND-05) */
  listCloudWorkspaces(): Promise<import('@nexgile/shared/cloud/types').CloudWorkspaceList>
  /** The cloud account's own sign-in, before opening a cloud workspace (HND-05) */
  signInToCloudAccount(options?: { again?: boolean }): Promise<import('@nexgile/shared/cloud/types').CloudAccountSignInResult>
  /** The cloud account's sign-in with a code that is typed in any browser, at this address or the one in force (CLI-1) */
  signInToCloudWithCode(address?: string): Promise<import('@nexgile/shared/cloud/types').CloudCodeSignIn>
  /** How that sign-in stands: answers when it ends, or after a while */
  waitForCloudCode(): Promise<import('@nexgile/shared/cloud/types').CloudCodeSignIn>
  /** A ticket for SSH into a cloud workspace, or for one of its ports (CLI-4); the `nexgile` program asks for it */
  openCloudTunnel(at: { orgId: string; workspaceId: string }, to: import('@nexgile/shared/cloud/types').CloudTunnelTarget): Promise<import('@nexgile/shared/cloud/types').CloudTunnel>
  /** The company map for the chats of this computer (USE-2): where it can be asked, a question, and the answer that the app still has in its memory */
  ownCompanyMap<Call extends import('@nexgile/shared/cloud/company-map').OwnMapCall>(call: Call): Promise<import('@nexgile/shared/cloud/company-map').OwnMapAnswers[Call['do']]>
  /** Adds a cloud workspace to this computer's list (HND-05) */
  addCloudWorkspace(choice: import('@nexgile/shared/cloud/types').CloudWorkspaceChoice): Promise<Workspace>
  /** CLI-5: a chat of this computer goes on in the cloud. The desktop app only: on its own server these are not there */
  // Bring your setup (CLI-9): `home` is a home folder that was sent, for a workspace in the cloud
  lookAtSetup(workspaceId: string, workingDirectory?: string, home?: import('@nexgile/shared/setup-import/types').SetupHome, keys?: import('@nexgile/shared/setup-import/types').SetupKeys): Promise<import('@nexgile/shared/setup-import/types').SetupLook>
  takeSetup(workspaceId: string, workingDirectory: string | undefined, choices: import('@nexgile/shared/setup-import/types').SetupChoice[], home?: import('@nexgile/shared/setup-import/types').SetupHome, keys?: import('@nexgile/shared/setup-import/types').SetupKeys): Promise<import('@nexgile/shared/setup-import/types').SetupTakeResult>
  setSetupKeys(workspaceId: string, workingDirectory: string | undefined, id: string, values: Array<{ place: string; name: string; value: string }>): Promise<import('@nexgile/shared/setup-import/types').SetupWaitingSource[]>
  letSetupRun(workspaceId: string, workingDirectory: string | undefined, id: string, print: string): Promise<import('@nexgile/shared/setup-import/types').SetupSwitchedOff[]>
  /** The home folder of this computer without its keys, for a workspace elsewhere; `repository` is its name */
  collectHomeSetup(repository?: string): Promise<import('@nexgile/shared/setup-import/types').SetupHome>
  getChatsToCloud(): Promise<import('@nexgile/shared/chat-moves/to-cloud').MoveOverview>
  lookAtChatToCloud(workspaceId: string, sessionId: string): Promise<import('@nexgile/shared/chat-moves/to-cloud').ChatToCloudLook>
  getChatToCloudTargets(workspaceId: string, sessionId: string): Promise<import('@nexgile/shared/chat-moves/to-cloud').MoveTargets>
  sendChatToCloud(request: import('@nexgile/shared/chat-moves/to-cloud').MoveRequest): Promise<import('@nexgile/shared/chat-moves/to-cloud').MoveUnderWay>
  goOnWithChatToCloud(id: string): Promise<import('@nexgile/shared/chat-moves/to-cloud').MoveUnderWay | null>
  stopChatToCloud(id: string): Promise<import('@nexgile/shared/chat-moves/to-cloud').MoveUnderWay | null>
  onChatsToCloudChanged(callback: (overview: import('@nexgile/shared/chat-moves/to-cloud').MoveOverview) => void): () => void
  /** CLI-7: folders of this computer that the person's own chats in the cloud may use. The desktop app only */
  getLocalFolders(): Promise<import('@nexgile/shared/local-folders').LocalFoldersState>
  getLocalFolderCalls(): Promise<import('@nexgile/shared/local-folders').FolderCall[]>
  getPlacesForLocalFolders(): Promise<import('@nexgile/shared/local-folders').FolderPlaces>
  lookAtLocalFolder(path: string): Promise<{ real: string } | { why: import('@nexgile/shared/local-folders').ShareFoldersNo }>
  shareLocalFolders(request: import('@nexgile/shared/local-folders').ShareFoldersRequest): Promise<import('@nexgile/shared/local-folders').ShareFoldersResult>
  stopLocalFolders(): Promise<void>
  answerLocalFolders(questionId: string, says: 'yes' | 'no'): Promise<void>
  onLocalFoldersChanged(callback: (state: import('@nexgile/shared/local-folders').LocalFoldersState) => void): () => void
  /** CLI-8: the list of all work, of this computer and of the cloud workspaces of its cloud account. The desktop app only */
  getAllWork(isOpen: boolean): Promise<import('@nexgile/shared/all-work/change').WorkList>
  findWork(words: string): Promise<import('@nexgile/shared/all-work/cloud').FoundWork>
  replyToWork(key: string, askId: string, answer: import('@nexgile/shared/all-work/types').WorkAnswer): Promise<import('@nexgile/shared/all-work/change').WorkReply>
  readAllWorkAgain(): Promise<void>
  onAllWorkChanged(callback: (change: import('@nexgile/shared/all-work/change').WorkChange) => void): () => void
  /** CLI-6: a chat of a cloud workspace comes to this computer. The desktop app only */
  getChatsToComputer(): Promise<import('@nexgile/shared/chat-moves/to-computer').ToComputerOverview>
  lookAtCloudChat(chat: import('@nexgile/shared/chat-moves/to-computer').CloudChat): Promise<import('@nexgile/shared/chat-moves/to-computer').ToComputerAnswer>
  lookInFolderForCloudChat(chat: import('@nexgile/shared/chat-moves/to-computer').CloudChat, folder: string): Promise<import('@nexgile/shared/chat-moves/to-computer').FolderAnswer>
  bringCloudChat(request: import('@nexgile/shared/chat-moves/to-computer').BringRequest): Promise<import('@nexgile/shared/chat-moves/to-computer').ComingChat>
  goOnWithCloudChat(id: string): Promise<import('@nexgile/shared/chat-moves/to-computer').ComingChat | null>
  stopStepOfCloudChat(id: string): Promise<import('@nexgile/shared/chat-moves/to-computer').ComingChat | null>
  stopCloudChat(id: string): Promise<import('@nexgile/shared/chat-moves/to-computer').ComingChat | null>
  onChatsToComputerChanged(callback: (overview: import('@nexgile/shared/chat-moves/to-computer').ToComputerOverview) => void): () => void

  // Work items from Nexgile Cloud, run on this computer (HND-03)
  listWorkItems(workspaceId: string, filter?: import('@nexgile/shared/cloud/work-items').WorkItemsListFilter): Promise<import('@nexgile/shared/cloud/work-items').WorkItemsListResult>
  getWorkItem(workspaceId: string, key: string, organisation?: string): Promise<import('@nexgile/shared/cloud/work-items').WorkItemGetResult>
  setWorkItemStatus(workspaceId: string, key: string, status: import('@nexgile/shared/cloud/work-items').DesktopSetStatus, options?: { organisation?: string; takeOver?: boolean }): Promise<import('@nexgile/shared/cloud/work-items').WorkItemSetStatusResult>
  startWorkItemThread(workspaceId: string, key: string, options?: import('@nexgile/shared/cloud/work-items').WorkItemStartOptions): Promise<import('@nexgile/shared/cloud/work-items').WorkItemStartResult>
  startWorkItemSpecTask(workspaceId: string, key: string, options?: import('@nexgile/shared/cloud/work-items').WorkItemStartOptions): Promise<import('@nexgile/shared/cloud/work-items').WorkItemStartResult>
  getWorkItemLocalTargets(workspaceId: string, key: string, organisation?: string): Promise<import('@nexgile/shared/cloud/work-items').WorkItemsResult<{ targets: import('@nexgile/shared/cloud/work-items').WorkItemLocalTarget[] }>>
  /** Send again what waits for an item: its outbox entries and a comment shown as Not sent */
  retryWorkItem(workspaceId: string, key: string, organisation?: string): Promise<import('@nexgile/shared/cloud/work-items').WorkItemsResult<{ sent: boolean }>>
  /** A work item changed (its key), or the workspace's list (null) */
  onWorkItemsChanged(callback: (workspaceId: string, key: string | null) => void): () => void

  // OpenTelemetry export of agent activity (#80)
  /** Managed settings (MDM / Group Policy / policy file) in force on this computer (issue #79) */
  getManagedSettings(): Promise<import('@nexgile/shared/managed-settings/types').ManagedSettingsState>
  refreshManagedSettings(): Promise<import('@nexgile/shared/managed-settings/types').ManagedSettingsState>
  onManagedSettingsChanged(callback: (state: import('@nexgile/shared/managed-settings/types').ManagedSettingsState) => void): () => void
  getOpenTelemetrySettings(): Promise<import('@nexgile/shared/telemetry/otlp').OpenTelemetryState>
  setOpenTelemetrySettings(settings: import('@nexgile/shared/telemetry/otlp').OpenTelemetrySettings): Promise<import('@nexgile/shared/telemetry/otlp').OpenTelemetryState>
  getOpenTelemetryStatus(): Promise<import('@nexgile/shared/telemetry/otlp').OpenTelemetryStatus>
  sendOpenTelemetryTest(): Promise<import('@nexgile/shared/telemetry/otlp').OpenTelemetryTestResult>
  // Built-in browser site allow-list / block-list (issue #16). Set rejects with a message naming invalid entries.
  getBrowserSitePolicy(): Promise<BrowserSitePolicy>
  setBrowserSitePolicy(policy: BrowserSitePolicy): Promise<BrowserSitePolicy>
  // Approved variables for ${VAR} expansion in MCP source config (issue #17); null resets to defaults
  getMcpApprovedEnvVars(): Promise<McpApprovedEnvVarSettings>
  setMcpApprovedEnvVars(variables: string[] | null): Promise<McpApprovedEnvVarSettings>

  // Design systems for artifacts (ART-32, #265): the one in force for a folder, every token with its file
  getDesignSystem(folder?: string): Promise<import('@nexgile/shared/design-system/browser').DesignSystemView>
  saveDesignSystemAsDefault(folder?: string): Promise<import('@nexgile/shared/design-system/browser').DesignSystemView>
  /** The tokens.json to open for editing (the code's tokens are first written into the folder's .nexgile/design-system/) */
  editDesignSystem(folder?: string): Promise<{ file: string; view: import('@nexgile/shared/design-system/browser').DesignSystemView }>

  // Office add-ins for Excel and PowerPoint (#71)
  getOfficeState(): Promise<import('@nexgile/shared/office').OfficeBridgeState>
  setOfficeSettings(patch: Partial<import('@nexgile/shared/office').OfficeBridgeSettings>): Promise<import('@nexgile/shared/office').OfficeBridgeState>
  newOfficePairingCode(): Promise<import('@nexgile/shared/office').OfficeBridgeState>
  trustOfficeCertificate(): Promise<import('@nexgile/shared/office').OfficeInstallResult>
  installOfficeAddins(): Promise<import('@nexgile/shared/office').OfficeInstallResult>
  showOfficeManifest(host: import('@nexgile/shared/office').OfficeHost): Promise<void>
  disconnectOfficeDocument(documentId: string): Promise<import('@nexgile/shared/office').OfficeBridgeState>
  revokeOfficeClients(): Promise<import('@nexgile/shared/office').OfficeBridgeState>

  // Audit export of sessions and tool calls (#81)
  exportAuditRecord(options: import('@nexgile/shared/audit/types').AuditExportOptions): Promise<import('@nexgile/shared/audit/types').AuditExportResult>
  verifyAuditRecord(): Promise<import('@nexgile/shared/audit/types').AuditVerifyResult>

  refreshBadge(): Promise<void>
  setDockIconWithBadge(dataUrl: string): Promise<void>
  onBadgeDraw(callback: (data: { count: number; iconDataUrl: string }) => void): () => void
  onBadgeDrawWindows(callback: (data: { count: number }) => void): () => void
  getWindowFocusState(): Promise<boolean>
  onWindowFocusChange(callback: (isFocused: boolean) => void): () => void
  onNotificationNavigate(callback: (data: { workspaceId: string; sessionId: string; projectSlug?: string; taskId?: string }) => void): () => void

  // Theme preferences sync across windows
  broadcastThemePreferences(preferences: { mode: string; colorTheme: string; font: string; motion?: string }): Promise<void>
  onThemePreferencesChange(callback: (preferences: { mode: string; colorTheme: string; font: string; motion?: string }) => void): () => void

  // Workspace theme sync across windows
  broadcastWorkspaceThemeChange(workspaceId: string, themeId: string | null): Promise<void>
  onWorkspaceThemeChange(callback: (data: { workspaceId: string; themeId: string | null }) => void): () => void

  // Workbench (code editor beside the chat): see protocol/workbench.ts
  resolveChatContext(request: import('@nexgile/shared/protocol').ChatContextResolveRequest): Promise<import('@nexgile/shared/protocol').ChatContextResolveResult>
  chatContextStatus(request: import('@nexgile/shared/protocol').ChatContextStatusRequest): Promise<import('@nexgile/shared/protocol').ChatContextStatus | null>
  suggestChatContextArguments(request: import('@nexgile/shared/protocol').ChatContextSuggestRequest): Promise<import('@nexgile/shared/protocol').ChatContextArgumentSuggestion[]>
  checkChatContextFiles(request: import('@nexgile/shared/protocol').ChatContextCheckFilesRequest): Promise<import('@nexgile/shared/protocol').ChatContextIgnoredFile[]>
  /** How a project's files, functions and packages are written, for dictation */
  chatContextNames(request: import('@nexgile/shared/protocol').ChatContextNamesRequest): Promise<string[]>
  workbenchReadTextFile(path: string): Promise<import('@nexgile/shared/protocol').WorkbenchTextFile>
  workbenchWriteTextFile(path: string, content: string, eol?: 'LF' | 'CRLF', options?: import('@nexgile/shared/protocol').WorkbenchWriteOptions): Promise<import('@nexgile/shared/protocol').WorkbenchWriteResult>
  /** Replace the set of files this window watches (its open editor tabs) */
  workbenchWatchFiles(paths: string[]): Promise<void>
  /** Files under `root` (the session's folder) for Quick Open; .gitignore'd files left out, capped */
  workbenchListFiles(root: string): Promise<import('@nexgile/shared/protocol').WorkbenchFileList>
  onWorkbenchFilesChanged(callback: (paths: string[]) => void): () => void
  workbenchReadDirectory(dir: string): Promise<import('@nexgile/shared/protocol').WorkbenchDirListing>
  workbenchExplorerStatus(root: string): Promise<import('@nexgile/shared/protocol').WorkbenchExplorerStatus>
  workbenchWatchFolders(folders: string[]): Promise<void>
  onWorkbenchFoldersChanged(callback: (folders: string[]) => void): () => void
  /** Search view: find text in a folder's files; a newer call from this window cancels the running one */
  workbenchSearchText(query: import('@nexgile/shared/protocol').WorkbenchSearchQuery): Promise<import('@nexgile/shared/protocol').WorkbenchSearchResult>
  /** What could come next at the cursor (SHW-7); a newer question of this window ends the one before */
  workbenchCompleteCode(request: import('@nexgile/shared/protocol').CodeCompletionRequest): Promise<import('@nexgile/shared/protocol').CodeCompletionAnswer>
  /** Search view: replace matches (or preview with `dryRun`); files with unsaved edits go in `skipPaths` */
  workbenchReplaceText(request: import('@nexgile/shared/protocol').WorkbenchReplaceRequest): Promise<import('@nexgile/shared/protocol').WorkbenchReplaceResult>

  // Git operations
  getGitBranch(dirPath: string): Promise<string | null>
  /** Coding mode worktree picker: local repos (workspace folder + these recent folders) and `gh repo list` */
  listCodingRepos(workspaceId: string, recentDirs: string[], options?: { refreshGitHub?: boolean }): Promise<import('@nexgile/shared/protocol').RepoListing>
  /** Creates a new session's worktree (cloning a GitHub-only repo first); rejects with git's reason */
  createCodingWorktree(workspaceId: string, request: import('@nexgile/shared/protocol').CreateWorktreeRequest, recentDirs: string[]): Promise<import('@nexgile/shared/protocol').CreateWorktreeResult>

  // Source Control view (see protocol/source-control.ts). `dir` is the session's folder; paths are
  // relative to the repository root. Failed git commands reject with git's message.
  sourceControlStatus(dir: string): Promise<import('@nexgile/shared/protocol').SourceControlStatusResult>
  sourceControlInit(dir: string): Promise<import('@nexgile/shared/protocol').SourceControlStatusResult>
  sourceControlStage(dir: string, paths: string[] | 'all'): Promise<void>
  sourceControlUnstage(dir: string, paths: string[] | 'all'): Promise<void>
  /** Throws away unstaged changes (untracked files are deleted); `merge`: gives up the merge that is open */
  sourceControlDiscard(dir: string, paths: string[] | 'all' | 'merge'): Promise<void>
  sourceControlFileDiff(dir: string, path: string, staged: boolean, origPath?: string): Promise<import('@nexgile/shared/protocol').SourceControlFileDiff>
  sourceControlCommit(dir: string, message: string): Promise<import('@nexgile/shared/protocol').SourceControlCommitResult>
  sourceControlBranches(dir: string): Promise<import('@nexgile/shared/protocol').SourceControlBranch[]>
  sourceControlCreateBranch(dir: string, name: string, from?: string): Promise<void>
  sourceControlSwitchBranch(dir: string, name: string, remote?: boolean): Promise<void>
  sourceControlFetch(dir: string): Promise<void>
  sourceControlPull(dir: string): Promise<void>
  sourceControlPush(dir: string): Promise<{ published: boolean }>
  sourceControlSync(dir: string): Promise<import('@nexgile/shared/protocol').SourceControlSyncResult>
  /** Ends the commit, push, pull or change of branch that runs there, with the repository's own checks */
  sourceControlStop(dir: string): Promise<{ stopped: boolean }>
  /** Conventional Commits message for the staged changes, written by the session's model */
  sourceControlGenerateCommitMessage(sessionId: string, dir: string): Promise<import('@nexgile/shared/protocol').SourceControlCommitMessageResult>

  // PR watcher (Coding mode): subscribe per session, then receive pushes; see protocol/pr-watch.ts
  prWatchSubscribe(sessionId: string): Promise<{ subscriptionId: string | null; state: import('@nexgile/shared/protocol').PrWatchSessionState }>
  prWatchUnsubscribe(subscriptionId: string): Promise<void>
  prWatchRefresh(sessionId: string): Promise<void>
  /** Card details for one carousel entry (by its stable PR id) */
  prWatchGetDetails(sessionId: string, prId: string): Promise<import('@nexgile/shared/protocol').PrDetails | null>
  /** Pin a PR to the session by URL or number (verifies before persisting) */
  prWatchBind(sessionId: string, ref: string): Promise<import('@nexgile/session-tools-core').PrBindToolResult>
  /** Remove a pinned PR from the session */
  prWatchUnbind(sessionId: string, ref: string): Promise<import('@nexgile/session-tools-core').PrUnbindToolResult>
  /** Enable/disable GitHub auto-merge for one of the session's PRs */
  prWatchSetAutoMerge(sessionId: string, ref: string, enabled: boolean, method?: import('@nexgile/shared/protocol').PrMergeMethod): Promise<import('@nexgile/session-tools-core').PrAutoMergeToolResult>
  /** Turn auto-fix (the card's Fix toggle) on/off for one of the session's PRs, by its entry id */
  prWatchSetAutoFix(sessionId: string, prId: string, enabled: boolean): Promise<import('@nexgile/shared/protocol').PrAutoFixResult>
  onPrWatchChanged(callback: (sessionId: string, state: import('@nexgile/shared/protocol').PrWatchSessionState) => void): () => void

  // Git Bash (Windows)
  checkGitBash(): Promise<GitBashStatus>
  browseForGitBash(): Promise<string | null>
  setGitBashPath(path: string): Promise<{ success: boolean; error?: string }>

  // Menu actions (from renderer to main)
  menuQuit(): Promise<void>
  menuNewWindow(): Promise<void>
  menuMinimize(): Promise<void>
  menuMaximize(): Promise<void>
  menuGetWindowState(): Promise<{ maximized: boolean; fullscreen: boolean }>
  menuZoomIn(): Promise<void>
  menuZoomOut(): Promise<void>
  menuZoomReset(): Promise<void>
  menuToggleDevTools(): Promise<void>
  menuUndo(): Promise<void>
  menuRedo(): Promise<void>
  menuCut(): Promise<void>
  menuCopy(): Promise<void>
  menuPaste(): Promise<void>
  menuSelectAll(): Promise<void>

  // Browser pane management
  browserPane: {
    create(input?: string | BrowserPaneCreateOptions): Promise<string>
    destroy(id: string): Promise<void>
    /** End one of the agent's browser sessions (BRW-02): its next call starts it over and is told so */
    closeSession(id: string): Promise<void>
    /** Take over, Give back, Done, Skip, or the panel closing on one of the agent's sessions (BRW-03) */
    takeover(id: string, action: import('@nexgile/shared/protocol').BrowserTakeoverPanelAction): Promise<void>
    /** Answer the page's dialog, file chooser or field picker card (BRW-11). `ok` false: the card had changed. */
    answerPageCard(id: string, answer: import('@nexgile/shared/protocol').BrowserPageCardAnswer): Promise<{ ok: boolean; result?: string }>
    /** The sign-in bar (BRW-12): Save (or Replace), Not now, or Forget the kept sign-in. */
    signIn(id: string, action: 'save' | 'dismiss' | 'forget' | 'share'): Promise<{ ok: boolean; error?: string; offer?: { id: string; until: string } }>
    /** The page's issues for the Browser panel's list, oldest first (BRW-06) */
    diagnostics(id: string): Promise<import('@nexgile/shared/protocol').BrowserDiagnostic[]>
    /** Clear all issues of a browser's list (BRW-06) */
    clearDiagnostics(id: string): Promise<void>
    /** What the agent did in a browser, oldest first, for the step rail (BRW-05) */
    steps(id: string): Promise<import('@nexgile/shared/protocol').BrowserStep[]>
    /** Open a file one of the browser's steps produced (BRW-05) */
    /** The desktop opens the file; the cloud runner answers its place in the workspace's folder (WEB-08, WEB-09) */
    openStepArtifact(id: string, filePath: string): Promise<void | { path: string }>
    /** Record a GIF of the browser from the panel's toolbar, or stop (any) recording and save it (BRW-08) */
    record(id: string, op: 'start' | 'stop'): Promise<import('@nexgile/shared/protocol').BrowserRecordingSummary | null>
    /** Select an element (BRW-07): the picker runs in the page until a click (the element) or a cancel (null) */
    pickElement(id: string, options?: { edit?: boolean }): Promise<import('@nexgile/shared/protocol').BrowserPickResult | null>
    /** Changes by hand (SHW-5): an element of the list again, with its values; null puts the ring around it away */
    lookAtElement(id: string, path: import('@nexgile/shared/protocol').PageEditStep[] | null): Promise<import('@nexgile/shared/protocol').PageEditLook | null>
    /** The list of the changes, the whole list instead of the one with this number, and the page without and with them */
    pageEdits(id: string): Promise<import('@nexgile/shared/protocol').PageEdits>
    editPage(id: string, rev: number, edits: import('@nexgile/shared/protocol').PageEdit[]): Promise<import('@nexgile/shared/protocol').PageEdits & { isLate?: true }>
    editPictures(id: string): Promise<import('@nexgile/shared/protocol').PageEditPictures>
    cancelPick(id: string): Promise<void>
    /** The element under a point of the page (fractions of the viewport), for an annotation mark (BRW-07) */
    elementAt(id: string, x: number, y: number): Promise<import('@nexgile/shared/protocol').BrowserPickedElement | null>
    /** A picture of the page to annotate (BRW-07) */
    captureForAnnotate(id: string): Promise<import('@nexgile/shared/protocol').BrowserAnnotateCapture>
    list(): Promise<BrowserInstanceInfo[]>
    navigate(id: string, url: string): Promise<{ url: string; title: string }>
    goBack(id: string): Promise<void>
    goForward(id: string): Promise<void>
    reload(id: string): Promise<void>
    stop(id: string): Promise<void>
    focus(id: string): Promise<void>
    /** Show the instance in this window's browser pane at `rect` (CSS px, viewport coordinates) */
    dock(id: string, rect: { x: number; y: number; width: number; height: number }): Promise<void>
    /** Take the instance out of this window's browser pane (it goes back to its hidden window) */
    undock(id: string): Promise<void>
    emptyStateLaunch(payload: BrowserEmptyStateLaunchPayload): Promise<BrowserEmptyStateLaunchResult>
    onStateChanged(callback: (info: BrowserInstanceInfo) => void): () => void
    /** `lost`: nobody closed it, its page or the browser process ended by itself (the web app's runner says so) */
    onRemoved(callback: (id: string, end?: 'lost') => void): () => void
    onInteracted(callback: (id: string) => void): () => void
    /**
     * The live view of a cloud browser (RUN-14), which the web app's Browser panel draws (WEB-08, `LiveBrowserView`).
     * The desktop's main process answers none of these (its panel is a real browser view): its host says they are
     * unavailable (`CLOUD_LIVE_VIEW_METHODS`).
     */
    /** Frames of the browser for this client, at most `options`' size; the answer is the size they come in now. */
    watch(id: string, options: import('@nexgile/shared/protocol').BrowserPanelWatchOptions): Promise<import('@nexgile/shared/protocol').BrowserPanelWatchResult>
    unwatch(id: string): Promise<void>
    /** The frame `seq` is drawn: the next one may come. */
    frameAck(id: string, seq: number): Promise<void>
    /** The person's mouse, wheel, keys and text, in the frame's pixels; at most 50 events a call. */
    input(id: string, events: import('@nexgile/shared/protocol').BrowserPanelInput | import('@nexgile/shared/protocol').BrowserPanelInput[]): Promise<import('@nexgile/shared/protocol').BrowserPanelInputResult>
    /** Lay the page out at this size (CSS pixels): the holder's panel, after Take over. */
    setViewSize(id: string, size: import('@nexgile/shared/protocol').BrowserPanelViewSize): Promise<import('@nexgile/shared/protocol').BrowserPanelViewSize>
    onFrame(callback: (id: string, frame: import('@nexgile/shared/protocol').BrowserPanelFrame) => void): () => void
  }

  /**
   * The screen of a cloud workspace for programs that are no web page (MCH-7), which the web app's Screen panel draws.
   * The desktop's main process answers none of these: its agent uses the person's own screen.
   * `sessionId` is the chat beside which it is looked at. Of a thread that works on a machine of its own (MCH-2) it is the screen of that machine.
   */
  screen: {
    state(sessionId?: string): Promise<import('@nexgile/shared/protocol').ScreenState>
    start(sessionId?: string): Promise<import('@nexgile/shared/protocol').ScreenState>
    /** Ends the screen and the programs on it */
    stop(sessionId?: string): Promise<import('@nexgile/shared/protocol').ScreenState>
    takeover(action: import('@nexgile/shared/protocol').ScreenTakeoverAction, sessionId?: string): Promise<void>
    setSize(size: import('@nexgile/shared/protocol').ScreenSize, sessionId?: string): Promise<import('@nexgile/shared/protocol').ScreenState>
    /** The text that was copied or marked last on the screen; null without any */
    copy(sessionId?: string): Promise<string | null>
    watch(options: import('@nexgile/shared/protocol').BrowserPanelWatchOptions, sessionId?: string): Promise<import('@nexgile/shared/protocol').BrowserPanelWatchResult>
    unwatch(sessionId?: string): Promise<void>
    frameAck(seq: number, sessionId?: string): Promise<void>
    input(events: import('@nexgile/shared/protocol').BrowserPanelInput | import('@nexgile/shared/protocol').BrowserPanelInput[], sessionId?: string): Promise<import('@nexgile/shared/protocol').BrowserPanelInputResult>
    /** The workspace's own */
    onStateChanged(callback: (state: import('@nexgile/shared/protocol').ScreenState) => void): () => void
    /** The screen of a thread's own machine, with the chats of that thread */
    onThreadStateChanged(callback: (state: import('@nexgile/shared/protocol').ScreenState, sessionIds: string[]) => void): () => void
    /** `threadId`: of a thread's own machine */
    onFrame(callback: (frame: import('@nexgile/shared/protocol').BrowserPanelFrame, threadId?: string) => void): () => void
  }

  /** The phones of a cloud workspace for the apps that it builds (MCH-8), by their id. The desktop's main process answers none of these. */
  phone: {
    state(): Promise<import('@nexgile/shared/protocol').PhonesState>
    start(system: import('@nexgile/shared/protocol').PhoneSystem): Promise<import('@nexgile/shared/protocol').PhonesState>
    stop(id: string): Promise<import('@nexgile/shared/protocol').PhonesState>
    takeover(id: string, action: import('@nexgile/shared/protocol').PhoneTakeoverAction): Promise<void>
    /** Turns it, goes back or home, or sets its network, theme, language or place */
    do(id: string, action: import('@nexgile/shared/protocol').PhoneAction): Promise<import('@nexgile/shared/protocol').PhonesState>
    watch(id: string, options: import('@nexgile/shared/protocol').BrowserPanelWatchOptions): Promise<import('@nexgile/shared/protocol').BrowserPanelWatchResult>
    unwatch(id: string): Promise<void>
    frameAck(id: string, seq: number): Promise<void>
    input(id: string, events: import('@nexgile/shared/protocol').BrowserPanelInput | import('@nexgile/shared/protocol').BrowserPanelInput[]): Promise<import('@nexgile/shared/protocol').BrowserPanelInputResult>
    onStateChanged(callback: (state: import('@nexgile/shared/protocol').PhonesState) => void): () => void
    onFrame(callback: (id: string, frame: import('@nexgile/shared/protocol').BrowserPanelFrame) => void): () => void
  }

  /** Docker and the system packages of a cloud workspace (MCH-5). The desktop's main process answers none of these. */
  containers: {
    state(): Promise<import('@nexgile/shared/protocol').WorkspaceMachineState>
    /** The switch of this workspace; off ends Docker and its containers */
    setOn(isOn: boolean): Promise<import('@nexgile/shared/protocol').WorkspaceMachineState>
    /** Deletes all images, containers and volumes */
    reset(): Promise<import('@nexgile/shared/protocol').WorkspaceMachineState>
    /** Resolves once they are installed; rejects with what the installation said */
    addPackages(names: string[]): Promise<import('@nexgile/shared/protocol').WorkspaceMachineState>
    removePackages(names: string[]): Promise<import('@nexgile/shared/protocol').WorkspaceMachineState>
    /** The system of the image again, without any package that was added. */
    resetPackages(): Promise<import('@nexgile/shared/protocol').WorkspaceMachineState>
    onStateChanged(callback: (state: import('@nexgile/shared/protocol').WorkspaceMachineState) => void): () => void
  }

  /** The databases beside a cloud workspace (MCH-6). The desktop's main process answers none of these. */
  sideServices: {
    state(): Promise<import('@nexgile/shared/protocol').SideServicesState>
    /** Answers at once; the state says how it goes on. `seen`: what the person had before them; when somebody else changed it meanwhile, it is refused */
    set(kind: import('@nexgile/shared/protocol').SideServiceKind, choice: import('@nexgile/shared/protocol').SideServiceChoice, seen?: import('@nexgile/shared/protocol').SideServiceChoice): Promise<import('@nexgile/shared/protocol').SideServicesState>
    /** Deletes what is in it, of all threads, and fills it again */
    empty(kind: import('@nexgile/shared/protocol').SideServiceKind): Promise<import('@nexgile/shared/protocol').SideServicesState>
    log(kind: import('@nexgile/shared/protocol').SideServiceKind): Promise<import('@nexgile/shared/protocol').SideServiceLog>
    onStateChanged(callback: (state: import('@nexgile/shared/protocol').SideServicesState) => void): () => void
  }

  // Cookie import into the built-in browser (issue #74)
  browserCookies: {
    listSources(): Promise<CookieImportSource[]>
    import(request: CookieImportRequest): Promise<CookieImportResult>
  }

  // The user's own Chrome as the agent's browser (issue #75)
  chromeBrowser: {
    getStatus(): Promise<ChromeBrowserStatus>
    setAgentBrowser(browser: AgentBrowserChoice): Promise<ChromeBrowserStatus>
    resetConnectionCode(): Promise<ChromeBrowserStatus>
    /** Copies the extension to its folder and opens it in the file manager; resolves with the path */
    showExtensionFolder(): Promise<string>
  }

  // Threads in projects (THR-01): the threads.* settings and a project's chat and threads
  threads: {
    getSettings(): Promise<import('@nexgile/shared/threads/settings').ThreadsSettings>
    setSettings(patch: Partial<import('@nexgile/shared/threads/settings').ThreadsSettings>): Promise<import('@nexgile/shared/threads/settings').ThreadsSettings>
    onSettingsChanged(callback: (settings: import('@nexgile/shared/threads/settings').ThreadsSettings) => void): () => void
    getProject(workspaceId: string, projectIdOrSlug: string): Promise<import('@nexgile/shared/threads/types').ProjectThreadsState>
    onChanged(callback: (event: import('@nexgile/shared/threads/types').ProjectThreadsChangedEvent) => void): () => void
    /** THR-02: each project's thread counts, by project id, for the Projects page's row line. */
    getSummaries(workspaceId: string): Promise<Record<string, import('@nexgile/shared/threads/state').ProjectThreadsSummary>>
    /** THR-02: New project's "Before you start": is `gh` installed and signed in (run in `folder` when it can be read). */
    checkGitHubCli(workspaceId: string, folder?: string): Promise<import('@nexgile/shared/threads/types').GitHubCliCheck>
    /** THR-03: the person's message in the project chat; the coordinator answers it. `files`: the absolute paths **Attach files** picked. */
    sendMessage(workspaceId: string, projectIdOrSlug: string, text: string, files?: string[], replyTo?: import('@nexgile/shared/sessions/reply-to').MessageReplyRef, said?: import('@nexgile/shared/protocol').AboutRules): Promise<import('@nexgile/shared/threads/types').ProjectChatEntry>
    /** THR-03: the project page opened; a new project's first open may take a first look. */
    openProject(workspaceId: string, projectIdOrSlug: string): Promise<{ firstLook: boolean }>
    /** THR-04: stop a thread (a Working one is interrupted, a Queued one leaves the queue). */
    stopThread(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<void>
    /** THR-18: the person's Rename, Pin, Color or Snooze on a thread's Overview row. */
    setThreadMarks(workspaceId: string, projectIdOrSlug: string, threadId: string, patch: import('@nexgile/shared/threads/types').ThreadMarksPatch): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** THR-18: the person opened these threads, or chose Mark all as read. */
    markRead(workspaceId: string, projectIdOrSlug: string, threadIds: string[]): Promise<void>
    /** THR-05: resolve a thread; its worktree is removed unless it must stay (`worktreeKept` says why). */
    resolveThread(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** THR-05: reopen a resolved thread; a removed worktree comes back with its saved changes. */
    reopenThread(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** THR-05: merge the thread's base into its branch in its worktree. */
    updateFromBase(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<{ outcome: 'merged' | 'up_to_date' | 'conflict' | 'refused' | 'failed'; detail?: string }>
    /** THR-05: run a failed worktree setup again. */
    retrySetup(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<void>
    /** THR-05: start a thread whose setup failed without it. */
    startAnyway(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<void>
    /** THR-21: save a change to the project's thread settings (Project settings); null puts a field back to its default. */
    updateProjectSettings(workspaceId: string, projectIdOrSlug: string, patch: import('@nexgile/shared/threads/project-settings').ProjectThreadSettingsPatch): Promise<import('@nexgile/shared/threads/project-settings').ProjectThreadSettings>
    /** THR-21: what Project settings shows beside the settings (keep awake available, the folder's kind). */
    getSettingsInfo(workspaceId: string, projectIdOrSlug: string): Promise<import('@nexgile/shared/threads/types').ProjectThreadsSettingsInfo>
    /** THR-21: Restart coordinator: its reply in progress is lost; threads are not affected. */
    restartCoordinator(workspaceId: string, projectIdOrSlug: string): Promise<void>
    /** Stop (or Esc) in the project chat's box: the coordinator's reply stops; what it answered is not asked again. */
    stopCoordinator(workspaceId: string, projectIdOrSlug: string): Promise<void>
    /** A file pasted into the project chat's box with no path (a screenshot): saved in the project; returns its path to attach. */
    savePastedFile(workspaceId: string, projectIdOrSlug: string, name: string, base64: string): Promise<string>
    /** THR-21: Check disk use: what the project's thread worktrees take on disk. */
    measureWorktrees(workspaceId: string, projectIdOrSlug: string): Promise<{ bytes: number; worktrees: number }>
    /** THR-06: Edit / Add on a thread's card: its "Done when" lines, one per line. */
    setDoneWhen(workspaceId: string, projectIdOrSlug: string, threadId: string, text: string): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** THR-08: the person's action on a card (Suggested threads, Plan, Decision); returns the threads it started. */
    cardAction(workspaceId: string, projectIdOrSlug: string, cardId: string, action: import('@nexgile/shared/threads/cards').CardAction): Promise<Array<{ threadId: string; title: string; state: string }>>
    /** THR-07: a thread's steps for its pane, each cut at 4,000 characters. */
    getThreadSteps(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<{ steps: import('@nexgile/shared/threads/pane').ThreadStep[]; more: boolean; rewind?: Record<string, import('@nexgile/shared/threads/types').ThreadRewindMode[]> }>
    /** THR-12: Rewind to here. */
    rewindThread(workspaceId: string, projectIdOrSlug: string, threadId: string, messageId: string, mode: import('@nexgile/shared/threads/types').ThreadRewindMode): Promise<import('@nexgile/shared/threads/rewind').RewindResult>
    /** THR-12: Undo rewind, until the thread runs again. */
    undoRewind(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<import('@nexgile/shared/threads/rewind').RewindResult>
    /** THR-14: **Run** on a thread's card: its app, on its own port. */
    runApp(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<import('@nexgile/shared/threads/apps').ThreadAppStatus>
    /** THR-14: **Stop** on a thread's card; whether its app was running. */
    stopApp(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<boolean>
    /** THR-14: the apps of a project's threads started since the app opened. */
    getApps(workspaceId: string, projectIdOrSlug: string): Promise<import('@nexgile/shared/threads/apps').ThreadAppStatus[]>
    /** THR-14: **Open trace** on a recording of a thread's report. */
    openTrace(workspaceId: string, projectIdOrSlug: string, threadId: string, trace: string): Promise<void>
    /** THR-14: a recording's animation (base64), for its thumbnail; null when not kept or too large. */
    recordingPreview(workspaceId: string, projectIdOrSlug: string, threadId: string, video: string): Promise<{ mime: string; base64: string } | null>
    /** THR-07: Show more: one step's whole text (null when it can no longer be read). */
    getThreadStep(workspaceId: string, projectIdOrSlug: string, threadId: string, stepId: string): Promise<string | null>
    /** THR-07: the person's words from a thread's pane: read at its next step, carried on with, or added to its task. */
    sendToThread(workspaceId: string, projectIdOrSlug: string, threadId: string, text: string, replyTo?: import('@nexgile/shared/sessions/reply-to').MessageReplyRef): Promise<'steered' | 'resumed' | 'added' | 'budget'>
    /** THR-07: Profile of this thread: its own connection (before it starts) and effort. */
    setThreadProfile(workspaceId: string, projectIdOrSlug: string, threadId: string, profile: import('@nexgile/shared/threads/project-settings').ProjectModelChoice): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** MCH-2: where a thread that did not start will work; null: as its workstream says. One that waits for a machine may still work here. */
    setThreadMachine(workspaceId: string, projectIdOrSlug: string, threadId: string, worksOn: import('@nexgile/shared/threads/machines').ThreadWorksOn | null): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** MCH-2: a note of a thread on a machine of its own goes into the workstream's memory, or away. */
    answerMemoryNote(workspaceId: string, projectIdOrSlug: string, threadId: string, noteId: string, isKept: boolean): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** AUT-7: the goal of the workstream that is a number; null where there are no such goals. */
    getGoal(workspaceId: string, projectIdOrSlug: string): Promise<import('@nexgile/shared/threads/goals').GoalView | null>
    /** AUT-7: sets a goal (`version` null), or changes the one of this version. */
    setGoal(workspaceId: string, projectIdOrSlug: string, goal: import('@nexgile/shared/threads/goals').GoalInput, version: number | null): Promise<import('@nexgile/shared/threads/goals').GoalView>
    actOnGoal(workspaceId: string, projectIdOrSlug: string, action: import('@nexgile/shared/threads/goals').GoalAction, version: number): Promise<import('@nexgile/shared/threads/goals').GoalView>
    /** AUT-7: measures once and keeps nothing. */
    tryGoal(workspaceId: string, projectIdOrSlug: string, goal: import('@nexgile/shared/threads/goals').GoalInput): Promise<import('@nexgile/shared/threads/goals').GoalTried>
    /** #2470: approved numbers of the company map that can measure a goal and that the person may ask for, by words of their names. */
    findGoalNumbers(workspaceId: string, projectIdOrSlug: string, words: string): Promise<import('@nexgile/shared/threads/goals').GoalNumbers>
    /** THR-07: What went wrong?: one request over the thread; its answer is kept on the thread. */
    runInsights(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** THR-07: Use this change: What went wrong?'s change made to the project's instructions. */
    useInsightsChange(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** THR-07: Remember this: What went wrong?'s fact goes to the project chat as the person's message, once. */
    rememberInsights(workspaceId: string, projectIdOrSlug: string, threadId: string, text: string): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** THR-15: a button on a thread's PR card; Review PR returns the address to open. */
    prAction(workspaceId: string, projectIdOrSlug: string, threadId: string, action: import('@nexgile/shared/threads/pull-requests').ThreadPrButton): Promise<{ openUrl?: string; asked?: true; pr?: import('@nexgile/shared/threads/types').ThreadPr }>
    /** THR-16: a PR card's switch: `watch` (Tell the thread about failing checks and review comments) or `mergeWhenReady`. */
    setPrSwitch(workspaceId: string, projectIdOrSlug: string, threadId: string, name: 'watch' | 'mergeWhenReady', on: boolean): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** PRQ-10: for the stack whose top `threadId` is: merge it from below, or stop that; for a part whose part below was closed: take its change along, or go on without it. */
    stackAction(workspaceId: string, projectIdOrSlug: string, threadId: string, action: import('@nexgile/shared/threads/stacks').StackAction): Promise<void>
    /** PRQ-8: the lines around the failure of a job that the PR card names (`ThreadPr.failing`); `folder`: the card of another repository of the thread. */
    getPrJobLog(workspaceId: string, projectIdOrSlug: string, threadId: string, job: { number: number; name: string; url?: string; folder?: string }): Promise<import('@nexgile/shared/threads/failed-jobs').ShownJobLog>
    /** PRQ-11: what the pull request on a card says, and the team's template that it follows; `folder`: the card of another repository of the thread. */
    getPrText(workspaceId: string, projectIdOrSlug: string, threadId: string, pr: { number: number; folder?: string }): Promise<import('@nexgile/shared/threads/pr-template').ShownPrText>
    /** THR-20: Copy wake link: the link a script opens to start a run of the project's scheduled task. */
    /** THR-20: a scheduled task's wake link, or with kind 'thread' a thread's own. */
    getWakeLink(workspaceId: string, projectIdOrSlug: string, id: string, kind?: 'task' | 'thread'): Promise<string>
    /** THR-10: Approve (spend as much again) or Deny (stop it) for a thread at its budget. */
    answerBudget(workspaceId: string, projectIdOrSlug: string, threadId: string, approve: boolean): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** THR-22: Approve, Allow for this thread or Deny what a thread asks. */
    answerAsk(workspaceId: string, projectIdOrSlug: string, threadId: string, askId: string, answer: import('@nexgile/shared/threads/approvals').ThreadAskAnswer): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** THR-13: the person's answer to a thread's folder request. */
    answerFolderRequest(workspaceId: string, projectIdOrSlug: string, threadId: string, requestId: string, answer: 'read' | 'change' | 'deny'): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
    /** THR-23: Resume threads the app's closing, Pause or Archive stopped (absent: every one the app's closing stopped); the ids that carry on. */
    resumeThreads(workspaceId: string, projectIdOrSlug: string, threadIds?: string[]): Promise<string[]>
    /** THR-23: the project page this window shows (null: none), so a project on screen sends no notifications. */
    setViewing(workspaceId: string, projectIdOrSlug: string | null): Promise<void>
    /** THR-09: Edit one of the person's messages: the coordinator reads it again, marked edited (null: nothing changed). */
    editMessage(workspaceId: string, projectIdOrSlug: string, entryId: string, text: string, files?: string[], said?: import('@nexgile/shared/protocol').AboutRules): Promise<import('@nexgile/shared/threads/types').ProjectChatEntry | null>
    /** THR-09: Delete one of the person's messages. */
    deleteMessage(workspaceId: string, projectIdOrSlug: string, entryId: string): Promise<void>
    /** An emoji reaction from the person on a project chat message, added or taken back: the entry as it is now, or null when nothing changed. */
    toggleReaction(workspaceId: string, projectIdOrSlug: string, entryId: string, emoji: string): Promise<import('@nexgile/shared/threads/types').ProjectChatEntry | null>
    /** THR-09: Retry on "The coordinator could not answer". */
    retryCoordinator(workspaceId: string, projectIdOrSlug: string): Promise<void>
    /** THR-09: a /btw side question about the project; resolves with its finished exchange. */
    askSideQuestion(workspaceId: string, projectIdOrSlug: string, question: string, exchangeId: string): Promise<import('@nexgile/shared/slash-commands/btw').BtwExchange>
    /** THR-09: Stop a side answer still running. */
    stopSideQuestion(workspaceId: string, projectIdOrSlug: string, exchangeId: string): Promise<void>
    /** THR-09: the project's earlier side questions. */
    getSideQuestions(workspaceId: string, projectIdOrSlug: string): Promise<import('@nexgile/shared/slash-commands/btw').BtwExchange[]>
    /** THR-09: Clear the project's side questions. */
    clearSideQuestions(workspaceId: string, projectIdOrSlug: string): Promise<void>
    /** THR-11: Review changes: what a thread changed (all, or its last turn; compared with its base or a branch). Only reads. */
    getThreadChanges(workspaceId: string, projectIdOrSlug: string, threadId: string, options?: { show?: import('@nexgile/shared/threads/review').ThreadChangesShow; compareWith?: string }): Promise<import('@nexgile/shared/threads/review').ThreadChanges>
    /** THR-11: Apply to my folder: the thread's work as uncommitted changes in the project's folder (`unsavedPaths`: files an editor holds unsaved). */
    applyToFolder(workspaceId: string, projectIdOrSlug: string, threadId: string, unsavedPaths?: string[]): Promise<import('@nexgile/shared/threads/review').ApplyResult>
    /** THR-11: Move back to my folder: its work applied to the folder, its chat an ordinary chat there, the thread resolved. */
    moveBackToFolder(workspaceId: string, projectIdOrSlug: string, threadId: string, unsavedPaths?: string[]): Promise<import('@nexgile/shared/threads/review').ApplyResult>
    /** THR-11: the projects a chat can move to (those holding its folder), or why it cannot. */
    getMoveTargets(workspaceId: string, sessionId: string): Promise<import('@nexgile/shared/threads/review').MoveToThreadTargets>
    /** THR-11: Move This Chat to a Thread: the chat and its folder's uncommitted changes become a thread of the project. */
    moveChatToThread(workspaceId: string, sessionId: string, projectIdOrSlug: string, unsavedPaths?: string[]): Promise<import('@nexgile/shared/threads/review').MoveToThreadResult>
    /** THR-24: Threads: Pause (true) / Resume (false) the project. */
    setPaused(workspaceId: string, projectIdOrSlug: string, paused: boolean): Promise<void>
    /** THR-24: Threads: Continue This Chat as a Project: a new project (no projectId) or an existing one. */
    continueChat(workspaceId: string, sessionId: string, target: { projectId?: string }): Promise<{ projectId: string; projectSlug: string; created: boolean }>
    /** THR-17: Compare side by side: up to 4 threads' results, changes and last steps. */
    compareThreads(workspaceId: string, projectIdOrSlug: string, threadIds: string[]): Promise<import('@nexgile/shared/threads/attempts').SideBySideColumn[]>
    /** THR-17: Keep this one: the other attempts of its card are resolved, their work saved. */
    keepAttempt(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<import('@nexgile/shared/threads/types').ThreadRecord>
  }

  // Settings > Browser (BRW-01)
  browserSettings: {
    get(): Promise<BrowserSettingsState>
    set(patch: { enabled?: boolean; settings?: Partial<BrowserSettings> }): Promise<BrowserSettingsState>
    onChanged(callback: (state: BrowserSettingsState) => void): () => void
    /** "Which browser will be used?" */
    checkBrowser(): Promise<BrowserEngineCheck>
    /**
     * The workspace folder's .nexgile/browser.json, or null when the workspace has no folder. `place` is one of the
     * answer's `places` (a cloud workspace with several repositories); without it, the file that applies in its folder.
     */
    getProjectFile(workspaceId: string, place?: string): Promise<BrowserProjectFileInfo | null>
    approveProjectFile(workspaceId: string, digest: string, place?: string): Promise<BrowserProjectFileInfo>
    revokeProjectFile(workspaceId: string, place?: string): Promise<BrowserProjectFileInfo>
    createProjectFile(workspaceId: string, place?: string): Promise<BrowserProjectFileInfo>
    /** The desktop opens the file in the person's editor and answers its path; the runner answers `{ path }` for the web app to open (WEB-09) */
    openProjectFile(workspaceId: string, place?: string): Promise<string | { path: string }>
    /** Which of these `secret:` keys have a value saved in the keychain */
    getSavedSecrets(keys: string[]): Promise<string[]>
    setSecret(key: string, value: string): Promise<void>
    deleteSecret(key: string): Promise<void>
    listSignIns(workspaceId: string, place?: string): Promise<BrowserSavedSignIn[]>
    forgetSignIn(workspaceId: string, environment: string, session: string, place?: string): Promise<BrowserSavedSignIn[]>
    forgetAllSignIns(workspaceId: string, place?: string): Promise<BrowserSavedSignIn[]>
  }

  // Recording a workflow in the built-in browser for the agent to repeat (issue #76)
  browserWorkflow: {
    /** Starts recording a browser tab (a recording in another tab stops first): a workflow, or a test (BRW-09) */
    start(instanceId: string, mode?: RecordingMode): Promise<WorkflowRecordingStatus>
    /** Stops recording; resolves with the recorded steps */
    stop(): Promise<RecordedStep[]>
    status(): Promise<WorkflowRecordingStatus>
    /** Saves the steps as a skill in the current workspace */
    save(request: SaveWorkflowRequest): Promise<SaveWorkflowResult>
    /** Saves the steps as a Playwright journey in the chat's e2e folder (Record test, BRW-09) */
    saveTest(request: SaveJourneyTestRequest): Promise<SaveJourneyTestResult>
  }

  // Integrated terminal (desktop only): each session's shell (terminal id = the session id) and
  // the dev servers the agent starts, each in a terminal named "Nexgile: <command>" (issue #30)
  terminal: {
    /** Open a terminal, or reattach to the running one (its output so far is in `buffer`). The session's shell starts on first open. `by`: the view, when it types (`TypedPart`). */
    open(terminalId: string, size: TerminalSize, by?: string): Promise<TerminalInfo>
    write(terminalId: string, data: string, part?: TypedPart): Promise<void>
    resize(terminalId: string, cols: number, rows: number): Promise<void>
    /** Stop the process and start it again: a fresh shell in the same folder, or the same dev server command */
    restart(terminalId: string, size: TerminalSize): Promise<TerminalInfo>
    /** Stop the process and forget the terminal (closes its tab) */
    close(terminalId: string): Promise<void>
    /** Recent output as plain text (for #terminal); null when there is no such terminal */
    getOutput(terminalId: string, options?: { maxLines?: number }): Promise<TerminalOutput | null>
    /** A session's terminals: its shell first, then its dev servers */
    list(sessionId: string): Promise<TerminalSummary[]>
    /** Stop a dev server, keeping its tab and output */
    stop(terminalId: string): Promise<TerminalSummary | null>
    onData(callback: (terminalId: string, data: string) => void): () => void
    onExit(callback: (terminalId: string, exitCode: number) => void): () => void
    onListChanged(callback: (sessionId: string, terminals: TerminalSummary[]) => void): () => void
  }

  // Run and Debug (DAP debug sessions, desktop only). `key` is the chat session id (or 'default').
  debug: {
    /** Start a debug session, replacing the key's current one */
    start(key: string, request: DebugStartRequest): Promise<DebugSessionState>
    stop(key: string): Promise<void>
    /** Stop and start again with the same configuration; null when the key has no session */
    restart(key: string): Promise<DebugSessionState | null>
    command(key: string, command: DebugStepCommand): Promise<void>
    /** Replace a file's breakpoints in the running session */
    setBreakpoints(key: string, path: string, breakpoints: DebugSourceBreakpoint[]): Promise<DebugBreakpointResult[]>
    getState(key: string): Promise<DebugSessionState | null>
    scopes(key: string, frameId: number): Promise<DebugScope[]>
    variables(key: string, variablesReference: number): Promise<DebugVariable[]>
    evaluate(key: string, expression: string, frameId?: number): Promise<DebugEvaluateResult>
    /** Configurations from the folder's .vscode/launch.json */
    launchConfigs(root: string): Promise<DebugLaunchConfigsResult>
    onState(callback: (state: DebugSessionState) => void): () => void
    onOutput(callback: (key: string, output: DebugOutput) => void): () => void
  }

  // Language servers (#28, desktop only): the editor's open files go to LSP servers per folder
  lsp: {
    /** The editor opened a file; returns the servers that took it */
    didOpen(document: LspTextDocument): Promise<LspOpenResult>
    didChange(root: string, path: string, version: number, changes: LspContentChange[]): Promise<void>
    didClose(root: string, path: string): Promise<void>
    /** The folder's servers and the diagnostics they reported */
    getState(root: string): Promise<LspRootState>
    /** Definition, uses, rename, format or hover of an open file */
    ask(request: LspAskRequest): Promise<LspAnswer>
    /** The editor wrote files of the folder, open or not */
    didSave(root: string, paths: string[]): Promise<void>
    onDiagnostics(callback: (diagnostics: LspFileDiagnostics) => void): () => void
    onStatus(callback: (status: LspServerStatus) => void): () => void
  }

  // LLM Connections (provider configurations)
  listLlmConnections(): Promise<LlmConnection[]>
  listLlmConnectionsWithStatus(): Promise<LlmConnectionWithStatus[]>
  getLlmConnection(slug: string): Promise<LlmConnection | null>
  getLlmConnectionApiKey(slug: string): Promise<string | null>
  saveLlmConnection(connection: LlmConnection): Promise<{ success: boolean; error?: string; code?: ProfileErrorCode }>
  deleteLlmConnection(slug: string): Promise<{ success: boolean; error?: string; code?: ProfileErrorCode }>
  /** Add a profile: a copy of `sourceSlug` named `name`, using its sign-in (PRV-03) */
  duplicateLlmConnection(sourceSlug: string, name: string): Promise<{ success: boolean; slug?: string; error?: string; code?: ProfileErrorCode }>
  /** Refresh a saved profile's model list from its provider (Model Settings, PRV-04) */
  refreshLlmConnectionModels(slug: string): Promise<{ success: boolean; error?: string }>
  /** Codex rate limits or the OpenRouter / Requesty balance of a profile (PRV-06) */
  getLlmConnectionUsage(slug: string): Promise<import('@nexgile/shared/config/provider-usage').ProviderUsageResult>
  /** Refresh models in the setup form (PRV-01): `GET <base>/models` of a catalog provider, from the main process. */
  listProviderModels(params: import('@nexgile/shared/protocol').ListProviderModelsParams): Promise<import('@nexgile/shared/protocol').ListProviderModelsResult>
  testLlmConnection(slug: string): Promise<{ success: boolean; error?: string }>
  setDefaultLlmConnection(slug: string): Promise<{ success: boolean; error?: string }>
  getDefaultThinkingLevel(): Promise<ThinkingLevel>
  setDefaultThinkingLevel(level: ThinkingLevel): Promise<{ success: boolean; error?: string }>
  /** Claude auto-compact window in tokens; null = the SDK default (the model's full window) */
  getAutoCompactWindow(): Promise<number | null>
  setAutoCompactWindow(tokens: number | null): Promise<void>
  /** Terminal command timeout in seconds (1–600); null = no limit. */
  getTerminalCommandTimeout(): Promise<number | null>
  setTerminalCommandTimeout(seconds: number | null): Promise<void>
  /** Installed terminal profiles and the default one (#32); `selected` null = Automatic. */
  getTerminalProfiles(): Promise<TerminalProfilesInfo>
  setDefaultTerminalProfile(id: string | null): Promise<void>
  /** COW-04: a new chat starts on the last model and effort chosen ('last'), or always on the defaults */
  getNewSessionModelChoice(): Promise<'last' | 'default'>
  setNewSessionModelChoice(choice: 'last' | 'default'): Promise<void>
  /** COW-04: the model and effort last picked, which new chats start on (null: none, the defaults stand) */
  getModelChoice(): Promise<ModelChoice | null>
  /** Save a pick made in a chip with no chat of its own (the coordinator's, a thread's) as that default */
  setModelChoice(choice: Pick<ModelChoice, 'llmConnection' | 'model' | 'thinkingLevel'>): Promise<void>
  /** Model for Claude subagents whose call names none; null = the session's model */
  getSubagentModel(): Promise<'haiku' | 'sonnet' | null>
  setSubagentModel(model: 'haiku' | 'sonnet' | null): Promise<void>
  /** Model of prompt and verifier hooks (MSH-13). */
  getHookModel(): Promise<'fast' | 'session'>
  setHookModel(model: 'fast' | 'session' | null): Promise<void>
  /** Suggestions while somebody types (SHW-7) */
  getCodeCompletion(): Promise<import('@nexgile/shared/protocol').CodeCompletionState>
  setCodeCompletion(changes: Partial<import('@nexgile/shared/protocol').CodeCompletionSettings>): Promise<import('@nexgile/shared/protocol').CodeCompletionState>
  /** Smart intent detection: a message read as a question is answered without changes (default on). */
  getIntentDetection(): Promise<boolean>
  setIntentDetection(enabled: boolean): Promise<void>
  /** Always allow mode switch / Always allow sub-tasks (Settings → Permissions), both off by default */
  getDelegationAutoApprovals(): Promise<{ modeSwitch: boolean; subtasks: boolean }>
  setDelegationAutoApprovals(update: { modeSwitch?: boolean; subtasks?: boolean }): Promise<void>
  /** Auto mode's reviewer settings */
  getAutoModeSettings(): Promise<{ connection?: string; model?: string; timeoutMs?: number; environmentNotes: string }>
  setAutoModeSettings(update: { connection?: string | null; model?: string | null; timeoutMs?: number | null; environmentNotes?: string }): Promise<{ connection?: string; model?: string; timeoutMs?: number; environmentNotes: string }>
  /** The live line's words (Claude Code's spinnerVerbs); null = Claude Code's list alone */
  getSpinnerVerbs(): Promise<{ mode: 'append' | 'replace'; verbs: string[] } | null>
  setSpinnerVerbs(value: { mode: 'append' | 'replace'; verbs: string[] } | null): Promise<{ mode: 'append' | 'replace'; verbs: string[] } | null>
  /** New spec workflow (Settings → Modes; the Coding Agent's specDefaultWorkflow, default "ask") */
  getSpecDefaultWorkflow(): Promise<'ask' | 'requirements-first' | 'design-first' | 'quick'>
  setSpecDefaultWorkflow(workflow: 'ask' | 'requirements-first' | 'design-first' | 'quick'): Promise<void>
  setWorkspaceDefaultLlmConnection(workspaceId: string, slug: string | null): Promise<{ success: boolean; error?: string }>

  // Projects (workspace-scoped)
  getProjects(workspaceId: string): Promise<unknown>
  getProject(workspaceId: string, projectIdOrSlug: string): Promise<unknown | null>
  createProject(workspaceId: string, input: import('@nexgile/shared/projects/types').CreateProjectInput): Promise<import('@nexgile/shared/projects/types').ProjectConfig>
  updateProject(workspaceId: string, projectSlug: string, patch: import('@nexgile/shared/projects/types').ProjectConfigPatch, basedOn?: import('@nexgile/shared/projects/types').ProjectConfigPatch): Promise<import('@nexgile/shared/projects/types').ProjectConfig>
  /** THR-23: the thread worktrees kept because they hold unpushed work. */
  deleteProject(workspaceId: string, projectSlug: string, options?: { unpushed?: boolean; artifacts?: 'keep' | 'delete' }): Promise<{ keptWorktrees: string[] } | undefined>
  archiveProject(workspaceId: string, projectSlug: string): Promise<import('@nexgile/shared/projects/types').ProjectConfig>
  unarchiveProject(workspaceId: string, projectSlug: string): Promise<import('@nexgile/shared/projects/types').ProjectConfig>
  listProjectAssets(workspaceId: string, projectSlug: string): Promise<unknown>
  uploadProjectAsset(workspaceId: string, projectSlug: string, input: { filename: string; base64?: string; text?: string; sourcePath?: string }): Promise<import('@nexgile/shared/projects/types').ProjectAsset>
  deleteProjectAsset(workspaceId: string, projectSlug: string, filename: string): Promise<void>
  // Library (PRJ-05): Context → Files
  listProjectLibrary(workspaceId: string, projectSlug: string): Promise<import('@nexgile/shared/projects').ProjectLibraryEntry[]>
  addProjectLibraryFiles(workspaceId: string, projectSlug: string, paths: string[]): Promise<import('@nexgile/shared/projects').AddLibraryFilesResult>
  addProjectLibraryFolder(workspaceId: string, projectSlug: string, folderPath: string): Promise<import('@nexgile/shared/projects').AddLibraryFolderResult>
  replaceProjectLibraryItem(workspaceId: string, projectSlug: string, id: string, picked?: string): Promise<{ entry: import('@nexgile/shared/projects').ProjectLibraryEntry; notice?: string }>
  removeProjectLibraryItem(workspaceId: string, projectSlug: string, id: string): Promise<boolean>
  /** ART-03: Restore version `version` of a Library file as its newest version. */
  restoreProjectLibraryVersion(workspaceId: string, projectSlug: string, id: string, version: number): Promise<{ entry: import('@nexgile/shared/projects').ProjectLibraryEntry; added: boolean }>
  /** A project's spend, by session, model and day, and its cost limit (PRJ-10). Null for an unknown project. */
  getProjectUsage(workspaceId: string, projectIdOrSlug: string): Promise<import('@nexgile/shared/projects/usage').ProjectUsageSummary | null>
  addProjectUrl(workspaceId: string, projectSlug: string, input: import('@nexgile/shared/projects/types').AddProjectContextUrlInput): Promise<import('@nexgile/shared/projects/types').ProjectContextUrl>
  removeProjectUrl(workspaceId: string, projectSlug: string, idOrUrl: string): Promise<boolean>
  /** "Before you start": can the folder be read, and does Git run there when it is a repository (PRJ-01). */
  checkProjectFolder(workspaceId: string, path: string): Promise<import('@nexgile/shared/projects/types').ProjectFolderCheck>
  // Environment (PRJ-07): secret values go in, never come back out
  saveProjectEnvironment(workspaceId: string, projectSlug: string, input: import('@nexgile/shared/projects/types').ProjectEnvironmentInput, basedOn?: import('@nexgile/shared/projects/types').ProjectEnvironmentInput): Promise<import('@nexgile/shared/projects/types').ProjectConfig>
  setProjectSecret(workspaceId: string, projectSlug: string, name: string, value: string): Promise<import('@nexgile/shared/projects/types').ProjectConfig>
  deleteProjectSecret(workspaceId: string, projectSlug: string, name: string): Promise<import('@nexgile/shared/projects/types').ProjectConfig>
  runProject(workspaceId: string, projectSlug: string, kind: import('@nexgile/shared/projects/types').ProjectRunKind): Promise<import('@nexgile/shared/projects/types').ProjectRunStatus>
  getProjectRunStatus(workspaceId: string, projectSlug: string): Promise<import('@nexgile/shared/projects/types').ProjectRunStatus[]>
  stopProjectRun(workspaceId: string, projectSlug: string): Promise<number>
  onProjectsChanged(callback: (workspaceId: string, projects: unknown) => void): () => void

  // Pages (workspace-scoped mini dashboards)
  getPages(workspaceId: string): Promise<import('@nexgile/shared/pages/types').LoadedPage[]>
  getPage(workspaceId: string, pageIdOrSlug: string): Promise<import('@nexgile/shared/pages/types').LoadedPage | null>
  createPage(workspaceId: string, input: import('@nexgile/shared/pages/types').CreatePageInput): Promise<import('@nexgile/shared/pages/types').PageConfig>
  /** Optional fields (projectId, description, refresh) accept explicit null = clear (undefined is dropped by the JSON transport). */
  updatePage(workspaceId: string, pageSlug: string, patch: Partial<Omit<import('@nexgile/shared/pages/types').PageConfig, 'id' | 'slug' | 'createdAt' | 'contentDigest' | 'lastRefresh' | 'grants' | 'share' | 'projectId' | 'description' | 'refresh'>> & { projectId?: string | null; description?: string | null; refresh?: import('@nexgile/shared/pages/types').PageRefreshSpec | null }): Promise<import('@nexgile/shared/pages/types').PageConfig>
  deletePage(workspaceId: string, pageSlug: string): Promise<{ publicCopyMayRemain: boolean }>
  getPageContent(workspaceId: string, pageSlug: string): Promise<{ content: string | null; contentDigest?: string }>
  setPageContent(workspaceId: string, pageSlug: string, content: string): Promise<import('@nexgile/shared/pages/types').PageConfig>
  getPageData(workspaceId: string, pageSlug: string): Promise<import('@nexgile/shared/pages/types').PageDataSnapshot | null>
  listPageGrants(workspaceId: string, pageSlug: string): Promise<import('@nexgile/shared/pages/types').PageActionGrant[]>
  issuePageGrant(workspaceId: string, pageSlug: string, input: { action: import('@nexgile/shared/pages/types').PageActionDescriptor; description?: string; ttlMs?: number }): Promise<import('@nexgile/shared/pages/types').PageActionGrant>
  revokePageGrant(workspaceId: string, pageSlug: string, grantId: string): Promise<boolean>
  createPageLease(workspaceId: string, pageSlug: string): Promise<{ lease: import('@nexgile/shared/pages/types').PageRenderLease; content: string }>
  releasePageLease(workspaceId: string, leaseId: string): Promise<void>
  executePageAction(workspaceId: string, request: import('@nexgile/shared/pages/types').PageActionRequest): Promise<import('@nexgile/shared/pages/types').PageActionResult>
  cancelPageAction(workspaceId: string, requestId: string): Promise<boolean>
  /** The page as one offline HTML file with its current data (issue #4); the caller saves it. */
  exportPageHtml(workspaceId: string, pageSlug: string): Promise<{ html: string; fileName: string }>
  publishPageAsClaudeArtifact(workspaceId: string, pageSlug: string): Promise<import('@nexgile/shared/pages/types').PageConfig>
  /** Read a page's cached poster as a data URL — only returns when fresh (digest matches current content). */
  getPageThumbnail(workspaceId: string, pageSlug: string): Promise<{ dataUrl: string; digest: string } | null>
  /** Request a (re)capture of a page's poster (no-op on hosts without a capturer). */
  regeneratePageThumbnail(workspaceId: string, pageSlug: string): Promise<boolean>
  onPagesChanged(callback: (workspaceId: string, pages: import('@nexgile/shared/pages/types').LoadedPage[]) => void): () => void

  // Artifacts (ART-08): typed, versioned artifacts of the workspace
  listArtifacts(workspaceId: string, filters?: import('@nexgile/core/types').ArtifactListFilters): Promise<import('@nexgile/core/types').ArtifactConfig[]>
  /** A project's artifacts (by id or slug), each with the threads that made or changed it, newest first (ART-25). */
  listProjectArtifacts(workspaceId: string, project: string): Promise<import('@nexgile/shared/artifacts/project-artifacts').ProjectArtifactEntry[]>
  /** The titles of the threads of these projects, by project id then thread id (ART-27 list view). */
  getArtifactThreadTitles(workspaceId: string, projectIds: string[]): Promise<Record<string, Record<string, string>>>
  getArtifact(workspaceId: string, id: string): Promise<import('@nexgile/core/types').ArtifactConfig | null>
  /** The version (current when `n` is left out) with its content, or `{ error: 'unreadable' }` when its files are gone. */
  getArtifactVersion(workspaceId: string, id: string, n?: number): Promise<import('@nexgile/core/types').ArtifactVersionResult>
  /** ART-68: the page a version of a page artifact shows: an app's built page, an html version's content */
  getArtifactPage(workspaceId: string, id: string, n?: number, options?: import('@nexgile/shared/artifacts/page-types').ArtifactPageOptions): Promise<import('@nexgile/shared/artifacts/page-types').ArtifactPageResult>
  /** ART-20: a render check picture of version `n` (`390-light.jpg`…) as a data: URL, or null. */
  getArtifactCheckPicture(workspaceId: string, id: string, n: number, file: string): Promise<string | null>
  /** Runs the render check on version `n` (one the person wrote); the result arrives as a `checked` change. */
  runArtifactCheck(workspaceId: string, id: string, n: number): Promise<import('@nexgile/shared/artifacts/render-check').ArtifactRunCheckResult>
  listArtifactVersions(workspaceId: string, id: string): Promise<import('@nexgile/core/types').ArtifactVersion[]>
  /** The person makes an artifact; with `sessionId`, its provenance is that chat's (looked up by the server). */
  createArtifact(workspaceId: string, input: import('@nexgile/core/types').ArtifactCreateRequest): Promise<import('@nexgile/core/types').ArtifactConfig>
  /** The person's own edit: refused with stale_base when `base` is not the current version. */
  updateArtifact(workspaceId: string, id: string, input: import('@nexgile/core/types').ArtifactUpdateRequest): Promise<{ config: import('@nexgile/core/types').ArtifactConfig; version: import('@nexgile/core/types').ArtifactVersion }>
  restoreArtifactVersion(workspaceId: string, id: string, n: number, base?: number): Promise<import('@nexgile/core/types').ArtifactConfig>
  /** ART-49: ask the artifact's owner to change only the selected part */
  askToChangeArtifact(workspaceId: string, request: import('@nexgile/shared/artifacts/selection').ArtifactAskToChangeRequest): Promise<import('@nexgile/shared/artifacts/selection').ArtifactAskToChangeResult>
  /** ART-40: the person's comment on an artifact; one sent now goes to whoever may change it */
  addArtifactComment(workspaceId: string, request: import('@nexgile/shared/artifacts/comments').ArtifactCommentInput): Promise<import('@nexgile/shared/artifacts/comments').ArtifactCommentAdded>
  /** ART-40: send the held comments (or those named) together, as one message */
  sendArtifactComments(workspaceId: string, id: string, ids?: string[], fromSessionId?: string): Promise<import('@nexgile/shared/artifacts/comments').ArtifactCommentsSent>
  deleteArtifactComment(workspaceId: string, id: string, commentId: string): Promise<import('@nexgile/core/types').ArtifactConfig>
  /** ART-40: watch an artifact: a version someone else writes shows a notification */
  setArtifactWatched(workspaceId: string, id: string, watched: boolean): Promise<import('@nexgile/core/types').ArtifactConfig>
  /** ART-45: a page's window.nexgile call, forwarded by the viewer; the server makes every check */
  callArtifactCapability(workspaceId: string, request: import('@nexgile/shared/artifacts/capabilities').ArtifactCapabilityCallRequest): Promise<import('@nexgile/shared/artifacts/capabilities').ArtifactCapabilityCallResult>
  /** ART-45: Allow, Don't allow or Reset one capability of one artifact */
  /** ART-37: the artifacts policy in force, the person's switches and what the organisation set */
  getArtifactsPolicy(): Promise<import('@nexgile/shared/artifacts/policy').ArtifactsPolicyView>
  /** ART-37: Settings → Artifacts switches; refused for a key the organisation set */
  setArtifactsSettings(patch: Partial<import('@nexgile/shared/artifacts/policy').ArtifactsUserSettings>): Promise<import('@nexgile/shared/artifacts/policy').ArtifactsPolicyView>
  setArtifactCapabilityGrant(workspaceId: string, id: string, capability: import('@nexgile/core/types').ArtifactCapability, decision: import('@nexgile/shared/artifacts/capabilities').CapabilityDecision): Promise<import('@nexgile/core/types').ArtifactConfig>
  renameArtifact(workspaceId: string, id: string, name: string): Promise<import('@nexgile/core/types').ArtifactConfig>
  pinArtifact(workspaceId: string, id: string, pinned: boolean): Promise<import('@nexgile/core/types').ArtifactConfig>
  duplicateArtifact(workspaceId: string, id: string): Promise<import('@nexgile/core/types').ArtifactConfig>
  deleteArtifact(workspaceId: string, id: string): Promise<void>
  /** The person's unsaved edits (ART-39), and the version the agent saved since they started, if any. */
  getArtifactDraft(workspaceId: string, id: string): Promise<import('@nexgile/core/types').ArtifactDraftState | null>
  saveArtifactDraft(workspaceId: string, id: string, base: number, content: string): Promise<import('@nexgile/core/types').ArtifactDraft>
  /** Removes the person's draft; with `savedAt`, only the one written at that time (another window's stays). */
  discardArtifactDraft(workspaceId: string, id: string, savedAt?: string): Promise<void>
  /** A sheet artifact's version (current when `n` is left out), or `content` the grid shows, as an .xlsx workbook, base64. */
  exportArtifactXlsx(workspaceId: string, id: string, n?: number, content?: string): Promise<{ base64: string; fileName: string }>
  /** ART-36: export a version to a format; `download` hands the files back for Save as… */
  exportArtifact(workspaceId: string, request: import('@nexgile/shared/artifacts/export-formats').ArtifactExportRequest): Promise<import('@nexgile/shared/artifacts/export-formats').ArtifactExportResult>
  /** ART-36: what Copy puts on the clipboard (Markdown, source or a PNG), after the secret check */
  copyArtifact(workspaceId: string, id: string, n?: number, mode?: 'clipboard' | 'source'): Promise<import('@nexgile/shared/artifacts/export-formats').ArtifactCopyResult>
  /** The draft merged with the current version from its base; conflicting regions keep both texts between markers. */
  mergeArtifactDraft(workspaceId: string, id: string, labels?: { mine: string; theirs: string }): Promise<import('@nexgile/core/types').ArtifactDraftMerge>
  /** Save as artifact on an Office file (ART-44): a doc, slides or sheet made from it, and what did not come across. */
  /** Save as artifact on a chat answer or inline block (ART-31): makes the artifact, or its next version on a save again */
  saveArtifactFromChat(workspaceId: string, input: import('@nexgile/core/types').ArtifactSaveFromChatRequest): Promise<import('@nexgile/core/types').ArtifactSaveFromChatResult>
  importOfficeFileAsArtifact(workspaceId: string, path: string, sessionId?: string): Promise<{ config: import('@nexgile/core/types').ArtifactConfig; dropped: string[] }>
  /** ART-41: Send a copy: the .nexgile-artifact file of one version, to save where the person picks */
  shareArtifact(workspaceId: string, request: import('@nexgile/core/types').ArtifactShareRequest): Promise<import('@nexgile/core/types').ArtifactShareResult>
  /** ART-41: open a shared artifact file (its path, or a dropped file's bytes), in a project when one is named */
  importSharedArtifact(workspaceId: string, source: { path: string } | { base64: string; fileName: string }, options?: { projectId?: string }): Promise<import('@nexgile/core/types').ArtifactImportResult>
  /** ART-41: File → Open Shared Artifact…: the open dialog, then each chosen file */
  openSharedArtifactFiles(workspaceId: string): Promise<Array<{ file: string; result?: import('@nexgile/core/types').ArtifactImportResult; error?: string }>>
  /** ART-41: Publish to Claude (html, doc, svg, mermaid, slides, data) */
  publishArtifactToClaude(workspaceId: string, id: string, n?: number): Promise<import('@nexgile/core/types').ArtifactConfig>
  onArtifactsChanged(callback: (workspaceId: string, event: import('@nexgile/core/types').ArtifactChangedEvent) => void): () => void
  /** The gallery thumbnail of the current version (ART-28): data URLs per scheme, or null until one is captured. */
  getArtifactThumbnail(workspaceId: string, id: string): Promise<{ version: number; digest: string; light?: string; dark?: string } | null>
  /** A data artifact's data store (its snapshot: `series` of `{ t, v }` points, `kv`); null when nothing was written (ART-34) */
  getArtifactData(workspaceId: string, id: string): Promise<{ generatedAt?: number; kv?: Record<string, unknown>; series?: Record<string, Array<{ t: number; v: number }>> } | null>
  onArtifactThumbnailChanged(callback: (workspaceId: string, event: { id: string; version: number }) => void): () => void

  // Automations
  getAutomations(workspaceId: string): Promise<unknown>

  // Automation testing (manual trigger)
  testAutomation(payload: TestAutomationPayload): Promise<TestAutomationResult>

  // Automation state management
  setAutomationEnabled(workspaceId: string, eventName: string, matcherIndex: number, enabled: boolean): Promise<void>
  duplicateAutomation(workspaceId: string, eventName: string, matcherIndex: number): Promise<void>
  deleteAutomation(workspaceId: string, eventName: string, matcherIndex: number): Promise<void>
  getAutomationHistory(workspaceId: string, automationId: string, limit?: number): Promise<Array<{ id: string; ts: number; ok: boolean; sessionId?: string; prompt?: string; error?: string; skipped?: string; webhook?: { method: string; url: string; statusCode: number; durationMs: number; attempts?: number; error?: string; responseBody?: string }; script?: { script: string; exitCode: number | null; durationMs: number; page?: string; timedOut?: boolean; blocked?: boolean; skipped?: boolean; error?: string } }>>
  getAutomationLastExecuted(workspaceId: string): Promise<Record<string, number>>
  replayAutomation(workspaceId: string, automationId: string, eventName: string, ts?: number): Promise<{ results: Array<{ type: string; url: string; statusCode: number; success: boolean; error?: string; duration: number }> }>
  /** Add a scheduled task that runs in a project (sessions it starts belong to the project) */
  createProjectSchedule(input: CreateProjectScheduleInput): Promise<{ id: string; matcherIndex: number }>
  /** PRJ-06 Edit: change a scheduled task's name, prompt and schedule in place */
  updateProjectSchedule(input: UpdateProjectScheduleInput): Promise<{ id: string; matcherIndex: number }>
  /** THR-20: Run now: one run of a scheduled task at once; its next run stays. A project's starts a thread while Threads is on. */
  runScheduleNow(workspaceId: string, taskId: string): Promise<{ threadId?: string; sessionId?: string; skipped?: string; limit?: { by: import('@nexgile/shared/automations/task-limits').TaskLimitName; until: string | null; waits: boolean } }>
  /** AUT-5: what a task may use at most and what it used; null when it is gone */
  getTaskLimits(workspaceId: string, taskId: string): Promise<import('@nexgile/shared/automations/task-limits').TaskLimitsView | null>
  /** AUT-5: `from`: the limits the person saw; others have changed them since when it fails with TASK_LIMITS_CHANGED */
  setTaskLimits(workspaceId: string, taskId: string, limits: import('@nexgile/shared/automations/task-limits').TaskLimits, from: import('@nexgile/shared/automations/task-limits').TaskLimits): Promise<import('@nexgile/shared/automations/task-limits').TaskLimitsView>
  /** AUT-5: "Raise for today"; null ends it */
  raiseTaskLimits(workspaceId: string, taskId: string, raised: import('@nexgile/shared/automations/task-limits').RaisedLimits | null): Promise<import('@nexgile/shared/automations/task-limits').TaskLimitsView>

  // Automations change listener
  onAutomationsChanged(callback: (workspaceId: string) => void): () => void
  /** AUT-5: what a task used, or whether it is full, changed */
  onTaskLimitsChanged(callback: (workspaceId: string, taskId: string) => void): () => void

  // Hooks (.nexgile/hooks/<id>.json, global hooks, automations.json agent events)
  listHooks(workspaceId: string, workingDirectory?: string): Promise<HooksListResult>
  getHook(workspaceId: string, scope: HookScope, id: string, workingDirectory?: string): Promise<HookDetailResult | null>
  saveHook(workspaceId: string, payload: SaveHookPayload, workingDirectory?: string): Promise<LoadedHook>
  deleteHook(workspaceId: string, scope: HookFileScope, id: string, workingDirectory?: string): Promise<void>
  setHookEnabled(workspaceId: string, scope: HookFileScope, id: string, enabled: boolean, workingDirectory?: string): Promise<void>
  runHook(workspaceId: string, scope: HookFileScope, id: string, workingDirectory?: string): Promise<HookRunResponse>
  /** Project hook approvals (MSH-15) */
  getHookTrust(workspaceId: string, workingDirectory?: string): Promise<HookTrustResult>
  approveHooks(workspaceId: string, workingDirectory?: string, ids?: string[]): Promise<HookTrustResult>
  setHooksNever(workspaceId: string, workingDirectory?: string): Promise<HookTrustResult>
  revokeHookApprovals(workspaceId: string, workingDirectory?: string): Promise<HookTrustResult>
  /** Settings → Hooks (MSH-17): change the switches or the model for prompt hooks. */
  setHooksSettings(patch: import('@nexgile/shared/protocol').HooksSettingsPatch): Promise<void>
  /** The scope's hooks.json, created from the commented starter when there is none (never overwritten). */
  openHooksJsonFile(workspaceId: string, scope: 'global' | 'project', workingDirectory?: string): Promise<{ path: string; created: boolean }>
  /** MSH-20: migrate the hook files again after a failure; returns the hooks list. */
  retryHookMigration(workspaceId: string, workingDirectory?: string): Promise<HooksListResult>
  onHooksChanged(callback: (workspaceId: string) => void): () => void

  // Language
  changeLanguage(lang: string): Promise<void>

  // Resources (cross-workspace export/import)
  exportResources(workspaceId: string, options: ExportResourcesOptions): Promise<ExportResult>
  importResources(workspaceId: string, bundle: ResourceBundle, mode: ResourceImportMode): Promise<ResourceImportResult>

  // Review of a turn's file changes (#34). A turn is named by its Write/Edit tool call ids, in order.
  getTurnReview(sessionId: string, toolCallIds: string[]): Promise<TurnReview>
  /** Accept or reject a hunk, a file or the whole turn; rejecting restores the file on disk. Returns the updated review. */
  applyTurnReviewAction(sessionId: string, toolCallIds: string[], action: ReviewAction): Promise<TurnReview>
}

// =============================================================================
// Navigation types (renderer-only)
// =============================================================================

/**
 * Right sidebar panel types
 */
export type RightSidebarPanel =
  | { type: 'files'; path?: string }
  | { type: 'history' }
  | { type: 'none' }

/**
 * Session filter options
 */
export type SessionFilter =
  | { kind: 'allSessions' }
  | { kind: 'flagged' }
  | { kind: 'state'; stateId: string }
  | { kind: 'label'; labelId: string }
  | { kind: 'view'; viewId: string }
  | { kind: 'archived' }

/**
 * Settings subpage options - re-exported from settings-registry (single source of truth)
 */
export type { SettingsSubpage } from './settings-registry'
import { isValidSettingsSubpage, type SettingsSubpage } from './settings-registry'

/**
 * Sessions navigation state
 */
export interface SessionsNavigationState {
  navigator: 'sessions'
  filter: SessionFilter
  details: { type: 'session'; sessionId: string } | null
  rightSidebar?: RightSidebarPanel
  /**
   * Presentation mode for the sessions navigator. `'board'` renders the Kanban
   * board (all sessions, grouped into To Do / In Progress / Done columns) in the
   * content area instead of the list + chat. Absent/`'list'` is the default.
   */
  viewMode?: 'list' | 'board'
}

/**
 * Source type filter for sources navigation
 */
export interface SourceFilter {
  kind: 'type'
  sourceType: 'api' | 'mcp' | 'local'
}

/**
 * Automation type filter for automations navigation
 */
export interface AutomationFilter {
  kind: 'type'
  automationType: 'scheduled' | 'event' | 'agentic'
}

/**
 * Sources navigation state
 */
export interface SourcesNavigationState {
  navigator: 'sources'
  filter?: SourceFilter
  details: { type: 'source'; sourceSlug: string } | null
  rightSidebar?: RightSidebarPanel
}

/**
 * Settings navigation state
 *
 * `subpage: null` means the bare `settings` route — navigator-only view in compact
 * mode. On desktop, the content panel falls back to the App page so it isn't empty.
 * Sources/Skills/Automations use `details: null` for the same purpose.
 */
export interface SettingsNavigationState {
  navigator: 'settings'
  subpage: SettingsSubpage | null
  rightSidebar?: RightSidebarPanel
}

/**
 * Skills navigation state
 */
export interface SkillsNavigationState {
  navigator: 'skills'
  details: { type: 'skill'; skillSlug: string } | null
  rightSidebar?: RightSidebarPanel
}

/**
 * Specs navigation state (`.nexgile/specs/<name>/` of the active project)
 */
export interface SpecsNavigationState {
  navigator: 'specs'
  details: { type: 'spec'; specName: string } | null
  rightSidebar?: RightSidebarPanel
}

/**
 * Steering navigation state (E6-1): the Steering list, or one steering file
 */
export interface SteeringNavigationState {
  navigator: 'steering'
  details: { type: 'steering'; scope: 'workspace' | 'global' | 'team'; name: string } | null
  rightSidebar?: RightSidebarPanel
}

/**
 * Automations navigation state
 */
export interface AutomationsNavigationState {
  navigator: 'automations'
  filter?: AutomationFilter
  details: { type: 'automation'; automationId: string } | null
  rightSidebar?: RightSidebarPanel
}

/**
 * Hooks navigation state (`hooks`, `hooks/hook/<scope>/<id>`)
 */
export interface HooksNavigationState {
  navigator: 'hooks'
  details: { type: 'hook'; scope: HookScope; hookId: string } | null
  rightSidebar?: RightSidebarPanel
}

/** Hook scopes that appear in routes. */
export const HOOK_ROUTE_SCOPES: readonly HookScope[] = ['project', 'global', 'automation']

/**
 * Projects navigation state
 */
export interface ProjectsNavigationState {
  navigator: 'projects'
  details: { type: 'project'; projectSlug: string } | null
  rightSidebar?: RightSidebarPanel
}

/**
 * Pages navigation state
 *
 * Bare `pages` (details: null) shows the full-width library grid — it never
 * auto-selects a page. Like board mode, the middle navigator collapses to
 * zero width while a pages route is active.
 */
export interface PagesNavigationState {
  navigator: 'pages'
  details: { type: 'page'; pageSlug: string } | null
  rightSidebar?: RightSidebarPanel
}

/**
 * Artifacts navigation state (ART-16 #249, ART-27 #260)
 *
 * Bare `artifacts` (details: null) shows the gallery; `artifacts/<id>` opens one artifact in
 * the full page viewer at its latest version, `artifacts/<id>/v/<n>` at version n. Full width,
 * like pages.
 */
export interface ArtifactsNavigationState {
  navigator: 'artifacts'
  details: { type: 'artifact'; artifactId: string; version?: number } | null
  rightSidebar?: RightSidebarPanel
}

/**
 * Workflows navigation state
 *
 * Full-width view (no navigator list, like pages): the workflows with their runs and recipes on
 * the left; `details` selects one run, whose step tree shows on the right.
 */
export interface WorkflowsNavigationState {
  navigator: 'workflows'
  details: { type: 'run'; workflowSlug: string; runId: string } | null
  rightSidebar?: RightSidebarPanel
}

/**
 * Work items navigation state (HND-03, #435)
 *
 * Full-width view (like workflows): the person's Nexgile Cloud work items on the left; `details`
 * selects one item (by its organisation's slug and key), whose page shows on the right.
 */
export interface WorkItemsNavigationState {
  navigator: 'workItems'
  details: { type: 'item'; organisation: string; key: string } | null
  rightSidebar?: RightSidebarPanel
}

/** Full-width view: every chat and thread of the person, of this computer and of the cloud (CLI-8). What is selected is the page's own. */
export interface AllWorkNavigationState {
  navigator: 'allWork'
  details: null
  rightSidebar?: RightSidebarPanel
}

/**
 * Unified navigation state
 */
export type NavigationState =
  | WorkflowsNavigationState
  | WorkItemsNavigationState
  | AllWorkNavigationState
  | SessionsNavigationState
  | SourcesNavigationState
  | SettingsNavigationState
  | SkillsNavigationState
  | SpecsNavigationState
  | SteeringNavigationState
  | AutomationsNavigationState
  | HooksNavigationState
  | ProjectsNavigationState
  | PagesNavigationState
  | ArtifactsNavigationState

export const isSessionsNavigation = (
  state: NavigationState
): state is SessionsNavigationState => state.navigator === 'sessions'

export const isSourcesNavigation = (
  state: NavigationState
): state is SourcesNavigationState => state.navigator === 'sources'

export const isSettingsNavigation = (
  state: NavigationState
): state is SettingsNavigationState => state.navigator === 'settings'

export const isSkillsNavigation = (
  state: NavigationState
): state is SkillsNavigationState => state.navigator === 'skills'

export const isSpecsNavigation = (
  state: NavigationState
): state is SpecsNavigationState => state.navigator === 'specs'
export const isSteeringNavigation = (
  state: NavigationState
): state is SteeringNavigationState => state.navigator === 'steering'

export const isAutomationsNavigation = (
  state: NavigationState
): state is AutomationsNavigationState => state.navigator === 'automations'

export const isHooksNavigation = (
  state: NavigationState
): state is HooksNavigationState => state.navigator === 'hooks'

export const isProjectsNavigation = (
  state: NavigationState
): state is ProjectsNavigationState => state.navigator === 'projects'

export const isPagesNavigation = (
  state: NavigationState
): state is PagesNavigationState => state.navigator === 'pages'

export const isArtifactsNavigation = (
  state: NavigationState
): state is ArtifactsNavigationState => state.navigator === 'artifacts'

export const isWorkflowsNavigation = (
  state: NavigationState
): state is WorkflowsNavigationState => state.navigator === 'workflows'

export const isWorkItemsNavigation = (
  state: NavigationState
): state is WorkItemsNavigationState => state.navigator === 'workItems'

export const isAllWorkNavigation = (
  state: NavigationState
): state is AllWorkNavigationState => state.navigator === 'allWork'

export const DEFAULT_NAVIGATION_STATE: NavigationState = {
  navigator: 'sessions',
  filter: { kind: 'allSessions' },
  details: null,
}

export const getNavigationStateKey = (state: NavigationState): string => {
  if (state.navigator === 'sources') {
    if (state.details) {
      return `sources/source/${state.details.sourceSlug}`
    }
    return 'sources'
  }
  if (state.navigator === 'skills') {
    if (state.details?.type === 'skill') {
      return `skills/skill/${state.details.skillSlug}`
    }
    return 'skills'
  }
  if (state.navigator === 'specs') {
    if (state.details?.type === 'spec') {
      return `specs/spec/${state.details.specName}`
    }
    return 'specs'
  }
  if (state.navigator === 'steering') {
    if (state.details?.type === 'steering') {
      return `steering/file/${state.details.scope}/${state.details.name}`
    }
    return 'steering'
  }
  if (state.navigator === 'automations') {
    if (state.details?.type === 'automation') {
      return `automations/automation/${state.details.automationId}`
    }
    return 'automations'
  }
  if (state.navigator === 'hooks') {
    if (state.details?.type === 'hook') {
      return `hooks/hook/${state.details.scope}/${state.details.hookId}`
    }
    return 'hooks'
  }
  if (state.navigator === 'projects') {
    if (state.details?.type === 'project') {
      return `projects/project/${state.details.projectSlug}`
    }
    return 'projects'
  }
  if (state.navigator === 'pages') {
    if (state.details?.type === 'page') {
      return `pages/page/${state.details.pageSlug}`
    }
    return 'pages'
  }
  if (state.navigator === 'artifacts') {
    if (state.details?.type === 'artifact') {
      return state.details.version
        ? `artifacts/${state.details.artifactId}/v/${state.details.version}`
        : `artifacts/${state.details.artifactId}`
    }
    return 'artifacts'
  }
  if (state.navigator === 'workflows') {
    if (state.details?.type === 'run') {
      return `workflows/run/${state.details.workflowSlug}/${state.details.runId}`
    }
    return 'workflows'
  }
  if (state.navigator === 'allWork') return 'all-work'
  if (state.navigator === 'workItems') {
    if (state.details?.type === 'item') return `work-items/item/${state.details.organisation}/${state.details.key}`
    return 'work-items'
  }
  if (state.navigator === 'settings') {
    if (state.subpage === null) return 'settings'
    return `settings:${state.subpage}`
  }
  // Chats
  const f = state.filter
  let base: string
  if (f.kind === 'state') base = `state:${f.stateId}`
  else if (f.kind === 'label') base = `label:${f.labelId}`
  else if (f.kind === 'view') base = `view:${f.viewId}`
  else base = f.kind
  if (state.details) {
    return `${base}/chat/${state.details.sessionId}`
  }
  return base
}

export const parseNavigationStateKey = (key: string): NavigationState | null => {
  // Handle sources
  if (key === 'sources') return { navigator: 'sources', details: null }
  if (key.startsWith('sources/source/')) {
    const sourceSlug = key.slice(15)
    if (sourceSlug) {
      return { navigator: 'sources', details: { type: 'source', sourceSlug } }
    }
    return { navigator: 'sources', details: null }
  }

  // Handle skills
  if (key === 'skills') return { navigator: 'skills', details: null }
  if (key.startsWith('skills/skill/')) {
    const skillSlug = key.slice(13)
    if (skillSlug) {
      return { navigator: 'skills', details: { type: 'skill', skillSlug } }
    }
    return { navigator: 'skills', details: null }
  }

  // Handle specs
  if (key === 'specs') return { navigator: 'specs', details: null }
  if (key.startsWith('specs/spec/')) {
    const specName = key.slice(11)
    if (specName) {
      return { navigator: 'specs', details: { type: 'spec', specName } }
    }
    return { navigator: 'specs', details: null }
  }
  // Handle steering
  if (key === 'steering') return { navigator: 'steering', details: null }
  if (key.startsWith('steering/file/')) {
    const [scope, ...rest] = key.slice(14).split('/')
    const name = rest.join('/')
    if ((scope === 'workspace' || scope === 'global') && name) {
      return { navigator: 'steering', details: { type: 'steering', scope, name } }
    }
    return { navigator: 'steering', details: null }
  }

  // Handle automations
  if (key === 'automations') return { navigator: 'automations', details: null }
  if (key.startsWith('automations/automation/')) {
    const automationId = key.slice(23)
    if (automationId) {
      return { navigator: 'automations', details: { type: 'automation', automationId } }
    }
    return { navigator: 'automations', details: null }
  }

  // Handle hooks
  if (key === 'hooks') return { navigator: 'hooks', details: null }
  if (key.startsWith('hooks/hook/')) {
    const [scope, hookId] = key.slice(11).split('/')
    if (scope && hookId && (HOOK_ROUTE_SCOPES as readonly string[]).includes(scope)) {
      return { navigator: 'hooks', details: { type: 'hook', scope: scope as HookScope, hookId } }
    }
    return { navigator: 'hooks', details: null }
  }

  // Handle projects
  if (key === 'projects') return { navigator: 'projects', details: null }
  if (key.startsWith('projects/project/')) {
    const projectSlug = key.slice(17)
    if (projectSlug) {
      return { navigator: 'projects', details: { type: 'project', projectSlug } }
    }
    return { navigator: 'projects', details: null }
  }

  // Handle pages
  if (key === 'pages') return { navigator: 'pages', details: null }
  if (key.startsWith('pages/page/')) {
    const pageSlug = key.slice(11)
    if (pageSlug) {
      return { navigator: 'pages', details: { type: 'page', pageSlug } }
    }
    return { navigator: 'pages', details: null }
  }

  // Handle artifacts
  if (key === 'artifacts' || key.startsWith('artifacts/')) {
    const details = parseArtifactRouteSegments(key.split('/').slice(1))
    return { navigator: 'artifacts', details }
  }

  // Handle workflows
  if (key === 'workflows') return { navigator: 'workflows', details: null }
  if (key.startsWith('workflows/run/')) {
    const [workflowSlug, runId] = key.slice(14).split('/')
    if (workflowSlug && runId) {
      return { navigator: 'workflows', details: { type: 'run', workflowSlug, runId } }
    }
    return { navigator: 'workflows', details: null }
  }

  if (key === 'all-work') return { navigator: 'allWork', details: null }

  // Handle work items
  if (key === 'work-items') return { navigator: 'workItems', details: null }
  if (key.startsWith('work-items/item/')) {
    const [organisation, itemKey] = key.slice(16).split('/')
    if (organisation && itemKey) {
      return { navigator: 'workItems', details: { type: 'item', organisation, key: itemKey } }
    }
    return { navigator: 'workItems', details: null }
  }

  // Handle settings
  if (key === 'settings') return { navigator: 'settings', subpage: null }
  if (key.startsWith('settings:')) {
    const subpage = key.slice(9)
    if (isValidSettingsSubpage(subpage)) {
      return { navigator: 'settings', subpage }
    }
  }

  // Handle sessions
  const parseSessionsKey = (filterKey: string, sessionId?: string): NavigationState | null => {
    let filter: SessionFilter
    if (filterKey === 'allSessions') filter = { kind: 'allSessions' }
    else if (filterKey === 'flagged') filter = { kind: 'flagged' }
    else if (filterKey === 'archived') filter = { kind: 'archived' }
    else if (filterKey.startsWith('state:')) {
      const stateId = filterKey.slice(6)
      if (!stateId) return null
      filter = { kind: 'state', stateId }
    } else if (filterKey.startsWith('label:')) {
      const labelId = filterKey.slice(6)
      if (!labelId) return null
      filter = { kind: 'label', labelId }
    } else if (filterKey.startsWith('view:')) {
      const viewId = filterKey.slice(5)
      if (!viewId) return null
      filter = { kind: 'view', viewId }
    } else {
      return null
    }
    return {
      navigator: 'sessions',
      filter,
      details: sessionId ? { type: 'session', sessionId } : null,
    }
  }

  // Check for session details
  if (key.includes('/session/')) {
    const [filterPart, , sessionId] = key.split('/')
    return parseSessionsKey(filterPart, sessionId)
  }

  // Simple filter key
  return parseSessionsKey(key)
}

declare global {
  interface Window {
    electronAPI: ElectronAPI
  }
}

/** A safe artifact id: letters, digits, `-` and `_`, never a path. */
export function isArtifactRouteId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,128}$/.test(id)
}

/**
 * The artifact details of `artifacts/<id>` and `artifacts/<id>/v/<n>` (segments after
 * `artifacts`). Null for the gallery and for anything that is not one of those forms.
 */
export function parseArtifactRouteSegments(
  segments: string[],
): { type: 'artifact'; artifactId: string; version?: number } | null {
  const [id, v, n, ...rest] = segments
  if (!id || !isArtifactRouteId(id) || rest.length > 0) return null
  if (v === undefined) return { type: 'artifact', artifactId: id }
  if (v !== 'v' || !n || !/^[1-9][0-9]{0,5}$/.test(n)) return null
  return { type: 'artifact', artifactId: id, version: Number(n) }
}
