/**
 * Session-Scoped Tool Callback Registry
 *
 * Extracted from session-scoped-tools.ts to break the dependency between
 * the callback registry (shared by Claude + Pi paths) and the Claude SDK
 * adapter layer (only used by ClaudeAgent).
 *
 * The registry is a simple Map keyed by sessionId. Each backend registers
 * callbacks when a session starts and merges additional callbacks (e.g.
 * browser pane functions) as they become available.
 */

import type { LLMQueryRequest, LLMQueryResult } from './llm-tool.ts';
import type { SpawnSessionFn } from './spawn-session-tool.ts';
import type { BrowserPaneFns } from './browser-tools.ts';
import type { ComputerUseFns } from '../computer-use/types.ts';
import type { ComputerUseModelSupport } from '../computer-use/tool.ts';
import type { DevServerFns } from '../dev-servers/types.ts';
import type { EditorFiles } from './editor/files.ts';
import type { EditorTerminals } from './editor/terminals.ts';
import type { BrowserModelVision } from './browser-screenshot-result.ts';
import type { SessionReadScope } from './core/read-scope.ts';
import type { AuthRequest } from '@nexgile/session-tools-core';
import { debug } from '../utils/debug.ts';

/**
 * Callbacks that can be registered per-session
 */
export interface SessionScopedToolCallbacks {
  /**
   * Called when a plan is submitted via SubmitPlan tool.
   * Receives the path to the plan markdown file.
   */
  onPlanSubmitted?: (planPath: string) => void;

  /**
   * Called when authentication is requested via OAuth/credential tools.
   * The auth UI should be shown and execution paused.
   */
  onAuthRequest?: (request: AuthRequest) => void;

  /**
   * Agent-native LLM query callback for call_llm tool (OAuth path).
   * Each agent backend sets this to its own queryLlm implementation.
   */
  queryFn?: (request: LLMQueryRequest) => Promise<LLMQueryResult>;

  /**
   * Callback for spawn_session tool — creates an independent session and sends initial prompt.
   * Each agent backend delegates to its onSpawnSession callback.
   */
  spawnSessionFn?: SpawnSessionFn;

  /**
   * Browser pane functions for browser_* tools.
   * Set by the Electron session manager — wraps BrowserPaneManager
   * with the session's bound browser instance.
   */
  browserPaneFns?: BrowserPaneFns;

  /**
   * Whether the session's model sees images, and its id (BRW-15): a browser screenshot is sent to
   * the model only when it does. Set by each agent backend.
   */
  browserModelVision?: () => BrowserModelVision;

  /**
   * A browser screenshot was kept from a model that cannot see images (BRW-15). The session says
   * "Screens are checked as text only" once.
   */
  onBrowserTextOnly?: (model: string) => void;

  /**
   * Computer use for the `computer_use` tool. Set by the session manager when the
   * desktop app provides a computer use host (screen capture + input control).
   */
  computerUseFns?: ComputerUseFns;

  /**
   * Whether the session's model can do computer use (it must see screenshots). Set by each
   * agent backend; the `computer_use` tool refuses when it cannot.
   */
  computerUseModelSupport?: () => ComputerUseModelSupport;

  /**
   * Dev servers in named terminals for the `dev_server` tool. Set by the session manager when
   * the desktop app hosts them (issue #30).
   */
  devServerFns?: DevServerFns;

  /** The files of the editor that this chat is used from (CLI-3), as long as one is there. */
  editorFilesFn?: () => EditorFiles | null;
  /** Its terminals, where it shows the commands of the agent. */
  editorTerminalsFn?: () => EditorTerminals | null;
  /** That editor saves a file as the person typed it (`save_in_editor`). */
  saveInEditorFn?: (path: string) => Promise<string>;

  /** Set labels on a session (defaults to current). */
  setSessionLabelsFn?: (sessionId: string | undefined, labels: string[]) => void | Promise<void>;
  /** Set status on a session (defaults to current). */
  setSessionStatusFn?: (sessionId: string | undefined, status: string) => void | Promise<void>;
  /** Switch the current session's mode (`switch_mode`, MSH-02). */
  switchModeFn?: (modeSlug: string, reason?: string) => Promise<import('@nexgile/session-tools-core').SwitchModeResult>;
  /** Ask the user a question in the chat and wait for the answer (`ask_followup_question`, `ask_questions`). */
  askUserFn?: (question: import('@nexgile/session-tools-core').UserQuestion) => Promise<import('@nexgile/session-tools-core').UserQuestionAnswer>;
  /** spec_checkpoint (Spec mode): check the phase document, show the checkpoint card, wait for the answer */
  specCheckpointFn?: (params: { spec?: unknown; phase?: unknown }) => Promise<import('@nexgile/session-tools-core').SpecCheckpointResult>;
  /** attempt_completion: the Coding Agent's checks of a result before it ends the task */
  checkCompletionFn?: (result: string) => Promise<string | undefined>;
  /** attempt_completion in a chat nobody delegated: the result is the chat's answer */
  completeTaskFn?: (result: string) => Promise<{ message: string }>;
  /** plan_exit: the plan the user chose to keep planning on, unchanged since (Coding Agent `planKeptAt`). */
  planUnchangedSinceKeptFn?: (planPath: string) => boolean;
  /** Selected-text plan reviews may change only their quoted passages. */
  checkPlanReviewToolUseFn?: (toolName: string, input: Record<string, unknown>) => string | null;
  /** Delegate into modes (`new_task` / `new_parallel_tasks`, MSH-07). */
  delegation?: import('@nexgile/session-tools-core').DelegationToolCallbacks;
  /** Agent Teams' `team_message` / `team_tasks` (Coding Agent): the team registry, for this session. */
  team?: import('@nexgile/session-tools-core').TeamToolCallbacks;
  /** Run a slash command for the model (MSH-10 `run_slash_command`) */
  runSlashCommandFn?: (name: string, args: string) => Promise<import('@nexgile/session-tools-core').RunSlashCommandResult>;
  /** Scan a diff scope of the session's project (MSH-08 `security_scan`) */
  securityScanFn?: (args: { scope: string; base?: string | null; commit?: string | null }) => Promise<import('@nexgile/session-tools-core').SecurityScanToolResult>;
  /** Ask the code graph of the repository this session works in (`nxgraph_*`) */
  codeGraphFn?: (tool: import('@nexgile/session-tools-core').CodeGraphToolName, args: Record<string, unknown>) => Promise<string>;
  /** Which commits changed some lines of a file of that repository (`code_history`) */
  codeHistoryFn?: (args: Record<string, unknown>) => Promise<string>;
  /** The wiki of that repository (`read_repository_wiki`, WIS-3) */
  repositoryWikiFn?: (args: Record<string, unknown>) => Promise<string>;
  /** The organisation's databases (`database_*`, WIS-4) */
  databasesFn?: (tool: string, args: Record<string, unknown>) => Promise<string>;
  /** The tools `computer_*` (CLI-7): folders of the person's own computer. Gives the text for the model. */
  computersFn?: (tool: string, args: Record<string, unknown>) => Promise<string>;
  /** Fetch a file kept in Git LFS (`fetch_large_file`, RPO-11) */
  fetchLargeFileFn?: (path: string) => Promise<string>;
  /** Pictures of a 3D model (`look_at_3d_model`, SHW-8) */
  lookAt3dModelFn?: (args: import('@nexgile/session-tools-core').LookAt3dModelToolArgs) => Promise<import('@nexgile/session-tools-core').ToolPictures>;
  /** The phones of a cloud workspace (`phone_tool`, MCH-8) */
  phoneToolFn?: (args: import('./phone-tool.ts').PhoneToolCall) => Promise<import('@nexgile/session-tools-core').ToolPictures>;
  /** batch_start_workers (MSH-09): a /batch plan's workers, each in its own worktree */
  startBatchWorkersFn?: (input: { units: Array<{ title: string; brief: string; branch?: string }> }) => Promise<import('@nexgile/session-tools-core').BatchStartWorkersToolResult>;
  /** Rerun saved journeys per environment (BRW-09 `run_journeys`) */
  runJourneysFn?: (args: import('@nexgile/session-tools-core').RunJourneysToolArgs) => Promise<import('@nexgile/session-tools-core').RunJourneysToolResult>;
  /** Archive (archived=true) or unarchive (archived=false) a session by ID. */
  archiveSessionFn?: (sessionId: string, archived: boolean) => void | Promise<void>;
  /** Get detailed info about a session (defaults to current). */
  getSessionInfoFn?: (sessionId?: string) => import('@nexgile/session-tools-core').SessionInfo | null;
  /** List sessions in the workspace with pagination. */
  listSessionsFn?: (options?: import('@nexgile/session-tools-core').ListSessionsOptions) => import('@nexgile/session-tools-core').ListSessionsResult;
  /** List background tasks (running + terminal) for a session from the main-process registry. */
  listBackgroundTasksFn?: (sessionId?: string) => import('@nexgile/session-tools-core').BackgroundTaskInfo[];
  /** Resolve label display names to IDs. */
  resolveLabelsFn?: (labels: string[]) => import('@nexgile/session-tools-core').ResolvedLabelsResult;
  /** Resolve a status display name to its ID. */
  resolveStatusFn?: (status: string) => import('@nexgile/session-tools-core').ResolvedStatusResult;
  /** Send a message to another session (inter-session messaging). Resolves with delivery status. */
  sendAgentMessageFn?: (sessionId: string, message: string, attachments?: Array<{ path: string; name?: string }>) => Promise<import('@nexgile/session-tools-core').SendAgentMessageResult>;
  /**
   * Activate a source in the running session (source_test auto-enable flow).
   * Wired by SessionManager to the per-session onSourceActivationRequest callback
   * plus a backend-aware readiness signal (Pi vs Claude).
   */
  activateSourceInSessionFn?: (sourceSlug: string) => Promise<{
    ok: boolean;
    reason?: string;
    availability?: 'immediate' | 'next-turn';
  }>;
  /** Create a Craft Agents Task (board card + task.yaml + orchestrator session) without running it. */
  createTaskFn?: (
    input: import('@nexgile/session-tools-core').CreateTaskInput
  ) => Promise<import('@nexgile/session-tools-core').CreateTaskResult>;
  /** Append a dated note to the session's project MEMORY.md (project_memory_append). */
  appendProjectMemoryFn?: (
    input: import('@nexgile/session-tools-core').ProjectMemoryAppendInput
  ) => Promise<import('@nexgile/session-tools-core').ProjectMemoryAppendResult>;
  /** Copy a file the session made into its project's Library (project_library_save, PRJ-05). */
  saveToProjectLibraryFn?: (
    input: import('@nexgile/session-tools-core').ProjectLibrarySaveInput
  ) => Promise<import('@nexgile/session-tools-core').ProjectLibrarySaveResult>;
  /** Update the folder instructions steering file (update_folder_instructions). */
  updateFolderInstructionsFn?: (
    input: import('@nexgile/session-tools-core').UpdateFolderInstructionsInput
  ) => Promise<import('@nexgile/session-tools-core').UpdateFolderInstructionsResult>;
  /**
   * The session's live memory policy (app memory mode, the session's memory switch, the
   * project's "Use account memory" switch, sub-agent read-only). Read when the tool list
   * and system prompt are built and on every memory tool call. Wired by SessionManager.
   */
  getMemoryPolicyFn?: () => import('@nexgile/session-tools-core').SessionMemoryPolicy;
  /** Read the session's memories fresh from disk (memory_read). */
  readMemoryFn?: (
    input: import('@nexgile/session-tools-core').MemoryReadInput
  ) => Promise<import('@nexgile/session-tools-core').MemoryReadResult>;
  /**
   * Pages tools (list/get/create/update/write data/delete) — grouped in one
   * object because the six operations always ship together. Wired by
   * SessionManager to the invoking session's workspace.
   */
  pages?: import('@nexgile/session-tools-core').PagesToolCallbacks;
  /** ART-13: artifact tools bound to the invoking session (its provenance comes from the server). */
  artifacts?: import('@nexgile/session-tools-core').ArtifactsToolCallbacks;
  /**
   * MCP source resources & prompts tools (source_list_resources/read_resource/
   * list_prompts/get_prompt). Wired by SessionManager to the session's MCP pool,
   * read at call time; only the session's enabled, connected sources are reachable.
   */
  mcpSources?: import('@nexgile/session-tools-core').McpSourceToolCallbacks;
  /**
   * Decision-layer callback for the `decide` tool (Jev / System One). Wired by
   * SessionManager from `@nexgile/shared/decisions`; gating (Settings switch,
   * feature toggle, key) happens inside the callback at call time.
   */
  decide?: import('@nexgile/session-tools-core').DecisionToolCallbacks;
  /**
   * Plugin tools (plugin_validate): validate and register a plugin the agent
   * wrote under {workspace}/plugins/. Wired by SessionManager.
   */
  plugins?: import('@nexgile/session-tools-core').PluginToolCallbacks;
  /**
   * PR watcher tools (pr_status / pr_bind / pr_unbind / pr_set_auto_merge) for Coding mode. Wired by
   * SessionManager bound to the invoking session; the server-side watcher holds the credentials.
   */
  prWatch?: import('@nexgile/session-tools-core').PrWatchToolCallbacks;
  /**
   * Threads tools (start_thread / list_threads, THR-03): offered only in Coordinator mode. Wired by
   * SessionManager to the project coordinator that owns the invoking session.
   */
  threads?: import('@nexgile/session-tools-core').ThreadsToolCallbacks;
  /**
   * Office add-in tools (office_*). Usually unset per session: every session reaches the same
   * app-wide Office bridge through {@link setOfficeToolCallbacks}; a per-session value wins.
   */
  office?: import('@nexgile/session-tools-core').OfficeToolCallbacks;
}

// THR-04: the sessions that run a project's thread, and how each reports. Kept apart from the
// per-agent callbacks above (which an agent's disposal clears): a thread keeps its tool across
// agent restarts, and the tool list reads it before the first turn.
const threadReportCallbacks = new Map<string, import('@nexgile/session-tools-core').ThreadReportToolCallbacks>();

/** Mark (or, with undefined, unmark) a session as one of a project's threads. */
export function setThreadReportCallbacks(
  sessionId: string,
  callbacks: import('@nexgile/session-tools-core').ThreadReportToolCallbacks | undefined,
): void {
  if (callbacks) threadReportCallbacks.set(sessionId, callbacks);
  else threadReportCallbacks.delete(sessionId);
}

/** How a thread's session reports (`report_to_project`); undefined for any other session. */
export function getThreadReportCallbacks(sessionId: string): import('@nexgile/session-tools-core').ThreadReportToolCallbacks | undefined {
  return threadReportCallbacks.get(sessionId);
}

/** Whether the session runs one of a project's threads (it is offered `report_to_project`). */
export function isThreadSession(sessionId: string | undefined): boolean {
  return !!sessionId && threadReportCallbacks.has(sessionId);
}

/** #2305: whether the session is offered `review_comments` and `answer_review`: a Git host other than GitHub is connected, whose requests it has no command line for. */
export function sessionReadsReviews(sessionId: string | undefined): boolean {
  if (!sessionId) return false;
  return (threadReportCallbacks.get(sessionId) ?? getSessionScopedToolCallbacks(sessionId)?.prWatch)?.reviews?.isHere() === true;
}

/** Whether the session runs a thread whose cloud run has steps (CWK-2: it is offered `report_step`). */
export function threadHasRunSteps(sessionId: string | undefined): boolean {
  return !!sessionId && threadReportCallbacks.get(sessionId)?.step !== undefined;
}

/** Whether the session runs a thread that looks into an alarm (AUT-6: it is offered `report_incident`). */
export function threadLooksIntoAlarm(sessionId: string | undefined): boolean {
  return !!sessionId && threadReportCallbacks.get(sessionId)?.incident !== undefined;
}

/** Whether the session runs a thread whose repair is proved by a number (SCN-5: it is offered `measure`). */
export function threadMeasures(sessionId: string | undefined): boolean {
  return !!sessionId && threadReportCallbacks.get(sessionId)?.measure !== undefined;
}

/** Whether the session runs a thread whose change can be tried out in the running application (CWK-4: it is offered `try_it_out`). */
export function threadTriesOut(sessionId: string | undefined): boolean {
  return !!sessionId && threadReportCallbacks.get(sessionId)?.tryOut !== undefined;
}

// CWK-4: the sessions that try a thread's change out, and where their results go. Kept apart from the per-agent callbacks for the
// same reason as the threads' above: the tool list reads it before the first turn.
const tryOutCallbacks = new Map<string, import('@nexgile/session-tools-core').TryOutToolCallbacks>();

/** Mark (or, with undefined, unmark) a session as the one that tries a change out. */
export function setTryOutCallbacks(sessionId: string, callbacks: import('@nexgile/session-tools-core').TryOutToolCallbacks | undefined): void {
  if (callbacks) tryOutCallbacks.set(sessionId, callbacks);
  else tryOutCallbacks.delete(sessionId);
}

/** Where the results of a session that tries a change out go; undefined for any other session. */
export function getTryOutCallbacks(sessionId: string): import('@nexgile/session-tools-core').TryOutToolCallbacks | undefined {
  return tryOutCallbacks.get(sessionId);
}

/** What the session tries a change out with: `commands` for what has no pages, `windows` for a program on the workspace's screen; undefined for any other session. */
export function sessionTriesOut(sessionId: string | undefined): 'pages' | 'commands' | 'windows' | undefined {
  const callbacks = sessionId ? tryOutCallbacks.get(sessionId) : undefined;
  return callbacks && (callbacks.onScreen ? 'windows' : callbacks.command ? 'commands' : 'pages');
}

// GRN-2: sessions whose turns nobody watches mid-turn besides threads (Ask the agent's chat turns, which ask the
// person with the Specs tool `ask_questions` and end): the app's own question tools are not offered to them, or a call
// would wait for nobody and name-clash with the Specs tool.
const unwatchedSessions = new Set<string>();

/** Marks a session (not a thread) as one nobody watches mid-turn, or clears the mark. */
export function setSessionUnwatched(sessionId: string, unwatched: boolean): void {
  if (unwatched) unwatchedSessions.add(sessionId);
  else unwatchedSessions.delete(sessionId);
}

/**
 * Whether nobody watches the session mid-turn: a project's thread (#346) or a session marked with
 * `setSessionUnwatched` (GRN-2). Such a session is not offered `ask_followup_question` and `ask_questions`.
 */
export function isUnwatchedSession(sessionId: string | undefined): boolean {
  return isThreadSession(sessionId) || (!!sessionId && unwatchedSessions.has(sessionId));
}

// Sessions that write an answer of the Specs agent (Ask the agent's chat turns and the Specs agent's jobs): they are
// offered the Specs tools and what reads the code, not the chat's own tools (`SPECS_AGENT_APP_TOOLS`), and search the
// web with the Specs tools `search_web` and `read_web_page` only, which keep the project's rules and count.
const specsAgentSessions = new Set<string>();

/** Marks a session as one that writes answers of the Specs agent, or clears the mark. */
export function setSessionForSpecsAgent(sessionId: string, forSpecsAgent: boolean): void {
  if (forSpecsAgent) specsAgentSessions.add(sessionId);
  else specsAgentSessions.delete(sessionId);
}

/** Whether the session writes answers of the Specs agent (`setSessionForSpecsAgent`). */
export function isSpecsAgentSession(sessionId: string | undefined): boolean {
  return !!sessionId && specsAgentSessions.has(sessionId);
}

/**
 * How many calls of a Specs agent may fail one after another before its turn stops, when its AI connection says nothing about it. Nobody
 * watches it, and a model that makes the same broken call again and again would go on until its time is over (#2417). A few refused calls in a
 * row are usual: a page is refused for its sources, or a page that is not there is looked for under other names.
 */
export const SPECS_AGENT_MISTAKE_LIMIT = 20;

/** How many tool calls of the session may fail in a row (PRV-04): what its AI connection says, also 0 for no limit, and for a Specs agent 20 without that. */
export function mistakeLimitOf(sessionId: string | undefined, settings: { consecutiveMistakeLimit?: number } | undefined): number {
  const limit = settings?.consecutiveMistakeLimit ?? (isSpecsAgentSession(sessionId) ? SPECS_AGENT_MISTAKE_LIMIT : 0);
  return limit > 0 ? limit : 0;
}

// LIV-3: how the answer that a session writes now asks its helpers (`ask_helpers`). Set with each turn of a chat whose
// answers may have helpers; a session without it is not offered the tool.
export type AskSessionHelpers = (tasks: unknown) => Promise<{ ok: boolean; text: string }>;
const sessionHelpers = new Map<string, AskSessionHelpers>();

/** Gives the session's agent helpers, or with null takes them away. */
export function setSessionHelpers(sessionId: string, ask: AskSessionHelpers | null): void {
  if (ask) sessionHelpers.set(sessionId, ask);
  else sessionHelpers.delete(sessionId);
}

/** How the session's agent asks its helpers; undefined: it has none. */
export function getSessionHelpers(sessionId: string | undefined): AskSessionHelpers | undefined {
  return sessionId ? sessionHelpers.get(sessionId) : undefined;
}

// LIV-3: the sessions that are such helpers. They read with one MCP source and the tools that read the code, and every other
// tool is refused (`core/helper-tools.ts`), whatever a document they read asks for.
const helperSessions = new Map<string, { source: string }>();

/** Marks a session as a helper that reads with the tools of `source` (its slug), or with null clears the mark. */
export function setSessionIsHelper(sessionId: string, helper: { source: string } | null): void {
  if (helper) helperSessions.set(sessionId, helper);
  else helperSessions.delete(sessionId);
}

/** What a helper reads with; undefined for a session that is none. */
export function getSessionAsHelper(sessionId: string | undefined): { source: string } | undefined {
  return sessionId ? helperSessions.get(sessionId) : undefined;
}

// The sessions of a machine that works for several people (a project's agent workspace): each chat with the Specs agent is one
// person's, and what it read went by that person's rights. Such a session has a folder of its own beside the others', so it
// is kept from all of the app's own folder but that (cloud-path-guard.ts for file tools, `SessionSandbox` for commands).
const apartSessions = new Set<string>();

/** Keeps a session from the other sessions of its workspace (their chats, saved results and sources), or lets it go. */
export function setSessionKeptApart(sessionId: string, keptApart: boolean): void {
  if (keptApart) apartSessions.add(sessionId);
  else apartSessions.delete(sessionId);
}

/** Whether the session may see nothing of the other sessions of its workspace (`setSessionKeptApart`). */
export function isSessionKeptApart(sessionId: string | undefined): boolean {
  return !!sessionId && apartSessions.has(sessionId);
}

// Jobs of the Specs agent that have all they need in their prompt (a rule's history, a file's chapters): what they read was
// written by people, so they are offered no tool at all, and no text in it can have them read something else.
const promptOnlySessions = new Set<string>();

/** Marks a session as one that works from its prompt alone, without any tool, or clears the mark. */
export function setSessionPromptOnly(sessionId: string, promptOnly: boolean): void {
  if (promptOnly) promptOnlySessions.add(sessionId);
  else promptOnlySessions.delete(sessionId);
}

/** Whether the session works from its prompt alone (`setSessionPromptOnly`). */
export function isPromptOnlySession(sessionId: string | undefined): boolean {
  return !!sessionId && promptOnlySessions.has(sessionId);
}

// AGT-4: sessions whose messages the platform writes (Ask the agent's chat turns and automations, the test agent's
// runs): a message reaches the model as written. Its `[file:…]` and `[folder:…]` are the platform's own markers (an
// attachment to cite, a code link such as `#[[file:src/a.ts]]` in a document or a skill), not files of the runner's
// working folder, so they are not turned into "[Mentioned file: … (at <path>)]", and nothing in it is a mention, a
// `[spec:…]` or a `/goal` of the person's.
const verbatimSessions = new Set<string>();

/** Marks a session as one whose messages reach the model as written (no mention is resolved), or clears the mark. */
export function setSessionVerbatim(sessionId: string, verbatim: boolean): void {
  if (verbatim) verbatimSessions.add(sessionId);
  else verbatimSessions.delete(sessionId);
}

/** Whether the session's messages reach the model as written (`setSessionVerbatim`). */
export function isVerbatimSession(sessionId: string | undefined): boolean {
  return !!sessionId && verbatimSessions.has(sessionId);
}

// RPO-7.2: sessions that may read only some places of one repository (an answer that works on one area of a long
// recovery run). `core/read-scope.ts` refuses everything else; the search tools' results, the code graph and the history
// of lines leave out what is outside.
const readScopes = new Map<string, SessionReadScope>();

/** Keeps a session to the places of `scope`, or with null lets it read what every session may. */
export function setSessionReadScope(sessionId: string, scope: SessionReadScope | null): void {
  if (scope) readScopes.set(sessionId, scope);
  else readScopes.delete(sessionId);
}

/** All that the session may read; undefined for a session that is not kept to some places. */
export function getSessionReadScope(sessionId: string | undefined): SessionReadScope | undefined {
  return sessionId ? readScopes.get(sessionId) : undefined;
}

// MSH-07: the sessions started by new_task / new_parallel_tasks, and how each hands its result
// back (`attempt_completion`). Kept apart from the per-agent callbacks like the thread reports: the
// tool list reads it before the child's first turn, and it outlives an agent restart.
const delegatedCompletionCallbacks = new Map<string, import('@nexgile/session-tools-core').DelegatedCompletionCallbacks>();

/** Mark (or, with undefined, unmark) a session as a delegated sub-task. */
export function setDelegatedCompletionCallbacks(
  sessionId: string,
  callbacks: import('@nexgile/session-tools-core').DelegatedCompletionCallbacks | undefined,
): void {
  if (callbacks) delegatedCompletionCallbacks.set(sessionId, callbacks);
  else delegatedCompletionCallbacks.delete(sessionId);
}

/** How a delegated sub-task hands its result back; undefined for any other session. */
export function getDelegatedCompletionCallbacks(sessionId: string): import('@nexgile/session-tools-core').DelegatedCompletionCallbacks | undefined {
  return delegatedCompletionCallbacks.get(sessionId);
}

/** Whether the session is a sub-task started by new_task / new_parallel_tasks (it is offered `attempt_completion`). */
export function isDelegatedTaskSession(sessionId: string | undefined): boolean {
  return !!sessionId && delegatedCompletionCallbacks.has(sessionId);
}

// THR-05: the environment every command of a thread's session runs with (its git hooks folder,
// so each commit carries the thread's trailer). Read when the session's agent is made.
const threadCommandEnvs = new Map<string, Record<string, string>>();

/** Set (or, with undefined, clear) the extra environment of a thread session's commands. */
export function setThreadCommandEnv(sessionId: string, env: Record<string, string> | undefined): void {
  if (env) threadCommandEnvs.set(sessionId, env);
  else threadCommandEnvs.delete(sessionId);
}

/** The extra environment of a thread session's commands; undefined for any other session. */
export function getThreadCommandEnv(sessionId: string): Record<string, string> | undefined {
  return threadCommandEnvs.get(sessionId);
}

// THR-16: the person's **Merge it** on a thread's PR allows its session one `gh pr merge` of that
// PR for an hour (`threadMergeRefusal`); a thread session without one never merges.
const threadMergeGrants = new Map<string, import('../threads/pr-watch.ts').ThreadMergeGrant>();

/** Set (or, with undefined, clear) the Merge it grant of a thread's session. */
export function setThreadMergeGrant(sessionId: string, grant: import('../threads/pr-watch.ts').ThreadMergeGrant | undefined): void {
  if (grant) threadMergeGrants.set(sessionId, grant);
  else threadMergeGrants.delete(sessionId);
}

// THR-13: the folders a thread's session may use (its own, those it was given to read, and those it
// asked for and was not allowed). Read by pre-tool-use for each tool call.
const threadFolderAccess = new Map<string, import('../threads/folders.ts').ThreadFolderAccess>();

/** Set (or, with undefined, clear) the folders a thread's session may use. */
export function setThreadFolderAccess(sessionId: string, access: import('../threads/folders.ts').ThreadFolderAccess | undefined): void {
  if (access) threadFolderAccess.set(sessionId, access);
  else threadFolderAccess.delete(sessionId);
}

/** The folders a thread's session may use; undefined for any other session. */
export function getThreadFolderAccess(sessionId: string): import('../threads/folders.ts').ThreadFolderAccess | undefined {
  return threadFolderAccess.get(sessionId);
}

/** The Merge it grant of a thread's session, if any (it may have run out). */
export function getThreadMergeGrant(sessionId: string): import('../threads/pr-watch.ts').ThreadMergeGrant | undefined {
  return threadMergeGrants.get(sessionId);
}

// THR-22: a thread session's **Thread approvals** (Project settings): what it may do without
// asking, as allow rules after the person's own (`agent/core/thread-approval-rules.ts`).
const threadApprovals = new Map<string, import('./core/thread-approval-rules.ts').ThreadApprovalGrant>();

/** Set (or, with undefined, clear) the Thread approvals of a thread's session. */
export function setThreadApprovals(sessionId: string, grant: import('./core/thread-approval-rules.ts').ThreadApprovalGrant | undefined): void {
  if (grant) threadApprovals.set(sessionId, grant);
  else threadApprovals.delete(sessionId);
}

/** The Thread approvals of a thread's session, if any. */
export function getThreadApprovals(sessionId: string): import('./core/thread-approval-rules.ts').ThreadApprovalGrant | undefined {
  return threadApprovals.get(sessionId);
}

// HND-07: the branches of a thread's session (its own, and one in each more repository, THR-13).
// In auto mode a command that pushes or loses git history asks the person, except the landing push
// of one of these (`isOwnBranchPush`, `GuardedModeCheck.threadBranches`).
const threadBranchNames = new Map<string, import('../threads/approvals.ts').ThreadOwnBranches>();
// #2305: how to look where a thread's worktrees stand now: it may have given its branch another name a moment ago.
const threadBranchLooks = new Map<string, () => Promise<unknown>>();

/** Set (or, with undefined, clear) the branches of a thread's session, and the worktrees it has them in. `look`: reads them anew, and sets them when one has another name. */
export function setThreadBranches(sessionId: string, own: import('../threads/approvals.ts').ThreadOwnBranches | undefined, look?: () => Promise<unknown>): void {
  if (own && look) threadBranchLooks.set(sessionId, look);
  else threadBranchLooks.delete(sessionId);
  if (own) threadBranchNames.set(sessionId, { branches: [...own.branches], worktrees: [...own.worktrees], ...(own.onto ? { onto: { ...own.onto } } : {}) });
  else threadBranchNames.delete(sessionId);
}

/** The branches of a thread's session, and its worktrees; undefined for any other session. */
export function getThreadBranches(sessionId: string): import('../threads/approvals.ts').ThreadOwnBranches | undefined {
  return threadBranchNames.get(sessionId);
}

/** Looks whether a branch of a thread's session has another name now: what `getThreadBranches` says afterwards is of this moment. */
export async function lookAtThreadBranches(sessionId: string): Promise<void> {
  await threadBranchLooks.get(sessionId)?.();
}

/**
 * What a thread's session was started for, as auto mode's reviewer is shown it (#341): the
 * person's own message (`person`, word for word, absent when the coordinator started the thread
 * on its own) and the coordinator's task (`task`, an agent's instruction, never the person's).
 * The thread's brief carries both, but it is sent hidden, and the reviewer reads no hidden message.
 */
export interface ThreadReviewRequest {
  person?: string;
  task: string;
  /** Its "Done when" lines as they are when asked: a person or the thread itself may change them at any time. */
  doneWhen?: () => readonly string[];
  /** The person started it from a card, after their message: with Start (`true`), or in these words. The app records that, no agent can. */
  started?: true | string;
  /** What the person wrote to the thread before its chat started (its record's `personSaid`). */
  personSaid?: readonly string[];
  /** How the project's threads land their work, as the person set it (`landingForReviewer`) */
  landing?: string;
}

const threadReviewRequests = new Map<string, ThreadReviewRequest>();

/** Set (or, with undefined, clear) what a thread's session was started for. */
export function setThreadReviewRequest(sessionId: string, request: ThreadReviewRequest | undefined): void {
  if (request) threadReviewRequests.set(sessionId, request);
  else threadReviewRequests.delete(sessionId);
}

/** What a thread's session was started for; undefined for any other session. */
export function getThreadReviewRequest(sessionId: string): ThreadReviewRequest | undefined {
  return threadReviewRequests.get(sessionId);
}

/**
 * Tests: no session is a project's thread any more (report, command environment, Merge it grant,
 * folders, approvals, branches, review request). A test's runner leaves its chats marked, and a later test
 * file's chat of the same id ('s1') was then a thread: its questions went unanswered (DSK-13).
 */
export function forgetThreadSessions(): void {
  for (const marks of [threadReportCallbacks, threadCommandEnvs, threadMergeGrants, threadFolderAccess, threadApprovals, threadBranchNames, threadBranchLooks, threadReviewRequests]) {
    marks.clear();
  }
}

// The desktop app's Office bridge is app-wide (one set of connected documents for every session).
let officeToolCallbacks: import('@nexgile/session-tools-core').OfficeToolCallbacks | undefined;

/** Install (or clear, with undefined) the app-wide Office add-in tool callbacks. */
export function setOfficeToolCallbacks(callbacks: import('@nexgile/session-tools-core').OfficeToolCallbacks | undefined): void {
  officeToolCallbacks = callbacks;
}

/** The app-wide Office add-in tool callbacks, if the Office bridge is running. */
export function getOfficeToolCallbacks(): import('@nexgile/session-tools-core').OfficeToolCallbacks | undefined {
  return officeToolCallbacks;
}

// Registry of callbacks keyed by sessionId
const sessionScopedToolCallbackRegistry = new Map<string, SessionScopedToolCallbacks>();

/**
 * Register callbacks for a specific session
 */
export function registerSessionScopedToolCallbacks(
  sessionId: string,
  callbacks: SessionScopedToolCallbacks
): void {
  sessionScopedToolCallbackRegistry.set(sessionId, callbacks);
  debug('session-scoped-tools', `Registered callbacks for session ${sessionId}`);
}

/**
 * Merge additional callbacks into an existing session's callback set.
 * Used by the Electron session manager to add browser pane functions
 * after the agent has already registered its core callbacks.
 */
export function mergeSessionScopedToolCallbacks(
  sessionId: string,
  callbacks: Partial<SessionScopedToolCallbacks>
): void {
  const existing = sessionScopedToolCallbackRegistry.get(sessionId) ?? {};
  sessionScopedToolCallbackRegistry.set(sessionId, { ...existing, ...callbacks });
  debug('session-scoped-tools', `Merged callbacks for session ${sessionId}`);
}

/**
 * Unregister callbacks for a session
 */
export function unregisterSessionScopedToolCallbacks(sessionId: string): void {
  sessionScopedToolCallbackRegistry.delete(sessionId);
  debug('session-scoped-tools', `Unregistered callbacks for session ${sessionId}`);
}

/**
 * Get callbacks for a session
 */
export function getSessionScopedToolCallbacks(sessionId: string): SessionScopedToolCallbacks | undefined {
  return sessionScopedToolCallbackRegistry.get(sessionId);
}

/**
 * A delegated sub-task's turn limit (its mode's `maxTurns`, Coding Agent G6): the model requests
 * it may make in this run, and what happens when it would make one more.
 */
interface DelegatedTurnCap {
  maxTurns: number;
  turns: number;
  reached: boolean;
  onReached: () => void;
}

const delegatedTurnCaps = new Map<string, DelegatedTurnCap>();

/** Set (or, with undefined, clear) the turn limit of a delegated sub-task's run. */
export function setDelegatedTurnCap(sessionId: string, cap: { maxTurns: number; onReached: () => void } | undefined): void {
  if (cap) delegatedTurnCaps.set(sessionId, { maxTurns: cap.maxTurns, turns: 0, reached: false, onReached: cap.onReached });
  else delegatedTurnCaps.delete(sessionId);
}

/**
 * A model request of the session's main agent started (both backends' `noteModelTurnStart`).
 * Past the sub-task's limit the run is over: `onReached` stops it, once.
 */
export function noteDelegatedModelTurn(sessionId: string | undefined | null): void {
  if (!sessionId) return;
  const cap = delegatedTurnCaps.get(sessionId);
  if (!cap || cap.reached) return;
  cap.turns += 1;
  if (cap.turns > cap.maxTurns) reachTurnCap(cap);
}

function reachTurnCap(cap: DelegatedTurnCap): void {
  cap.reached = true;
  try {
    cap.onReached();
  } catch {
    // the host's stop failed: the tool refusal still holds the run
  }
}

/** How often the session's main agent may still ask the model, or undefined without a limit. */
export function delegatedTurnsLeft(sessionId: string | undefined | null): number | undefined {
  const cap = sessionId ? delegatedTurnCaps.get(sessionId) : undefined;
  return cap && Math.max(0, cap.maxTurns - cap.turns);
}

/**
 * The tools of a turn are done, and the model would be asked again: true when it may not be, and then the run is over now, before
 * a request that would be paid for.
 */
export function endDelegatedTurnsWhenSpent(sessionId: string | undefined | null): boolean {
  const cap = sessionId ? delegatedTurnCaps.get(sessionId) : undefined;
  if (!cap || cap.turns < cap.maxTurns) return false;
  if (!cap.reached) reachTurnCap(cap);
  return true;
}

/** Whether a delegated sub-task is past its turn limit (its tool calls are refused while it stops). */
export function isDelegatedTurnCapReached(sessionId: string | undefined | null): boolean {
  return !!sessionId && delegatedTurnCaps.get(sessionId)?.reached === true;
}
