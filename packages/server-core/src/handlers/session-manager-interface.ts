/**
 * ISessionManager — abstract interface for the session lifecycle engine.
 *
 * Handler code in server-core programs against this interface;
 * concrete implementations (Electron SessionManager, headless, etc.)
 * satisfy it at runtime.
 */

import type { Workspace, WorkspaceInfo, ActiveSessionInfo } from '@nexgile/core/types'
import type { StoredAttachment, AnnotationV1, HookConfirmState, Message, PermissionArgument, PermissionFileChange, SkillProposalCard, SourceSignInCard } from '@nexgile/core/types'
import type { SkillProposalReview } from '@nexgile/shared/skills/proposals/types'
import type { PermissionMode } from '@nexgile/shared/agent/mode-types'
import type { ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import type { AuthResult } from '@nexgile/shared/agent'
import type {
  Session,
  SessionStatus,
  CreateSessionOptions,
  FileAttachment,
  SendMessageOptions,
  PermissionResponseOptions,
  CredentialResponse,
  McpElicitationAnswer,
  PermissionModeState,
  UnreadSummary,
  BackgroundTaskOutput,
  StopBackgroundTaskResult,
  BoundPr,
  PrMonitorState,
  ProjectMoveResult,
  SessionProjectState,
} from '@nexgile/shared/protocol'
import type { ChatNow } from '../sessions/session-manager/all-work'
import type { ChatReader } from '../sessions/session-manager/shared-chats'
import type { MapQuestionsHost } from '../sessions/session-manager/map-questions'
import type { SessionBundle, DispatchMode } from '@nexgile/shared/sessions'
import type { OpenedFor, PersonGitHost, PullRequestName } from '@nexgile/shared/git/person-git'
import type { CloudSignInHost, OwnSecretsHost } from '@nexgile/shared/sandbox'
import type { OwnSignInsHost } from '@nexgile/shared/sources/own-sign-ins'
import type { CoworkSpecsHost } from '@nexgile/shared/specs/cowork-specs'
import type { EventSink } from '../transport'
import type { WentOn } from '../sessions/session-manager/budget-end'
import type { SessionWork } from '../sessions/session-manager/turn-persons'

/** Answers a `/workflow-run` chat command: the user-facing result line. */
export type WorkflowCommandHandler = (input: { sessionId: string; workspaceId: string; message: string }) => Promise<{ ok: boolean; message: string }>

/** What `onSessionActivity` listeners are given: the agent's event (its `type`, a `retry` event's phase and line, a `status` event's kind, a `typed_error`'s code). */
export interface SessionActivityEvent {
  type: string
  /** Of a `status`: `model_at_work` while the model sends what the chat cannot show yet. */
  statusType?: string
  phase?: string
  message?: string
  /** Of a `typed_error`. */
  error?: { code?: string }
  /** Of a call of a tool (`tool_start`, `tool_result`) and of a command that went on in the background (`shell_backgrounded`). */
  toolUseId?: string
  toolName?: string
  input?: Record<string, unknown>
  /** Set for a call inside a sub-agent of the engine's own. */
  parentToolUseId?: string
  /** Of a `usage_update`: the request that was counted, where one is told more than once. */
  requestId?: string
  result?: string
  isError?: boolean
  shellId?: string
  command?: string
  /** Of a `task_completed`: how the background command ended, and the file with all it wrote. */
  taskId?: string
  status?: string
  outputFile?: string
}

/** A sub-task of a chat, for its thread's steps (CWK-2). */
export interface SessionSubtask {
  id: string
  /** The slug of its mode. */
  mode: string
  status: 'running' | 'completed' | 'stopped' | 'failed'
  /** The files it read with success, as it named them. */
  read: string[]
}

/** CWK-7: the model of a chat or a sub-task, and what it has used since it began. */
export interface SessionModelUsed {
  id: string
  /** The mode of the sub-task that `modelsUsedBy`'s chat started; absent for that chat. */
  mode?: string
  model: string
  usd: number
  /** Tokens that it wrote. */
  tokens: number
  /** When it began (ISO). */
  since?: string
}

export interface TryOutChildInput {
  name: string
  tools: import('@nexgile/session-tools-core').TryOutToolCallbacks
  /** Before its first message, which this answers: its browser is opened here. */
  opened(sessionId: string): Promise<string>
  /** Whatever happens, after its turn and before this call answers. */
  closed(sessionId: string): Promise<void>
  /** It is stopped after so long. */
  timeoutMs: number
  /** Stops it, as its parent's Stop does. */
  signal?: AbortSignal
}

/** The workspace's own screen, for trying a program with a window out (MCH-7). */
export interface TryOutScreen {
  /** Why nothing can be tried on it now, in words for people; null when it can. */
  unavailable(): Promise<string | null>
  windows(): Promise<Array<{ id: string; app: string; title: string }>>
  /**
   * `sessionId` may use the programs whose windows opened after `before`, without asking, and no others; its parent does not hold the
   * screen any more. Its film outlives its turn, until `takeBack`.
   */
  lend(sessionId: string, parentId: string, before: ReadonlySet<string>): void
  takeBack(sessionId: string): void
  startFilm(sessionId: string): Promise<void>
  finishFilm(sessionId: string, folder: string, about: import('@nexgile/shared/computer-use/types').ComputerUseFilmAbout): Promise<import('@nexgile/shared/computer-use/types').ComputerUseFilm | null>
}

export interface TryOutChildResult {
  sessionId: string
  /** `stopped`: its parent was stopped, or somebody stopped it. `failed`: its turn broke; `text` is what the engine said. */
  ended: 'completed' | 'timeout' | 'stopped' | 'failed'
  /** Its last words. */
  text: string
}

/** An unanswered permission prompt (THR-22). */
export interface PendingPermissionAsk {
  requestId: string
  type?: string
  toolName?: string
  command?: string
  description?: string
  /** What a connector's or an API's tool is called with */
  arguments?: PermissionArgument[]
  /** What a file edit would change */
  change?: PermissionFileChange
  alwaysAsk?: string
  at?: string
  /** A sub-task's prompt (`pendingPermissionAsks` with `subtasks`): the sub-task's session, which takes the answer. */
  sessionId?: string
  /** …and its mode's name ("Reviewer"). */
  subtask?: string
}

/**
 * How a session took a message: it `started` a turn (the session was idle), was `queued`
 * behind the running turn, or was `steered` into it.
 */
export type MessageAdmission = 'started' | 'queued' | 'steered'

export interface AdmittedMessage {
  messageId: string
  outcome: MessageAdmission
}

export interface ISessionManager {
  /** The desktop app's dev-server host (named terminals); null when headless. Also runs a project's Run command (PRJ-07). */
  devServerHost?: import('@nexgile/shared/dev-servers').DevServerHost | null
  /** A project's usage and cost limit (PRJ-10); null for an unknown project or workspace. */
  getProjectUsage?(workspaceId: string, projectIdOrSlug: string): Promise<import('@nexgile/shared/projects').ProjectUsageSummary | null>

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  waitForInit(): Promise<void>
  /** Resolves once the background disk load has populated the session map (or
   *  failed). List endpoints await this instead of waitForInit, which now only
   *  guarantees fast-path init (migrations, auth, config watchers). */
  waitForSessionsLoaded(): Promise<void>
  initialize(): Promise<void>
  cleanup(): void
  setEventSink(sink: EventSink): void
  flushAllSessions(): Promise<void>
  /** The app is quitting: run open chats' SessionEnd hooks (`app_quit`), time-capped. */
  endSessionsForQuit?(): Promise<void>

  // ---------------------------------------------------------------------------
  // Session CRUD
  // ---------------------------------------------------------------------------

  getSessions(workspaceId?: string): Session[]
  /** CTL-14: what organisations let these workspaces use of plugins is another now, or the files of one arrived. */
  pluginsChanged?(workspaceRoots?: readonly string[]): Promise<void>
  /** CLI-8: every chat of a workspace as the list of all work reads it, and a call whenever something of a chat may have changed. */
  chatsNow?(workspaceId: string): ChatNow[]
  onChatEvent?(listener: () => void): () => void
  /** SHW-4: a chat that is shared alone, for its runner; whether its last turn answered a reader; and a reader's answer to what it asks (false: not any more). */
  chatToShare?(workspaceId: string, sessionId: string): ReturnType<typeof import('../sessions/session-manager/shared-chats').chatToShare>
  lastTurnOfReader?(sessionId: string): { mayChange: boolean } | null
  answerOfReader?(sessionId: string, requestId: string, answer: { text: string } | { choices: string[][] }, by: ChatReader): boolean
  getSession(sessionId: string): Promise<Session | null>
  /** What kind of work a session does, and who asked for it when no person of the chat did (CTL-1). */
  setWork?(sessionId: string, work: SessionWork): void
  /** CTL-1: goes on with a session that waits because a budget in money was used up, unless one still is. `isAsked`: a person says that there is more now. */
  goOnWith?(sessionId: string, isAsked?: boolean): Promise<WentOn>
  /** CTL-1: it does not go on by itself; the next message goes with those that waited. */
  leaveBudgetWait(sessionId: string): void
  /** Creates a session and (unless `internal.emitCreatedEvent === false`) announces it to the
   *  renderer so it hydrates full metadata instead of fabricating a "New Chat" placeholder. */
  createSession(
    workspaceId: string,
    options?: CreateSessionOptions,
    internal?: { id?: string; emitCreatedEvent?: boolean; worksFor?: string; permissionModeAtMost?: PermissionMode; work?: SessionWork },
  ): Promise<Session>
  /** For whom this session works now, by user id (turn-persons.ts): one person, or nobody when it is unclear. What it
   *  has the app write to another session is sent for them (`SendMessageOptions.actsFor`). */
  personsOf?(sessionId: string): readonly string[]
  /** What this session's work comes from now (`SessionWork.from`, and the people behind it), for the sets of rules that hold for it (CTL-6). */
  comesFrom?(sessionId: string): string[]
  /** Why the session may not work with the model that it has now (CTL-6); null when it may, or when it is not here. */
  modelNotAllowedNow?(sessionId: string): { model: string; why: string; isBySet: boolean } | null
  /** What the session does comes from there too, from now on. */
  alsoFrom?(sessionId: string, from: readonly string[]): void
  /** Whose name a new pull request has at its Git server, for its card (PRQ-6). Undefined: nothing to say of it. */
  pullRequestName?(by: OpenedFor, pull: { url: string; head: string; isBots?: boolean }): PullRequestName | undefined
  /** Where the access to Specs comes from, when there is one here (CWK-1). */
  readonly coworkSpecsHost?: CoworkSpecsHost | null
  setCoworkSpecsHost?(host: CoworkSpecsHost | null): void
  /** The company map for the chats of this computer (USE-2) */
  setMapQuestionsHost?(host: MapQuestionsHost | null): void
  /** Whose name stands on commits and pull requests, where an organisation chose it (PRQ-6). */
  readonly personGitHost?: PersonGitHost | null
  setPersonGitHost?(host: PersonGitHost | null): void
  /** Which cloud accounts of the organisation the commands are signed in to (MCH-13). */
  setCloudSignInHost?(host: CloudSignInHost | null): void
  /** The own secrets of the person for whom the commands run, in a workspace that several people share (CTL-8). */
  setOwnSecretsHost?(host: OwnSecretsHost | null): void
  /** The sources that each person signs in to with their own account, where an organisation has it (CTL-7). */
  setOwnSignInsHost?(host: OwnSignInsHost | null): void
  /**
   * Takes up the work of a chat that waited for a sign-in in place of the chat itself, as a project does for its threads; false: not one of theirs. `places`: how
   * many of them may work at once.
   */
  onNotice?(
    taker: (workspaceId: string, sessionId: string, text: string, options: Pick<SendMessageOptions, 'hidden' | 'actsFor'>) => boolean,
    places?: (workspaceId: string, sessionId: string) => { of: string; id: string; look(): (id: string) => boolean } | null,
  ): () => void
  /** The card of a sign-in that is missing, by the person whom it is for. */
  answerSourceSignIn?(sessionId: string, messageId: string, answer: 'signed_in' | 'without', by: string | undefined): Promise<SourceSignInCard>
  /** Whether this chat may have the specs: MCP servers are on, and its project's tools do not leave them out. */
  mayHaveCoworkSpecs?(sessionId: string): boolean
  /** Announce a session to the workspace's clients (`session_created`), except `exclude` (a client id). */
  notifySessionCreated(workspaceId: string, sessionId: string, options?: { exclude?: string }): void
  /** One completion outside any session, on the connection's mini model (Crafty's Rewrite and Translate). */
  runUtilityCompletion(workspaceId: string, prompt: string, options?: { llmConnection?: string; model?: string }): Promise<string>
  /** Resolved working directory of a live session (Tasks Conductor uses it so children inherit
   *  the orchestrator's cwd). */
  getSessionWorkingDirectory(sessionId: string): string | undefined
  /** One-off completion with the session's model connection (its mini model), e.g. an AI commit
   *  message. `purpose` labels the temporary agent in logs. Rejects without a model connection. */
  runSessionMiniCompletion?(sessionId: string, prompt: string, purpose: string): Promise<string | null>
  /** Whether a hook may refuse a prompt in this session (#561); undefined while its agent is not
   *  running (its hooks are not read yet). */
  sessionHasPromptHooks?(sessionId: string): boolean | undefined
  /** Parent of a live sub-session (the Tasks Conductor refuses to run on one). */
  getSessionParentId(sessionId: string): string | undefined
  /** Calls `listener(sessionId)` each time a session's turn completes; returns an unsubscribe.
   *  (The PR watcher refetches then: a turn is when pushes and `gh pr create` happen.) */
  onTurnComplete?(listener: (sessionId: string) => void): () => void
  deleteSession(sessionId: string): Promise<void>

  // ---------------------------------------------------------------------------
  // Session state
  // ---------------------------------------------------------------------------

  flagSession(sessionId: string): Promise<void>
  unflagSession(sessionId: string): Promise<void>
  archiveSession(sessionId: string): Promise<void>
  unarchiveSession(sessionId: string): Promise<void>
  renameSession(sessionId: string, name: string): Promise<void>
  setSessionStatus(sessionId: string, status: SessionStatus): Promise<void>
  markSessionRead(sessionId: string): Promise<void>
  markSessionUnread(sessionId: string): Promise<void>
  markAllSessionsRead(workspaceId: string): Promise<void>
  /** The window or tab `clientId` shows this chat, and no other. */
  setActiveViewingSession(sessionId: string, clientId: string): void
  /** It shows the chat no longer; without a chat: none at all. */
  endActiveViewing(clientId: string, sessionId?: string): void

  // ---------------------------------------------------------------------------
  // Session configuration
  // ---------------------------------------------------------------------------

  setSessionPermissionMode(sessionId: string, mode: PermissionMode): void
  setSessionThinkingLevel(sessionId: string, level: ThinkingLevel): void
  setSessionCodingMode(sessionId: string, enabled: boolean): void
  /** Turn memory on or off for one session (CW-44); applies from the session's next turn. */
  setSessionMemoryEnabled(sessionId: string, enabled: boolean): void
  setSessionAgent(sessionId: string, agentId: string | null): void
  setSessionMode(sessionId: string, modeSlug: string, options?: { allowHidden?: boolean; allowLocked?: boolean }): Promise<import('@nexgile/shared/modes').ModeProfileOutcome | undefined>
  /** Keep a project's thread (or coordinator) in the mode its project chose, from now on (no mode picker, no switch_mode). */
  lockSessionMode(sessionId: string): void
  setSessionSupervised(sessionId: string, enabled: boolean): void
  /** What the chat may cost, in US dollars; null takes the limit away. */
  setSessionCostLimit(sessionId: string, usd: number | null): void
  /** CLI-1: the environment of the shell that the chat is used from, for its agent's commands. False when there is no such chat. */
  setSessionShellEnv(sessionId: string, env: Readonly<Record<string, string>>): boolean
  /** CLI-3: the editor that the chat is used from, until the same one is taken away again. False when there is no such chat. */
  setSessionEditor(sessionId: string, editor: import('../sessions/session-manager/editor').ChatEditor): boolean
  takeSessionEditor(sessionId: string, editor: import('../sessions/session-manager/editor').ChatEditor): void
  /** CLI-1: how often the model may be asked in this chat from now on; null takes the limit away. */
  setStepLimit(sessionId: string, steps: number | null): boolean
  /** `nexgile -p`: the last message of a turn is what that program prints; null: no longer. */
  setAnswerReader(sessionId: string, reader: 'person' | 'program' | null): void
  /** AUT-5: whether `usd` lets a chat that a task started cost more than now. */
  isAboveTaskLimit?(sessionId: string, usd: number | null): boolean
  continueSessionInNewSession(sessionId: string, codingMode: boolean): Promise<{ sessionId: string }>
  /** Coding mode: PRs pinned to a session (chat-header PR carousel, in addedAt order). */
  getSessionBoundPrs(sessionId: string): BoundPr[]
  /** Pin a PR to a session (deduped by host/owner/repo#number); persists and returns the new list. */
  bindPrToSession(sessionId: string, pr: BoundPr): BoundPr[]
  /** Remove a pinned PR from a session (and its auto-fix state); persists and returns the new list. */
  unbindPrFromSession(sessionId: string, pr: { host: string; owner: string; repo: string; number: number }): BoundPr[]
  /** Coding mode: per-PR monitor state (auto-fix), keyed by PR id. */
  getSessionPrMonitors(sessionId: string): Record<string, PrMonitorState>
  /** Turn auto-fix on/off for one PR of a session; persists and returns the monitors. */
  setSessionPrAutoFix(sessionId: string, prId: string, enabled: boolean): Record<string, PrMonitorState>
  /** Record an auto-fix run (time + the review signature it acted on). */
  recordPrAutoFixRun(sessionId: string, prId: string, signature: string[], at: number): void
  /** A session's metadata without loading its messages (cheap, unlike getSession). */
  getSessionSnapshot(sessionId: string): Session | null
  /** The messages of a session that are in memory, which a snapshot never has; none before they were read (`getSession`) and for no session. */
  messagesInMemory(sessionId: string): readonly Message[]
  /** Start a hidden, app-labelled turn in an idle session; false (nothing sent) when missing or busy. */
  wakeIdleSessionWithNotice(sessionId: string, text: string): boolean
  /** Answer an Agent Stop hook's confirm card (E7-5): an option's value, or null to skip. */
  respondHookConfirm(sessionId: string, messageId: string, value: string | null): Promise<HookConfirmState | null>
  /** A skill suggestion's buttons (SKL-08). Review returns what to show; the others the card's new state. */
  respondSkillProposal(sessionId: string, messageId: string, action: 'review' | 'save' | 'dismiss' | 'turnOff', scope?: 'project' | 'workspace' | 'global'): Promise<SkillProposalCard | SkillProposalReview>
  updateWorkingDirectory(sessionId: string, path: string): void
  /** Multi-root (E2-10): the session's extra folders besides its working directory. Returns those kept. */
  setSessionAdditionalDirectories(sessionId: string, dirs: string[]): string[]
  setSessionSources(sessionId: string, sourceSlugs: string[]): Promise<void>
  setSessionLabels(sessionId: string, labels: string[]): void
  /** Apply the reserved Task labeling (mint / inherit the per-task item label under the Task
   *  root). Returns the resolved ITEM label id, or undefined if the session is unknown.
   *  See SessionManager.applyTaskLabel. */
  applyTaskLabel(
    sessionId: string,
    opts?: { parentSessionId?: string },
  ): Promise<{ labelId: string } | undefined>
  /** Move chats and the chats nested under them to a project (see SessionManager.setSessionProjectId). */
  setSessionProjectId(sessionId: string, projectId: string | null, additionalSessionIds?: readonly string[]): Promise<ProjectMoveResult>
  /** Put chats back as a project move found them (Undo). */
  restoreSessionProjects(sessionId: string, states: readonly SessionProjectState[]): Promise<ProjectMoveResult>
  setKanbanColumn(sessionId: string, column: string | null): Promise<void>
  setTaskNodeCount(sessionId: string, count: number): Promise<void>
  adoptGeneratedTaskOrchestrator(
    sessionId: string,
    taskSlug: string,
    reconcile?: { name?: string; projectId?: string; workingDirectory?: string; model?: string; llmConnection?: string; permissionMode?: PermissionMode },
  ): Promise<boolean>
  bindExistingSessionToTask(
    sessionId: string,
    taskSlug: string,
    reconcile?: { name?: string; projectId?: string; workingDirectory?: string; model?: string; llmConnection?: string; permissionMode?: PermissionMode },
  ): Promise<boolean>
  setSessionConnection(sessionId: string, connectionSlug: string, switchAccount?: boolean): Promise<void>
  /** `remember: false`: the app chose the model for this chat alone (CWK-7), so the chat's mode does not start others with its connection. */
  updateSessionModel(sessionId: string, workspaceId: string, model: string | null, connection?: string, options?: { remember?: boolean }): Promise<void>

  // ---------------------------------------------------------------------------
  // Messaging
  // ---------------------------------------------------------------------------

  sendMessage(
    sessionId: string,
    message: string,
    attachments?: FileAttachment[],
    storedAttachments?: StoredAttachment[],
    options?: SendMessageOptions,
    existingMessageId?: string,
    _isAuthRetry?: boolean,
    onAck?: (messageId: string, outcome: MessageAdmission) => void,
    rpcContext?: { callerClientId?: string },
  ): Promise<void>
  /**
   * Hand a message to a session without waiting for its turn. Resolves once the message is on
   * disk and admitted (started a turn, or was queued or steered); rejects if it wasn't. For
   * callers that must not block on a turn: agent-to-agent messages, messaging bindings, plan
   * acceptance. A failure after admission is reported on the session and ends that turn.
   */
  admitMessage(
    sessionId: string,
    message: string,
    attachments?: FileAttachment[],
    storedAttachments?: StoredAttachment[],
    options?: SendMessageOptions,
  ): Promise<AdmittedMessage>
  /**
   * Stops the running turn. `ownEnd`: the host ends the turn by itself and its reply is whole as it is (a Questions card),
   * or its next message says why it was stopped: the model is not told that the user cut its reply short.
   */
  cancelProcessing(sessionId: string, silent?: boolean, options?: { ownEnd?: boolean }): Promise<void>
  /** Whether there is memory for one more turn beside those that work, which then counts as begun; true where no limit is known. `isJob`: and for a person's question beside it. */
  bookTurn?(options?: { isJob?: boolean }): boolean
  /**
   * Stop an idle session's agent processes (the next message starts them again), so the folder
   * they work in can be removed: on Windows a folder a process works in cannot be deleted. False
   * when the session is working or has no agent running.
   */
  releaseSessionAgent?(sessionId: string, reason: string): Promise<boolean>
  /**
   * Makes the agent of a session whose first message comes in a moment and starts its program, which takes seconds, beside what is left
   * to do before that. Resolves once the message may be sent, and never rejects: the turn starts what could not be started here, and
   * says what is wrong.
   */
  warmAgent?(sessionId: string): Promise<void>
  /** What a background task of the session has written so far, digested; null when there is nothing to read. */
  getBackgroundTaskOutput(sessionId: string, taskId: string, kind?: 'agent' | 'shell' | 'workflow'): Promise<BackgroundTaskOutput | null>
  /** Stop one background task (shell, agent or workflow) of the session through its live agent. */
  stopBackgroundTask(sessionId: string, taskId: string): Promise<StopBackgroundTaskResult>

  // --- Tasks Conductor seams (in-process; not renderer events, not agent-facing) ---
  /**
   * Subscribe to the in-process session-completion signal. Fires once per turn
   * when the session's message queue drains (true completion), carrying the stop
   * reason. Returns an unsubscribe function.
   */
  onSessionComplete(
    listener: (evt: import('../sessions/SessionManager').SessionCompletionEvent) => void,
  ): () => void
  /**
   * Route `/workflow-run …` messages to the Workflows service (set by the tasks RPC handlers):
   * the message is recorded and answered with an info message instead of reaching the model.
   */
  setWorkflowCommandHandler?(handler: WorkflowCommandHandler): void
  /**
   * Called for every event a session's agent emits, with the event; lets callers time out only a
   * stalled turn (and THR-09: show the coordinator's "Retrying" line from its `retry` events).
   */
  onSessionActivity(sessionId: string, listener: (event?: SessionActivityEvent) => void): () => void
  /** The sub-tasks that this chat started (`new_task`, `new_parallel_tasks`), oldest first. */
  subtasksOf?(sessionId: string): SessionSubtask[]
  /**
   * CWK-4: runs the agent that tries a change out as a sub-task of `parentId`, with an empty memory and a folder of its own, and
   * answers how it ended. `parentId`'s Stop stops it. `opened` runs before its first message, which it answers.
   */
  tryOutInChild?(parentId: string, input: TryOutChildInput): Promise<TryOutChildResult>
  /** MCH-7: the screen on which that agent uses a program with a window; undefined where there is no screen but a person's own. */
  tryOutScreen?(): TryOutScreen | undefined
  /** What a chat and all its sub-tasks have cost, in USD; undefined when nothing is known of the chat. */
  costWithSubtasks?(sessionId: string): number | undefined
  /** WIS-6: a chat with its messages and what it cost, for its look back; null when there is no such chat. */
  chatToLookAt?(sessionId: string): Promise<import('../sessions/session-manager/look-back').ChatToLookAt | null>
  /** The chats of a workspace, the last one first. */
  chatsOfWorkspace?(workspaceId: string): import('../sessions/session-manager/look-back').ChatInWorkspace[]
  /** Which model a chat and each of its sub-tasks work with, and what each has used until now. */
  modelsUsedBy?(sessionId: string): SessionModelUsed[]
  /** Whether the session waits for someone to answer a permission prompt. */
  isWaitingForPerson(sessionId: string): boolean
  /**
   * THR-22: the session's unanswered permission prompts, oldest first (a thread's asks). With
   * `subtasks`, also those of the sub-tasks it waits for, each naming its session and mode.
   */
  pendingPermissionAsks(sessionId: string, options?: { subtasks?: boolean }): PendingPermissionAsk[]
  /** Whether computer use can work on this machine (Settings > App > Computer use). */
  getComputerUseStatus(): Promise<{ supported: boolean; reason: string | null }>
  /** THR-06: one plain request on the session's connection (the prompt-hook model, or `model`: another than the session's own, its own, or a named one), for a check of its work. */
  askSessionModel?(sessionId: string, request: { systemPrompt: string; prompt: string; signal?: AbortSignal; purpose?: string; timeoutMs?: number; maxTokens?: number; onText?: (delta: string) => void; model?: 'other' | 'own' | import('@nexgile/shared/threads/run-models').RunModel; onCost?: (usd: number, model?: string) => void }): Promise<string>
  /** ART-76: an artifact page's `ai.complete` on the person's model connection; null with none set up. */
  askArtifactModel?(request: { workspaceRootPath: string; sessionId?: string; systemPrompt: string; prompt: string; maxTokens: number; signal?: AbortSignal }): Promise<{ text: string; inputTokens?: number; outputTokens?: number } | null>
  /**
   * `/goal` (MSH-09) set from outside the chat (a thread started for a goal, or the person's /goal in
   * a thread's pane): the session's goal, with its "Goal set" line in the chat. Throws when the
   * condition is empty or too long.
   */
  setSessionGoal?(sessionId: string, condition: string): void
  addMessageAnnotation(sessionId: string, messageId: string, annotation: AnnotationV1): void
  /** The person adds an emoji reaction to a message, or takes back one they gave */
  toggleMessageReaction(sessionId: string, messageId: string, emoji: string, person?: import('@nexgile/core').MessageAuthor): Promise<void>
  removeMessageAnnotation(sessionId: string, messageId: string, annotationId: string): void
  /** Editor commands (MSH-09): `/btw`, `/context`, `/goal`, `/batch`, `/import`, `/migrate-to-skills` */
  runEditorCommand<K extends import('@nexgile/shared/protocol').EditorCommandRequest['kind']>(
    sessionId: string,
    request: Extract<import('@nexgile/shared/protocol').EditorCommandRequest, { kind: K }>,
    by?: string,
  ): Promise<import('@nexgile/shared/protocol').EditorCommandResultMap[K]>
  /** Per-prompt checkpoints (KR-107/108), in transcript order. */
  listSessionCheckpoints(sessionId: string): Promise<import('@nexgile/shared/protocol').SessionCheckpoint[]>
  /** The newest message a person sent in the chat, also one that waits: what Restore and Edit compare before they cut. */
  lastPromptId(sessionId: string): Promise<string | undefined>
  previewCheckpointRestore(sessionId: string, messageId: string): Promise<import('@nexgile/shared/protocol').CheckpointRestorePreview>
  /** KR-107: files and conversation back to just before this prompt. */
  /** `files: false` (THR-12 Conversation only, or a thread whose worktree git already put back): the conversation alone. */
  /** `keepUndo` (THR-12): keep what **Undo rewind** needs to put the conversation back, until `dropCheckpointRestoreUndo`. */
  restoreCheckpoint(sessionId: string, messageId: string, options?: { files?: boolean; keepUndo?: boolean; prompt?: false; stopReply?: true; by?: string }): Promise<import('@nexgile/shared/protocol').CheckpointRestoreOutcome>
  editCheckpointMessage(sessionId: string, messageId: string, text: string, author?: import('@nexgile/core').MessageAuthor): Promise<import('@nexgile/shared/protocol').CheckpointRestoreOutcome>
  /** THR-12: whether the last `keepUndo` restore can still be undone (the conversation has not moved on). */
  canUndoCheckpointRestore(sessionId: string): Promise<boolean>
  /** THR-12: **Undo rewind**: the conversation and the backend's context back as before the last `keepUndo` restore. */
  undoCheckpointRestore(sessionId: string): Promise<{ restoredMessageCount: number }>
  /** THR-12: lets go of what an undo would need (the dropped turns' checkpoints too). */
  dropCheckpointRestoreUndo(sessionId: string): Promise<void>
  /** KR-108: undo the latest turn's file changes. */
  revertLatestTurn(sessionId: string, options?: { includeLater?: boolean; messageId?: string }): Promise<import('@nexgile/shared/protocol').CheckpointRestoreOutcome>
  updateMessageAnnotation(
    sessionId: string,
    messageId: string,
    annotationId: string,
    patch: Partial<AnnotationV1>,
  ): void

  // ---------------------------------------------------------------------------
  // Permissions & credentials
  // ---------------------------------------------------------------------------

  /**
   * Answer a pending permission prompt. False when it isn't pending (already answered elsewhere)
   * or the agent is gone. A delivered answer is announced to every client as `permission_answered`.
   */
  respondToPermission(
    sessionId: string,
    requestId: string,
    allowed: boolean,
    alwaysAllow: boolean,
    options?: PermissionResponseOptions,
  ): boolean
  /**
   * A saved rule stopped allowing something: the workspace's open chats forget what "Always Allow"
   * answers stored in them, or they would go on without asking until they are opened again.
   */
  forgetAllowedCalls(workspaceId: string): void
  respondToCredential(sessionId: string, requestId: string, response: CredentialResponse): Promise<boolean>
  /** Answer an MCP server's request for input (MCP-07) */
  respondToMcpElicitation(sessionId: string, requestId: string, answer: McpElicitationAnswer): boolean
  respondToUserQuestion(sessionId: string, requestId: string, answer: import('@nexgile/shared/protocol').UserQuestionAnswer, note?: string, by?: string): boolean
  getSessionPermissionModeState(sessionId: string): PermissionModeState | null

  // ---------------------------------------------------------------------------
  // Plans
  // ---------------------------------------------------------------------------

  setPendingPlanExecution(sessionId: string, planPath: string, draftInputSnapshot?: string): Promise<void>
  markPendingPlanExecutionDispatched(sessionId: string): Promise<boolean>
  clearPendingPlanExecution(sessionId: string): Promise<void>
  getPendingPlanExecution(sessionId: string): { planPath: string; draftInputSnapshot?: string; awaitingCompaction: boolean; executionDispatched: boolean } | null
  markCompactionComplete(sessionId: string): Promise<void>

  /**
   * Send the plan-approval "I approve this plan, please execute it" message
   * to the session as if the user had clicked "Accept plan" in the desktop UI.
   * If the session is in Explore (safe) mode, also switches it to allow-all
   * so the plan can actually run without per-tool prompts.
   *
   * Lets callers other than the plan card (e.g. automations) produce the same
   * server-side effect as the desktop accept button. Resolves once the message
   * is admitted (see admitMessage), not after the plan has run.
   */
  choosePlanExit(sessionId: string, messageId: string, choice: 'implement' | 'refine' | 'fresh', review?: { feedback?: string; comments?: Array<{ quote: string; comment: string }> }): void
  editPlanPreview(sessionId: string, request: Extract<import('@nexgile/shared/protocol').SessionCommand, { type: 'planPreviewEdit' }>): Promise<import('@nexgile/shared/protocol').PlanPreviewEditResult>
  acceptPlan(sessionId: string, planPath?: string): Promise<void>

  // ---------------------------------------------------------------------------
  // Sharing
  // ---------------------------------------------------------------------------


  // ---------------------------------------------------------------------------
  // Export / Import
  // ---------------------------------------------------------------------------

  /**
   * Export a session as a portable bundle.
   * Flushes pending writes, serializes session data + files.
   * Session must be stopped before export.
   */
  exportSession(sessionId: string, workspaceId: string): Promise<SessionBundle | null>

  /**
   * Export a session as a summary-based payload for cross-server transfer.
   * Generates a mini-model summary instead of shipping the full transcript.
   */
  exportRemoteSessionTransfer(
    sessionId: string,
    workspaceId: string,
  ): Promise<import('@nexgile/shared/protocol').RemoteSessionTransferPayload | null>

  /** CLI-5: reads a chat that goes on at another computer; null when there is none here. */
  chatToMove(sessionId: string, workspaceId: string, options?: { isLook?: boolean }): Promise<import('../sessions/session-manager/moves').ChatToMove | null>

  /** CLI-6: lets the agent end its step and stops it then, or stops it now; null: it may go on. True once it does nothing. */
  endStep(sessionId: string, how: 'after_step' | 'now' | null): Promise<boolean>

  /** The folders in which a chat works; null when there is no such chat here. */
  foldersOfChat(sessionId: string, workspaceId: string): string[] | null

  /** Makes the chat that came from another computer; it shows once everything is written. */
  makeMovedChat(workspaceId: string, chat: import('../chat-moves/take').NewChat, personId?: string): Promise<void>
  /** Whether a chat has all that this move brought. */
  hasMovedChat(sessionId: string, moveId: string): boolean

  /** CLI-6: the chat here that has a move in common with one that comes; what came is put to it, or thrown away. */
  partnerOfMoves(workspaceId: string, moves: NonNullable<import('@nexgile/shared/chat-moves/types').PackedChat['moves']>): Promise<import('../chat-moves/take').Partner | null>
  joinMovedChat(workspaceId: string, chat: import('../chat-moves/take').MoreOfChat): Promise<void>
  forgetMove(sessionId: string, moveId: string): Promise<void>
  /** Says in a chat that went on here that the other half of it came as a chat of its own. */
  tellBeside(sessionId: string, mark: import('@nexgile/core/types').ChatMoveMark): Promise<void>

  /** Keeps with a chat that it went on elsewhere; null takes the mark away. It ends when that is on the disk. */
  markChatMoved(sessionId: string, moveId: string, mark: import('@nexgile/core/types').ChatMoveMark | null): Promise<void>

  /**
   * Import a session bundle into a target workspace.
   * Creates session directory, writes JSONL + files, registers in memory.
   * Returns the new session ID and any compatibility warnings.
   */
  importSession(
    workspaceId: string,
    bundle: SessionBundle,
    mode: DispatchMode,
  ): Promise<{ sessionId: string; warnings?: string[] }>

  /**
   * Import a summary-based remote transfer payload into a target workspace.
   */
  importRemoteSessionTransfer(
    workspaceId: string,
    payload: import('@nexgile/shared/protocol').RemoteSessionTransferPayload,
  ): Promise<import('@nexgile/shared/protocol').ImportRemoteSessionTransferResult>

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  getSessionPath(sessionId: string): string | null
  refreshTitle(sessionId: string): Promise<{ success: boolean; title?: string; error?: string }>
  refreshBadge(): void
  /** CLI-8: the icon shows how many chats and threads wait for the person, everywhere; null: how many chats have something new, as before. */
  countOnIcon?(waiting: number | null): void
  getUnreadSummary(): UnreadSummary

  // ---------------------------------------------------------------------------
  // Workspace
  // ---------------------------------------------------------------------------

  getWorkspaces(): Workspace[]
  /** Return client-safe workspace list (no rootPath) for remote clients. */
  getWorkspacesInfo(): WorkspaceInfo[]
  setupConfigWatcher(workspaceRootPath: string, workspaceId: string): void
  /** Project MCP servers (MCP-03): folders of the workspace that declare servers, with their approval. */
  listProjectMcpStates(workspaceId: string, workspaceRootPath: string): import('@nexgile/shared/mcp-config').ProjectMcpState[]
  /** Approve a folder's project MCP servers as they are now, or keep them disabled. */
  decideProjectMcp(workspaceId: string, workspaceRootPath: string, projectRoot: string, decision: 'approve' | 'disable'): Promise<import('@nexgile/shared/mcp-config').ProjectMcpState>
  /** Re-read a folder's project MCP files now (after the app wrote one). */
  syncProjectMcp(workspaceId: string, workspaceRootPath: string, projectRoot: string): Promise<import('@nexgile/shared/mcp-config').ProjectMcpState>
  /** Watch a folder's project MCP files (default: the workspace's default folder) and sync them now. */
  watchProjectMcp(workspaceId: string, workspaceRootPath: string, projectRoot?: string | null): import('@nexgile/shared/mcp-config').ProjectMcpState
  /** The folder whose project MCP files a session uses. */
  getSessionProjectRoot(sessionId: string): string | null
  /** Rebuild the sources of every idle session with an agent in a workspace (MCP-04's switches). */
  reloadSourcesForWorkspace(workspaceRootPath: string): Promise<void>
  /**
   * Manually notify the ConfigWatcher of a file change.
   * Workaround for Bun's fs.watch on Linux not detecting atomic renames.
   */
  notifyConfigFileChange(workspaceRootPath: string, relativePath: string): void

  /**
   * Request a (re)capture of a page's preview poster. No-op unless a capturer
   * was injected (Electron main only); headless/WebUI hosts fall back to the
   * placeholder tile.
   */
  enqueuePageThumbnail(workspaceId: string, workspaceRootPath: string, slug: string): void
  /** ART-08: what the server knows about a session for artifact provenance; null for an unknown session. */
  getArtifactSessionFacts(sessionId: string): import('../artifacts/provenance').ArtifactSessionFacts | null

  // ---------------------------------------------------------------------------
  // Server-level observability
  // ---------------------------------------------------------------------------

  /** Count of sessions with active backend processes. Pass workspaceId to scope. */
  getActiveSessionCount(workspaceId?: string): number
  /** Automation summary for a workspace (count of configured automations + scheduler state). */
  getWorkspaceAutomationSummary(workspaceId: string): { automationCount: number; schedulerRunning: boolean }
  /** Active sessions across all workspaces (sessions with running backend processes). */
  getActiveSessionsInfo(): ActiveSessionInfo[]

  // ---------------------------------------------------------------------------
  // Auth
  // ---------------------------------------------------------------------------

  reinitializeAuth(connectionSlug?: string): Promise<void>
  /**
   * Push runtime updates (e.g. capability toggles) to every active session
   * that uses the given connection. Backstopped by the lazy refresh path in
   * `getOrCreateAgent`.
   */
  refreshConnectionRuntime(connectionSlug: string): Promise<void>
  recoverRemovedConnection(connectionSlug: string): Promise<void>
  refreshDefaultSessionModels(sessionId?: string, workspaceId?: string): Promise<void>
  completeAuthRequest(sessionId: string, result: AuthResult): Promise<void>
  /**
   * After a successful OAuth sign-in for a source, complete the auth request of every session
   * in the workspace waiting on it and resume each one. `boundRequests` are the cards that
   * started or joined the sign-in. Returns the ids of the sessions it resumed.
   */
  completeAuthRequestsForSource(
    workspaceId: string,
    sourceSlug: string,
    result: { email?: string; workspace?: string },
    boundRequests?: Array<{ sessionId: string; authRequestId: string }>,
  ): string[]
  executePromptAutomation(input: ExecutePromptAutomationInput): Promise<{ sessionId: string }>
  /** THR-20: one run of a scheduled task now (Run now, a wake link); a project's starts a thread while Threads is on. */
  runScheduledTask?(input: RunScheduledTaskInput): Promise<RunScheduledTaskResult>
  /**
   * AUT-1: starts the runs that things from outside asked for (`TaskStart[]`, as the platform hands them over), in their order and each
   * start once. A start that has no result in the answer is not settled yet: the platform hands it over again.
   */
  startTasks?(workspaceId: string, starts: unknown): Promise<import('@nexgile/shared/threads/task-starts').TaskStartsAnswer>
  /** AUT-4: asks the scripts that look at what came in for tasks (`TaskCheckRun[]`); every message has an answer, also when its script failed. */
  checkStarts?(workspaceId: string, runs: unknown): Promise<{ results: import('@nexgile/shared/threads/task-starts').TaskCheckSaid[] }>
  /** AUT-5: what a task may use at most and what it used; null when it is gone. */
  getTaskLimits?(workspaceId: string, taskId: unknown): Promise<import('@nexgile/shared/automations/task-limits').TaskLimitsView | null>
  setTaskLimits?(workspaceId: string, taskId: unknown, limits: unknown, from: unknown): Promise<import('@nexgile/shared/automations/task-limits').TaskLimitsView>
  raiseTaskLimits?(workspaceId: string, taskId: unknown, raised: unknown, by?: string): Promise<import('@nexgile/shared/automations/task-limits').TaskLimitsView>
  /** AUT-5: whether the owner's **Test** of a task may run now: it counts as any other start. Null: the automation has no limits. */
  admitTaskTest?(workspaceId: string, taskId: string): Promise<import('@nexgile/shared/automations/task-ledger').Admission | null>
  /** AUT-5: threads of a project changed: its tasks may have room again. */
  threadsOfTasksChanged?(workspaceId: string, projectId: string): void
}

export interface RunScheduledTaskInput {
  workspaceId: string
  taskId: string
  /** `schedule`: its time came while the task was full, and it waited (AUT-5). */
  trigger: 'schedule' | 'run_now' | 'wake_link' | 'github' | 'start'
  /** A wake link's text from the script. */
  text?: string
  event?: import('@nexgile/shared/threads/github-events').GitHubEvent
  /** AUT-1: what came in from outside, for a `start` run */
  start?: import('@nexgile/shared/threads/task-starts').TaskStart
  /** AUT-5: the id of a start that waited for the task's limits */
  waited?: string
}

export interface RunScheduledTaskResult {
  threadId?: string
  /** The project of `threadId` */
  projectId?: string
  sessionId?: string
  skipped?: string
  /** AUT-5: `skipped` because of a limit of the task. `waits`: the start is kept, and begins by itself when there is room. */
  limit?: { by: import('@nexgile/shared/automations/task-limits').TaskLimitName; until: string | null; waits: boolean }
  /** The run went to a thread that was there before */
  continued?: true
  /** The same start had its run already */
  repeated?: true
  /** AUT-3: the same event of GitHub starts the task on its other way at this moment: ask again */
  underWay?: true
}

/**
 * Input for executePromptAutomation. Options-object form replaces the
 * previous positional-args signature once the param list grew past
 * readability — new optional fields (thinkingLevel, future cwd/permissions
 * overrides) can be added without churn at every call site.
 */
export interface ExecutePromptAutomationInput {
  workspaceId: string
  workspaceRootPath: string
  prompt: string
  labels?: string[]
  /** Bind the new session to this project (it starts in the project's working directory). */
  projectId?: string
  permissionMode?: PermissionMode
  mentions?: string[]
  llmConnection?: string
  model?: string
  /** Override the workspace default thinking level for the spawned session. */
  thinkingLevel?: ThinkingLevel
  automationName?: string
  /** Matcher id of the automation (stored on the session for the loop guard). */
  automationId?: string
  /** Event that fired the automation. */
  triggerEvent?: string
  /** Chain depth of the new session (see `automationLoopGuard`); 1 when omitted. */
  chainDepth?: number
  /** AUT-1: the platform's id of what came in and started it. With `waitForCompletion: false` the call then returns once the prompt is on the disk. */
  startId?: string
  /** AUT-5: the start that waited for the limits of the task; as with `startId` the chat has its task when this returns. */
  waited?: string
  /** AUT-5: what the run may cost, in US dollars. */
  costLimitUsd?: number
  /** The session is made; its prompt is not sent yet. */
  onCreated?: (sessionId: string) => void
  /**
   * Working directory of the new session (hooks run their agent action in the
   * hook's project root). Workspace default when omitted.
   */
  workingDirectory?: string
  /**
   * When `false`, `executePromptAutomation` returns as soon as the session is
   * created and the prompt is dispatched, instead of awaiting the whole turn.
   * Used by the automation **Test** action so a long run (tools / >30s output)
   * doesn't trip the RPC client timeout (craft-agents-oss#943). The session
   * still streams live and run errors are logged. Defaults to awaiting completion.
   */
  waitForCompletion?: boolean
}
