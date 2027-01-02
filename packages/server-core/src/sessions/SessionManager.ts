import type { EventSink, RpcServer } from '@nexgile/server-core/transport'
import { artifactSessionFacts } from '../artifacts/session-facts'
import type { ISessionManager, IBrowserPaneManager, ExecutePromptAutomationInput, WorkflowCommandHandler, SessionActivityEvent, SessionModelUsed, SessionSubtask, TryOutChildInput, TryOutChildResult, TryOutScreen, AdmittedMessage, MessageAdmission } from '@nexgile/server-core/handlers'
import { RemoteBrowserPaneManager } from './RemoteBrowserPaneManager'
import {
  type AgentEvent,
  type PermissionMode,
  unregisterSessionScopedToolCallbacks,
  type AuthRequest,
  type AuthResult,
  resolveKeepBackgroundTasksAlive,
  type BrowserPaneFns,
} from '@nexgile/shared/agent'
import { resolveBackendContext } from '@nexgile/shared/agent/backend'
import { PrivilegedExecutionBroker } from '@nexgile/server-core/services'
import { InitGate } from '@nexgile/server-core/domain'
import type { LlmConnection, Workspace, WorkspaceInfo } from '@nexgile/shared/config'
import type { ActiveSessionInfo, ChatMoveMark } from '@nexgile/core/types'
import type {
  SessionBundle,
  DispatchMode,
  SessionMetadata,
  SessionStatus,
  SessionHeader,
} from '@nexgile/shared/sessions'
import type { LoadedSource } from '@nexgile/shared/sources'
import type { SessionTaskInfo } from '@nexgile/session-tools-core'
import { ConfigWatcher, getWorkspaceByNameOrId } from '@nexgile/shared/config'
import type { RenamedRepository } from '@nexgile/shared/threads/renamed-repository'
import type {
  Session,
  SessionEvent,
  FileAttachment,
  SendMessageOptions,
  UnreadSummary,
  RemoteSessionTransferPayload,
  ImportRemoteSessionTransferResult,
  BackgroundTaskOutput,
  StopBackgroundTaskResult,
  BoundPr,
  PrMonitorState,
  SessionCheckpoint,
  CheckpointRestorePreview,
  CheckpointRestoreOutcome,
  ProjectMoveResult,
  SessionProjectState,
} from '@nexgile/shared/protocol'
import type { CheckpointFileEntry, TurnBaseline } from '@nexgile/shared/checkpoints'

import type { BudgetEndNotice, HookConfirmState, Message, MessageAuthor, SkillProposalCard, SourceSignInCard, StoredAttachment, TurnModelRoute } from '@nexgile/core/types'
import type { SkillProposalAction, SkillProposalReview, SkillProposalScope } from '@nexgile/shared/skills/proposals/types'
import type { ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import type { AutoLabelMatch } from '@nexgile/shared/labels/auto'
import { candidatesUsedBy } from '../decisions/suggestions'
import type { DecisionLayerFeature } from '@nexgile/shared/decisions'
import type { LabelConfig } from '@nexgile/shared/labels'
import { AutomationSystem, type PendingPrompt, type ScheduleSummary } from '@nexgile/shared/automations'
import type { BranchParent } from './turn-usage'
import { sanitizeForTitle } from '@nexgile/server-core/domain'
import { sessionLog } from './session-manager/runtime'
import { endSessionsForQuit, SESSION_END_QUIT_BUDGET_MS } from './session-manager/session-end'
import type { ModeProfileOutcome } from '@nexgile/shared/modes'
import { HANDOFF_SUMMARY_WAIT_MS } from './session-manager/constants'
import type { AgentInstance, RunningBackgroundTask, ManagedSession } from './session-manager/managed-session'
import type { AdmissionSlot, PendingDelta, SessionCompletionEvent } from './session-manager/turn-helpers'
import * as decisionLayer from './session-manager/decision-layer'
import * as autoModel from './session-manager/auto-model'
import * as miniCompletion from './session-manager/mini-completion'
import * as reactions from './session-manager/reactions'
import * as coworkSpecs from './session-manager/cowork-specs'
import * as personGit from './session-manager/person-git'
import * as ownSignIns from './session-manager/own-sign-ins'
import { setOwnSignInAsker, setOwnSignIns, type OwnSignInsHost } from '@nexgile/shared/sources/own-sign-ins'
import { lookForComputers, type ComputersHost } from './session-manager/computers'
import { lookForDatabases, type DatabasesHost } from './session-manager/databases'
import { lookForMapQuestions, type MapQuestionsHost } from './session-manager/map-questions'
import { lookForRepositoryWiki, takeRepositoryWikiNote, type RepositoryWikiHost } from './session-manager/repository-wiki'
import { goOnAfterBudget, goOnWith, leaveBudgetWait, type WentOn, nextBudgetWait, stopTurnAtBudget } from './session-manager/budget-end'
import { actsForOf, alsoFrom, comesFrom, setWorksFor, spendingOf, type SessionWork, type SessionWorkKind } from './session-manager/turn-persons'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { OpenedFor, PersonGitHost, PullRequestName } from '@nexgile/shared/git/person-git'
import type { CloudSignInHost, OwnSecretsHost } from '@nexgile/shared/sandbox'
import * as cloudSignIn from './session-manager/cloud-sign-in'
import * as ownSecrets from './session-manager/own-secrets'
import type { CoworkSpecsHost } from '@nexgile/shared/specs/cowork-specs'
import * as idleAgents from './session-manager/idle-agents'
import * as shellEnv from './session-manager/shell-env'
import * as printedAnswer from './session-manager/printed-answer'
import * as editor from './session-manager/editor'
import * as automations from './session-manager/automations'
import * as lateRuns from './session-manager/late-runs'
import * as taskLimits from './session-manager/task-limits'
import * as chatCostLimit from './session-manager/chat-cost-limit'
import { checkStarts } from './session-manager/task-checks'
import * as taskStarts from './session-manager/task-starts'
import * as tasks from './session-manager/tasks'
import * as browserClients from './session-manager/browser-clients'
import { announceManagedSettings } from '@nexgile/shared/managed-settings'
import * as permissions from './session-manager/permissions'
import * as configWatcher from './session-manager/config-watcher'
import * as projectMcp from './session-manager/project-mcp'
import { sessionProjectRoot } from './session-manager/source-servers'
import type { ProjectMcpState } from '@nexgile/shared/mcp-config'
import * as persistence from './session-manager/persistence'
import * as auth from './session-manager/auth'
import * as queries from './session-manager/queries'
import * as createSessionModule from './session-manager/create-session'
import * as agentRuntime from './session-manager/agent-runtime'
import * as connectionRecovery from './session-manager/connection-recovery'
import * as defaultModel from './session-manager/default-model'
import * as agentFactory from './session-manager/agent-factory'
import * as sessionState from './session-manager/session-state'
import * as planExecution from './session-manager/plan-execution'
import * as readState from './session-manager/read-state'
import * as titles from './session-manager/titles'
import * as messageEdits from './session-manager/message-edits'
import * as checkpoints from './session-manager/checkpoints'
import * as editorCommands from './session-manager/editor-commands'
import * as sendMessageModule from './session-manager/send-message'
import * as turnLifecycle from './session-manager/turn-lifecycle'
import * as backgroundTasks from './session-manager/background-tasks'
import * as handoff from './session-manager/handoff'
import * as pullRequests from './session-manager/pull-requests'
import * as processEventModule from './session-manager/process-event'
import * as hookConfirm from './session-manager/hook-confirm'
import * as hookChats from './session-manager/hook-chats'
import * as skillProposals from './session-manager/skill-proposals'
import * as promptSuggestions from './session-manager/prompt-suggestions'
import * as eventStream from './session-manager/event-stream'
import { noteWaitingTurns, workNow, type WorkNow } from './session-manager/work-now'
import { costWithSubtasks, modelsUsedBy, subtasksOf, tryOutInChild, waitedSubtasksOf } from './session-manager/delegation'
import type { PendingPermissionAsk } from '../handlers/session-manager-interface'
import { chatsOfWorkspace, chatToLookAt, type ChatInWorkspace, type ChatToLookAt } from './session-manager/look-back'
import * as transfer from './session-manager/transfer'
import * as moves from './session-manager/moves'
import type { MoreOfChat, NewChat, Partner } from '../chat-moves/take'
import * as allWork from './session-manager/all-work'
import * as sharedChats from './session-manager/shared-chats'
import * as farSessions from './session-manager/far-sessions'
import * as computerUse from './session-manager/computer-use'
import * as messageRules from './session-manager/message-rules'
import * as mcpElicitation from './session-manager/mcp-elicitation'
import * as userQuestions from './session-manager/user-questions'
import { onComputerUseAllowedAppsRemoved, setComputerUsePlace, setComputerUseUnavailableReason, type ComputerUseController, type ComputerUseHost, type ComputerUsePermissionAnswer, type ComputerUsePermissionPrompt } from '@nexgile/shared/computer-use'
import type { PhoneToolHost } from '@nexgile/shared/agent/phone-tool'
import { bindDevServerHost, type DevServerHost } from '@nexgile/shared/dev-servers'
import { mergeSessionScopedToolCallbacks } from '@nexgile/shared/agent'
import * as specRequest from './session-manager/spec-request'
import { FileHookWatchers } from './session-manager/file-hooks'
import { getProjectUsageSummary } from './session-manager/project-usage'
import type { ProjectUsageSummary } from '@nexgile/shared/projects'

export { sanitizeForTitle }
export { setSessionPlatform, setSessionRuntimeHooks, setTurnTimeLimit } from './session-manager/runtime'
export { AGENT_FLAGS, MAX_AUTOMATION_CHAIN_DEPTH } from './session-manager/constants'
export { loadPiTurnAnchors, savePiTurnAnchor, copyPiTurnAnchorsForBranch } from './session-manager/turn-anchors'
export { isAttendedSession, hasConversationStarted, createManagedSession } from './session-manager/managed-session'
export { claimAutoRetryPending, lastUserMessageContent, buildActivationRetryMessage, labelSystemNotice, resolveMidStreamDeliveryOutcome, shouldAttemptMidStreamSteer, isInQueuedContinuation, canSteerTextPayload } from './session-manager/turn-helpers'
export type { AutoRetryPendingHost, SessionCompletionEvent, MidStreamDeliveryOutcome } from './session-manager/turn-helpers'

/** One finished turn's usage (`SessionManager.onTurnUsage`): what the agent reported, and what the session's totals grew by. */
export interface TurnUsage {
  sessionId: string
  workspaceId: string
  /** The session's model when the turn ended. */
  model?: string
  /** The agent's report: `billedTokens` sums the turn's requests; `inputTokens` is only the last request's context. */
  usage: import('@nexgile/core/types').AgentEventUsage
  /** How much the session's `tokenUsage.outputTokens` grew with this turn. */
  outputTokens: number
  /** How much the session's `tokenUsage.costUsd` grew with this turn (custom prices included). */
  costUsd: number
  /** The session's `tokenUsage` with this turn: after a crash, a saved session that has less was saved without it. */
  totals: { outputTokens: number; costUsd: number }
}

/** What it returns is called as soon as the session is saved with the turn. */
export type TurnUsageListener = (turn: TurnUsage) => void | (() => void)

/**
 * Owns every live session: creation, agents, turns, persistence, and the events sent to clients.
 *
 * The method bodies live in ./session-manager/*.ts, one module per area (persistence, send-message,
 * process-event, agent-factory, ...). Each one is a function that takes `this: SessionManager`, and
 * the class method below calls it with `.call(this, ...)`. To change a method, edit its module.
 * Members are not marked `private` because those modules read and write them; treat everything
 * that ISessionManager does not declare as internal to the sessions package.
 */
export class SessionManager implements ISessionManager {
  sessions: Map<string, ManagedSession> = new Map()
  /** Test seam for HANDOFF_SUMMARY_WAIT_MS. */
  handoffSummaryWaitMs = HANDOFF_SUMMARY_WAIT_MS
  // Delta batching for performance - reduces IPC events from 50+/sec to ~20/sec
  pendingDeltas: Map<string, PendingDelta> = new Map()
  deltaFlushTimers: Map<string, NodeJS.Timeout> = new Map()
  // Config watchers for live updates (sources, etc.) - one per workspace
  configWatchers: Map<string, ConfigWatcher> = new Map()
  // Automation systems for workspace event automations - one per workspace (includes scheduler, diffing, and handlers)
  automationSystems: Map<string, AutomationSystem> = new Map()
  /** AUT-5: what the tasks of each workspace used, by its folder. */
  taskLimitsOf: Map<string, taskLimits.WorkspaceLimits> = new Map()
  /** Ends following the organization's policy on permission levels (set by `initialize`). */
  stopWatchingPolicy?: () => void
  // File hooks (E7-3): File Create / Save / Delete hook files, per watched project root
  fileHookWatchers = new FileHookWatchers({
    startAgent: async (target, request) => {
      const { parsePromptReferences } = await import('@nexgile/shared/automations')
      return this.executePromptAutomation({
        workspaceId: target.workspaceId,
        workspaceRootPath: target.workspaceRootPath,
        prompt: request.prompt,
        mentions: parsePromptReferences(request.prompt).mentions,
        automationName: request.hook.hook.name,
        automationId: `hook:${request.hook.scope}:${request.hook.id}`,
        triggerEvent: `hook:${request.trigger}`,
        ...(target.projectRoot !== target.workspaceRootPath ? { workingDirectory: target.projectRoot } : {}),
        waitForCompletion: false,
      })
    },
    isSessionBusy: sessionId => this.sessions.get(sessionId)?.isProcessing ?? false,
    log: sessionLog,
  })
  // Pending credential request resolvers (keyed by requestId)
  pendingCredentialResolvers: Map<string, (response: import('@nexgile/shared/protocol').CredentialResponse) => void> = new Map()
  // Permission request metadata tracking (keyed by requestId)
  pendingPermissionRequests: Map<string, {
    /** Full displayed prompt, populated only once it is ready to show. */
    request?: import('@nexgile/shared/protocol').PermissionRequest
    sessionId: string
    type?: 'bash' | 'file_write' | 'mcp_mutation' | 'api_mutation' | 'admin_approval' | 'supervised_review' | 'skill_commands' | 'message_rule'
    commandHash?: string
    /** For the tool_decision telemetry event (#80) */
    toolName?: string
    /** What "Always Deny" saves (issue #13) */
    denyRule?: import('@nexgile/shared/agent/modes').PermissionRule
    /** What "Yes, and don't ask again" saves (Claude Code's permission prompt) */
    allowRule?: import('@nexgile/shared/agent/modes').PermissionRule
    /** Auto mode left this call with the person; approving it resumes a paused auto mode */
    autoModeRisk?: 'irreversible' | 'outside_workspace' | 'external' | 'unchecked'
    /** THR-22: what the prompt says, so a thread's ask can be answered from the Overview and its pane */
    command?: string
    description?: string
    arguments?: import('@nexgile/core/types').PermissionArgument[]
    change?: import('@nexgile/core/types').PermissionFileChange
    alwaysAsk?: 'deletion' | 'protected_path' | 'own_rights' | 'rules'
    at?: string
  }> = new Map()
  // Privileged approval binding + audit logger
  privilegedExecutionBroker = new PrivilegedExecutionBroker(sessionLog)
  // Session-local admin remember windows (exact command hash binding)
  adminRememberApprovals: Map<string, {
    createdAt: number
    expiresAt: number
    sourceRequestId: string
  }> = new Map()
  // Promise deduplication for lazy-loading messages (prevents race conditions)
  messageLoadingPromises: Map<string, Promise<void>> = new Map()
  /** Set once the app or workspace begins to stop: a turn that is then still under way stays marked as such. */
  quitting = false
  /**
   * The chat each window or tab shows: client id -> session id. An answer that arrives in a chat somebody looks at is
   * not marked unread. Several windows and, in a cloud workspace, several people show different chats at once.
   */
  activeViewingSession: Map<string, string> = new Map()
  /** Coordinates fast-path startup waiters (auth, config watchers). Resolves
   *  before sessions are loaded so the first window can open. */
  initGate = new InitGate()
  /** Coordinates waiters for the background session-disk load, which runs off
   *  the critical path (so cloud-evicted files can't block the first window —
   *  craft-agents#1113). List endpoints await this via waitForSessionsLoaded. */
  sessionsGate = new InitGate()
  /**
   * WS2 keep-alive flag (default ON, opt-out via `NEXGILE_KEEP_BG_AGENTS_ALIVE=0`).
   * When true, a persistent streaming query keeps the subprocess alive across
   * turns so background sub-agents survive, and orphaning is suppressed. When
   * false (kill-switch), sub-agents are bound to a single turn's subprocess and
   * die at turn end, so markOrphanedBackgroundTasks() flips still-running registry
   * entries to `orphaned` on turn completion. Resolved via the shared
   * `resolveKeepBackgroundTasksAlive` so the main process and the Claude backend
   * can never disagree about whether keep-alive is on.
   */
  readonly keepBackgroundTasksAlive: boolean = resolveKeepBackgroundTasksAlive()
  /**
   * Per-session in-flight runtime-refresh promise. Ensures `updateRuntimeConfig`
   * (or a dispose) cannot overlap with another refresh OR with a send-path
   * `getOrCreateAgent` on the same session. Without this serialization, a
   * `SAVE`-triggered refresh and a `sendMessage`-triggered refresh can both
   * see `agent.isProcessing()=false`, both fire `updateRuntimeConfig`, and the
   * subprocess can race the resulting `chat` against the still-pending update.
   */
  agentRefreshLocks: Map<string, Promise<void>> = new Map()
  /**
   * Tail of each session's admission chain: sends to one session are admitted one at a time, each
   * until it is queued, steered or has started its turn (see `sendMessage`).
   */
  admissionTails: Map<string, Promise<void>> = new Map()
  /** Monotonic clock to ensure strictly increasing message timestamps */
  lastTimestamp = 0
  browserPaneManager: IBrowserPaneManager | null = null
  /**
   * When set and it returns functions for a session, the agent's browser_tool uses them instead of
   * the browser pane manager: the desktop app routes it to the user's own Chrome (issue #75).
   * Checked on every command, so switching browsers in Settings applies to running sessions.
   */
  browserPaneFnsOverride: ((sessionId: string) => BrowserPaneFns | null) | null = null
  /** Desktop screen capture + input (Electron main only); null where computer use is unavailable. */
  computerUseHost: ComputerUseHost | null = null
  /** The phones of a cloud workspace (MCH-8), which its runner has. */
  phoneToolHost: PhoneToolHost | null = null
  devServerHost: DevServerHost | null = null
  /** Where the specs of a Cowork workspace's repositories come from (CWK-1): the cloud runner sets it. */
  coworkSpecsHost: CoworkSpecsHost | null = null
  private stopCoworkSpecs: (() => void) | null = null
  /** Whose name stands on commits and pull requests here (PRQ-6): the cloud runner sets it. */
  personGitHost: PersonGitHost | null = null
  private stopPersonGit: (() => void) | null = null
  /** Which cloud accounts of the organisation the commands are signed in to (MCH-13): the cloud runner sets it. */
  cloudSignInHost: CloudSignInHost | null = null
  ownSecretsHost: OwnSecretsHost | null = null
  /** The sources that each person signs in to with their own account (CTL-7): the cloud runner sets it. */
  ownSignInsHost: OwnSignInsHost | null = null
  private stopOwnSignIns: (() => void) | null = null
  readonly noticeTakers = new Set<ownSignIns.NoticeTaker>()
  readonly noticePlaces = new Set<ownSignIns.NoticePlaces>()
  /** Where the wikis of a Cowork workspace's repositories come from (WIS-3): the cloud runner sets it. */
  repositoryWikiHost: RepositoryWikiHost | null = null
  /** Where the databases of the organisation are asked (WIS-4): the cloud runner sets it. */
  databasesHost: DatabasesHost | null = null
  mapQuestionsHost: MapQuestionsHost | null = null
  /** Folders of people's own computers, for their own chats (CLI-7): the cloud runner sets it. */
  computersHost: ComputersHost | null = null
  /** Per-session computer use controllers (they hold the session's per-app answers). */
  computerUseControllers = new Map<string, ComputerUseController>()
  private stopRevokingComputerUseGrants: (() => void) | null = null
  /** Open computer-use prompts, keyed by permission request id. */
  /** CTL-13: the open cards of rules that ask before something goes to a model. */
  textAsks = new Map<string, { sessionId: string; close: (isYes: boolean) => void }>()
  pendingComputerUsePrompts = new Map<string, computerUse.PendingComputerUsePrompt>()
  /** The session using the computer right now (one at a time). */
  computerUseClaim: computerUse.ComputerUseClaim | null = null
  /** The windows that were open before the program was started that a session tries out, by session (MCH-7). */
  screenTries = new Map<string, ReadonlySet<string>>()
  /** MCP servers' requests for input waiting for the user (MCP-07), by request id */
  pendingMcpElicitations = new Map<string, mcpElicitation.PendingMcpElicitation>()
  /** The agent's questions to the user waiting for an answer (ask_followup_question / ask_questions), by request id */
  pendingUserQuestions = new Map<string, userQuestions.PendingUserQuestion>()
  /** Test seam: how long a question in a chat nobody watches waits (default `UNWATCHED_QUESTION_WAIT_MS`) */
  unwatchedQuestionWaitMs?: number
  enqueuePageThumbnailFn?: (req: { workspaceId: string; workspaceRootPath: string; slug: string }) => void
  rpcServer: RpcServer | null = null
  remoteBpms = new Map<string, RemoteBrowserPaneManager>()
  /** Pinned desktop client per session for `client:browser:invoke` routing. */
  browserHostByCanvas = new Map<string, string>()
  eventSink: EventSink | null = null
  /**
   * Listeners for the in-process session-completion seam (see SessionCompletionEvent).
   * Used by the Tasks Conductor; empty until something subscribes, so zero overhead otherwise.
   */
  sessionCompletionListeners = new Set<(evt: SessionCompletionEvent) => void>()
  readonly sessionActivityListeners = new Map<string, Set<(event?: SessionActivityEvent) => void>>()
  readonly turnCompleteListeners = new Set<(sessionId: string) => void>()
  readonly turnUsageListeners = new Set<TurnUsageListener>()
  /** CLI-8: something of a chat may have changed. Nobody listens where the list of all work is off. */
  readonly chatEventListeners = new Set<() => void>()

  applyAutoLabelMatches(managed: ManagedSession, matches: AutoLabelMatch[], labelTree: LabelConfig[]): void {
    return decisionLayer.applyAutoLabelMatches.call(this, managed, matches, labelTree)
  }

  applySemanticAutoLabels(managed: ManagedSession, message: string, labelTree: LabelConfig[]): Promise<void> {
    return decisionLayer.applySemanticAutoLabels.call(this, managed, message, labelTree)
  }

  applyTurnOutcome(managed: ManagedSession, finalMessageId: string): Promise<void> {
    return decisionLayer.applyTurnOutcome.call(this, managed, finalMessageId)
  }

  automationLoopGuard(pending: PendingPrompt): { run: true; depth: number } | { run: false; reason: string } {
    return automations.automationLoopGuard.call(this, pending)
  }

  shouldRunPromptAutomation(pending: PendingPrompt): Promise<{ run: boolean; reason?: string }> {
    return automations.shouldRunPromptAutomation.call(this, pending)
  }

  runReadyPrompts(workspaceId: string, workspaceRootPath: string, readyPrompts: PendingPrompt[]): Promise<void> {
    return automations.runReadyPrompts.call(this, workspaceId, workspaceRootPath, readyPrompts)
  }

  generateTitleUnlessSmallTalk(managed: ManagedSession, message: string): Promise<void> {
    return decisionLayer.generateTitleUnlessSmallTalk.call(this, managed, message)
  }

  refreshTitleIfDrifted(managed: ManagedSession): Promise<void> {
    return decisionLayer.refreshTitleIfDrifted.call(this, managed)
  }

  decideMidTurnDelivery(managed: ManagedSession, message: string, configured: 'steer' | 'queue'): Promise<'steer' | 'queue' | null> {
    return decisionLayer.decideSessionMidTurnDelivery.call(this, managed, message, configured)
  }

  markQueuedContinuation(managed: ManagedSession, payload: ManagedSession['messageQueue'][number]): Promise<void> {
    return decisionLayer.markQueuedContinuation.call(this, managed, payload)
  }

  steerQueuedIfDecided(
    managed: ManagedSession,
    payload: ManagedSession['messageQueue'][number],
    userMessage: Message,
    configured: 'steer' | 'queue',
  ): Promise<void> {
    return decisionLayer.steerQueuedIfDecided.call(this, managed, payload, userMessage, configured)
  }

  noteSuggestionUse(managed: ManagedSession, call: Parameters<typeof candidatesUsedBy>[1]): void {
    return decisionLayer.noteSuggestionUse.call(this, managed, call)
  }

  finishSuggestionTrace(managed: ManagedSession): void {
    return decisionLayer.finishSuggestionTrace.call(this, managed)
  }

  decisionFeatureActive(feature: DecisionLayerFeature): boolean {
    return decisionLayer.decisionFeatureActive.call(this, feature)
  }

  startPreTurnDecisions(
    managed: ManagedSession,
    message: string,
    options?: SendMessageOptions,
    turn: { activationResend?: boolean; authRetry?: boolean; attachments?: FileAttachment[] } = {},
  ): Promise<{ thinkingOverride: ThinkingLevel | null; suggestionHint: string | null }> | null {
    return decisionLayer.startPreTurnDecisions.call(this, managed, message, options, turn)
  }

  startAutoModelRoute(
    managed: ManagedSession,
    message: string,
    options: SendMessageOptions | undefined,
    turn: { activationResend?: boolean; authRetry?: boolean; attachments?: FileAttachment[] },
    preTurnDecisions: Promise<unknown> | null,
  ): Promise<TurnModelRoute | null> | null {
    return autoModel.startAutoModelRoute.call(this, managed, message, options, turn, preTurnDecisions)
  }

  resolveAutoModelConnection(managed: ManagedSession): LlmConnection | null {
    return autoModel.resolveAutoModelConnection.call(this, managed)
  }

    applyTurnModelRoute(managed: ManagedSession, agent: AgentInstance, userMessage: Message, route: TurnModelRoute, optimisticMessageId?: string): void {
    autoModel.applyTurnModelRoute.call(this, managed, agent, userMessage, route, optimisticMessageId)
  }

  takeTaskSessionContext(managed: ManagedSession, authRetry?: boolean): string | null {
    return tasks.takeTaskSessionContext.call(this, managed, authRetry)
  }

  taskInfoForSession(session: ManagedSession): SessionTaskInfo | undefined {
    return tasks.taskInfoForSession.call(this, session)
  }

  setProcessing(managed: ManagedSession, processing: boolean): void {
    return turnLifecycle.setProcessing.call(this, managed, processing)
  }

  /** Wait until the fast path of initialize() has completed (migrations, auth,
   *  config watchers). Sessions may still be loading from disk in the
   *  background — use waitForSessionsLoaded() when you need the session map.
   *  Resolves immediately once settled. */
  waitForInit(): Promise<void> {
    return this.initGate.wait()
  }

  /** Wait until the background disk load has populated the in-memory session
   *  map (or failed). List endpoints (getSessions, unread, badge) await this so
   *  they never return an empty list mid-startup. Resolves immediately once
   *  settled; rejects only if the fast-path init itself failed. */
  waitForSessionsLoaded(): Promise<void> {
    return this.sessionsGate.wait()
  }

  setEventSink(sink: EventSink): void {
    this.eventSink = sink
  }

  /** A project's usage and cost limit (PRJ-10): its sessions' spend plus the project's ledger. */
  async getProjectUsage(workspaceId: string, projectIdOrSlug: string): Promise<ProjectUsageSummary | null> {
    await this.waitForSessionsLoaded()
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return null
    return getProjectUsageSummary(this.sessions.values(), { id: workspace.id, rootPath: workspace.rootPath }, projectIdOrSlug)
  }

  setBrowserPaneFnsOverride(fn: ((sessionId: string) => BrowserPaneFns | null) | null): void {
    this.browserPaneFnsOverride = fn
  }

  /** Provide the workspace's phones (the cloud runner). Sessions get `phone_tool` while `setPhoneToolOffered` says so. */
  setPhoneToolHost(host: PhoneToolHost): void {
    this.phoneToolHost = host
  }

  /** Provide the desktop computer use host (Electron main). Sessions get `computer_use` while it is on in Settings. */
  setComputerUseHost(host: ComputerUseHost): void {
    this.computerUseHost = host
    setComputerUsePlace(host.place ?? 'computer')
    // A cloud workspace has its screen only when its switch is known, and the agent of a thread on a machine of its own (MCH-2) is at work by then
    for (const managed of this.sessions.values()) if (managed.agent) this.registerComputerUseFns(managed)
    // An app taken off "Always allowed" in Settings asks again in open sessions too.
    this.stopRevokingComputerUseGrants ??= onComputerUseAllowedAppsRemoved((apps) => {
      for (const controller of this.computerUseControllers.values()) controller.revokeAppGrants(apps)
    })
    // Learn early whether it can work here, so the tool is not offered where every call would fail.
    void this.getComputerUseStatus()
  }

  /**
   * Whether computer use can work on this machine (Settings > App > Computer use): `supported`
   * is false without a desktop host; `reason` names what is missing (a tool, an OS permission).
   * Only checks: it never opens an OS permission prompt.
   */
  async getComputerUseStatus(): Promise<{ supported: boolean; reason: string | null }> {
    const host = this.computerUseHost
    if (!host) return { supported: false, reason: 'Computer use needs the Nexgile Code desktop app on macOS, Windows or Linux (X11).' }
    let reason: string | null
    try {
      reason = await host.unavailableReason({ prompt: false })
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error)
    }
    setComputerUseUnavailableReason(reason)
    return { supported: true, reason }
  }

  /** Dev servers in named terminals (issue #30): the desktop app hosts the processes. */
  setDevServerHost(host: DevServerHost | null): void {
    this.devServerHost = host
  }

  /** The specs of this Cowork workspace's repositories (CWK-1): every chat's turn has them for the person it works for. */
  setCoworkSpecsHost(host: CoworkSpecsHost | null): void {
    this.coworkSpecsHost = host
    this.stopCoworkSpecs?.()
    const stopSkill = coworkSpecs.offerCoworkSpecsSkill(host)
    const stopTelling = host?.onChanged(() => this.eventSink?.(RPC_CHANNELS.coworkSpecs.CHANGED, { to: 'all' }))
    this.stopCoworkSpecs = () => {
      stopSkill()
      stopTelling?.()
    }
  }

  setPersonGitHost(host: PersonGitHost | null): void {
    this.personGitHost = host
    this.stopPersonGit?.()
    this.stopPersonGit = host?.onAsk((ask, state) => personGit.onGitAccount.call(this, ask, state)) ?? null
  }

  setCloudSignInHost(host: CloudSignInHost | null): void {
    this.cloudSignInHost = host
  }

  setOwnSecretsHost(host: OwnSecretsHost | null): void {
    this.ownSecretsHost = host
  }

  /** The one person whose own secrets a session's commands may have now, for `OwnSecretsHost`; null: nobody's. */
  ownSecretsPerson(sessionId: string): string | null {
    const managed = this.sessions.get(sessionId)
    return managed ? ownSecrets.ownSecretsPersonOf(managed) : null
  }

  /** What a session works at now, for `CloudSignInHost`; null for one that is not here. */
  signInWork(sessionId: string): { chat: string; folder: string | undefined; from: string[] } | null {
    return cloudSignIn.signInWorkOf.call(this, sessionId)
  }

  setOwnSignInsHost(host: OwnSignInsHost | null): void {
    this.stopOwnSignIns?.()
    this.ownSignInsHost = host
    setOwnSignIns(host)
    setOwnSignInAsker(host && ((sessionId, rule) => ownSignIns.askInSession.call(this, sessionId, rule)))
    const stops = host && [
      host.onThere((wait, how) => ownSignIns.onSignedIn.call(this, wait, how)),
      host.onChanged(slugs => void ownSignIns.ownSignInsChanged.call(this, slugs)),
    ]
    this.stopOwnSignIns = stops && (() => stops.forEach(stop => stop()))
  }

  /** Whoever takes up the work of a chat that waited, in place of the chat itself. */
  onNotice(taker: ownSignIns.NoticeTaker, places?: ownSignIns.NoticePlaces): () => void {
    this.noticeTakers.add(taker)
    if (places) this.noticePlaces.add(places)
    return () => {
      this.noticeTakers.delete(taker)
      if (places) this.noticePlaces.delete(places)
    }
  }

  answerSourceSignIn(sessionId: string, messageId: string, answer: 'signed_in' | 'without', by: string | undefined): Promise<SourceSignInCard> {
    return ownSignIns.answerSourceSignIn.call(this, sessionId, messageId, answer, by)
  }

  mayHaveCoworkSpecs(sessionId: string): boolean {
    const managed = this.sessions.get(sessionId)
    return !managed || coworkSpecs.mayHaveCoworkSpecs(managed)
  }

  personsOf(sessionId: string): readonly string[] {
    const managed = this.sessions.get(sessionId)
    return managed ? actsForOf(managed) : []
  }

  pullRequestName(by: OpenedFor, pull: { url: string; head: string; isBots?: boolean }): PullRequestName | undefined {
    return this.personGitHost?.openedAs(by, pull) ?? undefined
  }

  /** A turn of this session asked for a model, and a budget in money is used up (CTL-1). */
  stopTurnAtBudget(sessionId: string, end: BudgetEndNotice): Promise<void> {
    return stopTurnAtBudget.call(this, sessionId, end)
  }

  /** Goes on with the chats that waited for money; `isAll`: a budget was changed. */
  goOnAfterBudget(isAll = false): Promise<number> {
    return goOnAfterBudget.call(this, isAll)
  }

  /** Goes on with one session that waits for money. */
  goOnWith(sessionId: string, isAsked?: boolean): Promise<WentOn> {
    return goOnWith.call(this, sessionId, isAsked)
  }

  /** It does not go on by itself any more. */
  leaveBudgetWait(sessionId: string): void {
    leaveBudgetWait.call(this, sessionId)
  }

  /** When the first of the chats that wait for money goes on. */
  nextBudgetWait(): number | null {
    return nextBudgetWait(this.sessions.values())
  }

  setWork(sessionId: string, work: SessionWork): void {
    const managed = this.sessions.get(sessionId)
    if (managed) setWorksFor(managed, managed.worksFor, work)
  }

  /** What a session's work comes from now, for the sets of rules that hold for it (CTL-6); none for a session that is not here. */
  comesFrom(sessionId: string): string[] {
    const managed = this.sessions.get(sessionId)
    return managed ? comesFrom(managed) : []
  }

  /**
   * The sets of rules say something else now (CTL-6): the permission levels are held at once, the processes of the agents hear which addresses their commands reach
   * from now on, and what runs with a model that is not allowed any more stops.
   */
  async rulesChanged(): Promise<void> {
    announceManagedSettings()
    permissions.applyPermissionPolicy.call(this)
    for (const { agent } of this.sessions.values()) agent?.rulesChanged?.()
    await turnLifecycle.stopTurnsNotAllowed.call(this)
  }

  /** CTL-14: what an organisation lets this workspace use of plugins is another now, or a copy of one arrived: the lists, and the sources of the chats that run. */
  async pluginsChanged(workspaceRoots?: readonly string[]): Promise<void> {
    await configWatcher.pluginsChanged.call(this, workspaceRoots)
  }

  modelNotAllowedNow(sessionId: string): turnLifecycle.ModelNotAllowed | null {
    return turnLifecycle.modelNotAllowedNow.call(this, sessionId)
  }

  alsoFrom(sessionId: string, from: readonly string[]): void {
    const managed = this.sessions.get(sessionId)
    if (managed) alsoFrom(managed, from, this.spendingOf(sessionId).work)
  }

  /** Whose budget a session's work counts for, and as what (CTL-1). */
  spendingOf(sessionId: string): { payer: string | null; work: SessionWorkKind } {
    const managed = this.sessions.get(sessionId)
    return managed ? spendingOf(managed, id => this.sessions.get(id)) : { payer: null, work: 'chat' }
  }

  connectCoworkSpecs(managed: ManagedSession): Promise<void> {
    return coworkSpecs.connectCoworkSpecs.call(this, managed)
  }

  takeCoworkSpecsNote(managed: ManagedSession, authRetry?: boolean): Promise<string | null> {
    return coworkSpecs.takeCoworkSpecsNote(managed, authRetry)
  }

  /** The wikis of this Cowork workspace's repositories (WIS-3): every chat starts with the first page and can read the others. */
  setRepositoryWikiHost(host: RepositoryWikiHost | null): void {
    this.repositoryWikiHost = host
  }

  lookForRepositoryWiki(managed: ManagedSession): Promise<void> {
    return lookForRepositoryWiki(this.repositoryWikiHost, managed)
  }

  /** The databases that the people of this Cowork workspace may ask (WIS-4). */
  setDatabasesHost(host: DatabasesHost | null): void {
    this.databasesHost = host
  }

  /** The company map for the chats of somebody's own computer, which ask it in words (USE-2). */
  setMapQuestionsHost(host: MapQuestionsHost | null): void {
    this.mapQuestionsHost = host
  }

  lookForMapQuestions(managed: ManagedSession): Promise<void> {
    return lookForMapQuestions(this.mapQuestionsHost, managed)
  }

  /** The computers of whose folders the people of this Cowork workspace let their own chats use some (CLI-7). */
  setComputersHost(host: ComputersHost | null): void {
    this.computersHost = host
  }

  lookForComputers(managed: ManagedSession): Promise<void> {
    return lookForComputers(this.computersHost, managed, id => this.sessions.get(id))
  }

  lookForDatabases(managed: ManagedSession): Promise<void> {
    return lookForDatabases(this.databasesHost, managed)
  }

  takeRepositoryWikiNote(managed: ManagedSession, authRetry?: boolean): Promise<string | null> {
    return takeRepositoryWikiNote(this.repositoryWikiHost, managed, authRetry)
  }

  /** Binds the dev server host to a session for the `dev_server` tool. */
  registerDevServerFns(managed: ManagedSession): void {
    const host = this.devServerHost
    if (!host) return
    const fns = bindDevServerHost(host, managed.id)
    // A project session's dev servers get the project's variables and secrets (PRJ-07)
    const start = fns.start
    fns.start = request => start(managed.projectEnv && Object.keys(managed.projectEnv).length > 0
      ? { ...request, env: { ...managed.projectEnv, ...request.env } }
      : request)
    mergeSessionScopedToolCallbacks(managed.id, { devServerFns: fns })
  }

  registerComputerUseFns(managed: ManagedSession): void {
    return computerUse.registerComputerUseFns.call(this, managed)
  }

  requestComputerUsePermission(managed: ManagedSession, prompt: ComputerUsePermissionPrompt): Promise<ComputerUsePermissionAnswer> {
    return computerUse.requestComputerUsePermission.call(this, managed, prompt)
  }

  denyPendingComputerUsePrompts(sessionId: string): void {
    return computerUse.denyPendingComputerUsePrompts.call(this, sessionId)
  }

  answerMcpElicitation(managed: ManagedSession, request: import('@nexgile/shared/mcp/elicitation').ElicitationRequest, signal: AbortSignal): Promise<import('@nexgile/shared/mcp/elicitation').ElicitationAnswer> {
    return mcpElicitation.answerMcpElicitation.call(this, managed, request, signal)
  }

  askMcpElicitation(managed: ManagedSession, request: import('@nexgile/shared/mcp/elicitation').ElicitationRequest, signal: AbortSignal): Promise<import('@nexgile/shared/mcp/elicitation').ElicitationAnswer> {
    return mcpElicitation.askMcpElicitation.call(this, managed, request, signal)
  }

  respondToMcpElicitation(sessionId: string, requestId: string, answer: import('@nexgile/shared/protocol').McpElicitationAnswer): boolean {
    return mcpElicitation.respondToMcpElicitation.call(this, sessionId, requestId, answer)
  }

  cancelPendingMcpElicitations(sessionId: string): void {
    return mcpElicitation.cancelPendingMcpElicitations.call(this, sessionId)
  }

  askUserQuestion(managed: ManagedSession, question: import('@nexgile/session-tools-core').UserQuestion): Promise<import('@nexgile/session-tools-core').UserQuestionAnswer> {
    return userQuestions.askUserQuestion.call(this, managed, question)
  }

  respondToUserQuestion(sessionId: string, requestId: string, answer: import('@nexgile/shared/protocol').UserQuestionAnswer, note?: string, by?: string): boolean {
    return userQuestions.respondToUserQuestion.call(this, sessionId, requestId, answer, note, by)
  }

  cancelPendingUserQuestions(sessionId: string): void {
    return userQuestions.cancelPendingUserQuestions.call(this, sessionId)
  }

  disposeComputerUse(sessionId: string): void {
    return computerUse.disposeComputerUse.call(this, sessionId)
  }

  /** `/computer-use` / `/computer-use off`: computer use on or off for this chat only (stored on the session). */
  setComputerUseForChat(managed: ManagedSession, on: boolean): Promise<void> {
    return computerUse.setComputerUseForChat.call(this, managed, on)
  }

  /** Why `/computer-use` cannot work in this chat (this computer, or the chat's mode), or null. */
  computerUseCommandRefusal(managed: ManagedSession): Promise<computerUse.ComputerUseCommandRefusal | null> {
    return computerUse.computerUseCommandRefusal.call(this, managed)
  }

  /** `/workflow-run` chat commands go here instead of to the model (see session-manager/workflow-command). */
  workflowCommandHandler: WorkflowCommandHandler | null = null

  setWorkflowCommandHandler(handler: WorkflowCommandHandler): void {
    this.workflowCommandHandler = handler
  }

  setBrowserPaneManager(bpm: IBrowserPaneManager): void {
    this.browserPaneManager = bpm
    bpm.setSessionPathResolver((sessionId) => this.getSessionPath(sessionId))
  }

  /**
   * Inject the page thumbnail capturer (Electron main only — needs a
   * BrowserWindow). Headless/WebUI hosts never call this, so
   * {@link enqueuePageThumbnail} no-ops and tiles fall back to the placeholder.
   */
  setPageThumbnailer(fn: (req: { workspaceId: string; workspaceRootPath: string; slug: string }) => void): void {
    this.enqueuePageThumbnailFn = fn
  }

  /**
   * Request a (re)capture of a page's preview poster. Fire-and-forget: the
   * injected capturer queues it, writes thumbnail.jpg, and stamps page.json
   * (which broadcasts pages:changed). No-op when no capturer is injected.
   */
  enqueuePageThumbnail(workspaceId: string, workspaceRootPath: string, slug: string): void {
    this.enqueuePageThumbnailFn?.({ workspaceId, workspaceRootPath, slug })
  }

  /**
   * Provide the WS RPC server so remote clients can host browser tools.
   *
   * When called, the SM activates the remote-bridge code path: per-session
   * `RemoteBrowserPaneManager` instances are created lazily by
   * {@link getBrowserPaneManagerForSession}, and the browser-host client is
   * resolved via {@link getBrowserHostClient} with capability-aware fallback.
   *
   * Local Electron callers do not need to call this — they already
   * call `setBrowserPaneManager(bpm)` with the in-process BPM, which takes
   * precedence over the remote bridge in {@link getBrowserPaneManagerForSession}.
   */
  setRpcServer(server: RpcServer): void {
    this.rpcServer = server
    sessionLog.info('[browser-pane] setRpcServer called — remote browser bridge is now available')
  }

  getBrowserPaneManagerForSession(sid: string, workspaceId?: string): IBrowserPaneManager | null {
    return browserClients.getBrowserPaneManagerForSession.call(this, sid, workspaceId)
  }

  setLastMessageClientId(sid: string, callerClientId: string | undefined): void {
    return browserClients.setLastMessageClientId.call(this, sid, callerClientId)
  }

  onClientDisconnected(clientId: string): void {
    this.endActiveViewing(clientId)
    return browserClients.onClientDisconnected.call(this, clientId)
  }

  getBrowserHostClient(sid: string): string | null {
    return browserClients.getBrowserHostClient.call(this, sid)
  }

  /** Returns a strictly increasing timestamp (ms). When Date.now() collides with
   *  the previous value, increments by 1 to preserve event ordering. */
  monotonic(): number {
    const now = Date.now()
    this.lastTimestamp = now > this.lastTimestamp ? now : this.lastTimestamp + 1
    return this.lastTimestamp
  }

  getAdminRememberKey(sessionId: string, commandHash: string): string {
    return permissions.getAdminRememberKey.call(this, sessionId, commandHash)
  }

  hasActiveAdminRememberApproval(sessionId: string, commandHash: string): boolean {
    return permissions.hasActiveAdminRememberApproval.call(this, sessionId, commandHash)
  }

  storeAdminRememberApproval(sessionId: string, commandHash: string, sourceRequestId: string, rememberForMinutes: number): void {
    return permissions.storeAdminRememberApproval.call(this, sessionId, commandHash, sourceRequestId, rememberForMinutes)
  }

  clearAdminRememberApprovalsForSession(sessionId: string): void {
    return permissions.clearAdminRememberApprovalsForSession.call(this, sessionId)
  }

  clearPendingPermissionRequestsForSession(sessionId: string): void {
    return permissions.clearPendingPermissionRequestsForSession.call(this, sessionId)
  }

  applyExternalSessionMetadata(managed: ManagedSession, header: SessionHeader): boolean {
    return configWatcher.applyExternalSessionMetadata.call(this, managed, header)
  }

  setupConfigWatcher(workspaceRootPath: string, workspaceId: string): void {
    return configWatcher.setupConfigWatcher.call(this, workspaceRootPath, workspaceId)
  }

  notifyConfigFileChange(workspaceRootPath: string, relativePath: string): void {
    return configWatcher.notifyConfigFileChange.call(this, workspaceRootPath, relativePath)
  }

  reloadSourcesForWorkspace(workspaceRootPath: string): Promise<void> {
    return configWatcher.reloadSourcesForWorkspace.call(this, workspaceRootPath)
  }

  // Project MCP servers (MCP-03)
  watchProjectMcp(workspaceId: string, workspaceRootPath: string, projectRoot?: string | null): ProjectMcpState {
    return projectMcp.watchProjectMcp.call(this, workspaceId, workspaceRootPath, projectRoot)
  }

  watchSessionProjectMcp(managed: ManagedSession, options?: { enableApproved?: boolean }): void {
    return projectMcp.watchSessionProjectMcp.call(this, managed, options)
  }

  syncProjectMcp(workspaceId: string, workspaceRootPath: string, projectRoot: string): Promise<ProjectMcpState> {
    return projectMcp.syncProjectMcp.call(this, workspaceId, workspaceRootPath, projectRoot)
  }

  listProjectMcpStates(workspaceId: string, workspaceRootPath: string): ProjectMcpState[] {
    return projectMcp.listProjectMcpStates.call(this, workspaceId, workspaceRootPath)
  }

  decideProjectMcp(workspaceId: string, workspaceRootPath: string, projectRoot: string, decision: 'approve' | 'disable'): Promise<ProjectMcpState> {
    return projectMcp.decideProjectMcp.call(this, workspaceId, workspaceRootPath, projectRoot, decision)
  }

  /** The folder whose project MCP files a session uses. */
  getSessionProjectRoot(sessionId: string): string | null {
    const managed = this.sessions.get(sessionId)
    return managed ? sessionProjectRoot(managed) : null
  }

  broadcastSourcesChanged(workspaceId: string, sources: LoadedSource[]): void {
    return configWatcher.broadcastSourcesChanged.call(this, workspaceId, sources)
  }

  broadcastStatusesChanged(workspaceId: string): void {
    return configWatcher.broadcastStatusesChanged.call(this, workspaceId)
  }

  broadcastLabelsChanged(workspaceId: string): void {
    return configWatcher.broadcastLabelsChanged.call(this, workspaceId)
  }

  broadcastAutomationsChanged(workspaceId: string): void {
    return configWatcher.broadcastAutomationsChanged.call(this, workspaceId)
  }

  broadcastAppThemeChanged(theme: import('@nexgile/shared/config').ThemeOverrides | null): void {
    return configWatcher.broadcastAppThemeChanged.call(this, theme)
  }

  broadcastLlmConnectionsChanged(): void {
    return configWatcher.broadcastLlmConnectionsChanged.call(this)
  }

  broadcastSkillsChanged(workspaceId: string, skills: import('@nexgile/shared/skills').LoadedSkill[]): void {
    return configWatcher.broadcastSkillsChanged.call(this, workspaceId, skills)
  }

  broadcastPluginsChanged(workspaceId: string, plugins: import('@nexgile/shared/plugins').LoadedPlugin[]): void {
    return configWatcher.broadcastPluginsChanged.call(this, workspaceId, plugins)
  }

  /**
   * ART-08: what the server knows about a session for artifact provenance (project, thread,
   * coordinator, scheduled or automation run, the turn). Null for an unknown session.
   */
  getArtifactSessionFacts(sessionId: string): import('../artifacts/provenance').ArtifactSessionFacts | null {
    const managed = this.sessions.get(sessionId)
    return managed ? artifactSessionFacts(managed) : null
  }

  broadcastPagesChanged(workspaceId: string, pages: import('@nexgile/shared/pages').LoadedPage[]): void {
    return configWatcher.broadcastPagesChanged.call(this, workspaceId, pages)
  }

  broadcastSteeringChanged(workspaceId: string): void {
    return configWatcher.broadcastSteeringChanged.call(this, workspaceId)
  }

  broadcastWorkspacePermissionsChanged(workspaceId: string): void {
    return configWatcher.broadcastWorkspacePermissionsChanged.call(this, workspaceId)
  }

  broadcastDefaultPermissionsChanged(): void {
    return configWatcher.broadcastDefaultPermissionsChanged.call(this)
  }

  reloadSessionSources(managed: ManagedSession): Promise<void> {
    return configWatcher.reloadSessionSources.call(this, managed)
  }

  reinitializeAuth(connectionSlug?: string): Promise<void> {
    return auth.reinitializeAuth.call(this, connectionSlug)
  }

  initialize(): Promise<void> {
    return persistence.initialize.call(this)
  }

  loadSessionsFromDiskAsync(): Promise<void> {
    return persistence.loadSessionsFromDiskAsync.call(this)
  }

  ingestWorkspaceSessions(workspace: Workspace, sessionMetadata: SessionMetadata[]): number {
    return persistence.ingestWorkspaceSessions.call(this, workspace, sessionMetadata)
  }

  canonicalLabels(workspaceRootPath: string, labels: string[] | undefined, labelTree?: LabelConfig[]): string[] | undefined {
    return persistence.canonicalLabels.call(this, workspaceRootPath, labels, labelTree)
  }

  branchParent(managed: ManagedSession): BranchParent | null {
    return persistence.branchParent.call(this, managed)
  }

  setMetadataWriteGuard(managed: ManagedSession): void {
    return persistence.setMetadataWriteGuard.call(this, managed)
  }

  persistSession(managed: ManagedSession): void {
    return persistence.persistSession.call(this, managed)
  }

  hydrateMessagesForColdPersist(managed: ManagedSession): void {
    return persistence.hydrateMessagesForColdPersist.call(this, managed)
  }

  enqueuePersist(managed: ManagedSession): void {
    return persistence.enqueuePersist.call(this, managed)
  }

  flushSession(sessionId: string): Promise<void> {
    return persistence.flushSession.call(this, sessionId)
  }

  flushAllSessions(): Promise<void> {
    return persistence.flushAllSessions.call(this)
  }

  /**
   * The app is quitting: run the SessionEnd hooks of every chat with a live agent
   * (`sessionEnd.reason` `app_quit`), at most `budgetMs` in all. Call before `cleanup()`.
   */
  async endSessionsForQuit(budgetMs: number = SESSION_END_QUIT_BUDGET_MS): Promise<void> {
    this.quitting = true
    noteWaitingTurns.call(this)
    try {
      const count = await endSessionsForQuit(Array.from(this.sessions.values(), managed => managed.agent), budgetMs)
      if (count > 0) sessionLog.info(`Ran SessionEnd hooks for ${count} open chat(s) before quitting`)
    } catch (error) {
      sessionLog.error('SessionEnd hooks at quit failed:', error)
    }
  }

  getAuthRequestDescription(request: AuthRequest): string {
    return auth.getAuthRequestDescription.call(this, request)
  }

  formatAuthResultMessage(result: AuthResult): string {
    return auth.formatAuthResultMessage.call(this, result)
  }

  completeAuthRequest(sessionId: string, result: AuthResult): Promise<void> {
    return auth.completeAuthRequest.call(this, sessionId, result)
  }

  completeAuthRequestsForSource(
    workspaceId: string,
    sourceSlug: string,
    result: { email?: string; workspace?: string },
    boundRequests: Array<{ sessionId: string; authRequestId: string }> = [],
  ): string[] {
    return auth.completeAuthRequestsForSource.call(this, workspaceId, sourceSlug, result, boundRequests)
  }

  getWorkspaces(): Workspace[] {
    return queries.listWorkspaces.call(this)
  }

  getWorkspacesInfo(): WorkspaceInfo[] {
    return queries.getWorkspacesInfo.call(this)
  }

  getActiveSessionCount(workspaceId?: string): number {
    return queries.getActiveSessionCount.call(this, workspaceId)
  }

  getWorkspaceAutomationSummary(workspaceId: string): { automationCount: number; schedulerRunning: boolean } {
    return automations.getWorkspaceAutomationSummary.call(this, workspaceId)
  }

  /** Scheduled automations across all workspaces (count and next run), for the tray / menu-bar status. */
  getScheduleSummary(): ScheduleSummary {
    return automations.getScheduleSummary.call(this)
  }

  getActiveSessionsInfo(): ActiveSessionInfo[] {
    return queries.getActiveSessionsInfo.call(this)
  }

  getSessions(workspaceId?: string): Session[] {
    return queries.getSessions.call(this, workspaceId)
  }

  /** CLI-8: every chat of a workspace as the list of all work reads it. */
  chatsNow(workspaceId: string): allWork.ChatNow[] {
    return allWork.chatsNow.call(this, workspaceId)
  }

  /** SHW-4: a chat that is shared alone, and what its readers answer. */
  chatToShare(workspaceId: string, sessionId: string): ReturnType<typeof sharedChats.chatToShare> {
    return sharedChats.chatToShare.call(this, workspaceId, sessionId)
  }
  lastTurnOfReader(sessionId: string): { mayChange: boolean } | null {
    return sharedChats.lastTurnOfReader.call(this, sessionId)
  }
  answerOfReader(sessionId: string, requestId: string, answer: Parameters<typeof sharedChats.answerOfReader>[2], by: sharedChats.ChatReader): boolean {
    return sharedChats.answerOfReader.call(this, sessionId, requestId, answer, by)
  }

  onChatEvent(listener: () => void): () => void {
    this.chatEventListeners.add(listener)
    return () => this.chatEventListeners.delete(listener)
  }

  getUnreadSummary(): UnreadSummary {
    return queries.getUnreadSummary.call(this)
  }

  refreshBadge(): void {
    return queries.refreshBadge.call(this)
  }

  /** What the list of all work counts (CLI-8); null where nobody has that list. */
  waitingEverywhere: number | null = null

  countOnIcon(waiting: number | null): void {
    this.waitingEverywhere = waiting
    this.refreshBadge()
  }

  emitUnreadSummaryChanged(): void {
    return queries.emitUnreadSummaryChanged.call(this)
  }

  getSession(sessionId: string): Promise<Session | null> {
    return queries.getSession.call(this, sessionId)
  }

  ensureMessagesLoaded(managed: ManagedSession): Promise<void> {
    return persistence.ensureMessagesLoaded.call(this, managed)
  }

  loadMessagesFromDisk(managed: ManagedSession): Promise<void> {
    return persistence.loadMessagesFromDisk.call(this, managed)
  }

  getSessionPath(sessionId: string): string | null {
    return queries.getSessionPath.call(this, sessionId)
  }

  createSession(
    workspaceId: string,
    options?: import('@nexgile/shared/protocol').CreateSessionOptions,
    // Transport concern, deliberately NOT on the wire DTO: by default every created session is
    // announced to the renderer (see notifySessionCreated). Callers that announce it themselves
    // pass `{ emitCreatedEvent: false }`: the `sessions:create` RPC tells every client but the
    // caller, which adds the session from the return value. `startedBy` is the RPC caller's
    // token `sub` on a cloud runner (RUN-06), never taken from the client's options.
    internal?: { id?: string; emitCreatedEvent?: boolean; startedBy?: string; worksFor?: string; triggeredBy?: ManagedSession['triggeredBy']; permissionModeAtMost?: PermissionMode; work?: SessionWork },
  ): Promise<Session> {
    return createSessionModule.createSession.call(this, workspaceId, options, internal)
  }

  notifySessionCreated(workspaceId: string, sessionId: string, options: { exclude?: string } = {}): void {
    return createSessionModule.notifySessionCreated.call(this, workspaceId, sessionId, options)
  }

  getSessionWorkingDirectory(sessionId: string): string | undefined {
    return queries.getSessionWorkingDirectory.call(this, sessionId)
  }

  getSessionParentId(sessionId: string): string | undefined {
    return queries.getSessionParentId.call(this, sessionId)
  }

  disposeManagedAgentRuntime(managed: ManagedSession, reason: string): Promise<void> {
    return agentRuntime.disposeManagedAgentRuntime.call(this, managed, reason)
  }

  /** Ends the processes of idle chats when the runner's memory gets short (idle-agents.ts). */
  releaseIdleAgents(options: idleAgents.ReleaseIdleAgentsOptions): Promise<string[]> {
    return idleAgents.releaseIdleAgents.call(this, options)
  }

  /** Ends what runs for chats that nobody came back to, on a person's computer (idle-agents.ts). */
  restIdleAgents(options?: Parameters<typeof idleAgents.restIdleAgents>[0]): Promise<string[]> {
    return idleAgents.restIdleAgents.call(this, options)
  }

  /** What `releaseIdleAgents` could give back now, in MB. */
  idleAgentsMb(): number {
    return idleAgents.idleAgentsMb.call(this)
  }

  /** Whether the runner has the memory for one more turn, which then counts as begun (idle-agents.ts). */
  bookTurn(options?: idleAgents.BookTurnOptions): boolean {
    return idleAgents.bookTurn.call(this, options)
  }

  tryRefreshAgentRuntime(managed: ManagedSession, reason: string): Promise<void> {
    return agentRuntime.tryRefreshAgentRuntime.call(this, managed, reason)
  }

  runAgentRuntimeRefresh(
    managed: ManagedSession,
    backendContext: ReturnType<typeof resolveBackendContext>,
    runtimeSignature: string,
    restartSignature: string,
    restartRequired: boolean,
    reason: string,
  ): Promise<void> {
    return agentRuntime.runAgentRuntimeRefresh.call(this, managed, backendContext, runtimeSignature, restartSignature, restartRequired, reason)
  }

  refreshConnectionRuntime(connectionSlug: string): Promise<void> {
    return agentRuntime.refreshConnectionRuntime.call(this, connectionSlug)
  }

  recoverRemovedConnection(slug: string): Promise<void> {
    return connectionRecovery.recoverRemovedConnection.call(this, slug)
  }

  refreshDefaultSessionModels(sessionId?: string, workspaceId?: string): Promise<void> {
    return defaultModel.refreshDefaultSessionModels.call(this, sessionId, workspaceId)
  }

  recoverMissingSessionConnection(sessionId: string): Promise<void> {
    return connectionRecovery.recoverMissingSessionConnection.call(this, sessionId)
  }

  async getOrCreateAgent(managed: ManagedSession): Promise<AgentInstance> {
    // One after the other: a second call while the agent is made (`warmAgent`) would make a second one
    while (managed.agentInMaking) await managed.agentInMaking.catch(() => undefined)
    const making = agentFactory.getOrCreateAgent.call(this, managed)
    managed.agentInMaking = making
    try {
      return await making
    } finally {
      managed.agentInMaking = undefined
    }
  }

  warmAgent(sessionId: string): Promise<void> {
    return sendMessageModule.warmAgent.call(this, sessionId)
  }

  flagSession(sessionId: string): Promise<void> {
    return sessionState.flagSession.call(this, sessionId)
  }

  unflagSession(sessionId: string): Promise<void> {
    return sessionState.unflagSession.call(this, sessionId)
  }

  archiveSession(sessionId: string): Promise<void> {
    return sessionState.archiveSession.call(this, sessionId)
  }

  unarchiveSession(sessionId: string): Promise<void> {
    return sessionState.unarchiveSession.call(this, sessionId)
  }

  setSessionStatus(sessionId: string, sessionStatus: SessionStatus): Promise<void> {
    return sessionState.setSessionStatus.call(this, sessionId, sessionStatus)
  }

  setSessionConnection(sessionId: string, connectionSlug: string, switchAccount = false): Promise<void> {
    return sessionState.setSessionConnection.call(this, sessionId, connectionSlug, switchAccount)
  }

  /** A Claude connection's access token, refreshed if due (a seam the tests replace). */
  getClaudeAccountToken(connectionSlug: string): Promise<{ accessToken: string | null; transientRefreshError?: string }> {
    return sessionState.getClaudeAccountToken(connectionSlug)
  }

  setPendingPlanExecution(sessionId: string, planPath: string, draftInputSnapshot?: string): Promise<void> {
    return planExecution.setPendingPlanExecution.call(this, sessionId, planPath, draftInputSnapshot)
  }

  markCompactionComplete(sessionId: string): Promise<void> {
    return planExecution.markCompactionComplete.call(this, sessionId)
  }

  markPendingPlanExecutionDispatched(sessionId: string): Promise<boolean> {
    return planExecution.markPendingPlanExecutionDispatched.call(this, sessionId)
  }

  clearPendingPlanExecution(sessionId: string): Promise<void> {
    return planExecution.clearPendingPlanExecution.call(this, sessionId)
  }

  getPendingPlanExecution(sessionId: string): { planPath: string; draftInputSnapshot?: string; awaitingCompaction: boolean; executionDispatched: boolean } | null {
    return planExecution.getPendingPlanExecution.call(this, sessionId)
  }

  choosePlanExit(sessionId: string, messageId: string, choice: planExecution.PlanExitChoice, review?: unknown): void {
    return planExecution.choosePlanExit.call(this, sessionId, messageId, choice, review)
  }

  editPlanPreview(sessionId: string, request: Extract<import('@nexgile/shared/protocol').SessionCommand, { type: 'planPreviewEdit' }>): Promise<import('@nexgile/shared/protocol').PlanPreviewEditResult> {
    return planExecution.editPlanPreview.call(this, sessionId, request)
  }

  acceptPlan(sessionId: string, _planPath?: string): Promise<void> {
    return planExecution.acceptPlan.call(this, sessionId, _planPath)
  }

  setSessionSources(sessionId: string, sourceSlugs: string[]): Promise<void> {
    return sessionState.setSessionSources.call(this, sessionId, sourceSlugs)
  }

  getSessionSources(sessionId: string): string[] {
    return sessionState.getSessionSources.call(this, sessionId)
  }

  getLastFinalAssistantMessageId(messages: Message[]): string | undefined {
    return readState.getLastFinalAssistantMessageId.call(this, messages)
  }

  setActiveViewingSession(sessionId: string, clientId: string): void {
    return readState.setActiveViewingSession.call(this, sessionId, clientId)
  }

  endActiveViewing(clientId: string, sessionId?: string): void {
    return readState.endActiveViewing.call(this, clientId, sessionId)
  }

  isSessionBeingViewed(sessionId: string): boolean {
    return readState.isSessionBeingViewed.call(this, sessionId)
  }

  markSessionRead(sessionId: string): Promise<void> {
    return readState.markSessionRead.call(this, sessionId)
  }

  markSessionUnread(sessionId: string): Promise<void> {
    return readState.markSessionUnread.call(this, sessionId)
  }

  markAllSessionsRead(workspaceId: string): Promise<void> {
    return readState.markAllSessionsRead.call(this, workspaceId)
  }

  renameSession(sessionId: string, name: string): Promise<void> {
    return titles.renameSession.call(this, sessionId, name)
  }

  refreshTitle(sessionId: string, options?: { onlyIfName?: string }): Promise<{ success: boolean; title?: string; error?: string }> {
    return titles.refreshTitle.call(this, sessionId, options)
  }

  updateWorkingDirectory(sessionId: string, path: string): void {
    return sessionState.updateWorkingDirectory.call(this, sessionId, path)
  }

  setSessionAdditionalDirectories(sessionId: string, dirs: string[]): string[] {
    return sessionState.setSessionAdditionalDirectories.call(this, sessionId, dirs)
  }

  updateSessionModel(sessionId: string, workspaceId: string, model: string | null, connection?: string, options?: { remember?: boolean }): Promise<void> {
    return sessionState.updateSessionModel.call(this, sessionId, workspaceId, model, connection, options)
  }

  updateMessageContent(sessionId: string, messageId: string, content: string): void {
    return messageEdits.updateMessageContent.call(this, sessionId, messageId, content)
  }

  beginTurnCheckpoint(managed: ManagedSession, userMessage: Message, hidden: boolean): Promise<void> {
    return checkpoints.beginTurnCheckpoint.call(this, managed, userMessage, hidden)
  }

  listSessionCheckpoints(sessionId: string): Promise<SessionCheckpoint[]> {
    return checkpoints.listSessionCheckpoints.call(this, sessionId)
  }

  lastPromptId(sessionId: string): Promise<string | undefined> {
    return checkpoints.lastPromptId.call(this, sessionId)
  }

  previewCheckpointRestore(sessionId: string, messageId: string): Promise<CheckpointRestorePreview> {
    return checkpoints.previewCheckpointRestore.call(this, sessionId, messageId)
  }

  restoreCheckpoint(sessionId: string, messageId: string, options?: { files?: boolean; keepUndo?: boolean; prompt?: false; stopReply?: true; by?: string }): Promise<CheckpointRestoreOutcome> {
    return checkpoints.restoreCheckpoint.call(this, sessionId, messageId, options)
  }

  editCheckpointMessage(sessionId: string, messageId: string, text: string, author?: MessageAuthor): Promise<CheckpointRestoreOutcome> {
    return checkpoints.editCheckpointMessage.call(this, sessionId, messageId, text, author)
  }

  canUndoCheckpointRestore(sessionId: string): Promise<boolean> {
    return checkpoints.canUndoCheckpointRestore.call(this, sessionId)
  }

  undoCheckpointRestore(sessionId: string): Promise<{ restoredMessageCount: number }> {
    return checkpoints.undoCheckpointRestore.call(this, sessionId)
  }

  dropCheckpointRestoreUndo(sessionId: string): Promise<void> {
    return checkpoints.dropCheckpointRestoreUndo.call(this, sessionId)
  }

  revertLatestTurn(sessionId: string, options?: { includeLater?: boolean; messageId?: string }): Promise<CheckpointRestoreOutcome> {
    return checkpoints.revertLatestTurn.call(this, sessionId, options)
  }

  getCheckpointTurnBaseline(sessionId: string, turnId: string, path: string): Promise<TurnBaseline | null> {
    return checkpoints.getCheckpointTurnBaseline.call(this, sessionId, turnId, path)
  }

  listCheckpointTurnFiles(sessionId: string, turnId: string): Promise<CheckpointFileEntry[]> {
    return checkpoints.listCheckpointTurnFiles.call(this, sessionId, turnId)
  }

  /** The person adds an emoji reaction to a message, or takes back one they gave */
  toggleMessageReaction(sessionId: string, messageId: string, emoji: string, person?: MessageAuthor): Promise<void> {
    return reactions.toggleMessageReaction.call(this, sessionId, messageId, emoji, person)
  }

  /** The agent's emoji reaction to the person's message, picked by the utility model (never awaited by the turn) */
  reactToPersonMessage(managed: ManagedSession, message: Message, optimisticMessageId?: string): Promise<void> {
    return reactions.reactToPersonMessage.call(this, managed, message, optimisticMessageId)
  }

  addMessageAnnotation(sessionId: string, messageId: string, annotation: NonNullable<Message['annotations']>[number]): void {
    return messageEdits.addMessageAnnotation.call(this, sessionId, messageId, annotation)
  }

  updateMessageAnnotation(
    sessionId: string,
    messageId: string,
    annotationId: string,
    patch: Partial<NonNullable<Message['annotations']>[number]>
  ): void {
    return messageEdits.updateMessageAnnotation.call(this, sessionId, messageId, annotationId, patch)
  }

  removeMessageAnnotation(sessionId: string, messageId: string, annotationId: string): void {
    return messageEdits.removeMessageAnnotation.call(this, sessionId, messageId, annotationId)
  }

  deleteSession(sessionId: string): Promise<void> {
    return sessionState.deleteSession.call(this, sessionId)
  }

  sendMessage(
    sessionId: string,
    message: string,
    attachments?: FileAttachment[],
    storedAttachments?: StoredAttachment[],
    options?: SendMessageOptions,
    existingMessageId?: string,
    _isAuthRetry?: boolean,
    /**
     * Internal hook fired once the user message is persisted to disk and admitted: queued or
     * steered into the running turn, or, for an idle session, after its turn has claimed the
     * session and before agent setup and model streaming. The RPC handler uses this to send a
     * synchronous "accepted" ack to the client so a crash mid-stream doesn't lose the user
     * message (#616). Errors before the ack still reject the outer promise as before.
     */
    onAck?: (messageId: string, outcome: MessageAdmission) => void,
    /**
     * Optional transport context. The `sessions.sendMessage` RPC handler passes
     * `{ callerClientId: ctx.clientId }` so the SM can pin the desktop client
     * that should host this session's browser tools. Pass undefined when calling
     * directly (tests, intra-server flows) to leave the existing pin in place.
     */
    rpcContext?: { callerClientId?: string },
  ): Promise<void> {
    return sendMessageModule.sendMessage.call(this, sessionId, message, attachments, storedAttachments, options, existingMessageId, _isAuthRetry, onAck, rpcContext)
  }

  /** Hand a message to a session without waiting for its turn (see ISessionManager.admitMessage). */
  admitMessage(
    sessionId: string,
    message: string,
    attachments?: FileAttachment[],
    storedAttachments?: StoredAttachment[],
    options?: SendMessageOptions,
  ): Promise<AdmittedMessage> {
    return sendMessageModule.admitMessage.call(this, sessionId, message, attachments, storedAttachments, options)
  }

  /** Takes the session's next admission slot now, synchronously: a send reserved later waits for it. */
  reserveAdmission(sessionId: string): AdmissionSlot {
    return sendMessageModule.reserveAdmission.call(this, sessionId)
  }

  /** Marks a replay of the queue as due (see send-message.ts); returns its idempotent release. */
  reserveQueueReplay(managed: ManagedSession): () => void {
    return sendMessageModule.reserveQueueReplay(managed)
  }

  /** Runs a send in its slot once the slot is ready; the slot is released when the send ends, if not before. */
  sendInSlot(slot: AdmissionSlot, send: (endAdmission: () => void) => Promise<void>): Promise<void> {
    return sendMessageModule.sendInSlot(slot, send)
  }

  /** `sendMessage` once admitted; calls `endAdmission` as soon as the message is admitted. */
  sendAdmittedMessage(
    endAdmission: () => void,
    sessionId: string,
    message: string,
    attachments?: FileAttachment[],
    storedAttachments?: StoredAttachment[],
    options?: SendMessageOptions,
    existingMessageId?: string,
    _isAuthRetry?: boolean,
    onAck?: (messageId: string, outcome: MessageAdmission) => void,
    rpcContext?: { callerClientId?: string },
  ): Promise<void> {
    return sendMessageModule.sendAdmittedMessage.call(this, endAdmission, sessionId, message, attachments, storedAttachments, options, existingMessageId, _isAuthRetry, onAck, rpcContext)
  }

  /** The agent a claimed turn runs on: sources, servers and credentials ready (a seam the tests replace). */
  setUpTurnAgent(managed: ManagedSession, sendSpan: Parameters<typeof sendMessageModule.setUpTurnAgent>[1]): Promise<AgentInstance> {
    return sendMessageModule.setUpTurnAgent.call(this, managed, sendSpan)
  }

  /** `send_agent_message` from the `sender` session; resolves once the target admitted it. */
  deliverAgentMessage(
    sender: ManagedSession,
    sessionId: string,
    message: string,
    attachments?: Array<{ path: string; name?: string }>,
  ): Promise<{ delivery: MessageAdmission }> {
    return sendMessageModule.deliverAgentMessage.call(this, sender, sessionId, message, attachments)
  }

  cancelProcessing(sessionId: string, silent = false, options?: { ownEnd?: boolean }): Promise<void> {
    return turnLifecycle.cancelProcessing.call(this, sessionId, silent, options)
  }

  async releaseSessionAgent(sessionId: string, reason: string): Promise<boolean> {
    const managed = this.sessions.get(sessionId)
    if (!managed?.agent || managed.isProcessing) return false
    await this.disposeManagedAgentRuntime(managed, reason)
    return true
  }

  attemptAuthRetry(
    sessionId: string,
    managed: ManagedSession,
    workspaceId: string,
    failureErrorCode?: string,
  ): boolean {
    return auth.attemptAuthRetry.call(this, sessionId, managed, workspaceId, failureErrorCode)
  }

  onSessionComplete(listener: (evt: SessionCompletionEvent) => void): () => void {
    return turnLifecycle.onSessionComplete.call(this, listener)
  }

  /** Whether the session waits for someone to answer a permission prompt (task step failure reasons). */
  isWaitingForPerson(sessionId: string): boolean {
    for (const request of this.pendingPermissionRequests.values()) {
      if (request.sessionId === sessionId) return true
    }
    // Computer use asks from the session layer (its own prompts).
    for (const prompt of this.pendingComputerUsePrompts.values()) {
      if (prompt.sessionId === sessionId) return true
    }
    return false
  }

  /**
   * THR-22: the session's unanswered permission prompts, oldest first (a thread's asks). With
   * `subtasks`, also those of the sub-tasks it waits for (new_task, new_parallel_tasks, message_task,
   * and theirs in turn), each with the sub-task's `sessionId` and mode: their prompts hold up its
   * turn just as its own do, and only the sub-task's session can take the answer.
   */
  pendingPermissionAsks(sessionId: string, options?: { subtasks?: boolean }): PendingPermissionAsk[] {
    const asks: PendingPermissionAsk[] = this.ownPermissionAsks(sessionId)
    if (options?.subtasks) {
      for (const subtask of waitedSubtasksOf(sessionId)) {
        const mode = subtask.modeName ?? subtask.modeSlug
        for (const ask of this.ownPermissionAsks(subtask.sessionId)) asks.push({ ...ask, sessionId: subtask.sessionId, subtask: mode })
      }
    }
    return asks.sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
  }

  private ownPermissionAsks(sessionId: string): PendingPermissionAsk[] {
    const asks: PendingPermissionAsk[] = []
    for (const [requestId, request] of this.pendingPermissionRequests) {
      if (request.sessionId !== sessionId) continue
      asks.push({ requestId, type: request.type, toolName: request.toolName, command: request.command, description: request.description, arguments: request.arguments, change: request.change, alwaysAsk: request.alwaysAsk, at: request.at })
    }
    asks.push(...computerUse.pendingComputerUseAsks.call(this, sessionId))
    return asks
  }

  askAboutText(sessionId: string, ask: import('@nexgile/shared/message-rules').AskAboutText, signal?: AbortSignal): Promise<boolean> {
    return messageRules.askAboutText.call(this, sessionId, ask, signal)
  }

  onSessionActivity(sessionId: string, listener: (event?: SessionActivityEvent) => void): () => void {
    return turnLifecycle.onSessionActivity.call(this, sessionId, listener)
  }

  subtasksOf(sessionId: string): SessionSubtask[] {
    return subtasksOf.call(this, sessionId)
  }

  tryOutInChild(parentId: string, input: TryOutChildInput): Promise<TryOutChildResult> {
    return tryOutInChild.call(this, parentId, input)
  }

  tryOutScreen(): TryOutScreen | undefined {
    return computerUse.tryOutScreen.call(this)
  }

  costWithSubtasks(sessionId: string): number | undefined {
    return costWithSubtasks.call(this, sessionId)
  }

  chatToLookAt(sessionId: string): Promise<ChatToLookAt | null> {
    return chatToLookAt.call(this, sessionId)
  }

  chatsOfWorkspace(workspaceId: string): ChatInWorkspace[] {
    return chatsOfWorkspace.call(this, workspaceId)
  }

  modelsUsedBy(sessionId: string): SessionModelUsed[] {
    return modelsUsedBy.call(this, sessionId)
  }

  notifySessionActivity(sessionId: string, event?: SessionActivityEvent): void {
    return turnLifecycle.notifySessionActivity.call(this, sessionId, event)
  }

  emitSessionComplete(evt: SessionCompletionEvent): void {
    return turnLifecycle.emitSessionComplete.call(this, evt)
  }

  recoverUndeliveredSteer(managed: ManagedSession, steer: { message: string; messageId?: string }): void {
    return turnLifecycle.recoverUndeliveredSteer.call(this, managed, steer)
  }

  recoverPendingSteers(managed: ManagedSession): void {
    return turnLifecycle.recoverPendingSteers.call(this, managed)
  }

  onProcessingStopped(
    sessionId: string,
    reason: 'complete' | 'interrupted' | 'error' | 'timeout'
  ): Promise<void> {
    return turnLifecycle.onProcessingStopped.call(this, sessionId, reason)
  }

  processNextQueuedMessage(sessionId: string, reservedReplay?: () => void): void {
    return turnLifecycle.processNextQueuedMessage.call(this, sessionId, reservedReplay)
  }

  takeQueuedTurn(managed: ManagedSession): ManagedSession['messageQueue'][number] {
    return turnLifecycle.takeQueuedTurn.call(this, managed)
  }

  stopBackgroundTask(sessionId: string, taskId: string): Promise<StopBackgroundTaskResult> {
    return backgroundTasks.stopBackgroundTask.call(this, sessionId, taskId)
  }

  getBackgroundTaskOutput(sessionId: string, taskId: string, kind?: 'agent' | 'shell' | 'workflow'): Promise<BackgroundTaskOutput | null> {
    return backgroundTasks.getBackgroundTaskOutput.call(this, sessionId, taskId, kind)
  }

  backgroundTaskOutputFile(managed: ManagedSession, taskId: string): string | undefined {
    return backgroundTasks.backgroundTaskOutputFile.call(this, managed, taskId)
  }

  evictStaleBackgroundTasks(managed: ManagedSession): void {
    return backgroundTasks.evictStaleBackgroundTasks.call(this, managed)
  }

  markOrphanedBackgroundTasks(sessionId: string): void {
    return backgroundTasks.markOrphanedBackgroundTasks.call(this, sessionId)
  }

  countRunningBackgroundWork(managed: ManagedSession): number {
    return backgroundTasks.countRunningBackgroundWork.call(this, managed)
  }

  workNow(): WorkNow {
    return workNow.call(this)
  }

  listBackgroundTasks(sessionId: string): RunningBackgroundTask[] {
    return backgroundTasks.listBackgroundTasks.call(this, sessionId)
  }

  respondToPermission(
    sessionId: string,
    requestId: string,
    allowed: boolean,
    alwaysAllow: boolean,
    options?: import('@nexgile/shared/protocol').PermissionResponseOptions,
  ): boolean {
    // Computer use asks per app from the session layer, not the agent: its answers end here.
    if (computerUse.resolveComputerUsePermission.call(this, requestId, allowed, alwaysAllow)) return true
    if (messageRules.answerTextAsk.call(this, requestId, allowed)) return true
    return permissions.respondToPermission.call(this, sessionId, requestId, allowed, alwaysAllow, options)
  }

  forgetAllowedCalls(workspaceId: string): void {
    return permissions.forgetAllowedCalls.call(this, workspaceId)
  }

  respondToCredential(sessionId: string, requestId: string, response: import('@nexgile/shared/protocol').CredentialResponse): Promise<boolean> {
    return auth.respondToCredential.call(this, sessionId, requestId, response)
  }

  setSessionPermissionMode(sessionId: string, mode: PermissionMode): void {
    return permissions.setSessionPermissionMode.call(this, sessionId, mode)
  }

  getSessionPermissionModeState(sessionId: string): {
    permissionMode: PermissionMode
    previousPermissionMode?: PermissionMode
    transitionDisplay?: string
    modeVersion: number
    changedAt: string
    changedBy: 'user' | 'system' | 'restore' | 'automation' | 'unknown'
  } | null {
    return permissions.getSessionPermissionModeState.call(this, sessionId)
  }

  setSessionLabels(sessionId: string, labels: string[]): Promise<void> {
    return sessionState.setSessionLabels.call(this, sessionId, labels)
  }

  applyTaskLabel(
    sessionId: string,
    opts?: { parentSessionId?: string },
  ): Promise<{ labelId: string } | undefined> {
    return tasks.applyTaskLabel.call(this, sessionId, opts)
  }

  setSessionProjectId(sessionId: string, projectId: string | null, additionalSessionIds: readonly string[] = []): Promise<ProjectMoveResult> {
    return tasks.setSessionProjectId.call(this, sessionId, projectId, additionalSessionIds)
  }

  restoreSessionProjects(sessionId: string, states: readonly SessionProjectState[]): Promise<ProjectMoveResult> {
    return tasks.restoreSessionProjects.call(this, sessionId, states)
  }

  setKanbanColumn(sessionId: string, column: string | null): Promise<void> {
    return tasks.setKanbanColumn.call(this, sessionId, column)
  }

  setTaskNodeCount(sessionId: string, count: number): Promise<void> {
    return tasks.setTaskNodeCount.call(this, sessionId, count)
  }

  adoptGeneratedTaskOrchestrator(
    sessionId: string,
    taskSlug: string,
    reconcile?: { name?: string; projectId?: string; workingDirectory?: string; model?: string; llmConnection?: string; permissionMode?: PermissionMode },
  ): Promise<boolean> {
    return tasks.adoptGeneratedTaskOrchestrator.call(this, sessionId, taskSlug, reconcile)
  }

  bindExistingSessionToTask(
    sessionId: string,
    taskSlug: string,
    reconcile?: { name?: string; projectId?: string; workingDirectory?: string; model?: string; llmConnection?: string; permissionMode?: PermissionMode },
  ): Promise<boolean> {
    return tasks.bindExistingSessionToTask.call(this, sessionId, taskSlug, reconcile)
  }

  setSessionThinkingLevel(sessionId: string, level: ThinkingLevel): void {
    return sessionState.setSessionThinkingLevel.call(this, sessionId, level)
  }

  setSessionCodingMode(sessionId: string, enabled: boolean): void {
    return sessionState.setSessionCodingMode.call(this, sessionId, enabled)
  }

  setSessionSupervised(sessionId: string, enabled: boolean): void {
    return sessionState.setSessionSupervised.call(this, sessionId, enabled)
  }

  setSessionCostLimit(sessionId: string, usd: number | null): void {
    return sessionState.setSessionCostLimit.call(this, sessionId, usd)
  }

  setSessionShellEnv(sessionId: string, env: Readonly<Record<string, string>>): boolean {
    return shellEnv.setSessionShellEnv.call(this, sessionId, env)
  }

  setSessionEditor(sessionId: string, given: editor.ChatEditor): boolean {
    return editor.setSessionEditor.call(this, sessionId, given)
  }

  takeSessionEditor(sessionId: string, given: editor.ChatEditor): void {
    editor.takeSessionEditor.call(this, sessionId, given)
  }

  setStepLimit(sessionId: string, steps: number | null): boolean {
    return chatCostLimit.setStepLimit.call(this, sessionId, steps)
  }

  setAnswerReader(sessionId: string, reader: printedAnswer.AnswerReader | null): void {
    printedAnswer.setAnswerReader.call(this, sessionId, reader)
  }

  isAboveTaskLimit(sessionId: string, usd: number | null): boolean {
    return taskLimits.isAboveTaskLimit.call(this, sessionId, usd)
  }

  setSessionMemoryEnabled(sessionId: string, enabled: boolean): void {
    return sessionState.setSessionMemoryEnabled.call(this, sessionId, enabled)
  }
  setSessionMode(sessionId: string, modeSlug: string, options?: { allowHidden?: boolean; allowLocked?: boolean }): Promise<ModeProfileOutcome | undefined> {
    return sessionState.setSessionMode.call(this, sessionId, modeSlug, options)
  }

  /** Keep a project's thread (or coordinator) in the mode its project chose, from now on. */
  lockSessionMode(sessionId: string): void {
    sessionState.lockSessionMode.call(this, sessionId)
  }

  switchSessionModeFromAgent(sessionId: string, modeSlug: string): ReturnType<typeof sessionState.switchSessionModeFromAgent> {
    return sessionState.switchSessionModeFromAgent.call(this, sessionId, modeSlug)
  }

  setSessionAgent(sessionId: string, agentId: string | null): void {
    return sessionState.setSessionAgent.call(this, sessionId, agentId)
  }

  prepareSpecRequest(managed: ManagedSession, message: string, options: SendMessageOptions | undefined): string | null {
    return specRequest.prepareSpecRequest.call(this, managed, message, options)
  }

  continueSessionInNewSession(sessionId: string, codingMode: boolean): Promise<{ sessionId: string }> {
    return handoff.continueSessionInNewSession.call(this, sessionId, codingMode)
  }

  waitForHandoffSummary(managed: ManagedSession): Promise<void> {
    return handoff.waitForHandoffSummary.call(this, managed)
  }

  attachHandoffSummary(source: ManagedSession, target: ManagedSession): Promise<void> {
    return handoff.attachHandoffSummary.call(this, source, target)
  }

  getSessionBoundPrs(sessionId: string): BoundPr[] {
    return pullRequests.getSessionBoundPrs.call(this, sessionId)
  }

  bindPrToSession(sessionId: string, pr: BoundPr): BoundPr[] {
    return pullRequests.bindPrToSession.call(this, sessionId, pr)
  }

  unbindPrFromSession(sessionId: string, pr: { host: string; owner: string; repo: string; number: number }): BoundPr[] {
    return pullRequests.unbindPrFromSession.call(this, sessionId, pr)
  }

  renameBoundPrs(renamed: RenamedRepository): void {
    return pullRequests.renameBoundPrs.call(this, renamed)
  }

  getSessionPrMonitors(sessionId: string): Record<string, PrMonitorState> {
    return pullRequests.getSessionPrMonitors.call(this, sessionId)
  }

  setSessionPrAutoFix(sessionId: string, prId: string, enabled: boolean): Record<string, PrMonitorState> {
    return pullRequests.setSessionPrAutoFix.call(this, sessionId, prId, enabled)
  }

  recordPrAutoFixRun(sessionId: string, prId: string, signature: string[], at: number): void {
    return pullRequests.recordPrAutoFixRun.call(this, sessionId, prId, signature, at)
  }

  getSessionSnapshot(sessionId: string): Session | null {
    return queries.getSessionSnapshot.call(this, sessionId)
  }

  messagesInMemory(sessionId: string): readonly Message[] {
    return this.sessions.get(sessionId)?.messages ?? []
  }

  wakeIdleSessionWithNotice(sessionId: string, text: string): boolean {
    return sendMessageModule.wakeIdleSessionWithNotice.call(this, sessionId, text)
  }

  /** Answer an Agent Stop hook's confirm card (E7-5): an option's value, or null to skip. */
  respondHookConfirm(sessionId: string, messageId: string, value: string | null): Promise<HookConfirmState | null> {
    return hookConfirm.respondHookConfirm.call(this, sessionId, messageId, value)
  }

  /** A hook with `newChat`: a chat of its own, one for each file it runs for. */
  startHookChat(managed: ManagedSession, request: hookChats.HookChatRequest): Promise<{ sessionId: string }> {
    return hookChats.startHookChat.call(this, managed, request)
  }

  /** Suggest skills from my work (SKL-08): judge a completed turn, adding a card when there is a suggestion. */
  proposeSkillAfterTurn(managed: ManagedSession): Promise<SkillProposalCard | undefined> {
    return skillProposals.proposeSkillAfterTurn.call(this, managed)
  }

  /** Suggest next message: send a guess to the message box while the chat still waits on the reply `messageId`. */
  offerPromptSuggestion(managed: ManagedSession, suggestion: string, messageId: string): void {
    return promptSuggestions.offerPromptSuggestion.call(this, managed, suggestion, messageId)
  }

  /** Suggest next message: after a completed reply, ask the utility model (engines that do not guess themselves). */
  suggestNextPromptAfterTurn(managed: ManagedSession, finalMessageId: string): Promise<void> {
    return promptSuggestions.suggestNextPromptAfterTurn.call(this, managed, finalMessageId)
  }

  /** A skill suggestion card's button (SKL-08). */
  respondSkillProposal(sessionId: string, messageId: string, action: SkillProposalAction, scope?: SkillProposalScope): Promise<SkillProposalCard | SkillProposalReview> {
    return skillProposals.respondSkillProposal.call(this, sessionId, messageId, action, scope)
  }

  generateTitle(managed: ManagedSession, userMessage: string): Promise<void> {
    return titles.generateTitle.call(this, managed, userMessage)
  }

  /** Editor commands (MSH-09): `/btw`, `/context`, `/goal`, `/batch`, `/import`, `/migrate-to-skills` */
  runEditorCommand<K extends import('@nexgile/shared/protocol').EditorCommandRequest['kind']>(
    sessionId: string,
    request: Extract<import('@nexgile/shared/protocol').EditorCommandRequest, { kind: K }>,
    by?: string,
  ): Promise<import('@nexgile/shared/protocol').EditorCommandResultMap[K]> {
    return editorCommands.runEditorCommand.call(this, sessionId, request, by) as Promise<import('@nexgile/shared/protocol').EditorCommandResultMap[K]>
  }

  /** `/goal` set from outside the chat (a goal thread, or /goal typed in a thread's pane) */
  setSessionGoal(sessionId: string, condition: string): void {
    editorCommands.setSessionGoalFromOutside.call(this, sessionId, condition)
  }

  runSessionMiniCompletion(sessionId: string, prompt: string, purpose: string): Promise<string | null> {
    return miniCompletion.runSessionMiniCompletion.call(this, sessionId, prompt, purpose)
  }

  /**
   * Whether a hook may refuse a prompt in this session (#561): the project chat's reaction to the
   * person's message, which the coordinator's prompt carries, is skipped then. Undefined while the
   * session's agent is not running (its hooks are not read yet); true when the agent cannot tell.
   */
  sessionHasPromptHooks(sessionId: string): boolean | undefined {
    const agent = this.sessions.get(sessionId)?.agent
    if (!agent) return undefined
    return agent.hasPromptHooks?.() ?? true
  }

  /** THR-06: one plain request on the session's connection (the prompt-hook model), for a check of its work. */
  askSessionModel(sessionId: string, request: miniCompletion.SessionModelRequest): Promise<string> {
    return miniCompletion.askSessionModel.call(this, sessionId, request)
  }

  /** ART-76: an artifact page's `ai.complete`, on the person's model connection; null with none set up. */
  askArtifactModel(request: { workspaceRootPath: string; sessionId?: string; systemPrompt: string; prompt: string; maxTokens: number; signal?: AbortSignal }): Promise<{ text: string; inputTokens?: number; outputTokens?: number } | null> {
    return miniCompletion.askArtifactModel.call(this, request)
  }

  processEvent(managed: ManagedSession, event: AgentEvent): Promise<void> {
    return processEventModule.processEvent.call(this, managed, event)
  }

  onTurnComplete(listener: (sessionId: string) => void): () => void {
    return turnLifecycle.onTurnComplete.call(this, listener)
  }

  /**
   * Hears each finished turn's usage, as the agent reported it, right after the session's totals took it in and before the session
   * is saved with them (the cloud runner meters it, RUN-12). Called synchronously; a listener that throws is logged and skipped.
   */
  onTurnUsage(listener: TurnUsageListener): () => void {
    this.turnUsageListeners.add(listener)
    return () => { this.turnUsageListeners.delete(listener) }
  }

  /** What there is to call once the session is saved. */
  notifyTurnUsage(turn: TurnUsage): Array<() => void> {
    const careful = <T>(call: () => T): T | undefined => {
      try {
        return call()
      } catch (error) {
        sessionLog.warn('turn-usage listener failed:', error)
        return undefined
      }
    }
    return [...this.turnUsageListeners].flatMap((listener) => {
      const whenSaved = careful(() => listener(turn))
      return whenSaved ? [() => careful(whenSaved)] : []
    })
  }

  /** `exclude`: a client id that doesn't get it. */
  sendEvent(event: SessionEvent, workspaceId?: string, exclude?: string): void {
    return eventStream.sendEvent.call(this, event, workspaceId, exclude)
  }

  queueDelta(sessionId: string, workspaceId: string, delta: string, turnId?: string): void {
    return eventStream.queueDelta.call(this, sessionId, workspaceId, delta, turnId)
  }

  discardDelta(sessionId: string, turnId: string): void {
    return eventStream.discardDelta.call(this, sessionId, turnId)
  }

  flushDelta(sessionId: string, workspaceId: string): void {
    return eventStream.flushDelta.call(this, sessionId, workspaceId)
  }

  executePromptAutomation(
    input: ExecutePromptAutomationInput,
  ): Promise<{ sessionId: string }> {
    return automations.executePromptAutomation.call(this, input)
  }

  /** THR-20: one run of a scheduled task now (Run now, a wake link); a project's starts a thread while Threads is on. */
  runScheduledTask(input: import('@nexgile/server-core/handlers').RunScheduledTaskInput): Promise<import('@nexgile/server-core/handlers').RunScheduledTaskResult> {
    return automations.runScheduledTask.call(this, input)
  }

  /** RUN-08: the tasks whose time passed a moment ago, before the runner was up, run now. */
  runLate(runs: ReadonlyArray<{ matcherId: string; due: number }>): Promise<void> {
    return lateRuns.runLate.call(this, runs)
  }

  /** RUN-08: the history of each task says which of its times were left out. */
  noteLeftOut(missed: ReadonlyArray<{ matcherId: string; due: string; count: number }>): Promise<void> {
    return lateRuns.noteLeftOut.call(this, missed)
  }

  /** AUT-1: what the platform received for tasks of the workspace starts their runs, each start once. */
  startTasks(workspaceId: string, starts: unknown): Promise<import('@nexgile/shared/threads/task-starts').TaskStartsAnswer> {
    return taskStarts.startTasks.call(this, workspaceId, starts)
  }

  /** AUT-4: scripts of the workspace say whether what came in starts a run. */
  checkStarts(workspaceId: string, runs: unknown): Promise<{ results: import('@nexgile/shared/threads/task-starts').TaskCheckSaid[] }> {
    return checkStarts(workspaceId, runs)
  }

  /** AUT-5: automations.json changed, or the workspace was opened. */
  syncTaskLimits(workspace: { id: string; rootPath: string }): Promise<void> {
    return taskLimits.syncTaskLimits.call(this, workspace)
  }

  getTaskLimits(workspaceId: string, taskId: unknown): Promise<import('@nexgile/shared/automations/task-limits').TaskLimitsView | null> {
    return taskLimits.getTaskLimits.call(this, workspaceId, taskId)
  }

  setTaskLimits(workspaceId: string, taskId: unknown, limits: unknown, from: unknown): Promise<import('@nexgile/shared/automations/task-limits').TaskLimitsView> {
    return taskLimits.setTaskLimits.call(this, workspaceId, taskId, limits, from)
  }

  raiseTaskLimits(workspaceId: string, taskId: unknown, raised: unknown, by?: string): Promise<import('@nexgile/shared/automations/task-limits').TaskLimitsView> {
    return taskLimits.raiseTaskLimits.call(this, workspaceId, taskId, raised, by)
  }

  admitTaskTest(workspaceId: string, taskId: string): Promise<import('@nexgile/shared/automations/task-ledger').Admission | null> {
    return taskLimits.admitTaskTest.call(this, workspaceId, taskId)
  }

  /** AUT-5: for the platform: the tasks that a limit holds back now, what it says of them, and when one of them is due again. */
  fullTasks(workspaceId: string): import('@nexgile/shared/automations/task-limits').FullTask[] | null {
    return taskLimits.fullTasks.call(this, workspaceId)
  }

  heardOfTaskStarts(workspaceId: string, told: { addresses: readonly string[]; skipped: ReadonlyArray<{ taskId: string; total: number; by?: string | undefined }> }): Promise<void> {
    return taskLimits.heardOfTaskStarts.call(this, workspaceId, told)
  }

  heardOfSkips(workspaceId: string, taskId: string, skipped: { total: number; by?: string }): Promise<void> {
    return taskLimits.heardOfSkips.call(this, workspaceId, taskId, skipped)
  }

  nextTaskLimitAt(from: number): number | null {
    return taskLimits.nextTaskLimitAt.call(this, from)
  }

  threadsOfTasksChanged(workspaceId: string, projectId: string): void {
    taskLimits.threadsOfTasksChanged.call(this, workspaceId, projectId)
  }

  broadcastTaskLimitsChanged(workspaceId: string, taskId: string): void {
    configWatcher.broadcastTaskLimitsChanged.call(this, workspaceId, taskId)
  }

  /** AUT-1: the platform asks how the runs of these starts stand; each is told through `taskRunChanged`. */
  tellTaskRuns(workspaceId: string, asked: readonly import('./session-manager/task-starts').AskedTaskRun[]): Promise<void> {
    return taskStarts.tellTaskRuns.call(this, workspaceId, asked)
  }

  /** AUT-1: tells how the run stands that is this chat, when something from outside started it. */
  tellChatRun(sessionId: string): void {
    taskStarts.tellChatRun.call(this, sessionId)
  }

  resolveAutomationMentions(workspaceRootPath: string, mentions: string[]): { sourceSlugs: string[]; skillSlugs: string[] } | undefined {
    return automations.resolveAutomationMentions.call(this, workspaceRootPath, mentions)
  }

  generateSessionHandoffSummary(managed: ManagedSession): Promise<string | null> {
    return handoff.generateSessionHandoffSummary.call(this, managed)
  }

  /** One completion outside any session, for Nexgile Assist's Rewrite and Translate. */
  runUtilityCompletion(workspaceId: string, prompt: string, options: { llmConnection?: string; model?: string } = {}): Promise<string> {
    return handoff.runUtilityCompletion.call(this, workspaceId, prompt, options)
  }

  /** A throwaway agent for one completion (a handoff summary, a Nexgile Assist one-shot); a seam the tests replace. */
  createUtilityAgent(
    workspace: ManagedSession['workspace'],
    options: { id: string; llmConnection?: string; model?: string; managed?: ManagedSession },
  ): AgentInstance {
    return handoff.createUtilityAgent.call(this, workspace, options)
  }

  exportRemoteSessionTransfer(sessionId: string, workspaceId: string): Promise<RemoteSessionTransferPayload | null> {
    return transfer.exportRemoteSessionTransfer.call(this, sessionId, workspaceId)
  }

  importRemoteSessionTransfer(
    workspaceId: string,
    payload: RemoteSessionTransferPayload,
  ): Promise<ImportRemoteSessionTransferResult> {
    return transfer.importRemoteSessionTransfer.call(this, workspaceId, payload)
  }

  chatToMove(sessionId: string, workspaceId: string, options?: { isLook?: boolean }): Promise<moves.ChatToMove | null> {
    return moves.chatToMove.call(this, sessionId, workspaceId, options)
  }

  endStep(sessionId: string, how: 'after_step' | 'now' | null): Promise<boolean> {
    return moves.endStep.call(this, sessionId, how)
  }

  foldersOfChat(sessionId: string, workspaceId: string): string[] | null {
    return moves.foldersOfChat.call(this, sessionId, workspaceId)
  }

  makeMovedChat(workspaceId: string, chat: NewChat, personId?: string): Promise<void> {
    return moves.makeMovedChat.call(this, workspaceId, chat, personId)
  }

  hasMovedChat(sessionId: string, moveId: string): boolean {
    return moves.hasMovedChat.call(this, sessionId, moveId)
  }

  partnerOfMoves(workspaceId: string, of: Parameters<typeof moves.partnerOfMoves>[1]): Promise<Partner | null> {
    return moves.partnerOfMoves.call(this, workspaceId, of)
  }

  joinMovedChat(workspaceId: string, chat: MoreOfChat): Promise<void> {
    return moves.joinMovedChat.call(this, workspaceId, chat)
  }

  forgetMove(sessionId: string, moveId: string): Promise<void> {
    return moves.forgetMove.call(this, sessionId, moveId)
  }

  tellBeside(sessionId: string, mark: ChatMoveMark): Promise<void> {
    return moves.tellBeside.call(this, sessionId, mark)
  }

  markChatMoved(sessionId: string, moveId: string, mark: ChatMoveMark | null): Promise<void> {
    return moves.markChatMoved.call(this, sessionId, moveId, mark)
  }

  exportSession(sessionId: string, workspaceId: string): Promise<SessionBundle | null> {
    return transfer.exportSession.call(this, sessionId, workspaceId)
  }

  sessionIdsOf(workspaceId: string): string[] {
    return farSessions.sessionIdsOf.call(this, workspaceId)
  }

  sessionPicture(sessionId: string): ReturnType<typeof farSessions.sessionPicture> {
    return farSessions.sessionPicture.call(this, sessionId)
  }

  takeFarSession(workspaceId: string, news: farSessions.FarSessionNews): boolean {
    return farSessions.takeFarSession.call(this, workspaceId, news)
  }

  /** MCH-2: who hands on what is sent to a chat on the machine of its thread. */
  farSender: farSessions.FarSender | null = null

  showWaitingInFarSession(sessionId: string, messages: readonly Message[]): void {
    farSessions.showWaitingInFarSession.call(this, sessionId, messages)
  }

  restFarSession(sessionId: string): void {
    return farSessions.restFarSession.call(this, sessionId)
  }

  keepFarSession(sessionId: string): Promise<void> {
    return farSessions.keepFarSession.call(this, sessionId)
  }

  farThreadOf(sessionId: string): string | undefined {
    return farSessions.farThreadOf.call(this, sessionId)
  }

  pendingSessionInputs(sessionId: string): ReturnType<typeof queries.pendingSessionInputs> {
    return queries.pendingSessionInputs.call(this, sessionId)
  }

  importSession(
    workspaceId: string,
    bundle: SessionBundle,
    mode: DispatchMode,
  ): Promise<{ sessionId: string; warnings?: string[] }> {
    return transfer.importSession.call(this, workspaceId, bundle, mode)
  }

  findCompatibleLlmConnection(workspaceRootPath: string, providerType: string): string | null {
    return transfer.findCompatibleLlmConnection.call(this, workspaceRootPath, providerType)
  }

  /**
   * Clean up all resources held by the SessionManager.
   * Should be called on app shutdown to prevent resource leaks.
   */
  cleanup(): void {
    sessionLog.info('Cleaning up resources...')
    this.quitting = true

    this.stopWatchingPolicy?.()
    this.stopWatchingPolicy = undefined

    // Stop the file hook watchers (E7-3)
    this.fileHookWatchers?.dispose()
    projectMcp.stopProjectMcpWatchers.call(this)

    // Stop all ConfigWatchers (file system watchers)
    for (const [path, watcher] of this.configWatchers) {
      watcher.stop()
      sessionLog.info(`Stopped config watcher for ${path}`)
    }
    this.configWatchers.clear()

    // Dispose all AutomationSystems (includes scheduler, handlers, and event loggers)
    for (const [workspacePath, automationSystem] of this.automationSystems) {
      try {
        automationSystem.dispose()
        sessionLog.info(`Disposed AutomationSystem for ${workspacePath}`)
      } catch (error) {
        sessionLog.error(`Failed to dispose AutomationSystem for ${workspacePath}:`, error)
      }
    }
    this.automationSystems.clear()

    // A message to the owner of a task that waits for its minute goes now
    for (const limits of this.taskLimitsOf.values()) limits.close()
    this.taskLimitsOf.clear()

    // Clear all pending delta flush timers
    for (const [sessionId, timer] of this.deltaFlushTimers) {
      clearTimeout(timer)
    }
    this.deltaFlushTimers.clear()
    this.pendingDeltas.clear()

    // Clear pending credential resolvers (they won't be resolved, but prevents memory leak)
    this.pendingCredentialResolvers.clear()
    this.pendingPermissionRequests.clear()
    this.adminRememberApprovals.clear()

    // Clean up session-scoped tool callbacks for all sessions
    for (const sessionId of this.sessions.keys()) {
      unregisterSessionScopedToolCallbacks(sessionId)
    }

    sessionLog.info('Cleanup complete')
  }
}
