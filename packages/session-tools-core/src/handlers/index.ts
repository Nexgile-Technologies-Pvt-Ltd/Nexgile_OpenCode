/**
 * Session Tools Core - Handlers
 *
 * Exports all handler functions for session-scoped tools.
 * These handlers are used by both Claude and Codex implementations.
 */

// Modes (switch_mode, plan_exit)
export { handleSwitchMode, handlePlanExit, handleSpecCheckpoint, PLAN_FILE_EXTENSIONS } from './modes.ts';
export { handleRunSlashCommand, type RunSlashCommandArgs } from './run-slash-command.ts';
export { handleCodeGraph } from './code-graph.ts';
export { handleCodeHistory } from './code-history.ts';
export { handleRepositoryWiki } from './repository-wiki.ts';
export { handleComputers } from './computers.ts';
export { handleDatabases } from './databases.ts';
export { handleFetchLargeFile } from './large-files.ts';
export { handleSaveInEditor } from './editor.ts';
export { handleLookAt3dModel, type LookAt3dModelToolArgs } from './look-at-3d-model.ts';
export { handleAskHelpers } from './helpers.ts';
export { handleSecurityScan, type SecurityScanToolArgs } from './security-scan.ts';
export { handleBatchStartWorkers, type BatchStartWorkersArgs } from './batch-start-workers.ts';
export { handleRunJourneys, type RunJourneysToolArgs } from './run-journeys.ts';
export type { SwitchModeArgs, PlanExitArgs } from './modes.ts';
// Questions to the user (ask_followup_question, ask_questions)
export { handleAskFollowupQuestion, handleAskQuestions } from './questions.ts';
// Delegation into modes (new_task, new_parallel_tasks, attempt_completion; MSH-07)
export { handleNewTask, handleNewParallelTasks, handleMessageTask, handleAttemptCompletion, parseMarkdownChecklist, MAX_PARALLEL_CHILDREN } from './delegation.ts';
export { handleTeamMessage, handleTeamTasks } from './agent-teams.ts';
export type { NewTaskArgs, NewParallelTasksArgs, AttemptCompletionArgs, DelegatedTaskArgs, DelegatedTodo } from './delegation.ts';

// SubmitPlan
export { handleSubmitPlan } from './submit-plan.ts';
export type { SubmitPlanArgs } from './submit-plan.ts';

// Config Validate
export { handleConfigValidate } from './config-validate.ts';
export type { ConfigValidateArgs } from './config-validate.ts';

// Skill Validate
export { handleSkillValidate } from './skill-validate.ts';
export type { SkillValidateArgs } from './skill-validate.ts';
export { handlePluginValidate } from './plugin-validate.ts';
export type { PluginValidateArgs } from './plugin-validate.ts';

// Mermaid Validate
export { handleMermaidValidate } from './mermaid-validate.ts';
export type { MermaidValidateArgs } from './mermaid-validate.ts';

// Source Test
export { handleSourceTest } from './source-test.ts';
export type { SourceTestArgs } from './source-test.ts';

// OAuth Triggers
export {
  handleSourceOAuthTrigger,
  handleGoogleOAuthTrigger,
  handleSlackOAuthTrigger,
  handleMicrosoftOAuthTrigger,
} from './source-oauth.ts';
export type {
  SourceOAuthTriggerArgs,
  GoogleOAuthTriggerArgs,
  SlackOAuthTriggerArgs,
  MicrosoftOAuthTriggerArgs,
} from './source-oauth.ts';

// Credential Prompt
export { handleCredentialPrompt } from './credential-prompt.ts';
export type { CredentialPromptArgs } from './credential-prompt.ts';

// MCP source resources & prompts
export {
  handleSourceListResources,
  handleSourceReadResource,
  handleSourceListPrompts,
  handleSourceGetPrompt,
} from './mcp-sources.ts';
export type {
  SourceListResourcesArgs,
  SourceReadResourceArgs,
  SourceListPromptsArgs,
  SourceGetPromptArgs,
} from './mcp-sources.ts';

// Update Preferences
export { handleUpdatePreferences } from './update-preferences.ts';
export type { UpdatePreferencesArgs } from './update-preferences.ts';

// Transform Data
export { handleTransformData } from './transform-data.ts';
export type { TransformDataArgs } from './transform-data.ts';

// Script Sandbox
export { handleScriptSandbox } from './script-sandbox.ts';
export type { ScriptSandboxArgs } from './script-sandbox.ts';

// Render Template
export { handleRenderTemplate } from './render-template.ts';
export type { RenderTemplateArgs } from './render-template.ts';

// Send Developer Feedback
export { handleSendDeveloperFeedback } from './send-developer-feedback.ts';
export type { SendDeveloperFeedbackArgs } from './send-developer-feedback.ts';

// Session Self-Management
export { handleSetSessionLabels } from './set-session-labels.ts';
export type { SetSessionLabelsArgs } from './set-session-labels.ts';
export { handleSetSessionStatus } from './set-session-status.ts';
export type { SetSessionStatusArgs } from './set-session-status.ts';
export { handleGetSessionInfo } from './get-session-info.ts';
export type { GetSessionInfoArgs } from './get-session-info.ts';
export { handleListSessions } from './list-sessions.ts';
export type { ListSessionsArgs } from './list-sessions.ts';
export { handleListBackgroundTasks } from './list-background-tasks.ts';
export type { ListBackgroundTasksArgs } from './list-background-tasks.ts';
export { handleCreateTask } from './create-task.ts';
export type { CreateTaskArgs } from './create-task.ts';
export { handleProjectMemoryAppend, handleMemoryRead } from './project-memory.ts';
export type { ProjectMemoryAppendArgs, MemoryReadArgs } from './project-memory.ts';
export { handleProjectLibrarySave } from './project-library.ts';
export type { ProjectLibrarySaveArgs } from './project-library.ts';
export { handleUpdateFolderInstructions } from './folder-instructions.ts';
export type { UpdateFolderInstructionsArgs } from './folder-instructions.ts';
export { handleArchiveSession } from './archive-session.ts';
export type { ArchiveSessionArgs } from './archive-session.ts';

// Pages
export {
  handleListPages,
  handleGetPage,
  handleCreatePage,
  handleUpdatePage,
  handleWritePageData,
  handleDeletePage,
} from './pages.ts';
export type {
  ListPagesArgs,
  GetPageArgs,
  CreatePageArgs,
  UpdatePageArgs,
  WritePageDataArgs,
  DeletePageArgs,
} from './pages.ts';

// Office add-ins
export {
  handleOfficeListDocuments,
  handleOfficeGetContext,
  handleOfficeExcel,
  handleOfficePowerPoint,
  EXCEL_ACTIONS,
  POWERPOINT_ACTIONS,
} from './office.ts';
export type { OfficeGetContextArgs, ExcelAction, PowerPointAction } from './office.ts';

// Decision model
export { handleDecide } from './decide.ts';
export type { DecideArgs } from './decide.ts';
