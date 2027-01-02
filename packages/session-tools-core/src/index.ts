/**
 * Session Tools Core
 *
 * Shared utilities for session-scoped tools used by both
 * Claude (in-process) and Codex (subprocess) implementations.
 *
 * @packageDocumentation
 */

// Types
export type {
  // Credential types
  CredentialInputMode,

  // Service types
  GoogleService,
  SlackService,
  MicrosoftService,

  // Auth request types
  AuthRequestType,
  BaseAuthRequest,
  CredentialAuthRequest,
  McpOAuthAuthRequest,
  GoogleOAuthAuthRequest,
  SlackOAuthAuthRequest,
  MicrosoftOAuthAuthRequest,
  AuthRequest,
  AuthResult,

  // IPC types
  CallbackMessage,

  // Tool result types
  TextContent,
  ToolResult,

  // Developer feedback
  DeveloperFeedback,

  // Validation types
  ValidationIssue,
  ValidationResult,

  // Source config types
  SourceType,
  McpTransport,
  McpAuthType,
  ApiAuthType,
  McpSourceConfig,
  ApiSourceConfig,
  LocalSourceConfig,
  SourceConfig,
  ConnectionStatus,
} from './types.ts';

// Response helpers
export {
  successResponse,
  errorResponse,
  textContent,
  multiBlockResponse,
} from './response.ts';

// Source helpers
export {
  getSourcePath,
  getSourceConfigPath,
  getSourceGuidePath,
  sourceExists,
  sourceConfigExists,
  loadSourceConfig,
  listSourceSlugs,
  getSkillPath,
  getSkillMdPath,
  skillExists,
  skillMdExists,
  listSkillSlugs,
  generateRequestId,
  // Multi-header credential helpers
  detectCredentialMode,
  getEffectiveHeaderNames,
} from './source-helpers.ts';

// API credential parsing and request-auth assembly (shared with @nexgile/shared)
export {
  isBasicAuthCredential,
  isMultiHeaderCredential,
  parseJsonHeaderMap,
  apiAuthSpecFromConfig,
  parseStoredApiCredential,
  serializeHeaderCredential,
  buildAuthorizationHeader,
  buildApiAuthHeaders,
  appendQueryAuth,
  describeApiAuth,
} from './api-auth.ts';
export type {
  ApiCredential,
  BasicAuthCredential,
  MultiHeaderCredential,
  ApiAuthKind,
  ApiAuthSpec,
  StoredCredentialShape,
} from './api-auth.ts';

// Validation
export {
  // Result helpers
  validResult,
  invalidResult,
  mergeResults,

  // Formatting
  formatValidationResult,

  // JSON utilities
  readJsonFile,
  validateJsonFileHasFields,
  zodErrorToIssues,

  // Mermaid source (front matter and leading comments removed), as mermaid_validate reads it
  normalizeMermaidSource,
  reservedFlowchartNode,

  // Slug validation
  SLUG_REGEX,
  validateSlug,

  // Skill validation
  SkillMetadataSchema,
  validateSkillContent,

  // Source validation
  SOURCE_CONFIG_REQUIRED_FIELDS,
  SOURCE_TYPES,
  validateSourceConfigBasic,
} from './validation.ts';

// Context interface
export type {
  SessionToolContext,
  ScriptLaunch,
  ScriptLaunchRequest,
  SessionToolCallbacks,
  FileSystemInterface,
  CredentialManagerInterface,
  ValidatorInterface,
  LoadedSource,
  // MCP validation types
  StdioMcpConfig,
  HttpMcpConfig,
  StdioValidationResult,
  McpValidationResult,
  ApiTestResult,
  // Session self-management types
  SessionInfo,
  SessionTaskInfo,
  SessionListItem,
  ListSessionsOptions,
  ListSessionsResult,
  SwitchModeResult,
  UserQuestion,
  SpecCheckpointCardData,
  SpecCheckpointResult,
  UserQuestionAnswer,
  UserQuestionPrompt,
  UserQuestionSuggestion,
  DelegationTaskInput,
  DelegationToolResult,
  DelegationToolCallbacks,
  DelegatedCompletionCallbacks,
  TeamToolCallbacks,
  TeamMessageInput,
  TeamTasksInput,
  TeamPlanInput,
  RunSlashCommandResult,
  CodeGraphToolName,
  SecurityScanToolResult,
  BatchStartWorkersToolResult,
  RunJourneysToolResult,
  ToolPictures,
  BackgroundTaskInfo,
  SendAgentMessageResult,
  ResolvedLabelsResult,
  ResolvedStatusResult,
  CreateTaskInput,
  CreateTaskResult,
  ProjectMemoryAppendInput,
  ProjectMemoryAppendResult,
  ProjectLibrarySaveInput,
  ProjectLibrarySaveResult,
  MemoryReadInput,
  MemoryReadResult,
  UpdateFolderInstructionsInput,
  UpdateFolderInstructionsResult,
  // Threads tools (THR-03)
  ThreadsToolCallbacks,
  ThreadReportToolCallbacks,
  MessageProjectToolInput,
  DoneWhenProgressToolInput,
  ReportStepToolInput,
  TryItOutToolInput,
  TryOutToolCallbacks,
  TryResultToolInput,
  RequestFolderToolInput,
  RunAppToolInput,
  ThreadJourneyRun,
  ReportToProjectToolInput,
  StartThreadToolInput,
  ThreadMachineChoice,
  CardThreadToolInput,
  ProposeThreadsToolInput,
  StartAttemptsToolInput,
  PlanThreadsToolInput,
  StackPartToolInput,
  StackThreadsToolInput,
  ScheduleTaskToolInput,
  ScheduleTaskToolRow,
  ScheduleTaskToolResult,
  AskPersonToolInput,
  RecommendSetupToolInput,
  ChangeInstructionsToolInput,
  FolderToolInput,
  ListThreadsToolInput,
  MessageThreadToolInput,
  StopThreadToolInput,
  ResolveThreadToolInput,
  ThreadActionToolResult,
  CardToolResult,
  StartThreadToolResult,
  ThreadListToolRow,
  // Artifact types (ART-13)
  ArtifactsToolCallbacks,
  ArtifactToolType,
  CreateArtifactToolInput,
  UpdateArtifactToolInput,
  ArtifactToolWriteResult,
  ArtifactToolStaleResult,
  ArtifactToolSummary,
  ArtifactToolReadResult,
  ArtifactDataToolPatch,
  ArtifactRowToolOp,
  ArtifactRowsToolReadResult,
  ExportArtifactToolInput,
  ExportArtifactToolResult,
  // Pages types
  PagesToolCallbacks,
  OfficeHost,
  OfficeDocumentSummary,
  OfficeActionRequest,
  OfficeToolCallbacks,
  PageToolRefreshSpec,
  PageToolSummary,
  PageToolDataSummary,
  PageToolDetails,
  CreatePageToolInput,
  UpdatePageToolPatch,
  PageDataToolPatch,
  PageDataWriteSummary,
  DeletePageToolResult,
  // MCP source resources & prompts types
  McpSourceToolCallbacks,
  McpSourceResource,
  McpSourceResourceTemplate,
  McpSourceResourceList,
  McpSourcePrompt,
  McpSourcePromptArgument,
  McpSourcePromptList,
  // Plugin tool types
  PluginToolCallbacks,
  PluginToolIssue,
  PluginToolRegisterResult,
  PluginToolSecurity,
  // Decision tool types
  DecisionToolCallbacks,
  DecisionToolQuestionType,
  DecisionToolInstructions,
  DecisionToolCriteria,
  DecisionToolQuestion,
  DecisionToolState,
  DecisionToolRequest,
  DecisionToolAnswer,
  DecisionToolUsage,
  DecisionToolError,
  DecisionToolResult,
  // PR watcher tool types
  PrWatchToolCallbacks,
  ReviewToolCallbacks,
  ReviewCommentsToolInput,
  AnswerReviewToolInput,
  PrToolMergeMethod,
  PrToolStatus,
  PrToolStatusResult,
  PrBindToolResult,
  PrUnbindToolResult,
  PrAutoMergeToolResult,
} from './context.ts';

export { createNodeFileSystem } from './context.ts';
export { ARTIFACT_TOOL_TYPES } from './context.ts';

// Memory policy, sensitive-topic filter and memory types
export {
  MEMORY_MODES,
  isMemoryMode,
  DEFAULT_MEMORY_SETTINGS,
  DEFAULT_MEMORY_POLICY,
  resolveMemoryPolicy,
  memoryPolicyAllowsTool,
  MEMORY_WRITE_TOOLS,
  MEMORY_READ_TOOLS,
  ACCOUNT_MEMORY_WRITE_TOOLS,
  detectSensitiveTopics,
  containsSecret,
  checkMemoryWrite,
  PROJECT_MEMORY_TYPES,
} from './memory.ts';
export type {
  MemoryMode,
  MemorySettings,
  SessionMemoryPolicy,
  MemoryPolicyInput,
  SensitiveTopic,
  MemoryWriteCheck,
  ProjectMemoryType,
  MemoryEntryType,
} from './memory.ts';

// Handlers
export {
  // Modes
  handleSwitchMode,
  handleRunSlashCommand,
  handleCodeGraph,
  handleCodeHistory,
  handleRepositoryWiki,
  handleComputers,
  handleDatabases,
  handleFetchLargeFile,
  handleSaveInEditor,
  handleLookAt3dModel,
  handleAskHelpers,
  handleSecurityScan,
  handleRunJourneys,
  handlePlanExit,
  handleSpecCheckpoint,
  PLAN_FILE_EXTENSIONS,
  // SubmitPlan
  handleSubmitPlan,
  // Config Validate
  handleConfigValidate,
  // Skill Validate
  handleSkillValidate,
  // Mermaid Validate
  handleMermaidValidate,
  // Source Test
  handleSourceTest,
  // OAuth Triggers
  handleSourceOAuthTrigger,
  handleGoogleOAuthTrigger,
  handleSlackOAuthTrigger,
  handleMicrosoftOAuthTrigger,
  // Credential Prompt
  handleCredentialPrompt,
  // MCP source resources & prompts
  handleSourceListResources,
  handleSourceReadResource,
  handleSourceListPrompts,
  handleSourceGetPrompt,
  // Update Preferences
  handleUpdatePreferences,
  // Transform Data
  handleTransformData,
  // Script Sandbox
  handleScriptSandbox,
  // Render Template
  handleRenderTemplate,
  // Send Developer Feedback
  handleSendDeveloperFeedback,
  // Pages
  handleListPages,
  handleGetPage,
  handleCreatePage,
  handleUpdatePage,
  handleWritePageData,
  handleDeletePage,
  // Decision model
  handleDecide,
} from './handlers/index.ts';

export type {
  SubmitPlanArgs,
  SwitchModeArgs,
  PlanExitArgs,
  ConfigValidateArgs,
  SkillValidateArgs,
  MermaidValidateArgs,
  SourceTestArgs,
  SourceOAuthTriggerArgs,
  GoogleOAuthTriggerArgs,
  SlackOAuthTriggerArgs,
  MicrosoftOAuthTriggerArgs,
  CredentialPromptArgs,
  SourceListResourcesArgs,
  SourceReadResourceArgs,
  SourceListPromptsArgs,
  SourceGetPromptArgs,
  UpdatePreferencesArgs,
  TransformDataArgs,
  ScriptSandboxArgs,
  RenderTemplateArgs,
  SendDeveloperFeedbackArgs,
  ListPagesArgs,
  GetPageArgs,
  CreatePageArgs,
  UpdatePageArgs,
  WritePageDataArgs,
  DeletePageArgs,
  DecideArgs,
} from './handlers/index.ts';

// Tool definitions — single source of truth
export {
  // Individual Zod schemas
  SubmitPlanSchema,
  SwitchModeSchema,
  NewTaskSchema,
  NewParallelTasksSchema,
  AttemptCompletionSchema,
  PlanExitSchema,
  ConfigValidateSchema,
  SkillValidateSchema,
  MermaidValidateSchema,
  SourceTestSchema,
  SourceOAuthTriggerSchema,
  CredentialPromptSchema,
  // MCP source resources & prompts schemas
  SourceListResourcesSchema,
  SourceReadResourceSchema,
  SourceListPromptsSchema,
  SourceGetPromptSchema,
  CallLlmSchema,
  SpawnSessionSchema,
  DecideSchema,
  UpdatePreferencesSchema,
  TransformDataSchema,
  ScriptSandboxSchema,
  RenderTemplateSchema,
  // Browser tool schema
  BrowserToolSchema,
  BrowserRequestTakeoverSchema,
  BrowserHandleDialogSchema,
  BROWSER_SESSION_ARG_DESCRIPTION,
  BROWSER_SESSION_ARG_PATTERN,
  ComputerUseSchema,
  DevServerSchema,
  // Developer feedback schema
  SendDeveloperFeedbackSchema,
  // Pages schemas
  ListPagesSchema,
  GetPageSchema,
  CreatePageSchema,
  UpdatePageSchema,
  WritePageDataSchema,
  DeletePageSchema,
  // Descriptions
  TOOL_DESCRIPTIONS,
  // Registry
  SESSION_TOOL_DEFS,
  SESSION_TOOL_NAMES,
  SESSION_BACKEND_TOOL_NAMES,
  SESSION_REGISTRY_TOOL_NAMES,
  SESSION_SAFE_ALLOWED_TOOL_NAMES,
  SESSION_SAFE_BLOCKED_TOOL_NAMES,
  SESSION_TOOL_REGISTRY,
  CODING_PROFILE_TOOLS,
  CODING_ONLY_TOOLS,
  ARTIFACT_SURFACE_TOOLS,
  CODE_GRAPH_TOOL_NAMES,
  COMPUTER_TOOL_NAMES,
  DATABASE_TOOL_NAMES,
  COMPANY_MAP_TOOL_NAMES,
  OFFICE_TOOLS,
  THREAD_ONLY_TOOLS,
  TRY_OUT_ONLY_TOOLS,
  TEAM_TOOLS,
  PLATFORM_ONLY_TOOLS,
  // Filtered helper views
  getSessionToolDefs,
  getSessionToolNames,
  getSessionBackendToolNames,
  getSessionRegistryToolNames,
  getSessionToolRegistry,
  getSessionSafeAllowedToolNames,
  getSessionSafeBlockedToolNames,
  // JSON Schema converter
  getToolDefsAsJsonSchema,
} from './tool-defs.ts';

export type {
  SessionToolExecutionMode,
  SessionToolSafeMode,
  SessionToolDef,
  RegistrySessionToolDef,
  BackendSessionToolDef,
  SessionToolHandler,
  JsonSchemaToolDef,
  SessionToolFilterOptions,
  SessionToolNameOptions,
  AgentProfile,
} from './tool-defs.ts';

// Script runtime resolution + path containment (also used by the shared
// automations script action — keep these exports runtime-only, no zod)
export {
  resolveScriptRuntime,
} from './runtime/resolve-script-runtime.ts';
export type {
  ScriptRuntimeLanguage,
  ResolvedScriptRuntime,
  ResolveScriptRuntimeContext,
} from './runtime/resolve-script-runtime.ts';
export {
  isPathWithinDirectory,
  isPathWithinDirectoryForCreation,
} from './runtime/path-security.ts';
export { createSanitizedEnv, createScriptRuntimeEnv, definedEnv } from './runtime/sandbox-env.ts';
export { applyScriptIsolation, canIsolateAgentScripts } from './runtime/script-isolation.ts';

export type { RunJourneysToolArgs } from './handlers/run-journeys.ts';
export type { LookAt3dModelToolArgs } from './handlers/look-at-3d-model.ts';
// Questions to the user (ask_followup_question, ask_questions; the Coding Agent's)
export {
  handleAskFollowupQuestion,
  handleAskQuestions,
  normalizeQuestions,
  formatQuestionAnswers,
  alignQuestionAnswers,
  DISMISSED_RESULT_TEXT,
  type AskFollowupQuestionArgs,
  type AskQuestionsArgs,
} from './handlers/questions.ts';
// Agent Teams (Coding Agent team_message / team_tasks)
export { handleTeamMessage, handleTeamTasks } from './handlers/agent-teams.ts';
// Delegation into modes (MSH-07)
export {
  handleNewTask,
  handleNewParallelTasks,
  handleMessageTask,
  handleAttemptCompletion,
  parseMarkdownChecklist,
  MAX_PARALLEL_CHILDREN,
  type DelegatedTaskArgs,
  type DelegatedTodo,
  type NewTaskArgs,
  type NewParallelTasksArgs,
  type AttemptCompletionArgs,
} from './handlers/delegation.ts';
