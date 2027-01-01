/**
 * Event Processor Types
 *
 * Defines the state and event types for the centralized event processor.
 * All agent events flow through a single pure function for consistent state transitions.
 */

import type { Session, SessionEvent, Message, PermissionRequest, CredentialRequest, TypedError, PermissionMode, SessionStatus, AuthRequest, ToolDisplayMeta } from '../../shared/types'
import type { ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'

/** Explicit SDK retry boundaries; keep their transport shape authoritative. */
export type TextDiscardEvent = Extract<SessionEvent, { type: 'text_discard' }>
export type RetryEvent = Extract<SessionEvent, { type: 'retry' }>
export type MessagesRetractedEvent = Extract<SessionEvent, { type: 'messages_retracted' }>
/** The conversation was restored to a checkpoint (KR-107). */
export type MessagesTruncatedEvent = Extract<SessionEvent, { type: 'messages_truncated' }>
export type MessagesRestoredEvent = Extract<SessionEvent, { type: 'messages_restored' }>
/** An "Auto" session's turn was routed to a model. */
export type TurnModelRoutedEvent = Extract<SessionEvent, { type: 'turn_model_routed' }>
/** A message's emoji reactions changed. */
export type MessageReactionsUpdatedEvent = Extract<SessionEvent, { type: 'message_reactions_updated' }>

/**
 * Streaming state for a session - replaces streamingTextRef
 */
export interface StreamingState {
  content: string
  turnId?: string
  parentToolUseId?: string
}

/**
 * Complete state for a session - combines session + streaming
 */
export interface SessionState {
  session: Session
  streaming: StreamingState | null
}

/**
 * Text delta event - streaming text content
 */
export interface TextDeltaEvent {
  type: 'text_delta'
  sessionId: string
  delta: string
  turnId?: string
}

/**
 * Text complete event - finalizes streaming text
 */
export interface TextCompleteEvent {
  type: 'text_complete'
  sessionId: string
  text: string
  turnId?: string
  isIntermediate?: boolean
  parentToolUseId?: string
  /** Timestamp from main process for consistent ordering with session.jsonl */
  timestamp?: number
  /** Authoritative message ID from main process for persistence/branching parity */
  messageId?: string
}

/**
 * Tool start event - begins tool execution
 * Field names match SessionEvent from shared/types.ts
 */
export interface ToolStartEvent {
  type: 'tool_start'
  sessionId: string
  toolUseId: string
  toolName: string
  toolInput?: Record<string, unknown>
  /** Timestamp from main process for consistent ordering */
  timestamp?: number
  turnId?: string
  parentToolUseId?: string
  toolIntent?: string
  toolDisplayName?: string
  /** Tool display metadata with base64-encoded icon for viewer compatibility */
  toolDisplayMeta?: ToolDisplayMeta
}

/**
 * Tool result event - completes tool execution
 */
export interface ToolResultEvent {
  type: 'tool_result'
  sessionId: string
  toolUseId: string
  toolName?: string
  result: string
  isError?: boolean
  turnId?: string
  parentToolUseId?: string
  /** Timestamp from main process for consistent ordering */
  timestamp?: number
  /** Replaces the input from tool_start (a browser_tool password fill, redacted once its result is known) */
  toolInput?: Record<string, unknown>
  /** Lines a Write / MultiEdit really added and removed (from the file's baseline) */
  toolDiffStats?: { additions: number; deletions: number }
  /** What the organisation's rules for messages did with it (CTL-13) */
  underRules?: Message['underRules']
  /** What an artifact tool wrote (ART-13), read by the server from the tool's result */
  artifact?: import('@nexgile/core/types').ArtifactToolRef
}

/**
 * Complete event - agent loop finished
 */
export interface CompleteEvent {
  type: 'complete'
  sessionId: string
  tokenUsage?: Session['tokenUsage']
  /** Explicit unread flag - set by main process based on viewing state */
  hasUnread?: boolean
  /**
   * WS2 keep-alive: true when the session's persistent query stays open across
   * turns (`NEXGILE_KEEP_BG_AGENTS_ALIVE`). When set, the turn ending does NOT tear
   * down background sub-agents — so the chip orphan-backstop must NOT fire on this
   * `complete`; a real `task_completed` will arrive when the agent actually finishes.
   */
  backgroundTasksAlive?: boolean
}

/**
 * Error event - agent error occurred
 */
export interface ErrorEvent {
  type: 'error'
  sessionId: string
  error: string
  code?: string
  title?: string
  details?: string
  original?: string
  /** Timestamp from main process for consistent ordering */
  timestamp?: number
}

/**
 * Permission request event
 * Matches SessionEvent shape from shared/types.ts
 */
export interface PermissionRequestEvent {
  type: 'permission_request'
  sessionId: string
  request: PermissionRequest
}

/** THR-22: a permission prompt was answered elsewhere (a thread's Overview row or pane): its card goes */
export interface PermissionAnsweredEvent {
  type: 'permission_answered'
  sessionId: string
  requestId: string
}

/**
 * Sources changed event
 */
export interface SourcesChangedEvent {
  type: 'sources_changed'
  sessionId: string
  enabledSourceSlugs: string[]
}

/**
 * Coding mode changed event (only before the conversation starts; see SessionManager.setSessionCodingMode)
 */
export interface CodingModeChangedEvent {
  type: 'coding_mode_changed'
  sessionId: string
  codingMode: boolean
}

/**
 * Agent changed event (the session's agent, e.g. the Spec agent; null = default agent)
 */
export interface AgentChangedEvent {
  type: 'agent_changed'
  sessionId: string
  agentId: string | null
}

/**
 * Mode changed event (MSH-01: the role the session works in)
 */
export interface ModeChangedEvent {
  type: 'mode_changed'
  sessionId: string
  modeSlug: string
}

/**
 * Labels changed event
 */
export interface LabelsChangedEvent {
  type: 'labels_changed'
  sessionId: string
  labels: string[]
}

/**
 * Project id changed event (session bound/unbound to a workspace project)
 */
export interface ProjectIdChangedEvent {
  type: 'project_id_changed'
  sessionId: string
  projectId: string | null
}

/**
 * Todo state changed event (external metadata change or agent tool)
 */
export interface SessionStatusChangedEvent {
  type: 'session_status_changed'
  sessionId: string
  sessionStatus?: string
}

/**
 * Session metadata changed event — generic live push for programmatic metadata writes
 * (taskNodeCount, kanbanColumn) that don't ride the header-signature file-watch path.
 */
export interface SessionMetadataChangedEvent {
  type: 'session_metadata_changed'
  sessionId: string
  changes: Partial<Pick<Session, 'taskNodeCount' | 'kanbanColumn' | 'taskDraft' | 'taskSlug' | 'projectId' | 'memoryEnabled' | 'supervised' | 'costLimitUsd' | 'moves' | 'additionalDirectories' | 'modeLocked'>>
}

/**
 * Session flagged/unflagged events (external metadata change)
 */
export interface SessionFlaggedEvent {
  type: 'session_flagged'
  sessionId: string
}

export interface SessionUnflaggedEvent {
  type: 'session_unflagged'
  sessionId: string
}

/**
 * Session archived/unarchived events (external metadata change)
 */
export interface SessionArchivedEvent {
  type: 'session_archived'
  sessionId: string
}

export interface SessionUnarchivedEvent {
  type: 'session_unarchived'
  sessionId: string
}

/**
 * Session name changed event (external metadata change)
 */
export interface NameChangedEvent {
  type: 'name_changed'
  sessionId: string
  name?: string
}

/**
 * Plan submitted event
 */
export interface HookConfirmEvent {
  type: 'hook_confirm'
  sessionId: string
  message: Message
}

/** A skill suggested from the session's work (SKL-08): added, then replaced as it is answered */
export interface SkillProposalEvent {
  type: 'skill_proposal'
  sessionId: string
  message: Message
}

/** An account at a Git server that something waits for (PRQ-6): added, then replaced once it is there */
export interface GitAccountEvent {
  type: 'git_account'
  sessionId: string
  message: Message
}

/** A sign-in at a source that the chat waits for (CTL-7): added, then replaced once it is there or not needed */
export interface SourceSignInEvent {
  type: 'source_sign_in'
  sessionId: string
  message: Message
}

/** What a skill's or command's `!` commands did (SKL-07): the chat's "Ran N commands for X" row */
export interface SkillCommandsRanEvent {
  type: 'skill_commands_ran'
  sessionId: string
  message: Message
}

export interface PlanSubmittedEvent {
  type: 'plan_submitted'
  sessionId: string
  message: Message
}

/**
 * Typed error event
 */
export interface TypedErrorEvent {
  type: 'typed_error'
  sessionId: string
  error: TypedError
  /** Timestamp from main process for consistent ordering */
  timestamp?: number
}

/**
 * Status event
 */
export interface StatusEvent {
  type: 'status'
  sessionId: string
  message: string
  /**
   * `waiting_for_memory`: the message waits until another chat of this small workspace is through; no message when the wait is over.
   * `waiting_for_tools`: the names of the tool servers the message still waits for; none when the wait is over.
   * `model_at_work`: what the model sends that the chat cannot show yet, `thinking` or `writing`; nothing when it is over
   */
  statusType?: 'compacting' | 'waiting_for_memory' | 'waiting_for_tools' | 'model_at_work'
  /** Timestamp from main process for consistent ordering */
  timestamp?: number
}

/**
 * Info event
 */
export interface InfoEvent {
  type: 'info'
  sessionId: string
  message: string
  /** `computer_waits`: a step waits for a yes at the person's own computer (CLI-7); `computer_answered`: it does not any more */
  statusType?: 'compaction_complete' | 'computer_waits' | 'computer_answered'
  level?: 'info' | 'warning' | 'error' | 'success'
  /** Timestamp from main process for consistent ordering */
  timestamp?: number
  /** A budget in money was used up (CTL-1). */
  budgetEnd?: Message['budgetEnd']
}

/**
 * Interrupted event
 */
export interface InterruptedEvent {
  type: 'interrupted'
  sessionId: string
  message?: Message
  /** Messages that were queued but not processed — should be restored to input field */
  queuedMessages?: string[]
  /** Who wrote each of them, where several people share the workspace: it goes back into that person's box only. */
  queuedMessageAuthors?: Array<string | null>
  /**
   * Their bubbles (stored and optimistic ids). Includes a message steered into the stopped turn
   * that the model had not read: its bubble was marked received, not queued.
   */
  queuedMessageIds?: string[]
}

/**
 * Title generated event
 */
export interface TitleGeneratedEvent {
  type: 'title_generated'
  sessionId: string
  title: string
  preview?: string  // First user message preview for sidebar fallback
}

/**
 * Title regenerating event - indicates title regeneration has started/finished
 * Used to show shimmer effect on title during regeneration
 * @deprecated Use AsyncOperationEvent instead
 */
export interface TitleRegeneratingEvent {
  type: 'title_regenerating'
  sessionId: string
  isRegenerating: boolean
}

/**
 * Generic async operation state event
 * Used to show shimmer effect during any async operation (sharing, updating, revoking, title regeneration)
 */
export interface AsyncOperationEvent {
  type: 'async_operation'
  sessionId: string
  isOngoing: boolean
}

/**
 * Working directory changed event (user-initiated via UI)
 */
export interface WorkingDirectoryChangedEvent {
  type: 'working_directory_changed'
  sessionId: string
  workingDirectory: string
}

/**
 * Working directory error event - server rejected the path (cross-platform, not found, etc.)
 */
export interface WorkingDirectoryErrorEvent {
  type: 'working_directory_error'
  sessionId: string
  error: string
}

/**
 * Permission mode changed event
 */
export interface PermissionModeChangedEvent {
  type: 'permission_mode_changed'
  sessionId: string
  permissionMode: PermissionMode
  previousPermissionMode?: PermissionMode
  transitionDisplay?: string
  modeVersion?: number
  changedAt?: string
  changedBy?: 'user' | 'system' | 'restore' | 'automation' | 'unknown'
}

/**
 * Session model changed event
 */
export interface SessionModelChangedEvent {
  type: 'session_model_changed'
  sessionId: string
  model: string | null
}

/** Its effort changed: the app's model choice, picked in any chip (this chat's or another) */
export interface SessionThinkingLevelChangedEvent {
  type: 'session_thinking_level_changed'
  sessionId: string
  thinkingLevel: ThinkingLevel
}

/**
 * LLM connection changed event - syncs session.llmConnection to renderer
 */
export interface LLMConnectionChangedEvent {
  type: 'connection_changed'
  sessionId: string
  connectionSlug: string
  supportsBranching?: boolean
  /** Set when the chosen profile carries a reasoning effort, which became the session's level (PRV-03) */
  thinkingLevel?: ThinkingLevel
}

/**
 * Credential request event - prompts user for credentials
 */
export interface CredentialRequestEvent {
  type: 'credential_request'
  sessionId: string
  request: CredentialRequest
}

/**
 * Task backgrounded event - background agent started
 */
export interface TaskBackgroundedEvent {
  type: 'task_backgrounded'
  sessionId: string
  toolUseId: string
  taskId: string
  intent?: string
  turnId?: string
  /** 'workflow' marks a fan-out Workflow launch (many sub-agents); undefined = a single Agent/Task. */
  kind?: 'workflow'
  /** Workflow run id (wf_...) — correlates workflow_agent_completed events to this chip. */
  workflowId?: string
}

/**
 * Workflow agent completed - one sub-agent of a running Workflow finished.
 * Increments the owning workflow chip's completed-agent count.
 */
export interface WorkflowAgentCompletedEvent {
  type: 'workflow_agent_completed'
  sessionId: string
  workflowId: string
  agentId: string
  turnId?: string
}

/**
 * Task activity - what a running background task is doing (live summary, step count). The chip is
 * updated in App.tsx's handleBackgroundTaskEvent; messages and session state do not change.
 */
export interface TaskActivityEvent {
  type: 'task_activity'
  sessionId: string
  taskId: string
  toolUseId?: string
  summary?: string
  lastToolName?: string
  toolUses?: number
  turnId?: string
}

/**
 * Shell backgrounded event - background bash shell started
 */
export interface ShellBackgroundedEvent {
  type: 'shell_backgrounded'
  sessionId: string
  toolUseId: string
  shellId: string
  intent?: string
  turnId?: string
}

/**
 * Task progress event - live progress updates for background tasks
 */
export interface TaskProgressEvent {
  type: 'task_progress'
  sessionId: string
  toolUseId: string
  elapsedSeconds: number
  turnId?: string
}

/**
 * Task completed event - background task finished execution
 * Updates the tool message status and result when a background task completes.
 */
export interface TaskCompletedEvent {
  type: 'task_completed'
  sessionId: string
  taskId: string
  status: 'completed' | 'failed' | 'stopped'
  outputFile?: string
  summary?: string
  turnId?: string
}

/**
 * User message event - backend confirmation of optimistic user message
 * Used for optimistic UI: frontend shows message immediately,
 * backend confirms/updates status via this event
 */
export interface UserMessageEvent {
  type: 'user_message'
  sessionId: string
  message: Message
  status: 'accepted' | 'queued' | 'processing'
  /** Frontend's optimistic message ID for reliable matching */
  optimisticMessageId?: string
}

/**
 * Message annotation update event
 */
export interface MessageAnnotationsUpdatedEvent {
  type: 'message_annotations_updated'
  sessionId: string
  messageId: string
  annotations: NonNullable<Message['annotations']>
}

/**
 * Smart intent detection: the backend read a user message as a question, so the turn answers
 * without changes. Matches the message by backend id or the optimistic id it was sent with.
 */
export interface UserMessageIntentEvent {
  type: 'user_message_intent'
  sessionId: string
  messageId: string
  optimisticMessageId?: string
  intent: 'question'
}

/**
 * Session shared event - session was shared to viewer
 */
export interface SessionSharedEvent {
  type: 'session_shared'
  sessionId: string
  sharedUrl: string
}

/**
 * Session unshared event - session share was revoked
 */
export interface SessionUnsharedEvent {
  type: 'session_unshared'
  sessionId: string
}

/**
 * Auth request event - unified auth flow (credential or OAuth)
 * Adds auth-request message to session and displays inline auth UI
 */
export interface AuthRequestEvent {
  type: 'auth_request'
  sessionId: string
  message: Message
  request: AuthRequest
}

/**
 * Auth completed event - auth request was completed (success, failure, or cancelled)
 * Updates the auth-request message status
 */
export interface AuthCompletedEvent {
  type: 'auth_completed'
  sessionId: string
  requestId: string
  success: boolean
  cancelled?: boolean
  error?: string
}

/**
 * Source activated event - a source was auto-activated mid-turn.
 * The server owns the auto-retry; renderers should treat this as UI feedback only.
 */
export interface SourceActivatedEvent {
  type: 'source_activated'
  sessionId: string
  sourceSlug: string
  originalMessage: string
}

/**
 * Usage update event - real-time context usage during processing
 * Allows UI to show growing context as agent processes, not just on complete
 */
export interface UsageUpdateEvent {
  type: 'usage_update'
  sessionId: string
  tokenUsage: Pick<NonNullable<Session['tokenUsage']>, 'inputTokens' | 'contextWindow' | 'contextUsage'>
}

/**
 * Union of all agent events
 */
export type AgentEvent =
  | TextDiscardEvent
  | MessagesRetractedEvent
  | MessagesTruncatedEvent
  | MessagesRestoredEvent
  | RetryEvent
  | TextDeltaEvent
  | TextCompleteEvent
  | ToolStartEvent
  | ToolResultEvent
  | CompleteEvent
  | ErrorEvent
  | TypedErrorEvent
  | PermissionRequestEvent
  | PermissionAnsweredEvent
  | CredentialRequestEvent
  | SourcesChangedEvent
  | CodingModeChangedEvent
  | AgentChangedEvent
  | ModeChangedEvent
  | LabelsChangedEvent
  | ProjectIdChangedEvent
  | SessionStatusChangedEvent
  | SessionMetadataChangedEvent
  | SessionFlaggedEvent
  | SessionUnflaggedEvent
  | SessionArchivedEvent
  | SessionUnarchivedEvent
  | NameChangedEvent
  | PlanSubmittedEvent
  | HookConfirmEvent
  | SkillProposalEvent
  | GitAccountEvent
  | SourceSignInEvent
  | SkillCommandsRanEvent
  | StatusEvent
  | InfoEvent
  | InterruptedEvent
  | TitleGeneratedEvent
  | TitleRegeneratingEvent
  | AsyncOperationEvent
  | WorkingDirectoryChangedEvent
  | WorkingDirectoryErrorEvent
  | PermissionModeChangedEvent
  | SessionModelChangedEvent
  | SessionThinkingLevelChangedEvent
  | LLMConnectionChangedEvent
  | TaskBackgroundedEvent
  | ShellBackgroundedEvent
  | TaskProgressEvent
  | TaskCompletedEvent
  | TaskActivityEvent
  | WorkflowAgentCompletedEvent
  | UserMessageEvent
  | MessageAnnotationsUpdatedEvent
  | UserMessageIntentEvent
  | TurnModelRoutedEvent
  | MessageReactionsUpdatedEvent
  | SessionSharedEvent
  | SessionUnsharedEvent
  | AuthRequestEvent
  | AuthCompletedEvent
  | SourceActivatedEvent
  | UsageUpdateEvent

/**
 * Side effects that need to be handled outside the pure processor
 */
export type Effect =
  | { type: 'permission_request'; request: PermissionRequest }
  | { type: 'permission_answered'; requestId: string }
  | { type: 'credential_request'; request: CredentialRequest }
  | { type: 'generate_title'; sessionId: string; userMessage: string }
  | { type: 'permission_mode_changed'; sessionId: string; permissionMode: PermissionMode; previousPermissionMode?: PermissionMode; transitionDisplay?: string; modeVersion?: number; changedAt?: string; changedBy?: 'user' | 'system' | 'restore' | 'automation' | 'unknown' }
  | { type: 'coding_mode_changed'; sessionId: string; codingMode: boolean }
  | { type: 'thinking_level_changed'; sessionId: string; thinkingLevel: ThinkingLevel }
  /**
   * Put text back into the chat's message box: after what is typed there, or in its place with
   * `replace` (a restored checkpoint's prompt, so restoring twice never doubles it)
   */
  /** `member`: whose message box, where several people share the workspace; absent, that of whoever looks. */
  | { type: 'restore_input'; text: string; member?: string; replace?: boolean; replyTo?: import('@nexgile/shared/sessions/reply-to').MessageReplyRef }
  /** A restored prompt is in the conversation again (Undo rewind): the box empties if it holds that prompt and nothing else. */
  | { type: 'take_back_input'; text: string }
  /** The person pressed Stop: messages queued for after the turn go back into the box */
  | { type: 'stopped_by_user' }
  /** THR-12: the server put messages back (Undo rewind): read the session again. */
  | { type: 'refresh_session'; sessionId: string }
  | { type: 'toast_error'; message: string }

/**
 * Result of processing an event
 */
export interface ProcessResult {
  state: SessionState
  /** Side effects to execute (permissions, etc.) */
  effects: Effect[]
}
