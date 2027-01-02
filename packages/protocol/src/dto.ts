/**
 * Server DTO types — data shapes used by RPC handlers and SessionManager.
 *
 * These were previously in apps/electron/src/shared/types.ts.
 * Extracted here so handler code in @nexgile/server-core can import
 * from @nexgile/shared/protocol without reaching into the app.
 */

import type {
  BudgetEndNotice,
  BudgetWait,
  ChatMoveMark,
  Message,
  TypedError,
  ContentBadge,
  ToolDisplayMeta,
  AnnotationV1,
  MessageReaction,
  ContextUsageSnapshot,
  PermissionRequest as BasePermissionRequest,
  TurnModelRoute,
} from '@nexgile/core/types'
import type { PermissionMode } from '@nexgile/shared/agent/mode-types'
import type { ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import type { BoundPr, PrMonitorState } from './pr-watch'
import type { SpecCheckpointCard } from '@nexgile/spec-model/checkpoint'
import type { BtwExchange, BtwUsage } from '@nexgile/shared/slash-commands/btw'
import type { CustomEndpointConfig } from '@nexgile/shared/config/llm-connections'
import type { FoundryConnectionConfig, VertexConnectionConfig } from '@nexgile/shared/config/provider-catalog'
import type { BedrockAuthMethod, ProviderOptions } from '@nexgile/shared/config/provider-options'
import type {
  AuthRequest as SharedAuthRequest,
  CredentialInputMode as SharedCredentialInputMode,
  CredentialAuthRequest as SharedCredentialAuthRequest,
} from '@nexgile/shared/agent'

// Re-export generateMessageId for handler convenience
export { generateMessageId } from '@nexgile/core/types'

// ---------------------------------------------------------------------------
// Session types
// ---------------------------------------------------------------------------

/**
 * Dynamic status ID referencing workspace status config.
 * Validated at runtime via validateSessionStatus().
 * Falls back to 'todo' if status doesn't exist.
 */
export type SessionStatus = string

export type BuiltInStatusId = 'todo' | 'in-progress' | 'needs-review' | 'done' | 'cancelled'

/**
 * Electron-specific Session type (includes runtime state).
 * Extends core Session with messages array and processing state.
 */
export interface Session {
  /** Live input snapshots for renderer reload/reconnect recovery; never persisted as approvals. */
  pendingPermissions?: PermissionRequest[]
  pendingUserQuestions?: UserQuestionRequest[]
  pendingElicitations?: McpElicitationRequest[]
  /** `sessions:get` only: the mode as `sessions:getPermissionModeState` answers it, so a list needs no call per chat. */
  permissionModeState?: PermissionModeState
  id: string
  workspaceId: string
  workspaceName: string
  name?: string
  /** Preview of first user message (from JSONL header, for lazy-loaded sessions) */
  preview?: string
  lastMessageAt: number
  messages: Message[]
  isProcessing: boolean
  isFlagged?: boolean
  /** Permission mode for this session ('safe', 'ask', 'guarded', 'allow-all') */
  permissionMode?: PermissionMode
  sessionStatus?: SessionStatus
  /** Labels (additive tags, many-per-session — bare IDs or "id::value" entries) */
  labels?: string[]
  lastReadMessageId?: string
  /**
   * Explicit unread flag - single source of truth for NEW badge.
   * Set to true when assistant message completes while user is NOT viewing.
   * Set to false when user views the session (and not processing).
   */
  hasUnread?: boolean
  enabledSourceSlugs?: string[]
  workingDirectory?: string
  /** More folders the session works in besides `workingDirectory` (multi-root, E2-10) */
  additionalDirectories?: string[]
  sessionFolderPath?: string
  sharedUrl?: string
  sharedId?: string
  model?: string
  llmConnection?: string
  thinkingLevel?: ThinkingLevel
  /** Coding mode: lean coding prompt + session-tool profile (fixed once the session has messages) */
  codingMode?: boolean
  /** Memory switch for this session (false = memory off here; absent = on) */
  memoryEnabled?: boolean
  /** Supervised mode (#35): pause after each step that edits files until the user reviews */
  supervised?: boolean
  /** What this chat may cost, in US dollars: the agent stops there. Absent, or null after it was taken away = no limit of its own. */
  costLimitUsd?: number | null
  /** It waits because a budget in money is used up (CTL-1). Absent, or null after the wait = it does not. */
  budgetWait?: BudgetWait | null
  /** CLI-5: its moves to another computer and from there, the oldest first. */
  moves?: ChatMoveMark[]
  /** Sub-agent: reads the parent's memory, read-only */
  memoryReadOnly?: boolean
  /** Agent the session runs as (agents/builtin.ts: 'spec' = Spec agent). Undefined = default. */
  agentId?: string
  /** Mode (MSH-01): the role the session works in ('code' when unset) */
  modeSlug?: string
  /** A project's thread or coordinator: its mode is the project's choice, so the composer offers no mode picker. */
  modeLocked?: boolean
  /** Coding mode: PRs pinned to this session (chat-header PR carousel; see pr_bind / pr_unbind) */
  boundPrs?: BoundPr[]
  /** Coding mode: per-PR monitor state (auto-fix), keyed by PR id */
  prMonitors?: Record<string, PrMonitorState>
  lastMessageRole?: 'user' | 'assistant' | 'plan' | 'tool' | 'error'
  lastFinalMessageId?: string
  /** The last turn was stopped by a person and nothing came after it */
  lastTurnStopped?: boolean
  isAsyncOperationOngoing?: boolean
  /** @deprecated Use isAsyncOperationOngoing instead */
  isRegeneratingTitle?: boolean
  currentStatus?: {
    message: string
    statusType?: string
    /** `model_at_work`: when it was last said. It is said again while it lasts, so an old one is a model that stopped. */
    at?: number
  }
  createdAt?: number
  messageCount?: number
  tokenUsage?: {
    inputTokens: number
    outputTokens: number
    totalTokens: number
    contextTokens: number
    costUsd: number
    cacheReadTokens?: number
    cacheCreationTokens?: number
    /** Model's context window size in tokens (from SDK modelUsage) */
    contextWindow?: number
    contextUsage?: ContextUsageSnapshot
  }
  /** When true, session is hidden from session list (e.g., mini edit sessions) */
  hidden?: boolean
  isArchived?: boolean
  archivedAt?: number
  supportsBranching?: boolean
  /** Workspace-scoped project id this session is bound to (undefined = unbound) */
  projectId?: string
  /** Parent session id — when set, this session is a subtask of the parent (undefined = top-level task) */
  parentSessionId?: string
  /**
   * Id of the session this one was branched from (undefined = not a branch). Computed on read
   * from the persisted `branchFromSessionPath`; the session list nests a branch under its source.
   */
  branchFromSessionId?: string
  /** Kanban board column id ('todo' | 'in-progress' | 'done'); independent of sessionStatus */
  kanbanColumn?: string
  /** Tasks Conductor: slug of the task spec this session belongs to. */
  taskSlug?: string
  /** Tasks Conductor: id of the run that spawned this child session (child nodes only). */
  taskRunId?: string
  /** Tasks Conductor: id of the DAG node this child session executes (child nodes only). */
  taskNodeId?: string
  /** Tasks Conductor: total DAG node count (orchestrator only) — stable board progress denominator. */
  taskNodeCount?: number
  /** Tasks Conductor: generate-time draft orchestrator, hidden from the board until adopted by createTask. */
  taskDraft?: boolean
}

/**
 * The model and effort last picked (COW-04), as Claude Code's default: a pick in any model chip
 * (a chat's, or the project chat's for its coordinator or a thread) applies to that one and is
 * saved here; new chats, coordinators and threads start on it. Chats already open keep their own.
 * A model goes with its connection; the effort is kept per model too (Claude Code's `modelSettings`).
 */
export interface ModelChoice {
  llmConnection?: string
  model?: string
  /** The effort last picked: the default for a model with none of its own */
  thinkingLevel?: ThinkingLevel
  /** The effort last picked with each model, by model id */
  efforts?: Record<string, ThinkingLevel>
}

export interface CreateSessionOptions {
  name?: string
  permissionMode?: PermissionMode
  /**
   * Reasoning/thinking level override. When set, takes precedence over workspace
   * and global defaults. Silently ignored by the underlying SDK on non-reasoning
   * models (e.g. gpt-4o) — provider drivers don't attach the reasoning param to
   * the API request for models with `reasoning: false` in the Pi SDK catalog.
   */
  thinkingLevel?: ThinkingLevel
  /**
   * Working directory for the session:
   * - 'user_default' or undefined: Use workspace's configured default working directory
   * - 'none': No working directory (session folder only)
   * - Absolute path string: Use this specific path
   */
  workingDirectory?: string | 'user_default' | 'none'
  model?: string
  llmConnection?: string
  systemPromptPreset?: 'default' | 'mini' | string
  hidden?: boolean
  /** Nobody answers prompts in this session (CLI runs): features that would add a prompt skip it. */
  unattended?: boolean
  /** Start in coding mode (lean coding prompt + session-tool profile). Falls back to the workspace default. */
  codingMode?: boolean
  /** Start with memory off for this session (false). Absent = on. */
  memoryEnabled?: boolean
  /** Sub-agent: read the parent's memory, read-only (spawn_session children). */
  memoryReadOnly?: boolean
  /** What the chat may cost, in US dollars: the agent stops there until somebody raises it. Absent = no limit of its own. */
  costLimitUsd?: number
  /** Agent the session runs as (agents/builtin.ts, e.g. 'spec'). Omitted/'default' = the default agent. */
  agentId?: string
  /** Mode the session starts in (MSH-01, modes/builtin.ts). Omitted = Code. */
  modeSlug?: string
  /** Keep that mode for good: a project's thread or coordinator (the person and the agent cannot switch it). */
  modeLocked?: boolean
  sessionStatus?: SessionStatus
  labels?: string[]
  isFlagged?: boolean
  enabledSourceSlugs?: string[]
  /**
   * Message ID to branch from. This is a hard context cutoff:
   * the new session must not include model context from later parent messages.
   */
  branchFromMessageId?: string
  /** Parent session ID used together with branchFromMessageId. */
  branchFromSessionId?: string
  /** Bind the new session to a workspace project (inherits project's workingDirectory). */
  projectId?: string
  /**
   * The child keeps its own project when its parent moves (the session's `projectOverride`).
   * Only for a child chosen to be in another project than its parent, e.g. a `spawn_session`
   * that names one; a child without it follows its parent's project.
   */
  projectOverride?: boolean
  /** Mark the new session as a subtask of this parent session (undefined = top-level task). */
  parentSessionId?: string
  /** Tasks Conductor: slug of the task spec this session belongs to (orchestrator + child nodes). */
  taskSlug?: string
  /** Tasks Conductor: id of the run that spawned this child session (child nodes only). */
  taskRunId?: string
  /** Tasks Conductor: id of the DAG node this child session executes (child nodes only). */
  taskNodeId?: string
  /** Tasks Conductor: mark the orchestrator as a generate-time draft (hidden until adopted by createTask). */
  taskDraft?: boolean
  /**
   * Apply the reserved "Task" label (valueType 'number') after creation. Top-level sessions
   * allocate the next task number; sessions with a `parentSessionId` inherit the parent's
   * number (labeling a plain-chat parent in the same pass). Task flows opt in; plain chats don't.
   */
  applyTaskLabel?: boolean
}

export interface RemoteSessionTransferPayload {
  sourceSessionId: string
  name?: string
  sessionStatus?: SessionStatus
  labels?: string[]
  permissionMode?: PermissionMode
  summary: string
}

export interface ImportRemoteSessionTransferResult {
  sessionId: string
}

// ---------------------------------------------------------------------------
// Background tasks — wire contract for sessions:getBackgroundTaskOutput / stopBackgroundTask.
// ---------------------------------------------------------------------------

export interface BackgroundTaskStep {
  /** Tool name as the agent called it (`Bash`, `Read`, `mcp__linear__list_issues`) */
  tool: string
  /** What the call worked on: a file name, command, pattern, URL or description */
  label?: string
}

/** A background task's output, digested for the task chip's card (see server-core background-task-output.ts). */
export type BackgroundTaskOutput =
  | { kind: 'text'; text: string; truncated: boolean }
  | {
      kind: 'agent'
      /** The agent's latest message: its progress note while it runs, its answer once done */
      message: string | null
      /** Its most recent tool calls, oldest first */
      steps: BackgroundTaskStep[]
      truncated: boolean
    }

export interface StopBackgroundTaskResult {
  /** True when the stop request reached a live task; the stopped status arrives as a task_completed event */
  success: boolean
  /** Why nothing was stopped (e.g. the task ended with the turn that ran it) */
  error?: string
}

// ---------------------------------------------------------------------------
// Tasks (Conductor) DTOs — wire contract for the tasks:* channels.
// ---------------------------------------------------------------------------

export interface TaskValidationIssueDto {
  /** Dotted path into the spec, e.g. "nodes.design.depends_on". */
  path: string
  message: string
  severity: 'error' | 'warning'
  suggestion?: string
}

export interface TaskValidationResultDto {
  valid: boolean
  errors: TaskValidationIssueDto[]
  warnings: TaskValidationIssueDto[]
  /** Pre-flight estimate: total nodes and how many sessions a run would spawn. */
  estimate?: { nodeCount: number; sessionNodeCount: number }
}

export interface TaskCreateRequest {
  /** task.yaml source text (authoritative). */
  yaml: string
  /**
   * When this YAML was authored by a `tasks:generate` orchestrator, the id of that hidden
   * draft session. tasks:create promotes it in place (clears taskDraft, binds taskSlug)
   * instead of minting a second top-level session — preventing duplicate board tiles (#bug1).
   * Only honored when the draft is still unadopted and its slug matches; otherwise ignored.
   */
  orchestratorSessionId?: string
  /**
   * Edit-mode bind: the id of an existing, board-visible session (e.g. a quick-add tile) that the
   * user is saving this spec onto. tasks:create calls `bindExistingSessionToTask` and HARD-ERRORS
   * if the bind fails — it must never fall through to minting a fresh orchestrator (that would
   * leave a duplicate tile). Distinct from `orchestratorSessionId`, which adopts a hidden draft.
   */
  attachToExistingSession?: string
}

export interface TaskCreateResult {
  /** Empty string when validation failed — inspect `validation`. */
  slug: string
  /** The persistent parent/orchestrator session (author + final verifier). */
  orchestratorSessionId: string
  validation: TaskValidationResultDto
  /**
   * Resolved id of the reserved "Task" label applied to the orchestrator. May differ from the
   * literal 'task' (a user-owned label with that name forces a fresh slug like 'task-2'), so
   * navigation/filtering MUST use this id. Undefined when label application failed (fail-soft).
   */
  taskLabelId?: string
}

export interface TaskGenerateRequest {
  /** Natural-language goal the orchestrator turns into a task.yaml DAG. */
  goal: string
  /** Optional working title for the task / orchestrator session. */
  title?: string
  /** What the person already wrote under "Acceptance criteria": the plan is made to meet it. */
  acceptanceCriteria?: string
  /** Optional model for the orchestrator session (defaults to the session default). */
  model?: string
  /** Optional working directory for the orchestrator session (defaults to project/workspace cwd). */
  cwd?: string
  /** Project to bind the draft orchestrator to, so it authors against the project's `<project_context>`. */
  projectId?: string
  /**
   * LLM connection slug that serves `model`. Required for non-default (e.g. pi/*) models — without it
   * the authoring turn can't resolve a backend and completes instantly with no output (invalid spec).
   */
  llmConnection?: string
  /** Task-level source slugs the draft orchestrator may author against (omitted → workspace default). */
  enabledSourceSlugs?: string[]
  /** Permission mode for the draft orchestrator, so its authoring turn matches the task's chosen
   *  autonomy from the start instead of running at the workspace default until adoption. */
  permissionMode?: PermissionMode
}

/**
 * Synchronous ack for `tasks:generate`. The orchestrator session is created immediately
 * (cheap) and returned right away; the authored spec arrives later via the `tasks:generated`
 * push event. This keeps the RPC well under the uniform client timeout even when authoring
 * takes longer than the request budget.
 */
export interface TaskGenerateAck {
  /** The persistent orchestrator session, reachable immediately so its work is never lost. */
  orchestratorSessionId: string
}

export interface TaskGenerateResult {
  /** The persistent orchestrator session that authored the spec (also handles revisions). */
  orchestratorSessionId: string
  /** Slug of the authored spec; empty when generation produced an invalid spec. */
  slug: string
  /** Parsed TaskSpec when valid (consumers cast to TaskSpec from @nexgile/shared/tasks). */
  spec?: unknown
  /** The raw task.yaml the orchestrator produced — shown and editable in the editor. */
  yaml: string
  validation: TaskValidationResultDto
  /** Set when generation failed before producing a spec (e.g. orchestrator turn errored/timed out). */
  error?: string
}

export interface TaskRunRequest {
  slug: string
  runId?: string
  orchestratorSessionId?: string
  params?: Record<string, unknown>
}

export interface TaskNodeRunStateDto {
  id: string
  /** pending | running | done | failed | cancelled | skipped */
  state: string
  sessionId?: string
  attempt: number
}

export interface TaskRunSnapshotDto {
  slug: string
  runId: string
  taskId: string
  /** running | paused | verifying | stopped | completed | failed */
  status: string
  orchestratorSessionId?: string
  nodes: TaskNodeRunStateDto[]
  /** Sum of each child's (input + output) tokens observed at completion. */
  tokensUsed: number
}

export interface TaskGetResult {
  slug: string
  validation: TaskValidationResultDto
  /** The parsed TaskSpec (from @nexgile/shared/tasks) when valid; consumers cast. */
  spec?: unknown
  /** Active run snapshot when a runId was supplied and known; otherwise null. */
  run?: TaskRunSnapshotDto | null
}

/** One subtask's outcome in a completed/persisted run, for the editor's Results tab. */
export interface TaskResultNodeDto {
  id: string
  title: string
  /** pending | running | done | failed | cancelled | skipped */
  state: string
  /** The child session that ran this node, recovered from the run log (drill-in link). */
  sessionId?: string
  /** The node's recorded final output text (from nodes/<id>.json), when present. */
  output?: string
}

/** One verifier verdict as shown in the Results view. */
export interface TaskVerdictDto {
  result: 'pass' | 'fail' | 'unparsed'
  reason?: string
  nodes?: string[]
  /**
   * `decision` when the verdict was read out of a reply without a VERDICT line by the decision
   * model (opt-in layer); absent for a parsed VERDICT line. The UI marks inferred verdicts.
   */
  via?: 'parsed' | 'decision'
  /** Decision-model verdicts only: confidence of the winning option (0..1). */
  confidence?: number
}

/**
 * Storage-backed read of a task run's outcome — verdict + per-node final output, recovered from
 * the persisted run artifacts (run-log.jsonl, nodes/<id>.json, per-run spec.json snapshot). Unlike
 * `TaskRunSnapshotDto` this survives restart and does not require an active in-memory run.
 */
export interface TaskResultsDto {
  slug: string
  /** The run inspected; null when the task has never been run. */
  runId: string | null
  /** All run ids for this task (newest last), for a run picker. */
  runIds: string[]
  /** The most recent verdict (kept for back-compat with single-verdict consumers). */
  verdict?: TaskVerdictDto
  /** Every verdict in order (a FAIL→repair loop produces several), for the Results history view. */
  verdicts?: TaskVerdictDto[]
  /** Repair-loop accounting: attempts consumed (= count of FAIL verdicts) and the resolved cap. */
  repair?: { used: number; max: number }
  /** Terminal run status recovered from the run-log (completed | failed | stopped | …). */
  runStatus?: string
  /** The run's acceptance criteria (from the per-run spec snapshot), shown above the verdict. */
  acceptanceCriteria?: string
  nodes: TaskResultNodeDto[]
}

// ---------------------------------------------------------------------------
// Workflows (task.yaml runs shown in the Workflows view) — wire contract for the tasks:* workflow
// channels. Built from the run-log (survives restarts); `active` says whether the run is live.
// ---------------------------------------------------------------------------

/** One map item of a step. */
export interface WorkflowStepItemDto {
  index: number
  item: string
  /** pending | running | done | failed | cancelled */
  state: string
  sessionId?: string
  reason?: string
}

/** One loop iteration of a step. */
export interface WorkflowStepIterationDto {
  iteration: number
  sessionId?: string
  /** running | satisfied | continue | exhausted | failed */
  result: string
}

/** One node of a run's step tree. */
export interface WorkflowStepDto {
  id: string
  title: string
  /** The node kind (session, route, loop, approval, map, aggregate, …). */
  kind: string
  /** pending | running | waiting | done | failed | cancelled | skipped */
  state: string
  reason?: string
  sessionId?: string
  /** Approval gates: where the decision stands. */
  approval?: 'waiting' | 'approved' | 'rejected'
  /** Route nodes: the targets the route picked. */
  chosen?: string[]
  items?: WorkflowStepItemDto[]
  iterations?: WorkflowStepIterationDto[]
  /** The step's recorded reply. */
  output?: string
  /** The reply is longer than what `output` holds; the step's session has all of it. */
  outputCut?: boolean
}

export interface WorkflowRunSummaryDto {
  slug: string
  runId: string
  workflowTitle: string
  /** running | paused | verifying | completed | failed | stopped | interrupted (not live after a restart) */
  status: string
  /** Held in memory by the Conductor (Pause / Stop act on it directly). */
  active: boolean
  startedAt?: string
  updatedAt?: string
  params: Record<string, unknown>
  orchestratorSessionId?: string
  /** A step waits for Approve / Reject. */
  waitingApproval: boolean
  stepCounts: { total: number; done: number; failed: number; running: number; waiting: number; skipped: number }
}

export interface WorkflowRunDetailDto extends WorkflowRunSummaryDto {
  steps: WorkflowStepDto[]
}

export interface WorkflowParamDto {
  name: string
  /** What to fill in, as the workflow's author wrote it. */
  description?: string
  type?: string
  default?: unknown
  enum?: string[]
}

export interface WorkflowSummaryDto {
  slug: string
  title: string
  goal: string
  valid: boolean
  errors: string[]
  params: WorkflowParamDto[]
  /** Newest first. */
  runs: WorkflowRunSummaryDto[]
}

/** A workflow recipe bundled with the app ("Use recipe" installs it into the workspace). */
export interface WorkflowRecipeDto {
  id: string
  title: string
  goal: string
  params: WorkflowParamDto[]
  /** A workflow with this id already exists in the workspace. */
  installed: boolean
}

export interface WorkflowListDto {
  /** The workspace's "Use workflows" setting. */
  enabled: boolean
  workflows: WorkflowSummaryDto[]
  recipes: WorkflowRecipeDto[]
}

export interface WorkflowStartRequest {
  slug: string
  /** Param values as typed by the user (strings are converted to the declared types). */
  params?: Record<string, unknown>
  /** The chat that started it (used as the run's parent session when it can be). */
  sessionId?: string
}

export interface WorkflowStartResult {
  slug: string
  runId: string
  orchestratorSessionId?: string
}

export interface PermissionModeState {
  permissionMode: PermissionMode
  previousPermissionMode?: PermissionMode
  transitionDisplay?: string
  modeVersion: number
  changedAt: string
  changedBy: 'user' | 'system' | 'restore' | 'automation' | 'unknown'
}

// ---------------------------------------------------------------------------
// Session events (main → renderer)
// ---------------------------------------------------------------------------

// turnId: Correlation ID from the API's message.id, groups all events in an assistant turn
export type SessionEvent =
  // A `/btw` side question changed (MSH-19): its answer streamed further or it finished
  | { type: 'btw_update'; sessionId: string; exchange: BtwExchange; usage?: BtwUsage }
  | { type: 'text_discard'; sessionId: string; turnId: string }
  // Remove these turns' assistant text and these tool calls (a reply the backend took back)
  | { type: 'messages_retracted'; sessionId: string; turnIds: string[]; toolUseIds: string[] }
  // The conversation was restored to a checkpoint (KR-107): drop this message and every later one.
  // `restoredPrompt` goes back into the composer: that of `restoredBy`, where several people share the workspace.
  | { type: 'messages_truncated'; sessionId: string; fromMessageId: string; restoredPrompt?: string; restoredBy?: string }
  // THR-12: Undo rewind put back the messages a restore dropped: read the session again. `prompt` is
  // in the conversation again: a message box that still holds it as the restore left it lets go of it.
  | { type: 'messages_restored'; sessionId: string; prompt?: string }
  | { type: 'retry'; sessionId: string; phase: 'backoff'; message: string }
  | { type: 'retry'; sessionId: string; phase: 'active' | 'end' }
  | { type: 'text_delta'; sessionId: string; delta: string; turnId?: string }
  | { type: 'text_complete'; sessionId: string; text: string; isIntermediate?: boolean; turnId?: string; parentToolUseId?: string; timestamp?: number; messageId?: string }
  | { type: 'tool_start'; sessionId: string; toolName: string; toolUseId: string; toolInput: Record<string, unknown>; toolIntent?: string; toolDisplayName?: string; toolDisplayMeta?: ToolDisplayMeta; turnId?: string; parentToolUseId?: string; timestamp?: number }
  // toolInput: replaces the input sent with tool_start (a browser_tool password fill is redacted once its result is known)
  | { type: 'tool_result'; sessionId: string; toolUseId: string; toolName: string; result: string; turnId?: string; parentToolUseId?: string; isError?: boolean; timestamp?: number; toolInput?: Record<string, unknown>; toolDiffStats?: { additions: number; deletions: number }; artifact?: import('@nexgile/core/types').ArtifactToolRef; underRules?: import('@nexgile/core/types').MessageUnderRules }
  | { type: 'error'; sessionId: string; error: string; /** What the card of the error is called, where it is not only "Error". */ title?: string; timestamp?: number }
  | { type: 'typed_error'; sessionId: string; error: TypedError; timestamp?: number }
  | { type: 'complete'; sessionId: string; tokenUsage?: Session['tokenUsage']; hasUnread?: boolean; backgroundTasksAlive?: boolean }
  | { type: 'interrupted'; sessionId: string; message?: Message; queuedMessages?: string[]; /** Who wrote each of `queuedMessages`, where several people share the workspace (`Message.author.id`): it goes back into that person's box only */ queuedMessageAuthors?: Array<string | null>; /** Bubbles the Stop took back (stored and optimistic ids) */ queuedMessageIds?: string[] }
  | { type: 'status'; sessionId: string; message: string; statusType?: 'compacting' | 'waiting_for_memory' | 'waiting_for_tools' | 'model_at_work' }
  /** `goalEvent`: a `/goal` line; the session's goal may have changed */
  | { type: 'info'; sessionId: string; message: string; statusType?: 'compaction_complete' | 'computer_waits' | 'computer_answered'; level?: 'info' | 'warning' | 'error' | 'success'; timestamp?: number; goalEvent?: boolean; budgetEnd?: BudgetEndNotice; /** Which limit of the chat ended the turn */ limit?: 'cost' | 'steps' }
  | { type: 'title_generated'; sessionId: string; title: string }
  /** A guess at the person's next message, shown grey in the empty message box while `messageId` (the reply it follows) is still the chat's last reply */
  | { type: 'prompt_suggestion'; sessionId: string; suggestion: string; messageId: string }
  | { type: 'title_regenerating'; sessionId: string; isRegenerating: boolean }
  | { type: 'async_operation'; sessionId: string; isOngoing: boolean }
  | { type: 'working_directory_changed'; sessionId: string; workingDirectory: string }
  | { type: 'permission_request'; sessionId: string; request: PermissionRequest }
  /** THR-22: a permission prompt was answered (perhaps from a thread's Overview row): its card goes */
  | { type: 'permission_answered'; sessionId: string; requestId: string }
  | { type: 'credential_request'; sessionId: string; request: CredentialRequest }
  /** An MCP server asks for input (MCP-07): the chat shows a form until it is answered or closed */
  | { type: 'elicitation_request'; sessionId: string; request: McpElicitationRequest }
  /** The form is gone: answered, or withdrawn (the server cancelled it, or the turn stopped) */
  | { type: 'elicitation_closed'; sessionId: string; requestId: string; withdrawn: boolean }
  /** The agent asks the user a question (ask_followup_question / ask_questions): the chat shows it until it is answered */
  | { type: 'user_question_request'; sessionId: string; request: UserQuestionRequest }
  /** The question is gone: answered, or withdrawn (the turn stopped) */
  | { type: 'user_question_closed'; sessionId: string; requestId: string; withdrawn: boolean }
  | { type: 'permission_mode_changed'; sessionId: string; permissionMode: PermissionMode; previousPermissionMode?: PermissionMode; transitionDisplay?: string; modeVersion?: number; changedAt?: string; changedBy?: PermissionModeState['changedBy'] }
  | { type: 'plan_submitted'; sessionId: string; message: Message }
  /** An Agent Stop hook's confirm card (E7-5): added after the turn, and sent again each time its state changes. */
  | { type: 'hook_confirm'; sessionId: string; message: Message }
  /** A skill suggested from the session's work (SKL-08): added after the task, and sent again each time it is answered. */
  | { type: 'skill_proposal'; sessionId: string; message: Message }
  /** An account at a Git server that something waits for (PRQ-6), or that is there now */
  | { type: 'git_account'; sessionId: string; message: Message }
  /** A sign-in of a person at a source that something waits for (CTL-7), or that is there now */
  | { type: 'source_sign_in'; sessionId: string; message: Message }
  | { type: 'skill_commands_ran'; sessionId: string; message: Message }
  | { type: 'sources_changed'; sessionId: string; enabledSourceSlugs: string[] }
  | { type: 'coding_mode_changed'; sessionId: string; codingMode: boolean }
  | { type: 'agent_changed'; sessionId: string; agentId: string | null }
  | { type: 'mode_changed'; sessionId: string; modeSlug: string }
  | { type: 'labels_changed'; sessionId: string; labels: string[] }
  | { type: 'project_id_changed'; sessionId: string; projectId: string | null }
  | { type: 'connection_changed'; sessionId: string; connectionSlug: string; supportsBranching?: boolean; thinkingLevel?: ThinkingLevel }
  | { type: 'task_backgrounded'; sessionId: string; toolUseId: string; taskId: string; intent?: string; turnId?: string; kind?: 'workflow' | 'task'; workflowId?: string }
  | { type: 'shell_backgrounded'; sessionId: string; toolUseId: string; shellId: string; intent?: string; command?: string; turnId?: string }
  | { type: 'task_progress'; sessionId: string; toolUseId: string; elapsedSeconds: number; turnId?: string }
  | { type: 'task_activity'; sessionId: string; taskId: string; toolUseId?: string; summary?: string; lastToolName?: string; toolUses?: number; turnId?: string }
  | { type: 'task_completed'; sessionId: string; taskId: string; status: 'completed' | 'failed' | 'stopped'; outputFile?: string; summary?: string; turnId?: string; toolUseId?: string; launchedHere?: boolean }
  | { type: 'workflow_agent_completed'; sessionId: string; workflowId: string; agentId: string; turnId?: string }
  | { type: 'shell_killed'; sessionId: string; shellId: string }
  | { type: 'user_message'; sessionId: string; message: Message; status: 'accepted' | 'queued' | 'processing'; optimisticMessageId?: string }
  | { type: 'session_flagged'; sessionId: string }
  | { type: 'session_unflagged'; sessionId: string }
  | { type: 'session_archived'; sessionId: string }
  | { type: 'session_unarchived'; sessionId: string }
  | { type: 'name_changed'; sessionId: string; name?: string }
  | { type: 'session_model_changed'; sessionId: string; model: string | null }
  /** Its effort changed (the app's model choice, picked in any chip) */
  | { type: 'session_thinking_level_changed'; sessionId: string; thinkingLevel: ThinkingLevel }
  | { type: 'session_status_changed'; sessionId: string; sessionStatus: SessionStatus }
  | { type: 'session_metadata_changed'; sessionId: string; changes: Partial<Pick<Session, 'taskNodeCount' | 'kanbanColumn' | 'taskDraft' | 'taskSlug' | 'projectId' | 'memoryEnabled' | 'supervised' | 'costLimitUsd' | 'budgetWait' | 'moves' | 'additionalDirectories' | 'modeLocked'>> }
  | { type: 'session_deleted'; sessionId: string }
  | { type: 'session_created'; sessionId: string }
  | { type: 'session_shared'; sessionId: string; sharedUrl: string }
  | { type: 'session_unshared'; sessionId: string }
  | { type: 'auth_request'; sessionId: string; message: Message; request: SharedAuthRequest }
  | { type: 'auth_completed'; sessionId: string; requestId: string; success: boolean; cancelled?: boolean; error?: string }
  | { type: 'source_activated'; sessionId: string; sourceSlug: string; originalMessage: string }
  | { type: 'usage_update'; sessionId: string; tokenUsage: Pick<NonNullable<Session['tokenUsage']>, 'inputTokens' | 'contextWindow' | 'contextUsage'> }
  | { type: 'message_annotations_updated'; sessionId: string; messageId: string; annotations: AnnotationV1[] }
  /** A message's emoji reactions changed (the person's or the agent's); `optimisticMessageId` as for turn_model_routed */
  | { type: 'message_reactions_updated'; sessionId: string; messageId: string; optimisticMessageId?: string; reactions: MessageReaction[] }
  | { type: 'user_message_intent'; sessionId: string; messageId: string; optimisticMessageId?: string; intent: 'question' }
  // An "Auto" session's turn was routed to a model (also stored as the user message's modelRoute)
  // optimisticMessageId: the renderer keeps its optimistic id for the bubble (see handleUserMessage)
  | { type: 'turn_model_routed'; sessionId: string; messageId: string; optimisticMessageId?: string; route: TurnModelRoute }
  | { type: 'working_directory_error'; sessionId: string; error: string }

export interface SendMessageOptions {
  skillSlugs?: string[]
  badges?: ContentBadge[]
  optimisticMessageId?: string
  /**
   * When true, the message drives a turn (reaches the model) but is marked
   * `hidden` on the persisted `Message` so it never renders as a transcript
   * bubble. Used for system-generated nudges (e.g. WS2 background-task-completion
   * surfacing) that should wake the agent without looking user-authored.
   */
  hidden?: boolean
  /**
   * With `hidden`: the turn shows the one that the agent's program began by itself, such as when a command in the background ended
   * (server-core `own-turns.ts`). The message reaches the model only where the program began none.
   */
  goesOnWithOwnTurn?: boolean
  /**
   * Who the message is from when it is not the person (stored as `Message.sender`): it still
   * drives a turn and reaches a running one as any text message does, but the chat shows it as a
   * notice. `github`: GitHub's news about a thread's pull request (THR-16). `coordinator`, `thread`
   * and `app`: a project's coordinator, another thread or the app itself writing to a thread, which
   * the chat does not show at all.
   */
  sender?: 'github' | 'coordinator' | 'thread' | 'app'
  /** Its name where it was sent (`Message.sentAs`): a second one of the same name is dropped. */
  sentAs?: string
  /**
   * With `hidden`: what the chat shows in the message's place, as the person's bubble (stored as
   * `Message.shownAs`). A project's first thread shows the person's message it was started for.
   */
  shownAs?: string
  /**
   * Thinking level for this turn only (and its automatic retries); the session's own level is
   * unchanged and no adaptive-thinking check runs. Used by app-driven turns with a known shape,
   * e.g. the tasks:generate authoring turn.
   */
  thinkingLevel?: ThinkingLevel
  /**
   * Spec agent sessions: the type of spec the user's request starts ('feature' or 'bugfix').
   * The first message of a Spec agent session that does not mention a spec ([spec:name]) is the
   * spec request: the server creates the spec folder and tells the agent to write it.
   */
  specType?: import('@nexgile/spec-model/types').SpecType
  /**
   * Smart intent detection (#93): the app already knows how this message reads, so the
   * classifier is skipped. Markdown Review (#25) sends its comment batches and "Edit with agent"
   * requests as `'action'`: they ask the agent to edit the file whatever their wording.
   */
  intent?: 'action' | 'question'
  /**
   * Context for this message's turn only: the model reads it after the message, with the turn's
   * other <system-reminder>s; it is not stored or shown. A project's thread gets one with the
   * person's words in its pane (threads/person-words.ts `personMessageTurnNote`).
   */
  turnNote?: string
  /**
   * The app wrote this request and reads the answer itself (Sync Files of a spec). The chat shows it as
   * any message, but no skill is suggested from it and no next message is guessed after it.
   */
  appReadsAnswer?: boolean
  /**
   * The artifact open in the side panel beside the chat (ART-22), unless the person removed the
   * composer's "Looking at" chip: the turn's context names it (`openArtifactTurnNote`).
   */
  openArtifact?: { id: string; version: number; name: string }
  /**
   * ART-49: this message is an Ask to change of part of an artifact, whose edits are held to that
   * part under this id (server-core `artifacts/selection-guards.ts`). Any other message from the
   * person ends the hold.
   */
  artifactSelectionId?: string
  /**
   * The artifact type a "Make something new" tile's Start chose (ART-29): the turn's context asks
   * the agent to read that type's guide and make one (`artifactQuickstartTurnNote`).
   */
  artifactType?: string
  /** The template a Templates card's Start chose (ART-58): the agent reads it first. */
  artifactTemplate?: string
  /** The design style the Start dialog's Style row chose (ART-58). */
  artifactStyle?: string
  /**
   * The earlier message (or the part of it the person selected) this message replies to: stored as
   * `Message.replyTo` and named in the turn's context (`sessions/reply-to.ts` `replyTurnNote`).
   */
  replyTo?: import('@nexgile/core').MessageReplyRef
  /**
   * Who wrote the message, where several people share the workspace: stored as `Message.author`.
   * The server sets it from the connection; one that a client sends is dropped.
   */
  author?: import('@nexgile/core').MessageAuthor
  /**
   * The message came from outside the app (DOR-1): stored as `Message.outside`, and the model is told so with it. Only the
   * platform's own calls set it; one that a client sends is dropped.
   */
  outside?: import('@nexgile/core').MessageOutside
  /**
   * For whom a message without an `author` is sent (user ids): another session's agent writes it, or the app does. What
   * the turn reads in somebody's name is read in theirs (server-core `turn-persons.ts`). One that a client sends is dropped.
   */
  actsFor?: readonly string[]
}

// ---------------------------------------------------------------------------
// Session commands (consolidated operations)
// ---------------------------------------------------------------------------

export interface PlanPreviewEditResult {
  canUndo: boolean
  busy: boolean
  replacement?: string
  content?: string
  replacementText?: string
  restoredComment?: { id: string; quote: string }
}

export type SessionCommand =
  | { type: 'flag' }
  | { type: 'unflag' }
  | { type: 'archive' }
  | { type: 'unarchive' }
  | { type: 'rename'; name: string }
  | { type: 'setSessionStatus'; state: SessionStatus }
  | { type: 'markRead' }
  | { type: 'markUnread' }
  /** The window shows this chat; with `viewing: false` it has left it. */
  | { type: 'setActiveViewing'; workspaceId: string; viewing?: boolean }
  | { type: 'setPermissionMode'; mode: PermissionMode }
  | { type: 'setThinkingLevel'; level: ThinkingLevel }
  | { type: 'setCodingMode'; enabled: boolean }
  | { type: 'setMemoryEnabled'; enabled: boolean }
  /** Switch the session's agent ('default' or null = default agent). Applies from the next turn. */
  | { type: 'setAgent'; agentId: string | null }
  | { type: 'setMode'; modeSlug: string }
  | { type: 'planExitChoice'; messageId: string; choice: 'implement' | 'refine' | 'fresh'; review?: { feedback?: string; comments?: Array<{ quote: string; comment: string }> } }
  | { type: 'planPreviewEdit'; messageId: string; action: 'apply' | 'undo' | 'cancel' | 'status' | 'save'; quote?: string; instruction?: string; annotationId?: string; document?: { filePath: string; content: string; replacement?: string } }
  | { type: 'setSupervised'; enabled: boolean }
  /** What the chat may cost, in US dollars; null takes the limit away. */
  | { type: 'setCostLimit'; usd: number | null }
  /**
   * A chat that waits because a budget in money is used up (CTL-1). `now`: it goes on now if it can, with this model of this connection when one is given
   * (one that costs nothing); answers `{ state }` of `WentOn`. `never`: it does not go on by itself.
   */
  | { type: 'goOnAfterBudget'; when: 'now' | 'never'; connection?: string; model?: string }
  /** The card of a sign-in at a source (CTL-7), by whom it is for. `signed_in`: they came back from the page, so it is looked at once. `without`: the chat goes on without it. */
  | { type: 'answerSourceSignIn'; messageId: string; answer: 'signed_in' | 'without' }
  /** Answer an Agent Stop hook's confirm card (E7-5): the chosen option's value, or null to skip. */
  | { type: 'respondHookConfirm'; messageId: string; value: string | null }
  /** A skill suggestion's buttons (SKL-08): Review returns the draft; Save writes it (scope: where); Dismiss; Don't suggest skills. */
  | { type: 'skillProposalAction'; messageId: string; action: 'review' | 'save' | 'dismiss' | 'turnOff'; scope?: 'project' | 'workspace' | 'global' }
  /** Coding mode is fixed once a session has messages: continue in a new session with it switched. Returns `{ sessionId }`. */
  | { type: 'continueInNewSession'; codingMode: boolean }
  | { type: 'updateWorkingDirectory'; dir: string }
  /**
   * Multi-root (E2-10): the session's extra folders besides its working directory, replacing the
   * list. Each must be an existing folder; repeats and folders inside another session folder are
   * left out. The agent can read and edit files in all of them from its next tool call.
   */
  | { type: 'setAdditionalDirectories'; dirs: string[] }
  | { type: 'setSources'; sourceSlugs: string[] }
  | { type: 'setLabels'; labels: string[] }
  /**
   * Move the session and `additionalSessionIds` (same workspace, at most
   * MAX_PROJECT_MOVE_SESSIONS in all) to a project, `null` = no project; the chats nested under
   * them follow unless one keeps its own project. Returns a `ProjectMoveResult`; an older server
   * returns nothing and moves only the session itself.
   */
  | { type: 'setProjectId'; projectId: string | null; additionalSessionIds?: string[] }
  /** Put chats back as a `ProjectMoveResult` found them (Undo): exactly these, nothing follows. Returns a `ProjectMoveResult`. */
  | { type: 'restoreProjectIds'; sessions: SessionProjectState[] }
  | { type: 'setKanbanColumn'; column: string | null }
  | { type: 'showInFinder' }
  | { type: 'copyPath' }
  /**
   * Save to folder (ART-04): copy one of UI Designer's previews from the session's own folder
   * (`<session>/ui-preview/<name>.html`) to `agent_generated/ui-preview/<name>.html` in the session's
   * working directory. Returns `{ success: true, savedPath }` or `{ success: false, error }`.
   */
  | { type: 'saveUiPreviewToProject'; path: string }
  /** The chat as Markdown (issue #86). Returns `{ success, markdown, fileName }` or `{ success: false, error }`. Pages ask `sessions:getCopy` now, which needs no place as an editor; these two stay for a page that is older than its server. */
  | { type: 'exportMarkdown'; includeToolCalls?: boolean }
  | { type: 'exportHtml'; includeToolCalls?: boolean }
  | { type: 'refreshTitle' }
  | { type: 'setConnection'; connectionSlug: string; switchAccount?: boolean }
  | { type: 'setPendingPlanExecution'; planPath: string; draftInputSnapshot?: string }
  | { type: 'markCompactionComplete' }
  | { type: 'markPendingPlanExecutionDispatched' }
  | { type: 'clearPendingPlanExecution' }
  | { type: 'addAnnotation'; messageId: string; annotation: AnnotationV1 }
  | { type: 'removeAnnotation'; messageId: string; annotationId: string }
  | { type: 'updateAnnotation'; messageId: string; annotationId: string; patch: Partial<AnnotationV1> }
  /** The person adds an emoji reaction to a message, or takes back one they gave */
  | { type: 'toggleReaction'; messageId: string; emoji: string }
  /** Per-prompt checkpoints of edited files (KR-107/108). Returns `SessionCheckpoint[]`. */
  | { type: 'listCheckpoints' }
  /** What restoring the checkpoint of this user message would change. Returns `CheckpointRestorePreview`. */
  | { type: 'previewCheckpointRestore'; messageId: string }
  /**
   * Restore files and conversation to before this user message (KR-107). Returns `CheckpointRestoreOutcome`.
   * `lastPromptId` (here and in Edit) is the preview's: refused when somebody has sent a message since.
   */
  | { type: 'restoreCheckpoint'; messageId: string; lastPromptId?: string }
  /** Edit this user message: restore to before it, then send `text` in its place. Returns `CheckpointRestoreOutcome`. */
  | { type: 'editCheckpointMessage'; messageId: string; text: string; lastPromptId?: string }
  /**
   * Undo the file changes of the latest turn, keeping the conversation (KR-108). Returns `CheckpointRestoreOutcome`. When
   * somebody changed one of the files after the turn, nothing is undone and `changedSince` names them, unless
   * `includeLater` says that those changes may go too. `messageId` is the prompt of the turn the person saw: refused when
   * another turn is the latest by now.
   */
  | { type: 'revertLatestTurn'; includeLater?: true; messageId?: string }
  /** Editor commands (MSH-09: `/btw`, `/context`, `/goal`, `/batch`, `/import`, `/migrate-to-skills`). Returns `EditorCommandResultMap[kind]`. */
  | { type: 'editorCommand'; request: import('./editor-commands').EditorCommandRequest }

// ---------------------------------------------------------------------------
// Checkpoints (KR-107 Restore, KR-108 Revert)
// ---------------------------------------------------------------------------

/** A file an edit tool touched during a turn, as the checkpoint recorded it before the edit. */
export interface SessionCheckpointFile {
  /** Absolute path. */
  path: string
  /** Path relative to the session's working directory when inside it, else absolute. */
  displayPath: string
  /** Whether the file existed before the turn. */
  existed: boolean
  /** Set when the original could not be kept (e.g. too large); restore leaves the file alone. */
  skipped?: 'too_large' | 'not_a_file' | 'unreadable'
}

/** The checkpoint taken when a prompt started a turn. */
export interface SessionCheckpoint {
  /** The user message that started the turn. */
  messageId: string
  createdAt: number
  /** The files its edit tools touched; for the latest one only those that differ from before the turn. */
  files: SessionCheckpointFile[]
  /** When the turn's file changes were reverted. */
  revertedAt?: number
  /** The latest checkpoint: the one Revert acts on. */
  isLatest: boolean
}

export interface CheckpointRestoreChange {
  path: string
  displayPath: string
  /** write: put the original back; delete: the file did not exist; skip: no snapshot was kept. */
  action: 'write' | 'delete' | 'skip'
  /** The file was changed after the agent's turn: those changes are lost as well. */
  changedSince?: true
}

export interface CheckpointRestorePreview {
  messageId: string
  /** Files that differ from the checkpoint (unchanged files are left out). */
  changes: CheckpointRestoreChange[]
  /** Messages the conversation loses (the prompt itself and everything after it). */
  removedMessageCount: number
  /** The newest message a person had sent when this was looked up; Restore and Edit name it again. */
  lastPromptId?: string
}

export interface CheckpointRestoreOutcome {
  written: string[]
  deleted: string[]
  skipped: string[]
  failed: Array<{ path: string; error: string }>
  /** Revert only: nothing was undone, because these files were changed after the turn. */
  changedSince?: CheckpointRestoreChange[]
  /** Restore only: the prompt that was taken out of the conversation, for the composer. */
  restoredPrompt?: string
}

/** Most chats one `setProjectId` or `restoreProjectIds` command names; clients split a bigger selection. */
export const MAX_PROJECT_MOVE_SESSIONS = 500

/** A chat's project binding: `projectOverride` = it keeps that project when its parent moves. */
export interface SessionProjectState {
  id: string
  projectId: string | null
  projectOverride: boolean
}

/** A chat a project move changed, with its binding before the move (what Undo restores). */
export interface ProjectMoveEntry {
  id: string
  previousProjectId: string | null
  previousOverride: boolean
}

/** What `setProjectId` and `restoreProjectIds` changed: only chats whose binding differs afterwards. */
export interface ProjectMoveResult {
  moved: ProjectMoveEntry[]
}

export interface NewChatActionParams {
  input?: string
  name?: string
}

// ---------------------------------------------------------------------------
// Permission / credential types
// ---------------------------------------------------------------------------

export type { BasePermissionRequest }

/**
 * Permission request with session context (for multi-session Electron app)
 */
export interface PermissionRequest extends BasePermissionRequest {
  sessionId: string
}

export interface PermissionResponseOptions {
  rememberForMinutes?: number
  /** "Always Deny" (issue #13): deny, and save the prompt's suggested deny rule to the workspace permissions.json */
  alwaysDeny?: boolean
  /**
   * Claude Code's "Yes, allow all edits during this session" (`accept-edits`) and "Yes, and switch
   * to auto mode" (`guarded`): approve, and switch the chat to that permission mode.
   */
  switchToMode?: 'accept-edits' | 'guarded'
}

// Re-export for handler convenience
export type { SharedCredentialInputMode as CredentialInputMode }
export type CredentialRequest = SharedCredentialAuthRequest
export type { SharedAuthRequest as AuthRequest }

/**
 * The agent asks the user a question (`ask_followup_question` / `ask_questions`, as in the Coding
 * Agent), as the chat shows it. A suggestion that names a mode carries the mode's display name.
 */
export type UserQuestionRequest = { requestId: string; sessionId: string } & (
  | { kind: 'followup'; question: string; suggestions: Array<{ answer: string; mode?: string; modeName?: string; /** With `word`: what it can mean, and what sets it apart. */ title?: string; about?: string }>; approval?: boolean; spec?: SpecCheckpointCard; /** The app writes the question: what this word of the person means. */ word?: string }
  | { kind: 'questions'; questions: Array<{ header: string; question: string; options: Array<{ label: string; description: string }>; multiple?: boolean; default?: string }> }
)

/**
 * The user's answer: `answer` (a suggestion or their own words in `text`, with the picked
 * suggestion's `mode`; for a question set the picked labels per question in `answers`, or their
 * own words in `text`), or `dismiss` (a question set closed unanswered).
 */
export interface UserQuestionAnswer {
  action: 'answer' | 'dismiss'
  text?: string
  mode?: string
  answers?: string[][]
}

/** An MCP server's request for input (MCP-07), as the chat shows it. */
export interface McpElicitationRequest {
  requestId: string
  sessionId: string
  /** The source's slug (the hooks' subject) */
  server: string
  /** The source's display name */
  serverName: string
  message: string
  mode: 'form' | 'url'
  /** URL mode: the link the server asks to have opened */
  url?: string
  /** Form mode: the fields asked for, as the server's JSON Schema */
  requestedSchema?: Record<string, unknown>
}

/** The user's answer: accept (with the form's values), decline or cancel. */
export interface McpElicitationAnswer {
  action: 'accept' | 'decline' | 'cancel'
  content?: Record<string, unknown>
}

export interface CredentialResponse {
  type: 'credential'
  value?: string
  username?: string
  password?: string
  headers?: Record<string, string>
  cancelled: boolean
}

// ---------------------------------------------------------------------------
// Directory browsing types (remote mode)
// ---------------------------------------------------------------------------

/** Server-side directory listing result (for remote directory browsing). */
export interface DirectoryListingResult {
  /** Normalized absolute path of the listed directory (after resolve(), not symlink-resolved). */
  currentPath: string
  /** Parent directory path, or null if at root. */
  parentPath: string | null
  /** Pre-split breadcrumb segments for display (computed server-side). */
  breadcrumbs: Array<{ name: string; path: string }>
  /** Server platform info. */
  platform: 'win32' | 'darwin' | 'linux'
  /** Whether the server truncated the directory list for safety/performance. */
  truncated: boolean
  /** Total number of matching child directories before truncation. */
  totalEntries: number
  /** Child directory entries. */
  entries: Array<{ name: string; path: string; isSymlink: boolean; onTheWay?: boolean }>
  /**
   * The folder only leads to those of the workspace (a cloud workspace's folder of repositories, `/`): it can be
   * walked through and not be taken. The same on an entry.
   */
  onTheWay?: boolean
}

// ---------------------------------------------------------------------------
// File types
// ---------------------------------------------------------------------------

export interface FileAttachment {
  type: 'image' | 'text' | 'pdf' | 'office' | 'audio' | 'unknown'
  path: string
  name: string
  mimeType: string
  base64?: string
  text?: string
  size: number
  thumbnailBase64?: string
}

/** `file:stat` (WEB-09): what the browser checks before a read that one message must carry. */
export interface FileStat {
  /** Bytes (0 for a folder) */
  size: number
  /** Last change, milliseconds since 1970 (a thumbnail's cache key) */
  mtimeMs: number
  kind: 'file' | 'directory' | 'other'
}

/**
 * `file:openDialog`'s options (WEB-14). `purpose: 'library'` is a pick for a project's Library: the
 * web app checks the Library's pick limits (`@nexgile/shared/projects/library-limits`) before the
 * first byte is uploaded; the desktop's dialog has nothing to upload and ignores it (the Library
 * checks the picked paths as before). `multiple` and `accept` are for a chooser of the web app that stands for a page's
 * own file field (Browse… in the Browser panel): one file only, and the kinds the field takes (".pdf", "image/*").
 */
export interface OpenFileDialogOptions {
  purpose?: 'library'
  multiple?: boolean
  accept?: string[]
}

export interface SessionFile {
  name: string
  path: string
  type: 'file' | 'directory'
  size?: number
  children?: SessionFile[]
}

export interface FileSearchResult {
  name: string
  path: string
  type: 'file' | 'directory'
  relativePath: string
}

// ---------------------------------------------------------------------------
// LLM connection types
// ---------------------------------------------------------------------------

/**
 * Resolved Anthropic OAuth identity (issue #838), captured from the
 * token-exchange response. Shape mirrors `ClaudeOAuthIdentity` in
 * `auth/claude-oauth.ts`; kept in the protocol layer so DTOs stay decoupled
 * from the auth module. All fields optional and fail-soft.
 */
export interface ClaudeOAuthIdentityDto {
  account?: { uuid?: string; emailAddress?: string }
  organization?: { uuid?: string; name?: string }
}

export interface LlmConnectionSetup {
  slug: string
  credential?: string
  baseUrl?: string | null
  defaultModel?: string | null
  models?: string[] | null
  piAuthProvider?: string
  modelSelectionMode?: 'automaticallySyncedFromProvider' | 'userDefined3Tier'
  /** When true, reject setup if the connection doesn't already exist (reauth guard). */
  updateOnly?: boolean
  /** Custom endpoint protocol for arbitrary OpenAI/Anthropic-compatible APIs */
  customEndpoint?: CustomEndpointConfig
  /** IAM credentials for Pi+Bedrock (piAuthProvider='amazon-bedrock') connections */
  iamCredentials?: {
    accessKeyId: string
    secretAccessKey: string
    sessionToken?: string
  }
  /** AWS region for Pi+Bedrock connections */
  awsRegion?: string
  /**
   * Bedrock authentication method — determines auth type for Pi+Bedrock connections.
   * `profile` and `environment` use the AWS credential chain (`profile` with
   * `providerOptions.bedrock.profile`); `api_key` stores a Bedrock API key as `credential`.
   */
  bedrockAuthMethod?: BedrockAuthMethod
  /**
   * Resolved Anthropic OAuth identity (issue #838), threaded through setup so it
   * persists for both new and re-auth connections. Optional and fail-soft.
   */
  oauthIdentity?: ClaudeOAuthIdentityDto
  /**
   * Provider picked in the setup form when it is a PRV-01 catalog provider
   * (`provider-catalog.ts`). The server takes its route, name, base URL, headers
   * and model metadata from the catalog.
   */
  providerPreset?: string
  /** GCP Vertex AI settings (providerPreset 'vertex'). */
  vertex?: VertexConnectionConfig
  /** Pasted Vertex credentials JSON; kept in the credential store, never in config.json. */
  vertexCredentialsJson?: string
  /** Microsoft Foundry settings (providerPreset 'microsoft-foundry'); the key travels as `credential`. */
  foundry?: FoundryConnectionConfig
  /**
   * RUN-23: a pasted Microsoft Entra ID service principal for Foundry (`foundry.auth: 'service_principal'`), the JSON
   * `az ad sp create-for-rbac` prints; kept in the credential store, never in config.json.
   */
  foundryServicePrincipalJson?: string
  /** Qwen Code OAuth credentials file (providerPreset 'qwen-code'). */
  credentialsPath?: string
  /**
   * Provider-specific options (PRV-02). `null` clears them; undefined keeps the
   * stored ones.
   */
  providerOptions?: ProviderOptions | null
}

/** Request of `LLM_Connection:listProviderModels` (Refresh models in the setup form). */
export interface ListProviderModelsParams {
  providerPreset: string
  baseUrl?: string
  apiKey?: string
  /** Connection being edited: a masked key resolves to its stored key. */
  connectionSlug?: string
}

export type ListProviderModelsResult =
  | { success: true; models: Array<{ id: string; contextWindow?: number }> }
  | { success: false; error: string }

export interface TestLlmConnectionParams {
  provider: 'anthropic' | 'pi'
  apiKey: string
  /**
   * Slug of the connection being edited. Lets the server resolve the masked
   * GET_API_KEY placeholder back to the stored credential for the test.
   */
  connectionSlug?: string
  baseUrl?: string
  model?: string
  piAuthProvider?: string
  /** Optional custom endpoint protocol hint so setup tests mirror runtime routing */
  customEndpoint?: CustomEndpointConfig
  /** PRV-01 catalog provider; a provider without a required key may be tested without one. */
  providerPreset?: string
  /** Provider-specific options the test must use too (PRV-02: Anthropic's base URL and Authorization header) */
  providerOptions?: import('@nexgile/shared/config/provider-options').ProviderOptions
}

export interface TestLlmConnectionResult {
  success: boolean
  error?: string
}

// ---------------------------------------------------------------------------
// Source / skill types
// ---------------------------------------------------------------------------

export interface SkillFile {
  name: string
  type: 'file' | 'directory'
  size?: number
  children?: SkillFile[]
}

export interface OAuthResult {
  success: boolean
  error?: string
}

export interface McpValidationResult {
  success: boolean
  error?: string
  tools?: string[]
}

export interface McpToolWithPermission {
  name: string
  description?: string
  /** Read-only by the Explore-mode patterns */
  allowed: boolean
  /** The source's own rule for exactly this tool (Always allow / Needs approval / Blocked), if any */
  rule?: 'allow' | 'ask' | 'deny'
  /** What decides the tool when it is not this tool's own rule (another rule or the preset) */
  effectiveRule?: { effect: 'allow' | 'ask' | 'deny'; description: string }
}

/** "Test now" of a source's page: what the source's own test found and stored. */
export interface SourceTestOutcome {
  status: 'connected' | 'needs_auth' | 'failed'
  error?: string
}

export interface McpToolsResult {
  success: boolean
  error?: string
  tools?: McpToolWithPermission[]
}

// ---------------------------------------------------------------------------
// Search types
// ---------------------------------------------------------------------------

export interface SessionSearchMatch {
  sessionId: string
  lineNumber: number
  snippet: string
}

export interface SessionSearchResult {
  sessionId: string
  matchCount: number
  matches: SessionSearchMatch[]
}

// ---------------------------------------------------------------------------
// Session result types
// ---------------------------------------------------------------------------

export interface UnreadSummary {
  totalUnreadSessions: number
  byWorkspace: Record<string, number>
  hasUnreadByWorkspace: Record<string, boolean>
}

export interface ShareResult {
  success: boolean
  url?: string
  error?: string
}

export interface RefreshTitleResult {
  success: boolean
  title?: string
  error?: string
}

// ---------------------------------------------------------------------------
// Plan types
// ---------------------------------------------------------------------------

export interface PlanStep {
  id: string
  description: string
  tools?: string[]
  status?: 'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped'
}

export interface Plan {
  id: string
  title: string
  summary?: string
  steps: PlanStep[]
  questions?: string[]
  state?: 'creating' | 'refining' | 'ready' | 'executing' | 'completed' | 'cancelled'
  createdAt?: number
  updatedAt?: number
}

// ---------------------------------------------------------------------------
// System types
// ---------------------------------------------------------------------------

export interface GitBashStatus {
  found: boolean
  path: string | null
  platform: 'win32' | 'darwin' | 'linux'
}

export interface UpdateInfo {
  available: boolean
  currentVersion: string
  latestVersion: string | null
  downloadState: 'idle' | 'downloading' | 'ready' | 'installing' | 'error'
  downloadProgress: number
  error?: string
  /**
   * `not-verified`: the downloaded update failed the app's check against the release's signed
   * SHA256SUMS (DSK-15), so it was deleted and will not be installed. Settings words it itself.
   */
  errorCode?: 'not-verified'
  /**
   * Set on the first launch after the app was updated: `setting-up` while the
   * startup work for the new version runs (shown in the task as "Setting up
   * workspace"), then `done`.
   */
  postUpdate?: PostUpdateStatus
}

export interface PostUpdateStatus {
  fromVersion: string
  toVersion: string
  state: 'setting-up' | 'done'
}

/** Where the app keeps its logs (Settings → Output, Help → Open Logs Folder). */
export interface LogsInfo {
  /** Folder of the app's main log (main.log) */
  appLogsFolder: string | null
  /** `<config>/logs`: Output panel channels, auto-update and messaging logs */
  logsFolder: string
  /** Every log file that exists right now */
  files: Array<{ name: string; path: string; bytes: number }>
}

/** Result of "Export logs": a debug zip. */
export interface ExportLogsResult {
  path: string
  bytes: number
  files: string[]
}

// ---------------------------------------------------------------------------
// Workspace types
// ---------------------------------------------------------------------------

export interface WorkspaceSettings {
  name?: string
  model?: string
  permissionMode?: PermissionMode
  cyclablePermissionModes?: PermissionMode[]
  thinkingLevel?: ThinkingLevel
  /** Start new sessions in coding mode */
  codingMode?: boolean
  workingDirectory?: string
  localMcpEnabled?: boolean
  defaultLlmConnection?: string
  enabledSourceSlugs?: string[]
  chatStarters?: Array<{ label: string; prompt: string }>
  /** "Use workflows": the Workflows view, /workflow-run and starting workflow runs (default on). */
  workflowsEnabled?: boolean
  /** Profile per mode (MSH-04): mode slug → profile (connection slug) the mode last ran on */
  modeProfiles?: Record<string, string>
  /** Keep a session's profile when its mode changes (MSH-04) */
  lockProfileAcrossModes?: boolean
}

// ---------------------------------------------------------------------------
// Auth result types
// ---------------------------------------------------------------------------

export interface ClaudeOAuthResult {
  success: boolean
  token?: string
  error?: string
  /**
   * Resolved Anthropic identity (issue #838), forwarded to the renderer so it
   * can thread it into the SETUP payload (which is what persists it). Present
   * only when the token-exchange response carried identity.
   */
  identity?: ClaudeOAuthIdentityDto
}

// ---------------------------------------------------------------------------
// Automation types
// ---------------------------------------------------------------------------

export type TestAutomationAction =
  | { type: 'prompt'; prompt: string; llmConnection?: string; model?: string; thinkingLevel?: ThinkingLevel }
  | { type: 'webhook'; url: string; method?: string; headers?: Record<string, string>; bodyFormat?: 'json' | 'form' | 'raw'; body?: unknown; captureResponse?: boolean; auth?: { type: 'basic'; username: string; password: string } | { type: 'bearer'; token: string } }
  | { type: 'script'; script: string; args?: string[]; runtime?: 'bun' | 'node' | 'python3'; timeoutMs?: number; page?: string }

export interface TestAutomationPayload {
  workspaceId: string
  automationId?: string
  automationName?: string
  /** What starts the automation: a webhook that names its event says so in a test too */
  event?: string
  actions: TestAutomationAction[]
  permissionMode?: PermissionMode
  labels?: string[]
  /** Forwarded from the matcher; binds test-run sessions to the automation's project. */
  projectId?: string
}

/**
 * A new scheduled task for a project (issue #78), written to automations.json as a SchedulerTick matcher.
 * Without `projectId` (`/schedule` outside a project, COW-02) it is a workspace scheduled task.
 */
export interface CreateProjectScheduleInput {
  workspaceId: string
  projectId?: string
  /** Display name; derived from the prompt when empty */
  name?: string
  /** What the agent is asked to do on each run */
  prompt: string
  /** 5-field cron expression (ignored for a Once task, whose cron follows `runAt`) */
  cron: string
  /** IANA timezone; system local when omitted */
  timezone?: string
  /** Once (PRJ-06): the one time the task runs (ISO 8601); it is turned off afterwards */
  runAt?: string
  /** AUT-2: the task has no times of its own (`cron` is empty): only its address, a trigger, a GitHub event or **Run now** starts it */
  noTimes?: boolean
  /** THR-20: each run continues the task's own thread, or starts a new thread (the default) */
  runMode?: 'inside_thread' | 'new_thread'
  /** THR-20: a GitHub event that also starts a run; null removes it on an edit, absent keeps it */
  githubTrigger?: import('@nexgile/shared/threads/github-events').GitHubTrigger | null
  /** A workspace task (no `projectId`): its runs read and report (`safe`, Plan, the default) or change files (`guarded`, Auto) */
  permissionMode?: 'safe' | 'guarded'
}

/** PRJ-06 Edit: the task (by automations.json id) and its new name, prompt and schedule. */
export interface UpdateProjectScheduleInput extends Omit<CreateProjectScheduleInput, 'projectId'> {
  id: string
  /** What the person began from: something else stored by now is not written over (`CHANGED_MEANWHILE`) */
  basedOn?: Pick<CreateProjectScheduleInput, 'name' | 'prompt' | 'cron' | 'timezone' | 'runAt' | 'runMode' | 'githubTrigger'>
}

export type TestAutomationActionResult =
  | { type: 'prompt'; success: boolean; stderr?: string; sessionId?: string; duration: number }
  | { type: 'webhook'; success: boolean; url: string; statusCode: number; error?: string; duration: number }
  | { type: 'script'; success: boolean; script: string; exitCode: number | null; stdout?: string; error?: string; duration: number }

export interface TestAutomationResult {
  actions: TestAutomationActionResult[]
}

export type { AutomationLoadIssue } from '@nexgile/shared/automations/types'

// ---------------------------------------------------------------------------
// Hooks (hooks:* channels)
// ---------------------------------------------------------------------------

/** Everything the Hooks panel lists for a workspace (and working directory). */
export interface HooksListResult {
  /** Folder `.nexgile/` lives in for this workspace / working directory. */
  projectRoot: string
  projectHooksDir: string
  globalHooksDir: string
  hooks: import('@nexgile/shared/hooks/types').LoadedHook[]
  /** Hook files that did not load, and why. */
  issues: import('@nexgile/shared/hooks/types').HookLoadIssue[]
  /** automations.json entries with agent events (read-only; convertible). */
  automations: import('@nexgile/shared/hooks/types').AutomationHookEntry[]
  /** hooks.json hooks, Claude Code's settings-file hooks and plugins' hooks (read-only, MSH-16). */
  hooksJson?: import('@nexgile/shared/hooks/types').HooksJsonListEntry[]
  /** Settings → Hooks (MSH-17): the switches and the two hooks.json files. */
  settings?: HooksSettingsState
  /** The hooks.json files the panel's hooks live in (MSH-20). */
  projectHooksJsonPath?: string
  globalHooksJsonPath?: string
  /** The one-time move of the hook files into hooks.json (MSH-20): reports and files still waiting. */
  migration?: HookMigrationStatus
  /** Each starter hook as the hooks.json entry adding it writes (by starter id, MSH-20). */
  starterHooksJson?: Record<string, Record<string, unknown>>
}

/** MSH-20: what the hook-file migration did, per scope, and what still waits. */
export interface HookMigrationStatus {
  reports: import('@nexgile/shared/hooks/migration').HookMigrationReport[]
  /** Hook files still in a `hooks/` folder: a project folder not trusted yet, or a failed migration. */
  pending: Array<{ scope: 'global' | 'project'; count: number; dir: string; reason: 'untrusted' | 'failed' }>
}

/** Settings → Hooks (MSH-17): the machine's hook switches and this folder's hooks.json files. */
export interface HooksSettingsState {
  /** Enable hooks: off stops every hook in every workspace. */
  enabled: boolean
  /** Log full hook output to the Output panel. */
  verboseLogging: boolean
  /** The profile prompt and verifier hooks ask (an LLM connection slug); unset: the task's own. */
  hookProfile?: string
  /** That profile's fast model (default) or its main one. */
  hookModel: 'fast' | 'session'
  /** False when the global hooks.json's `security.allowProjectHooks` is false. */
  projectHooksAllowed: boolean
  globalFile: { path: string; exists: boolean }
  projectFile: { path: string; exists: boolean }
}

/** A change to Settings → Hooks (MSH-17); `hookProfile: null` goes back to the task's own profile. */
export interface HooksSettingsPatch {
  enabled?: boolean
  verboseLogging?: boolean
  hookProfile?: string | null
  hookModel?: 'fast' | 'session'
}

/** A project hook as the "Review hooks" list shows it (MSH-15). */
export interface HookTrustItem {
  id: string
  name: string
  /** Hook files and agent hooks. */
  trigger?: import('@nexgile/shared/hooks/types').HookTrigger
  /** hooks.json hooks: the event name (`PreToolUse`, …). */
  event?: string
  state: import('@nexgile/shared/hooks/trust').HookApprovalState
  /** Approved once, changed since: it waits for a new review (MSH-17, the reference's "stale"). */
  changed?: boolean
  filePath: string
  enabled: boolean
  /** Set for a workspace agent's hook (its id is `agent:<agent id>/<hook id>`; hooks.json hooks: `hooks.json:<id>`). */
  agentName?: string
  actionType: 'shell' | 'agent' | 'prompt' | 'verifier' | 'http' | 'mcp_tool'
  /** Shell hooks: the exact executable and arguments it runs. */
  executable?: string
  args?: string[]
  cwd?: string
  /** Agent hooks: the prompt it sends; prompt and verifier hooks: the question (MSH-13). */
  prompt?: string
  /** http hooks: where it posts, and the headers it sets (names only) (MSH-13). */
  url?: string
  headerNames?: string[]
  /** mcp_tool hooks: the server, tool and arguments (as JSON) (MSH-13). */
  server?: string
  tool?: string
  input?: string
}

/** Project hooks of a folder and their approval (MSH-15). */
export interface HookTrustResult {
  projectRoot: string
  /** Folder trust (issue #15); project hooks never run in an untrusted folder. */
  folderTrusted: boolean
  /** The user chose Never for this folder. */
  never: boolean
  hooks: HookTrustItem[]
}

/** What files of a folder would run on this computer, for the program for the terminal (CLI-1); the desktop app asks for each kind by itself. */
export interface FolderParts {
  /** Off in Settings → Hooks, or by a rule of the organisation: none of `hooks` runs, allowed or not. */
  areHooksOn: boolean
  hooks: HookTrustResult
  servers: import('@nexgile/shared/mcp-config/types').ProjectMcpReview | null
}

/** One hook for its detail page. */
export interface HookDetailResult {
  scope: import('@nexgile/shared/hooks/types').HookScope
  id: string
  projectRoot: string
  /** The loaded hook file (file scopes). */
  hook?: import('@nexgile/shared/hooks/types').LoadedHook
  /** Why the hook file did not load (file scopes). */
  issue?: import('@nexgile/shared/hooks/types').HookLoadIssue
  /** The file's text as written (file scopes). */
  raw?: string
  /** The automations.json entry (scope "automation"). */
  automation?: import('@nexgile/shared/hooks/types').AutomationHookEntry
  /** Recent runs, newest first. */
  runs: import('@nexgile/shared/hooks/types').HookRunRecord[]
}

/** hooks:save — create (no id: one is made from the name) or replace a hook file. */
export interface SaveHookPayload {
  scope: import('@nexgile/shared/hooks/types').HookFileScope
  id?: string
  hook: import('@nexgile/shared/hooks/types').HookDefinitionInput
  /** Fail instead of replacing an existing file. */
  createOnly?: boolean
  /** The hook that the person began from: another one in the file by now is not written over (`CHANGED_MEANWHILE`). */
  basedOn?: import('@nexgile/shared/hooks/types').HookDefinitionInput
}

/**
 * hooks:run — the finished run, or `pending` when it is still running after the
 * RPC wait (its record lands in the history and hooks:changed fires).
 */
export type HookRunResponse =
  | { status: 'done'; run: import('@nexgile/shared/hooks/types').HookRunRecord }
  | { status: 'pending'; runId: string }

/**
 * `automations:get` returns the raw automations.json with this key added: the
 * automations that will not run, and why — computed with the same lenient load
 * the runtime uses, so the screen and the runtime agree. Older clients ignore it.
 */
export const AUTOMATIONS_LOAD_ISSUES_KEY = '_loadIssues'

// ---------------------------------------------------------------------------
// Window types
// ---------------------------------------------------------------------------

export type WindowCloseRequestSource = 'keyboard-shortcut' | 'window-button' | 'unknown'

export interface WindowCloseRequest {
  source: WindowCloseRequestSource
}

// ---------------------------------------------------------------------------
// Browser / navigation types (data shapes used by BroadcastEventMap)
// ---------------------------------------------------------------------------

export interface BrowserInstanceInfo {
  id: string
  url: string
  title: string
  favicon: string | null
  isLoading: boolean
  canGoBack: boolean
  canGoForward: boolean
  boundSessionId: string | null
  ownerType: 'session' | 'manual'
  ownerSessionId: string | null
  isVisible: boolean
  agentControlActive: boolean
  themeColor: string | null
  /**
   * Workspace that owns this browser instance, or `null` for unbound manual
   * windows. Renderers filter the tab strip / status badge by `activeWorkspaceId`
   * so a session in workspace A doesn't see windows opened by workspace B.
   * Missing/null entries always pass the filter — this keeps older renderers
   * and main processes that pre-date the field working unchanged.
   */
  workspaceId?: string | null
  /**
   * Goes up each time the agent opens this browser while Settings > Browser keeps agent sessions
   * in the Browser panel: the renderer then shows it there instead of in its own window.
   */
  panelRequest?: number
  /** Shown in a Browser panel now (BRW-13); false: in its own window, or hidden. */
  docked?: boolean
  /** Goes up when the user picks Bring back in the browser's own window (BRW-13): the renderer puts it back in the Browser panel. */
  bringBackRequest?: number
  /**
   * Which of the agent's browser sessions this is (BRW-02): "main", or the name a call gave.
   * Missing on older main processes, which read as "main".
   */
  browserSession?: string
  /** The session may open any site, not only the allowed ones (the session bar's "Any site" badge). */
  anySite?: boolean
  /** The agent answers some of the session's requests itself (the "Mocked" badge): which ones, and whether it is offline. */
  mocked?: { routes: string[]; offline: boolean }
  /** The user has this browser (BRW-03): they took it over, the agent asked them to, or a security check needs them. */
  takeover?: { kind: 'user' | 'request' | 'challenge'; reason?: string; since: number; expiresAt?: number; /** BRW-09: the agent asked them to record a test. */ record?: { name?: string }; /** BRW-13: the agent's call that waits for the session back. */ awaiting?: { command: string; target?: string }; /** RUN-14: the member who has it in the cloud. */ holder?: { sub: string; name: string }; /** RUN-14: they took it at a request that has ended since: only they see the picture. */ signingIn?: true }
  /** The user paused the agent's browser calls here (BRW-04), and the call that waits, if one does. */
  pause?: { paused: boolean; held: { command: string; target?: string; since: number } | null }
  /** Bumped whenever the page's issues change (BRW-06): the Browser panel's list reads them again. */
  diagnosticsRevision?: number
  /** How many issues the page has recorded (BRW-06). */
  issueCount?: number
  /** Bumped whenever the agent's steps in this browser change (BRW-05): the step rail reads them again. */
  stepsRevision?: number
  /** How many steps the step rail lists (BRW-05). */
  stepCount?: number
  /** Changes by hand on the page (SHW-5): the number of their list, which goes up with each change of it, and how many there are. */
  pageEdits?: { rev: number; count: number }
  /** The page's open dialog, file chooser or field picker, shown as a card (BRW-11). */
  pageCard?: import('./browser-page-cards').BrowserPageCard
  /** A GIF or video recording of this browser runs (BRW-08). */
  recording?: import('./browser-recording').BrowserRecordingInfo
  /** The agent traces this browser (BRW-08). */
  tracing?: boolean
  /** The device the session is, once a call named one (BRW-10): the session bar's "Phone · Pixel 7". */
  device?: import('./browser-devices').BrowserDevice
  /** CSS media features the agent emulates here (BRW-10). */
  media?: import('./browser-devices').BrowserMediaState
  /** The agent took the session offline (BRW-10): every request fails. */
  offline?: boolean
  /** The sign-in bar of the page's environment (BRW-12): an offer to keep the sign-in, or the one kept. */
  signIn?: BrowserSignInInfo
}

/** What `browser-pane:create` takes besides an id (moved from `@nexgile/app-ui/shared/types`, RUN-14). */
export interface BrowserPaneCreateOptions {
  id?: string
  show?: boolean
  bindToSessionId?: string
  /** The chat in whose panel the browser opens, without being that chat's own: it runs on the machine that the chat works on (MCH-2). */
  forSessionId?: string
}

/** Empty-state launch request from the browser empty-state renderer (`browser-empty-state:launch`). */
export interface BrowserEmptyStateLaunchPayload {
  route: string
  token?: string
}

/** Result of browser empty-state launch handling. */
export interface BrowserEmptyStateLaunchResult {
  ok: boolean
  handled: boolean
  reason?: string
}

/**
 * The live view of a cloud browser (RUN-14): one event of a person's input (`browser-pane:input`).
 * Coordinates are in the pixels of the frames the watcher gets; the runner scales them to the page.
 * `modifiers` is CDP's mask: Alt 1, Ctrl 2, Meta 4, Shift 8.
 */
export type BrowserPanelInput =
  | { kind: 'mouse'; action: 'move' | 'down' | 'up'; x: number; y: number; button?: 'left' | 'middle' | 'right'; clickCount?: number; modifiers?: number }
  | { kind: 'wheel'; x: number; y: number; deltaX: number; deltaY: number }
  | { kind: 'key'; action: 'down' | 'up'; key: string; code: string; modifiers?: number }
  | { kind: 'text'; text: string }

/**
 * Why input was refused (`browser-pane:input`). `dialog-open`: the page shows an alert, confirm, prompt or
 * leave-page dialog, which holds the page until its card is answered (`browser-pane:answer-page-card`); a
 * batch stops at the event that opened one, and `applied` counts that event.
 */
export type BrowserPanelInputRefusal = 'rate' | 'too-large' | 'invalid' | 'not-holder' | 'unknown-instance' | 'dialog-open'

/** The answer of `browser-pane:input`: how many events went to the page before a refusal. */
export interface BrowserPanelInputResult {
  accepted: boolean
  applied: number
  reason?: BrowserPanelInputRefusal
}

/** What a watcher asks of the frames (`browser-pane:watch`); the runner's limit applies. */
export interface BrowserPanelWatchOptions {
  maxWidth?: number
  maxHeight?: number
}

/** The answer of `browser-pane:watch`: the size of the frames the watcher gets now. */
export interface BrowserPanelWatchResult {
  ok: true
  width: number
  height: number
}

/** A page size of the live view (`browser-pane:set-view-size`), in CSS pixels. */
export interface BrowserPanelViewSize {
  width: number
  height: number
}

/** One picture of the live view (`browser-pane:frame`, pushed to one client). */
export interface BrowserPanelFrame {
  /** Acknowledge it with `browser-pane:frame-ack` to get the next one. */
  seq: number
  /** A JPEG, base64. */
  data: string
  /** The JPEG's own size in pixels; input coordinates are in these pixels. */
  width: number
  height: number
  /** When Chromium captured it (ms since the epoch). */
  at: number
}

/** The sign-in of the environment a browser page is on (BRW-12). */
export interface BrowserSignInInfo {
  environment: string
  kind: 'local' | 'dev' | 'staging' | 'preview' | 'production'
  /** The agent's browser session the sign-in is for. */
  session: string
  /** A sign-in just went through and none is kept (or the kept one no longer worked): Save / Not now. */
  offer: boolean
  /** The sign-in kept in the keychain for this environment and session. */
  saved?: { savedAt: number; expiresAt: number }
  /** This browser session opened with it. */
  restored?: { savedAt: number }
  /** SHW-9: an Owner or Admin can share the sign-in of this environment with the organisation (`browser-pane:sign-in` with `share`). */
  mayShare?: true
  /** This browser opened it with the sign-in of the organisation. `endsAt` null: made for this workspace alone. */
  forAll?: { savedAt: number; endsAt: number | null }
}

// ---------------------------------------------------------------------------
// Integrated terminal (desktop app; one PTY per session)
// ---------------------------------------------------------------------------

/** Size of the terminal view, in character cells */
export interface TerminalSize {
  cols: number
  rows: number
}

/**
 * A session's terminals: its shell (`kind: 'shell'`, terminal id = the session id), and the dev
 * servers and other long-running commands the agent started (`kind: 'task'`, issue #30), each in
 * a terminal named "Nexgile: <command>".
 */
export type TerminalKind = 'shell' | 'task'

/** One terminal of a session, for the terminal panel's tabs and the agent's `dev_server` list */
export interface TerminalSummary {
  terminalId: string
  sessionId: string
  kind: TerminalKind
  /** "Terminal" for the shell; "Nexgile: <command>" for a task */
  name: string
  /** The command a task runs (null for the shell) */
  command: string | null
  cwd: string
  running: boolean
  exitCode: number | null
  pid: number | null
  /** ms since epoch */
  startedAt: number
  /** Runs in the session sandbox (tasks, when Settings > App > Sandbox is on) */
  sandboxed: boolean
  /** As in `TerminalInfo` */
  secrets?: TerminalInfo['secrets']
}

/** A session's terminal as the renderer sees it when it opens or reattaches */
export interface TerminalInfo {
  /** The session id for the shell; a task's own id otherwise */
  terminalId: string
  kind: TerminalKind
  name: string
  command: string | null
  sessionId: string
  /** Folder the shell started in (the session's working directory, else the session folder) */
  cwd: string
  /** Shell executable, e.g. /bin/zsh or powershell.exe */
  shell: string
  pid: number
  /** When its process started; each start has another moment. Absent from a runner of before */
  startedAt?: number
  /** False once the shell has exited (the output is kept until the terminal is restarted or closed) */
  running: boolean
  exitCode: number | null
  /** Output so far (raw, with escape sequences), replayed into a freshly mounted view */
  buffer: string
  /**
   * CTL-8, in a workspace where people have secrets of their own: `own` when only this person can open the terminal, so that it has theirs; `shared` when others see
   * and use it too, so that it has nobody's. Absent everywhere else
   */
  secrets?: 'own' | 'shared'
  /** To a view that says who it is when it opens the terminal: the number of the last part of its typing that the process got (`TypedPart`), 0 for none. */
  typed?: number
}

/**
 * Which part of a view's typing a write is. The view counts its parts, and the terminal remembers the last one of each view: a connection that breaks leaves the
 * view without an answer, and it sends the parts again that the process did not get, none of them twice.
 */
export interface TypedPart {
  /** The view, by a name that it makes up for itself. */
  by: string
  /** 1 for its first part, and higher with each. */
  n: number
}

/** Recent terminal output as plain text, for the #terminal prompt context */
export interface TerminalOutput {
  terminalId: string
  name: string
  sessionId: string
  cwd: string
  shell: string
  running: boolean
  exitCode: number | null
  /** Plain text: escape sequences removed, carriage-return overwrites applied */
  text: string
  /** Lines in `text` */
  lineCount: number
  /** True when older output was left out to stay within the line limit */
  truncated: boolean
}

/**
 * Verdict of a security-challenge check on a browser page (Cloudflare interstitial,
 * captcha challenge, …). Classified in apps/electron/src/main/security-challenge.ts.
 */
export interface BrowserSecurityChallenge {
  /** A blocking challenge from a known provider: the user has to solve it. */
  detected: boolean
  /** Provider behind the evidence ('cloudflare', 'google', 'hcaptcha', …), or 'none'. */
  provider: string
  /** Evidence seen, including context that never decides a verdict. */
  signals: string[]
  /** Evidence too weak for a hand-off, e.g. a visible Turnstile widget: worth a note only. */
  suspected?: boolean
}

export interface DeepLinkNavigation {
  view?: string
  tabType?: string
  tabParams?: Record<string, string>
  action?: string
  actionParams?: Record<string, string>
  /**
   * Set by the desktop's main process for a page of its own (the browser's new-tab page), whose action is done as it
   * is. A link never has it: of its action only what `allowedLinkAction` keeps is done.
   */
  fromApp?: boolean
}
