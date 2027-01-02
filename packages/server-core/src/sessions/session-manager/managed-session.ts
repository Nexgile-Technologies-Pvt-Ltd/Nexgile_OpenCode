/**
 * The in-memory ManagedSession record, its background-task registry type, and conversions to the protocol Session.
 *
 * Split out of SessionManager.ts (issue #90); SessionManager.ts re-exports the public names.
 */

import { normalizeSessionModeSlug } from '@nexgile/shared/modes'
import { getManagedSettings, permittedPermissionMode } from '@nexgile/shared/managed-settings'
import { basename } from 'path'
import type { PermissionMode, AuthRequest } from '@nexgile/shared/agent'
import type { AgentBackend } from '@nexgile/shared/agent/backend'
import type { Workspace } from '@nexgile/shared/config'
import type { AgentEventUsage, BudgetEndNotice, ContextUsageSnapshot } from '@nexgile/core/types'
import {
  getSessionPath as getSessionStoragePath,
  type StoredSession,
  type SessionHeader,
  pickSessionFields,
} from '@nexgile/shared/sessions'
import { getSourceCredentialManager, TokenRefreshManager } from '@nexgile/shared/sources'
import { McpClientPool, McpPoolServer } from '@nexgile/shared/mcp'
import type { Session, FileAttachment, SendMessageOptions, BoundPr, PrMonitorState } from '@nexgile/shared/protocol'
import type { BudgetWait, ChatMoveMark, SpecReviewRecord } from '@nexgile/shared/sessions'
import { endsStopped } from '@nexgile/shared/sessions/turn-stopped'
import type { TurnCutOff, TurnInFlight, UnheardMessages } from './unfinished-turn'
import { tokenUsageNow } from './turn-usage-count'
import type { Message, StoredAttachment, TurnModelRoute } from '@nexgile/core/types'
import { type ThinkingLevel, normalizeThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import type { SuggestionTrace } from '../../decisions/suggestions'
import type { OwnSecretsAt, SignedInAt } from '@nexgile/shared/sandbox'
import type { DecisionResult } from '@nexgile/shared/decisions'
import type { ActingAt } from '@nexgile/shared/git/person-git'
import type { OwnSignIn, OwnSignInRule } from '@nexgile/shared/sources/own-sign-ins'
import type { SignInNotice } from './own-sign-ins'
import type { TurnSpecs } from '@nexgile/shared/specs/cowork-specs'
import type { IntentDetection } from '@nexgile/shared/agent/intent'
import type { HookChat } from './hook-chats'
import type { FarChatState } from './far-sessions'
import type { HeldMessage } from './message-rules'
import type { SessionWork } from './turn-persons'
import type { EditorFiles, EditorTerminals } from '@nexgile/shared/agent/editor'
import type { ChatEditor } from './editor'
import type { AnswerReader } from './printed-answer'
import { sessionLog } from './runtime'

/** Agent type - unified backend interface for all providers */
export type AgentInstance = AgentBackend

/**
 * Status of a background task in the main-process registry.
 * - `running`   — backgrounded and no terminal notification seen yet.
 * - `completed`/`failed`/`stopped` — a real SDK task_notification arrived.
 * - `orphaned`  — the turn that owned the task ended before a terminal
 *   notification arrived. With the (default) per-turn subprocess model the task
 *   almost certainly died with the subprocess, so reporting it as still
 *   "running" would be a lie. Once WS2 keep-alive is enabled these are no longer
 *   produced because the query outlives the turn.
 */
export type BackgroundTaskStatus = 'running' | 'completed' | 'failed' | 'stopped' | 'orphaned'

/** A background task tracked from launch, for cross-subprocess status queries. */
export interface RunningBackgroundTask {
  taskId: string
  toolUseId?: string
  intent?: string
  /** ms timestamp when the task was backgrounded */
  startTime: number
  /** ms timestamp of the last task_progress notification, if any */
  lastProgressAt?: number
  /** elapsed seconds from the most recent progress notification, if any */
  elapsedSeconds?: number
  status: BackgroundTaskStatus
  /** ms timestamp when the task reached a terminal/orphaned status */
  completedAt?: number
  /** turn that launched the task (used to orphan on that turn's completion) */
  turnId?: string
  /** Workflow run id (wf_...) — set when this task is a Workflow launch. */
  workflowId?: string
  /** Count of workflow sub-agents completed so far (Workflow tasks only). */
  agentsCompleted?: number
  /** What the session's agent launched: a background agent, a Workflow, a Bash command, or another task (Monitor, MCP...). */
  kind?: 'agent' | 'workflow' | 'shell' | 'task'
  /**
   * A completion for a task this session's agent did not launch (typically a subagent's own
   * background task). Its start time is unknown, and it never wakes the session.
   */
  untracked?: boolean
  /** The session's own task, but its launch was not seen: the start time is unknown. */
  startUnknown?: boolean
  /** The user stopped it from its chip: its `stopped` completion is expected, so it wakes nothing. */
  stopRequestedAt?: number
}

export interface ManagedSession {
  id: string
  workspace: Workspace
  agent: AgentInstance | null  // Lazy-loaded - null until first message
  messages: Message[]
  isProcessing: boolean
  /** OPS-13: stops the running turn at the host's turn time limit (`setTurnTimeLimit`); cleared when the turn ends. */
  turnLimitTimer?: ReturnType<typeof setTimeout>
  /** The turn was stopped at the turn time limit: the notice the chat shows, for whoever waits for the turn's end. */
  turnLimitNotice?: string
  /** Set when user requests stop - allows event loop to drain before clearing isProcessing */
  stopRequested?: boolean
  /** CLI-6: the chat is to go to a computer. The agent stops as soon as its step is done (moves.ts) */
  endsAfterStep?: boolean
  lastMessageAt: number
  streamingText: string
  /** Identity of the unfinished assistant text, used for retry discard boundaries. */
  streamingTurnId?: string
  /**
   * The assistant message a Stop made of the text written so far (cancelProcessing), until the
   * stopped turn ends: late output of that turn is ignored or folded into it, and it is not the
   * turn's final answer. In memory only.
   */
  interruptedText?: { messageId: string; turnId?: string }
  // Incremented each time a new message starts processing.
  // Used to detect if a follow-up message has superseded the current one (stale-request guard).
  processingGeneration: number
  /** The `processingGeneration` after which the chat shows a turn that its agent's program began by itself (own-turns.ts). */
  goesOnAfter?: number
  // NOTE: Parent-child tracking state (pendingTools, parentToolStack, toolToParentMap,
  // pendingTextParent) has been removed. CraftAgent now provides parentToolUseId
  // directly on all events using the SDK's authoritative parent_tool_use_id field.
  // See: packages/shared/src/agent/tool-matching.ts
  // Session name (user-defined or AI-generated)
  name?: string
  /** Last title the app set (initial or AI); a different `name` means the user or an external edit renamed it. */
  autoTitle?: string
  /** Smart titles: the first message was small talk, so the next request gets the title. */
  titleDeferred?: boolean
  /** Smart titles: user-message count at the last drift check. */
  titleCheckedAtUserCount?: number
  isFlagged: boolean
  /** Whether this session is archived */
  isArchived?: boolean
  /** Timestamp when session was archived (for retention policy) */
  archivedAt?: number
  /** Permission mode for this session ('safe', 'ask', 'guarded', 'allow-all') */
  permissionMode?: PermissionMode
  /** Previous permission mode (preserved across restarts for session_state modeTransition context) */
  previousPermissionMode?: PermissionMode
  /** Centralized MCP client pool for this session's source connections */
  mcpPool?: McpClientPool
  /** HTTP MCP server exposing pool tools to external SDK subprocesses */
  poolServer?: McpPoolServer
  // SDK session ID for conversation continuity
  sdkSessionId?: string
  /** Accept & Compact state; persisted with the session header. */
  pendingPlanExecution?: StoredSession['pendingPlanExecution']
  // Token usage for display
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
    /** Current occupancy, separate from cumulative/billable counters. */
    contextUsage?: ContextUsageSnapshot
    /** Backend running totals already counted into costUsd/outputTokens (see `addTurnUsage`); `told`: the last ones that the backend itself said, when a turn that was stopped was counted by an estimate. */
    lastRunningTotals?: { costUsd: number; outputTokens: number; told?: { costUsd: number; outputTokens: number } }
  }
  /** What the running turn used so far, not in `tokenUsage` yet (`turn-usage-count.ts`). */
  openTurnUsage?: AgentEventUsage
  // Session status (user-controlled) - determines open vs closed
  // Dynamic status ID referencing workspace status config
  sessionStatus?: string
  // Read/unread tracking - ID of last message user has read
  lastReadMessageId?: string
  /**
   * Explicit unread flag - single source of truth for NEW badge.
   * Set to true when assistant message completes while user is NOT viewing.
   * Set to false when user views the session (and not processing).
   */
  hasUnread?: boolean
  // Per-session source selection (slugs of enabled sources)
  enabledSourceSlugs?: string[]
  // Labels applied to this session (additive tags, many-per-session)
  labels?: string[]
  // Workspace-scoped project binding (undefined = unbound)
  projectId?: string
  /** It keeps its own project when the chat it is nested under moves (see `planProjectMove`) */
  projectOverride?: true
  // Parent session id — when set, this session is a subtask of the parent (undefined = top-level task)
  parentSessionId?: string
  // Kanban board column id ('todo' | 'in-progress' | 'done'); independent of sessionStatus
  kanbanColumn?: string
  // Tasks Conductor: slug of the task spec this session belongs to (orchestrator + child nodes)
  taskSlug?: string
  // Tasks Conductor: id of the run that spawned this child session (child nodes only)
  taskRunId?: string
  // Tasks Conductor: id of the DAG node this child session executes (child nodes only)
  taskNodeId?: string
  // Tasks Conductor: total DAG node count (orchestrator only) — stable board progress denominator
  taskNodeCount?: number
  // Tasks Conductor: hidden generate-time orchestrator awaiting validated adoption (off the board)
  taskDraft?: boolean
  // Tasks Conductor: fingerprint of the task context last sent to this task session's agent
  taskContextFingerprint?: string
  /** A browser screenshot was kept from this model because it cannot see images (BRW-15): said once, never cleared */
  browserTextOnly?: { model: string }
  /** The person ran `/computer-use` here: computer use is on for this chat even while it is off in Settings (until `/computer-use off`) */
  computerUseAllowed?: boolean
  /** Cloud runner (RUN-06): the member who created the session over RPC (their token's `sub`). */
  startedBy?: string
  /** For whom the session works while nobody wrote to it: who made it, or the person whose request had an agent make it (turn-persons.ts). */
  worksFor?: string
  /** What kind of work it does, when the one who made it said so (turn-persons.ts). */
  work?: SessionWork
  // Working directory for this session (used by agent for bash commands)
  workingDirectory?: string
  /** More folders the session works in besides workingDirectory (multi-root, E2-10) */
  additionalDirectories?: string[]
  // SDK cwd for session storage - set once at creation, never changes.
  // Ensures SDK can find session transcripts regardless of workingDirectory changes.
  sdkCwd?: string
  // Shared viewer URL (if shared via viewer)
  sharedUrl?: string
  // Shared session ID in viewer (for revoke)
  sharedId?: string
  // Model to use for this session (overrides global config if set)
  model?: string
  // LLM connection slug for this session (locked after first message)
  llmConnection?: string
  // Whether the connection is locked (cannot be changed after first agent creation)
  connectionLocked?: boolean
  // Thinking level for this session ('off', 'think', 'max')
  thinkingLevel?: ThinkingLevel
  // Coding mode: lean coding prompt + session-tool profile (fixed once the session has messages)
  codingMode?: boolean
  // Memory switch for this session (false = off here; stored only when off)
  memoryEnabled?: boolean
  /** Supervised mode (#35): pause after each step that edits files until the user reviews. */
  supervised?: boolean
  /** What this chat may cost, in US dollars (`chat-cost-limit.ts`). */
  costLimitUsd?: number
  /** `/goal` (MSH-09): loaded from the session folder's goal.json on first use (null = none) */
  goal?: import('@nexgile/shared/slash-commands/goal').SessionGoal | null
  // Sub-agent spawned by another session: reads the parent's memory, never writes it
  memoryReadOnly?: boolean
  // Agent the session runs as (agents/builtin.ts: 'spec' = Spec agent; undefined = default)
  agentId?: string
  // Runtime: the agent changed after the conversation started; the next turn carries a one-time
  // notice with the new agent's instructions (the system prompt is pinned per session)
  pendingAgentSwitch?: boolean
  // Mode the session works in (MSH-01, modes/builtin.ts). Always set once loaded ('code' by default).
  modeSlug?: string
  // A project's thread or coordinator: the project chose its mode; setSessionMode and switch_mode refuse another
  modeLocked?: boolean
  // Runtime: the mode changed after the conversation started; the next turn carries a one-time
  // notice with the new mode's role and instructions
  pendingModeSwitch?: boolean
  /**
   * The agent switched the mode with `switch_mode` (MSH-02): once this turn completes, the
   * app continues the task in the new mode (a hidden message), since the new mode's tools
   * reach the model only with a new message. Not persisted.
   */
  pendingModeContinuation?: { slug: string; name: string }
  /** The prompt whose documents Doc Gen's output check already looked at (once per request) */
  outputCheckPromptId?: string
  // The plan file the user chose to keep planning on, as it was then (Coding Agent `planKeptAt`):
  // plan_exit refuses it again until it changed. In memory only.
  planKeptAt?: { path: string; fingerprint: string }
  // Runtime: the spec this Spec agent session's first message created (see spec-request.ts)
  specRequestName?: string
  specRequestType?: import('@nexgile/shared/specs').SpecType
  /** The workflow of the spec the request started (Requirements-First when unset) */
  specRequestFlow?: 'requirements-first' | 'design-first' | 'quick'
  /** Spec mode asked which workflow a new spec follows: the request waits for the answer (Coding Agent "Ask") */
  specWorkflowChoice?: { message: string }
  // Coding mode: PRs pinned to this session (chat-header PR carousel; see pr_bind / pr_unbind)
  boundPrs?: BoundPr[]
  // Coding mode: per-PR monitor state (auto-fix toggle + what it last acted on), keyed by PR id
  prMonitors?: Record<string, PrMonitorState>
  // Spec mode: the documents the user approved at a spec_checkpoint, by absolute path (persisted)
  specReviews?: Record<string, SpecReviewRecord>
  // A turn is under way, in this process or (after a start) in one that stopped in the middle of it (persisted)
  turnInFlight?: TurnInFlight
  /** A budget in money was used up, and the chat goes on when there is money again (`budget-end.ts`). */
  budgetWait?: BudgetWait
  /** CLI-5: its moves to another computer and from there. */
  moves?: ChatMoveMark[]
  /** The budget that stopped the running turn. */
  turnBudgetEnd?: BudgetEndNotice
  // The messages that this process gives the agent, or (after a start) that one which stopped was giving it (persisted; unfinished-turn.ts)
  unheard?: UnheardMessages
  /** Says that the model has the message which the chat was sent last: other long work of the app goes on then (`someoneWaits`). */
  modelAwaited?: () => void
  // Spec mode: the document the user last asked to keep refining, by absolute path, as a hash:
  // spec_checkpoint refuses it unchanged (per session object, like planKeptAt)
  specKeptForRevision?: Map<string, string>
  // attempt_completion: what each of its checks already refused once in this chat (in memory, as
  // the Coding Agent's per-task sets), and the result this turn ended with (the chat's answer)
  completionRefused?: { citations: Set<string>; actionPins: Set<string>; commandClaims: Set<string>; reports: Set<string> }
  turnCompletionResult?: string
  // System prompt preset for mini agents ('default' | 'mini')
  systemPromptPreset?: 'default' | 'mini' | string
  // Role/type of the last message (for badge display without loading messages)
  lastMessageRole?: 'user' | 'assistant' | 'plan' | 'tool' | 'error'
  // ID of the last final (non-intermediate) assistant message - pre-computed for unread detection
  lastFinalMessageId?: string
  // The last turn was stopped by a person, as the file's header says it: while the messages are loaded, they say it
  lastTurnStopped?: boolean
  // Turn baseline: last final assistant message ID at turn start (runtime-only, not persisted)
  turnStartFinalMessageId?: string
  // External session metadata updates seen while processing (applied after turn stop)
  pendingExternalMetadata?: SessionHeader
  // Guard: suppress external metadata revert after programmatic writes (setSessionStatus/setSessionLabels).
  // fs.watch fires during atomic write (unlink+rename) and can read stale data, reverting in-memory state.
  _metadataWriteGuardUntil?: number
  // Whether an async operation is ongoing (sharing, updating share, revoking, title regeneration)
  // Used for shimmer effect on session title
  isAsyncOperationOngoing?: boolean
  // Preview of first user message (for sidebar display fallback)
  preview?: string
  // When the session was first created (ms timestamp from JSONL header)
  createdAt?: number
  // Total message count (pre-computed in JSONL header for fast list loading)
  messageCount?: number
  /** The person's message in whose turn they last refused an action: no next message is guessed after it */
  refusedAfterMessageId?: string
  /** The chats this session's hooks with `newChat` started, one for each hook and file (runtime-only, hook-chats.ts) */
  hookChats?: Map<string, Promise<HookChat>>
  // Message queue for handling new messages while processing
  // When a message arrives during processing, we interrupt and queue
  messageQueue: Array<{
    message: string
    attachments?: FileAttachment[]
    storedAttachments?: StoredAttachment[]
    options?: SendMessageOptions
    messageId?: string  // Pre-generated ID for matching with UI
    optimisticMessageId?: string  // Frontend's ID for reliable event matching
    /**
     * Mid-turn messages: replay together with this earlier entry (same request). A reference, not
     * a flag, so an entry spliced in between (a recovered steer) never gets merged by position.
     */
    mergeWith?: object
    /** Mid-turn messages: the pending continuation check that may set `mergeWith`. */
    continuationCheck?: Promise<void>
  }>
  /**
   * Replays of the queue that are due but haven't claimed the session yet (see
   * `reserveQueueReplay`). While there is one, a message sent to the idle session is queued behind
   * the queued messages instead of starting a turn ahead of them.
   */
  pendingQueueReplays?: number
  // Original host payloads for backends that can return undelivered text steers.
  // Runtime-only; Pi's native steering does not opt into an acknowledgement protocol.
  acceptedSteers?: Map<string, ManagedSession['messageQueue'][number]>
  /** CTL-13: messages with something in it that a rule asks about, by their ids: as they were given, until their turn begins. In memory only. */
  heldMessages?: Map<string, HeldMessage>
  // Map of taskId -> output info for background task results
  backgroundTaskOutputs: Map<string, { outputFile: string; summary: string; status: string; completedAt: number }>
  // Registry of background tasks (running + recently-terminal) for this session.
  // Unlike backgroundTaskOutputs (which only stores COMPLETED tasks for output
  // retrieval), this tracks tasks from the moment they are backgrounded, so a
  // cross-subprocess "status?" query can enumerate what is actually live. The
  // SDK's in-subprocess task tools cannot answer this: their state dies with the
  // subprocess at turn end, so this main-process registry is the real source of
  // truth for background-task status. See RunningBackgroundTask.
  backgroundTaskRegistry: Map<string, RunningBackgroundTask>
  // Whether messages have been loaded from disk (for lazy loading)
  messagesLoaded: boolean
  // Pending auth request tracking (for unified auth flow)
  pendingAuthRequestId?: string
  pendingAuthRequest?: AuthRequest
  // Auth retry tracking (for mid-session token expiry)
  // Store last sent message/attachments to enable retry after token refresh
  lastSentMessage?: string
  // IDs of the user bubbles the last send stands for (several for a merged replay); the auth retry
  // removes exactly these before resending.
  lastSentMessageIds?: string[]
  // Merged replays in flight: first entry's message ID → IDs of every bubble it replays.
  replayMergedIds?: Map<string, string[]>
  lastSentAttachments?: FileAttachment[]
  lastSentStoredAttachments?: StoredAttachment[]
  lastSentOptions?: SendMessageOptions
  // Flag to prevent infinite retry loops (reset at start of each sendMessage)
  authRetryAttempted?: boolean
  // Flag indicating auth retry is in progress (to prevent complete handler from interfering)
  authRetryInProgress?: boolean
  // Whether this session is hidden from session list (e.g., mini edit sessions)
  hidden?: boolean
  // Nobody answers prompts here (CLI runs); in memory only. See isAttendedSession.
  unattended?: boolean
  // Incremented by every Stop (cancelProcessing). A turn captures it when it starts: a risk-badge
  // prompt or a turn start that sees it change was stopped meanwhile.
  stopEpoch?: number
  branchFromMessageId?: string
  // Branch context strategy:
  // - sdk-fork: provider-level fork from parent SDK session
  // - seeded-fresh-session: fresh backend session seeded with transcript up to branch cutoff
  branchContextStrategy?: 'sdk-fork' | 'seeded-fresh-session'
  // Parent session's SDK session ID (used only when branchContextStrategy === 'sdk-fork')
  branchFromSdkSessionId?: string
  // Parent session's storage path (used only when branchContextStrategy === 'sdk-fork')
  branchFromSessionPath?: string
  // Parent session's sdkCwd — needed so the fork subprocess uses the correct
  // ~/.claude/projects/{cwd-hash}/ directory to find the parent's session file.
  branchFromSdkCwd?: string
  // SDK assistant message UUID at the branch point — used as resumeSessionAt
  // to trim the forked conversation at the branch point.
  branchFromSdkTurnId?: string
  // One-shot flag for seeded branch mode - set true after first turn seed injection.
  branchSeedApplied?: boolean
  // One-shot hidden summary injected on the first turn after a remote transfer.
  transferredSessionSummary?: string
  // Whether the transferred-session summary has already been injected.
  transferredSessionSummaryApplied?: boolean
  // Continued from another session: its summary is still being generated (continueSessionInNewSession).
  // The first turn waits for it, at most HANDOFF_SUMMARY_WAIT_MS. Not persisted.
  pendingHandoffSummary?: Promise<void>
  // Token refresh manager for OAuth token refresh with rate limiting
  tokenRefreshManager: TokenRefreshManager
  // Metadata for sessions created by automations
  triggeredBy?: { automationName?: string; automationId?: string; event?: string; timestamp?: number; depth?: number; startId?: string; waited?: string }
  /** The agent is being made: whoever wants it waits (`getOrCreateAgent`). */
  agentInMaking?: Promise<unknown>
  // Promise that resolves when the agent instance is ready (for title gen to await)
  agentReady?: Promise<void>
  agentReadyResolve?: () => void
  // Per-session env overrides for SDK subprocess (e.g., ANTHROPIC_BASE_URL).
  // Stored on managed session so it persists across agent recreations (auth-retry, etc.)
  envOverrides?: Record<string, string>
  /** Whose name counts at each Git server for the turn (PRQ-6), what the agent's program got for it, and that an account came. */
  turnGit?: ActingAt[]
  agentGitEnv?: string
  /** MCH-13: the cloud accounts that the turn's commands are signed in to, what the agent's process was made with for them, and what it was told. */
  turnClouds?: SignedInAt[]
  agentCloudEnv?: string
  toldClouds?: string
  /** CTL-8: the own secrets of the person of the turn, by name, where the agent's process was told to look for them, and what the agent was told. */
  turnSecrets?: OwnSecretsAt
  agentSecretsEnv?: string
  toldSecrets?: string
  gitAccountThere?: string
  /** The sources that people sign in to themselves, as the turn found them (CTL-7), by the source's id; who a card is for, as `turn-persons.ts` knows them; and what goes on after the turn. */
  ownSignIns?: Map<string, readonly [OwnSignInRule, OwnSignIn]>
  signInFor?: Map<string, string>
  signInNotice?: SignInNotice
  /** The turn that ended is followed by one that begins by itself at once, since somebody is signed in. */
  signInFollows?: boolean
  /** The source for which the turn that runs went on. */
  signInWentOn?: string
  /** CLI-1: the environment of the shell that the chat is used from (`shell-env.ts`). Never persisted or logged. */
  shellEnv?: Record<string, string>
  /** The one that `agent` was made with. */
  agentShellEnv?: Record<string, string>
  /** `nexgile -p`: who reads the last message of a turn, as long as that program is there (`printed-answer.ts`). */
  answerReader?: AnswerReader
  /** CLI-3: the editor that the chat is used from, as long as it is there (`editor.ts`). */
  editor?: { given: ChatEditor; files: EditorFiles | null; terminals: EditorTerminals | null; tried: Set<string> }
  /** The project's variables and secrets (PRJ-07), also given to the session's dev servers. Never persisted or logged. */
  projectEnv?: Record<string, string>
  // Runtime-affecting backend config signature captured when the live agent was created/refreshed.
  backendRuntimeSignature?: string
  /**
   * Signature over fields that cannot be propagated via `update_runtime_config`
   * (see `runtime-config.ts:buildRestartRequiredSignature`). When this drifts,
   * the agent must be disposed + recreated rather than refreshed in place.
   */
  backendRestartSignature?: string
  // Whether the previous turn was interrupted (for context injection on next message).
  // Ephemeral — not persisted to disk. Cleared after one-shot injection.
  wasInterrupted?: boolean
  /** The previous turn was cut off by a stop of the app or workspace (unfinished-turn.ts), and the agent was not told yet. */
  turnCutOff?: TurnCutOff
  /** Main-agent tool calls that failed in a row in this request (the profile's error limit, PRV-04). */
  consecutiveToolErrors?: number
  /** The error limit stopped the turn: how many calls had failed in a row. Taken once, when the turn's end is told. */
  turnMistakes?: number
  /**
   * Runtime-only: Pi SDK message id → Craft assistant message id.
   * Populated when a `text_complete` arrives carrying `sdkMessageId`, and read
   * when the follow-up `pi_turn_anchor` event arrives (deferred by one microtask
   * so the SDK's session-manager has updated its leaf — see craft-agents-oss#782).
   * Capped at PI_SDK_MESSAGE_ID_CACHE_LIMIT to bound memory in long sessions.
   */
  piSdkMessageToCraftMessage?: Map<string, string>
  // Source-activation auto-retry (craft-agents-oss#804). When a source activates
  // mid-turn, we re-send the original message with a "[<slug> activated]" suffix
  // after a short delay. The pending slot lets `sendMessage` dedup a duplicate
  // RPC from a legacy renderer that still ships the client-side auto_retry.
  autoRetryTimer?: ReturnType<typeof setTimeout>
  autoRetryPending?: {
    content: string
    deadlineMs: number
    /** True after the first matching sendMessage consumes the slot; later matches drop. */
    committed: boolean
  }
  /**
   * Exact content of the server's own auto-retry, set just before it calls sendMessage so the
   * retry is recognised: it runs hidden (the user already sees their message and the activation)
   * and triggers no per-message decision points.
   */
  pendingActivationResend?: string
  /** Messages steered into the running turn; an auto-retry carries them after the original request. */
  turnSteers?: string[]
  /** Thinking level adaptive thinking chose for the current request; an auto-retry keeps it. */
  turnThinkingOverride?: ThinkingLevel | null
  /** Model the "Auto" model choice picked for the current request; its retries keep it. */
  turnModelRoute?: TurnModelRoute | null
  /**
   * The current request began with a message the user sent, not an app-generated hidden one (a
   * background-task wake-up). Source-activation and auth retries keep it.
   */
  turnFromUser?: boolean
  /** The current request is the app's own, which reads the answer itself (`SendMessageOptions.appReadsAnswer`). */
  turnReadByApp?: boolean
  /** Who wrote the current request, by user id; null for a message no known person wrote (turn-authors.ts). */
  turnAuthors?: Set<string | null>
  /** SHW-4: the turn answers somebody with whom this chat is shared alone, and does no more than they may ask for (shared `agent/core/shared-chat-guard.ts`). */
  turnReader?: { mayChange: boolean }
  /** For whom the agent works now, by user id; null for words that nobody known is behind (turn-persons.ts). */
  turnPersons?: Set<string | null>
  /** What the person of the current turn knows of Specs in a Cowork workspace (cowork-specs.ts). */
  turnSpecs?: TurnSpecs
  /** What the agent was last told about it; undefined after a compaction, which may have dropped it. */
  specsNote?: string
  /** The part of it that the current turn carries, for a retry of the turn. */
  turnSpecsNote?: string | null
  /** Whether the agent was told the first page of its repository's wiki (repository-wiki.ts); not any more after a compaction, which may have dropped it. Kept in the session's file. */
  isWikiTold?: boolean
  /** MCH-2: this chat is on the machine of this thread, and `messages` are what that machine told (far-sessions.ts). */
  farThread?: string
  /** What it does there now; absent while that machine is not heard from. */
  far?: FarChatState
  /** What was sent to it and is not in it yet: that machine gets it when it runs. */
  farWaiting?: Message[]
  /** That page, when the current turn carries it, for a retry of the turn. */
  turnWikiNote?: string | null
  /** Smart intent detection's read of the current request; a retry keeps it (turn-intent.ts). */
  turnIntent?: IntentDetection | null
  /** Suggestion hint sent with the current request; an auth retry sends it again. */
  turnSuggestionHint?: string | null
  /** Task context sent with the current request; an auth retry sends it again. */
  turnTaskContext?: string | null
  /** Adaptive thinking's answer for the last user turn, for the next turn's `corrected`/`accepted` follow-up. */
  thinkingTrace?: DecisionResult
  /** Suggestions answer for the current request and the candidates it used, for the follow-up line. */
  suggestionTrace?: { trace: SuggestionTrace; used: Set<string> }
}

/**
 * Whether someone can answer a prompt in this session: not an automation, task-run, hidden, mini
 * or unattended session. `unattended` marks `craft run` sessions and is inherited by sessions an
 * unattended session spawns (not by subtasks a user adds under it).
 */
export function isAttendedSession(managed: ManagedSession): boolean {
  return !(managed.triggeredBy || managed.taskRunId || managed.taskSlug || managed.hidden || managed.unattended
    || managed.systemPromptPreset === 'mini')
}

/**
 * Whether the session's conversation has started. The agent's system prompt is fixed from then on
 * (Claude pins it per SDK session), so per-session settings that shape it,
 * like coding mode, can only change before this.
 */
export function hasConversationStarted(managed: Pick<ManagedSession, 'sdkSessionId' | 'messageCount' | 'messages' | 'messagesLoaded'>): boolean {
  return !!managed.sdkSessionId
    || (messageCountOf(managed) ?? 0) > 0
    || managed.messages.some(m => m.role === 'user')
}

/**
 * How many messages the chat has now. The count of the JSONL header is only of the time before the messages are
 * loaded: a restore to an earlier message takes some away after that, and a chat without messages whose count says
 * there are some reads as one that failed to load.
 */
function messageCountOf(managed: Pick<ManagedSession, 'messageCount' | 'messages' | 'messagesLoaded'>): number | undefined {
  return managed.messagesLoaded ? managed.messages.length : managed.messageCount
}

/**
 * Create a ManagedSession from any session-like source (SessionMetadata, SessionConfig, StoredSession).
 * Spreads all matching fields from the source so new persistent fields automatically propagate.
 * Runtime-only fields get sensible defaults.
 */
export function createManagedSession(
  source: { id: string } & Partial<ManagedSession>,
  workspace: Workspace,
  overrides?: Partial<ManagedSession>,
): ManagedSession {
  const s = source as Record<string, unknown>
  const sourceFields = Object.fromEntries(
    Object.entries(s).filter(([, v]) => v !== undefined)
  ) as Partial<ManagedSession>

  if ('thinkingLevel' in sourceFields) {
    // TODO: Remove legacy 'think' normalization after old persisted session
    // headers have realistically aged out across upgrades.
    const normalizedThinkingLevel = normalizeThinkingLevel(sourceFields.thinkingLevel)
    if (normalizedThinkingLevel) {
      sourceFields.thinkingLevel = normalizedThinkingLevel
    } else {
      delete sourceFields.thinkingLevel
    }
  }

  // Modes (MSH-01): sessions saved before modes existed open in Code; legacy slugs (`ask`) get
  // their new name
  sourceFields.modeSlug = normalizeSessionModeSlug(sourceFields.modeSlug)

  const managed = {
    // Spread all session-like fields from source (id, name, permissionMode, labels, model, etc.)
    // This ensures new persistent fields automatically flow through without manual copying.
    ...sourceFields,
    // Runtime-only defaults (not persisted)
    workspace,
    agent: null,
    messages: [],
    isProcessing: false,
    lastMessageAt: (s.lastMessageAt ?? s.lastUsedAt ?? Date.now()) as number,
    streamingText: '',
    processingGeneration: 0,
    isFlagged: (s.isFlagged ?? false) as boolean,
    messageQueue: [],
    backgroundTaskOutputs: new Map(),
    backgroundTaskRegistry: new Map(),
    messagesLoaded: false,
    tokenRefreshManager: new TokenRefreshManager(getSourceCredentialManager(), {
      log: (msg) => sessionLog.debug(msg),
    }),
    // Caller overrides (permissionMode defaults, thinkingLevel, messagesLoaded, etc.)
    ...overrides,
  } as ManagedSession

  // A chat that was saved with a level the organization forbids since, a task or an automation runs at the one it leaves
  if (managed.permissionMode) managed.permissionMode = permittedPermissionMode(getManagedSettings(managed.id), managed.permissionMode)

  if (managed.branchFromMessageId && !managed.branchContextStrategy) {
    managed.branchContextStrategy = managed.branchFromSdkSessionId
      ? 'sdk-fork'
      : 'seeded-fresh-session'
  }

  if (managed.branchContextStrategy === 'seeded-fresh-session' && managed.branchSeedApplied === undefined) {
    // If an SDK session ID already exists, first turn has already happened.
    managed.branchSeedApplied = !!managed.sdkSessionId
  }

  return managed
}

/**
 * Resolve supportsBranching for a managed session.
 * Prefers the live agent instance; falls back to true for all backends.
 */
export function resolveSupportsBranching(managed: ManagedSession): boolean {
  // If agent is live, use its instance property (authoritative)
  if (managed.agent) {
    return managed.agent.supportsBranching
  }

  return true // default: branching enabled for all backends
}

/** Two bound PRs are the same pin when their host/owner/repo/number match (case-insensitive). */
export function sameBoundPr(
  a: { host: string; owner: string; repo: string; number: number },
  b: { host: string; owner: string; repo: string; number: number },
): boolean {
  return a.number === b.number
    && a.host.toLowerCase() === b.host.toLowerCase()
    && a.owner.toLowerCase() === b.owner.toLowerCase()
    && a.repo.toLowerCase() === b.repo.toLowerCase()
}

/**
 * Convert a ManagedSession to a renderer-side Session object.
 * Uses pickSessionFields() for persistent fields so new fields propagate automatically.
 */
export function managedToSession(m: ManagedSession, overrides?: Partial<Session>): Session {
  return {
    ...pickSessionFields(m),
    // Pre-computed fields from header (not in SESSION_PERSISTENT_FIELDS)
    preview: m.preview,
    lastMessageRole: m.lastMessageRole,
    tokenUsage: tokenUsageNow(m),
    messageCount: messageCountOf(m),
    lastFinalMessageId: m.lastFinalMessageId,
    lastTurnStopped: (m.messages.length ? endsStopped(m.messages) : m.lastTurnStopped) || undefined,
    // Runtime-only fields
    workspaceId: m.workspace.id,
    workspaceName: m.workspace.name,
    messages: [],
    isProcessing: m.isProcessing || !!m.far?.isProcessing,
    sessionFolderPath: getSessionStoragePath(m.workspace.rootPath, m.id),
    supportsBranching: resolveSupportsBranching(m),
    // The source's session folder is named by its id
    branchFromSessionId: m.branchFromSessionPath ? basename(m.branchFromSessionPath) : undefined,
    ...overrides,
  } as Session
}
