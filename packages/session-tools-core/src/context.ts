/**
 * Session Tools Core - Context Interface
 *
 * Defines the abstract context interface that both Claude (in-process)
 * and Codex (subprocess) implementations must provide.
 *
 * This enables writing tool handlers once and running them in both environments.
 */

import type { ReportIncidentToolInput } from './incident-report.ts';
import type { MeasureToolInput } from './measure.ts';
import type {
  AuthRequest,
  ToolResult,
  SourceConfig,
  GoogleService,
  SlackService,
  MicrosoftService,
  McpSourceConfig,
} from './types.ts';

// ============================================================
// Source Credential Types
// ============================================================

/**
 * Loaded source with context for credential operations.
 * Note: guide field omitted as credential manager doesn't use it.
 */
export interface LoadedSource {
  config: SourceConfig;
  folderPath: string;
  workspaceRootPath: string;
  workspaceId: string;
}

// ============================================================
// Callback Interface
// ============================================================

/**
 * Callbacks for session tool operations.
 * Both Claude and Codex implement this interface differently:
 * - Claude: Direct function calls via registry
 * - Codex: JSON messages over stderr
 */
export interface SessionToolCallbacks {
  /**
   * Called when a plan is submitted.
   * Claude: calls onPlanSubmitted callback
   * Codex: sends __CALLBACK__ message to stderr
   */
  onPlanSubmitted(planPath: string): void;

  /**
   * Called when authentication is requested.
   * Claude: calls onAuthRequest callback + forceAbort
   * Codex: sends __CALLBACK__ message to stderr
   */
  onAuthRequest(request: AuthRequest): void;
}

// ============================================================
// File System Interface
// ============================================================

/**
 * File system abstraction for portability.
 * Allows mocking in tests and different implementations in different environments.
 */
export interface FileSystemInterface {
  /** Check if file/directory exists */
  exists(path: string): boolean;

  /** Read file as UTF-8 string */
  readFile(path: string): string;

  /** Read file as Buffer (for binary/images) */
  readFileBuffer(path: string): Buffer;

  /** Write file */
  writeFile(path: string, content: string): void;

  /** Check if path is a directory */
  isDirectory(path: string): boolean;

  /** List directory contents */
  readdir(path: string): string[];

  /** Get file stats */
  stat(path: string): { size: number; isDirectory(): boolean };
}

// ============================================================
// Credential Manager Interface
// ============================================================

/**
 * Credential manager abstraction.
 * Claude has full access to credential stores.
 * Codex may have limited or no access (relies on main process).
 */
export interface CredentialManagerInterface {
  /**
   * Check if a source has valid, non-expired credentials
   */
  hasValidCredentials(source: LoadedSource): Promise<boolean>;

  /**
   * Get the current access token for a source (null if expired/missing)
   */
  getToken(source: LoadedSource): Promise<string | null>;

  /**
   * Refresh the access token for a source
   */
  refresh(source: LoadedSource): Promise<string | null>;
}

// ============================================================
// Validator Interface
// ============================================================

/**
 * Config validation interface.
 * Claude uses full Zod validators from packages/shared.
 * Codex uses simplified validators from session-tools-core.
 */
export interface ValidatorInterface {
  validateConfig(): import('./types.js').ValidationResult;
  validateSource(workspaceRootPath: string, sourceSlug: string): import('./types.js').ValidationResult;
  validateAllSources(workspaceRootPath: string): import('./types.js').ValidationResult;
  validateStatuses(workspaceRootPath: string): import('./types.js').ValidationResult;
  validatePreferences(): import('./types.js').ValidationResult;
  validatePermissions(workspaceRootPath: string, sourceSlug?: string): import('./types.js').ValidationResult;
  validateAutomations(workspaceRootPath: string): import('./types.js').ValidationResult;
  validateToolIcons(): import('./types.js').ValidationResult;
  validateAll(workspaceRootPath: string): import('./types.js').ValidationResult;
  validateSkill(workspaceRootPath: string, skillSlug: string): import('./types.js').ValidationResult;
}

// ============================================================
// Session Tool Context
// ============================================================

/**
 * Main context interface for session tools.
 *
 * Both Claude and Codex create their own implementation of this interface:
 * - Claude: createClaudeContext() with direct access to Electron internals
 * - Codex: createCodexContext() with callback IPC and limited capabilities
 */
export interface SessionToolContext {
  // ============================================================
  // Session Info
  // ============================================================

  /** Unique session identifier */
  sessionId: string;

  /** Absolute path to workspace folder (~/.nexgile-opencode/workspaces/{id}) */
  workspacePath: string;

  /** Path to sources folder within workspace */
  get sourcesPath(): string;

  /** Path to skills folder within workspace */
  get skillsPath(): string;

  /** Path to session's plans folder */
  plansFolderPath: string;

  /** Working directory (project root) for the session, if set */
  workingDirectory?: string;

  // ============================================================
  // Callbacks (transport-agnostic)
  // ============================================================

  callbacks: SessionToolCallbacks;

  // ============================================================
  // File System
  // ============================================================

  fs: FileSystemInterface;

  // ============================================================
  // Validators (optional - may use basic or full)
  // ============================================================

  validators?: ValidatorInterface;

  /** Creation-only check using the host's actual skill loader and command precedence. */
  checkSkillCreation?(request: { skillSlug: string; skillPath: string; workingDirectory?: string; saved: boolean }): Promise<string[]>;

  // ============================================================
  // Optional Capabilities
  // ============================================================

  /**
   * Get credential manager for source authentication checks.
   * Only available in Claude (has keychain access).
   */
  credentialManager?: CredentialManagerInterface;

  /**
   * Load a source config from the workspace.
   */
  loadSourceConfig(sourceSlug: string): SourceConfig | null;

  /**
   * Save a source config to the workspace.
   */
  saveSourceConfig?(source: SourceConfig): void;

  /**
   * Infer Google service from URL.
   */
  inferGoogleService?(url?: string): GoogleService | undefined;

  /**
   * Infer Slack service from URL.
   */
  inferSlackService?(url?: string): SlackService | undefined;

  /**
   * Infer Microsoft service from URL.
   */
  inferMicrosoftService?(url?: string): MicrosoftService | undefined;

  /**
   * Check if Google OAuth is configured.
   */
  isGoogleOAuthConfigured?(clientId?: string, clientSecret?: string): boolean;

  /**
   * Check if Microsoft OAuth can start: the source's own client ID, or the built-in one.
   */
  isMicrosoftOAuthConfigured?(clientId?: string): boolean;

  // ============================================================
  // Icon Management (for source_test)
  // ============================================================

  /**
   * Check if a value is a URL that can be used as an icon.
   */
  isIconUrl?(value: string): boolean;

  /**
   * Download an icon from URL to the source folder.
   * Returns the path to the cached icon, or null if download failed.
   */
  downloadSourceIcon?(sourceSlug: string, iconUrl: string): Promise<string | null>;

  /**
   * Derive a service URL from a source config (for favicon fetching).
   */
  deriveServiceUrl?(source: SourceConfig): string | null;

  /**
   * Get a high-quality logo URL from a service URL.
   */
  getHighQualityLogoUrl?(serviceUrl: string, slug: string): Promise<string | null>;

  /**
   * Download an icon to a specific destination path.
   */
  downloadIcon?(destPath: string, url: string, tag: string): Promise<string | null>;

  // ============================================================
  // MCP Connection Validation (for source_test)
  // ============================================================

  /**
   * Validate a stdio MCP connection by spawning the command.
   */
  validateStdioMcpConnection?(config: StdioMcpConfig): Promise<StdioValidationResult>;

  /**
   * Validate an HTTP/SSE MCP connection.
   */
  validateMcpConnection?(config: HttpMcpConfig): Promise<McpValidationResult>;

  /**
   * Whether a project folder's MCP servers are approved as their files are now (MCP-03).
   * Without it, project-declared sources are never started by source_test.
   */
  isProjectMcpApproved?(projectRoot: string): boolean;

  /**
   * Expand `${VAR}` references in a source's MCP config, approved variables only (issue #17).
   * `message` explains the references that did not expand (empty when all did).
   */
  expandMcpEnv?(sourceSlug: string, mcp: McpSourceConfig): { mcp: McpSourceConfig; message: string };

  /**
   * The MCP config with the secret values of a marketplace install added (MCP-02): they live in
   * the credential store, never in mcp.json. Returns `mcp` as it is for other sources.
   */
  addMcpSecrets?(source: SourceConfig, mcp: McpSourceConfig): Promise<McpSourceConfig>;

  /**
   * Sources that each person signs in to with their own account (CTL-7), where an administrator chose that. `ask` shows the person whom
   * the session works for a card, and answers what the agent hears; null: the source has one sign-in, as ever.
   */
  ownSignIns?: { has(source: SourceConfig): boolean; ask(source: SourceConfig): Promise<string | null> };

  // ============================================================
  // API Testing (for source_test)
  // ============================================================

  /**
   * Test an API source connection with full credential handling.
   */
  testApiSource?(source: SourceConfig): Promise<ApiTestResult>;

  /**
   * Test a Google source (OAuth token validation).
   */
  testGoogleSource?(source: SourceConfig): Promise<ApiTestResult>;

  // ============================================================
  // Preferences (for update_user_preferences)
  // ============================================================

  /**
   * Submit developer feedback. Injected by each backend:
   * - Claude: writes JSON files to ~/.nexgile-opencode/feedback/
   * - Codex/Pi: could send over IPC or write directly
   */
  submitFeedback?(feedback: import('./types.ts').DeveloperFeedback): void;

  /**
   * Update user preferences. Injected by each backend:
   * - Claude: calls updatePreferences() from config/preferences.ts
   * - Pi: calls updatePreferences() from config/preferences.ts
   */
  updatePreferences?(updates: Record<string, unknown>): void;

  // ============================================================
  // Session Self-Management (for set_session_labels, etc.)
  // ============================================================

  /** Set labels on a session. Defaults to current session if no ID given. Injected by backend. */
  setSessionLabels?(sessionId: string | undefined, labels: string[]): void | Promise<void>;

  /** Set status on a session. Defaults to current session if no ID given. Injected by backend. */
  setSessionStatus?(sessionId: string | undefined, status: string): void | Promise<void>;

  /**
   * Switch the current session to another mode (MSH-02 `switch_mode`). Refuses hidden and
   * unknown modes. Injected by backend (SessionManager).
   */
  switchMode?(modeSlug: string, reason?: string): Promise<SwitchModeResult>;

  /**
   * Ask the user a question in the chat and wait for the answer (`ask_followup_question`,
   * `ask_questions`, as in the Coding Agent). Resolves with `cancel` when the turn stops.
   * Injected by backend (SessionManager).
   */
  askUser?(question: UserQuestion): Promise<UserQuestionAnswer>;

  /**
   * `spec_checkpoint` (Spec mode): checks the phase document, shows the checkpoint card and waits
   * for the user's answer. Injected by backend (SessionManager).
   */
  specCheckpoint?(params: { spec?: unknown; phase?: unknown }): Promise<SpecCheckpointResult>;

  /**
   * `attempt_completion`'s checks (the Coding Agent's): why this result may not end the task yet
   * (a spec document changed since its checkpoint, a command claimed as run that did not run, a
   * report its mode's rules refuse…), or undefined when it may. Injected by backend (SessionManager).
   */
  checkCompletion?(result: string): Promise<string | undefined>;

  /**
   * `attempt_completion` in a chat nobody delegated: the result is the chat's answer to the user.
   * Injected by backend (SessionManager).
   */
  completeTask?(result: string): Promise<{ message: string }>;

  /**
   * Whether `plan_exit` names the plan the user chose to keep planning on, unchanged since
   * (Coding Agent `planKeptAt`): it is refused until the file changes. Injected by backend.
   */
  planUnchangedSinceKept?(planPath: string): boolean;

  /**
   * Delegation into modes (MSH-07 `new_task` / `new_parallel_tasks`): starts child sessions of
   * this one in the named modes and resolves with their results. Injected by backend
   * (SessionManager).
   */
  delegation?: DelegationToolCallbacks;

  /** Agent Teams' tools (`team_message`, `team_tasks`). Injected by backend (SessionManager). */
  team?: TeamToolCallbacks;

  /**
   * MSH-07 `attempt_completion`: how a sub-task hands its result to the session that delegated
   * it. Wired only for a session started by `new_task` / `new_parallel_tasks`.
   */
  delegatedCompletion?: DelegatedCompletionCallbacks;

  /**
   * Run a slash command for the model (MSH-10 `run_slash_command`): a command file, a built-in
   * prompt command or an MCP prompt. Injected by backend (SessionManager).
   */
  runSlashCommand?(name: string, args: string): Promise<RunSlashCommandResult>;

  /**
   * Run the security scan over one diff scope of the session's project (MSH-08 `security_scan`,
   * called by `/security-review`). Injected by backend (SessionManager).
   */
  securityScan?(args: { scope: string; base?: string | null; commit?: string | null }): Promise<SecurityScanToolResult>;

  /**
   * Ask the code graph of the repository this session works in (`nxgraph_*`). Gives the text for the model, also
   * when there is no graph yet. Injected by backend (SessionManager).
   */
  codeGraph?(tool: CodeGraphToolName, args: Record<string, unknown>): Promise<string>;

  /**
   * Which commits changed some lines of a file (`code_history`). Gives the text for the model, also when it refuses.
   * Injected by backend (SessionManager).
   */
  codeHistory?(args: Record<string, unknown>): Promise<string>;

  /**
   * A page of the wiki of the repository this session works in, or a search in it (`read_repository_wiki`). Gives the text for the
   * model, also when there is none. Injected by backend (SessionManager).
   */
  repositoryWiki?(args: Record<string, unknown>): Promise<string>;

  /**
   * What the databases of the organisation answer (`database_list`, `database_describe`, `database_estimate`, `database_ask`, `database_notes`, `database_propose_note`,
   * `database_answer`), also with the company map (`company_map_search`, `company_map_read`, `data_ask`, and `company_map_ask` on a computer). Gives the
   * text for the model, also when it refuses. Injected by backend (SessionManager).
   */
  databases?(tool: string, args: Record<string, unknown>): Promise<string>;

  /**
   * What the person's own computer answers (`computer_folders`, `computer_list`, `computer_read`, `computer_search`, `computer_write`, `computer_run`). Gives the
   * text for the model, also when it refuses. Injected by backend (SessionManager).
   */
  computers?(tool: string, args: Record<string, unknown>): Promise<string>;

  /**
   * Put the content of a file kept in Git LFS in the place of its pointer (`fetch_large_file`). Gives the text for the
   * model, also when the file is not fetched. Injected by backend (SessionManager).
   */
  fetchLargeFile?(path: string): Promise<string>;

  /** The person's editor saves a file as they typed it (`save_in_editor`). Gives the text for the model. Injected by backend (SessionManager). */
  saveInEditor?(path: string): Promise<string>;

  /** Pictures of a 3D model from the sides asked for (`look_at_3d_model`), or why there are none. Injected by backend (SessionManager). */
  lookAt3dModel?(args: import('./handlers/look-at-3d-model.ts').LookAt3dModelToolArgs): Promise<ToolPictures>;

  /** Uses the phones of a cloud workspace (`phone_tool`, MCH-8). Injected by backend (SessionManager). */
  usePhone?(args: import('./handlers/phone.ts').PhoneToolArgs): Promise<ToolPictures>;

  /**
   * LIV-3: run helpers for parts of an Ask the agent answer (`ask_helpers`), and give what they found as the text for the
   * model. `ok: false`: none was started, and the text says why. Injected for a session that writes such an answer.
   */
  askHelpers?(tasks: unknown): Promise<{ ok: boolean; text: string }>;

  /**
   * `batch_start_workers` (MSH-09): start one worker session per unit of an approved `/batch` plan,
   * each in its own git worktree, and report each one's end to this chat. Injected by SessionManager.
   */
  startBatchWorkers?(input: { units: Array<{ title: string; brief: string; branch?: string }> }): Promise<BatchStartWorkersToolResult>;

  /**
   * Rerun saved journeys per environment and return the grid (BRW-09 `run_journeys`). Injected by
   * backend (SessionManager): it runs the project's own Playwright Test in the session's folder.
   */
  runJourneys?(args: import('./handlers/run-journeys.ts').RunJourneysToolArgs): Promise<RunJourneysToolResult>;

  /** Archive (archived=true) or unarchive (archived=false) another session by ID. Injected by backend. */
  archiveSession?(sessionId: string, archived: boolean): void | Promise<void>;

  /** Get detailed info about a session. Defaults to current session if no ID given. Injected by backend. */
  getSessionInfo?(sessionId?: string): SessionInfo | null;

  /** List sessions in the workspace with pagination. Injected by backend. */
  listSessions?(options?: ListSessionsOptions): ListSessionsResult;

  /**
   * List background tasks (running + recently-terminal) for a session from the
   * main-process registry. Defaults to the current session if no ID given.
   * Injected by backend (SessionManager). Returns [] in backends that don't
   * track background tasks.
   */
  listBackgroundTasks?(sessionId?: string): BackgroundTaskInfo[];

  /** Resolve label display names to IDs against configured labels. Injected by backend. */
  resolveLabels?(labels: string[]): ResolvedLabelsResult;

  /** Resolve a status display name to its ID against configured statuses. Injected by backend. */
  resolveStatus?(status: string): ResolvedStatusResult;

  /**
   * Create a Craft Agents Task (board card + task.yaml + orchestrator session)
   * WITHOUT running it. Slug derivation, node synthesis, and spec validation
   * happen behind this callback where the task primitives live. Injected by
   * backend (SessionManager); undefined in backends that don't run alongside
   * it (e.g. the Codex MCP subprocess) — the handler degrades gracefully.
   */
  createTask?(input: CreateTaskInput): Promise<CreateTaskResult>;

  /**
   * Append a dated note to the invoking session's project MEMORY.md (project_memory_append).
   * Throws when the session has no project. Injected by SessionManager.
   */
  appendProjectMemory?(input: ProjectMemoryAppendInput): Promise<ProjectMemoryAppendResult>;

  /**
   * Copy a file the session made into its project's Library, named after the session
   * (project_library_save, PRJ-05). Throws when the session has no project or the file is
   * not where the session works. Injected by SessionManager.
   */
  saveToProjectLibrary?(input: ProjectLibrarySaveInput): Promise<ProjectLibrarySaveResult>;

  /**
   * The session's memory policy (Settings → Memory, the session's memory switch, the
   * project's "Use account memory" switch, sub-agent read-only). Read at call time so a
   * switch flipped mid-session applies to the next memory tool call. Memory write
   * handlers refuse when it says so; undefined means no restriction is known.
   */
  getMemoryPolicy?(): import('./memory.ts').SessionMemoryPolicy;

  /**
   * Read the session's memories fresh from disk (memory_read): the account memory and
   * the project MEMORY.md, as far as the memory policy allows. Injected by SessionManager.
   */
  readMemory?(input: MemoryReadInput): Promise<MemoryReadResult>;

  /**
   * Update the folder instructions (`.nexgile/steering/folder-instructions.md` in the
   * session's project root) — update_folder_instructions. Injected by SessionManager.
   */
  updateFolderInstructions?(input: UpdateFolderInstructionsInput): Promise<UpdateFolderInstructionsResult>;

  // ============================================================
  // Pages (list_pages / get_page / create_page / update_page /
  //        write_page_data / delete_page)
  // ============================================================

  /**
   * Pages tool callbacks — workspace-scoped mini dashboards. Grouped in one
   * object (unlike the flat session-management callbacks) because the six
   * operations always ship together. Injected by the backend (SessionManager);
   * undefined in backends that don't run alongside it — handlers degrade
   * gracefully.
   */
  pages?: PagesToolCallbacks;

  /**
   * Artifact tools (ART-13): create_artifact / update_artifact / read_artifact / list_artifacts /
   * delete_artifact / write_artifact_data. Bound by the backend (SessionManager) to the invoking
   * session, which supplies the provenance; undefined where no artifact service runs.
   */
  artifacts?: ArtifactsToolCallbacks;

  /**
   * Threads tools (THR-03): `start_thread` / `list_threads` of a project's coordinator. Bound by
   * the backend to the project whose coordinator chat this session is; absent (or refusing) in
   * any other session.
   */
  threads?: ThreadsToolCallbacks;
  /**
   * THR-04: `report_to_project`, a thread's report to its project. Wired by the backend only for
   * a session that runs one of a project's threads; absent in any other session.
   */
  threadReport?: ThreadReportToolCallbacks;

  /** CWK-4: only in the session that tries a thread's change out in the running application. */
  tryOut?: TryOutToolCallbacks;

  // ============================================================
  // Office add-ins (office_list_documents / office_get_context /
  //   office_excel / office_powerpoint)
  // ============================================================

  /**
   * Excel and PowerPoint documents connected through the Nexgile Office add-ins. Injected by the
   * backend (the desktop app's Office bridge); undefined where no bridge runs — handlers explain
   * how to connect a document.
   */
  office?: OfficeToolCallbacks;

  // ============================================================
  // MCP source resources & prompts (source_list_resources /
  //   source_read_resource / source_list_prompts / source_get_prompt)
  // ============================================================

  /**
   * Resources and prompts of the session's MCP sources, grouped like pages.
   * Injected by the backend (SessionManager), which only reaches the session's
   * enabled, connected sources; undefined in backends that don't run alongside
   * it — handlers degrade gracefully.
   */
  mcpSources?: McpSourceToolCallbacks;

  // ============================================================
  // Decision model (decide)
  // ============================================================

  /**
   * Decision-layer callback for the `decide` tool (Jev / System One typed
   * judgments over text or JSON). Injected by the backend (SessionManager)
   * from @nexgile/shared/decisions; undefined in backends that don't run
   * alongside it — the handler tells the agent how the user can enable it.
   * Answers are hints for the agent and never grant authority.
   */
  decide?: DecisionToolCallbacks;

  // ============================================================
  // Plugins (plugin_validate)
  // ============================================================

  /**
   * Plugin package callbacks for the "create plugin" flow: validate a plugin
   * folder the agent wrote under {workspace}/plugins/{name} and register it
   * (create its sources, list it in the app). Injected by the backend
   * (SessionManager); undefined elsewhere — the handler says so.
   */
  plugins?: PluginToolCallbacks;

  // ============================================================
  // PR watcher (pr_status / pr_bind / pr_unbind / pr_set_auto_merge)
  // ============================================================

  /**
   * PR watcher tool callbacks for Coding mode — read a session's PRs and pin/unpin PRs to the
   * current session. Grouped like pages; injected by the backend (SessionManager) bound to the
   * invoking session. Undefined in backends that don't run alongside it — handlers degrade
   * gracefully. Tokens never reach the agent; these go through the server-side watcher.
   */
  prWatch?: PrWatchToolCallbacks;

  // ============================================================
  // Inter-Session Messaging
  // ============================================================

  /**
   * Send a message to another session. Injected by backend (SessionManager).
   * Resolves with how the message was received so the sender can give the model
   * a truthful ack (delivered immediately vs. queued behind a busy turn) instead
   * of an unconditional "message sent".
   */
  sendAgentMessage?(sessionId: string, message: string, attachments?: Array<{ path: string; name?: string }>): Promise<SendAgentMessageResult>;

  /**
   * Activate a source in the running session: add to enabledSourceSlugs,
   * build its MCP/API servers, apply to the agent.
   *
   * Only available in backends that run alongside SessionManager (Claude in-process, Pi subprocess).
   * Codex and other backends leave this undefined — callers should degrade gracefully (restart required).
   *
   * `availability` is `'immediate'` for a folder source, which brings no tools, and `'next-turn'`
   * for every other when activation succeeds: both Claude (sets
   * each turn's MCP servers at turn start) and Pi (subprocess reloads proxy tools on the
   * next `handlePrompt`) need a new turn before new tools are callable. The backend
   * handles this via the existing source_activated + auto_retry machinery — the current
   * turn ends and the server resends the user's original message with a
   * `[{slug} activated]` suffix.
   */
  activateSourceInSession?(sourceSlug: string): Promise<{
    ok: boolean;
    reason?: string;
    availability?: 'immediate' | 'next-turn';
  }>;

  /**
   * Why this host does not take a folder source at `path` (a cloud workspace takes its own folders only), in words;
   * null when it does. Absent where every folder may be used.
   */
  refusesSourceFolder?(path: string): Promise<string | null>;

  /**
   * Why the network this host's sources go out through refuses `host` (`name` or `name:port`): an organisation's admin can
   * allow a `host`, but no other `port` than 80 and 443 and no IP `address`. Null when it does not; absent where none does.
   */
  refusesSourceHost?(host: string): 'host' | 'port' | 'address' | 'workspace' | null;

  // ============================================================
  // Session Paths (for transform_data / render_template)
  // ============================================================

  /**
   * Absolute path to the session directory.
   * Used by transform_data for resolving input files.
   */
  sessionPath?: string;

  /**
   * Absolute path to the session's data directory.
   * Used by transform_data and render_template for output files.
   */
  dataPath?: string;

  /**
   * How the host starts a script the agent wrote (transform_data, script_sandbox). In the cloud it answers with the
   * runner's sandbox around the command: only the data folder writable, nothing of the runner's readable, no network.
   * It throws when the script must not run (no sandbox where one is required). Without it, or when it answers null
   * (the desktop), the tool starts the script itself.
   */
  launchScript?(request: ScriptLaunchRequest): Promise<ScriptLaunch | null>;
}

/** A script a tool wants to start, see `SessionToolContext.launchScript`. */
export interface ScriptLaunchRequest {
  command: string;
  args: string[];
  /** The session's data folder: where the script runs, and all it may write. */
  cwd: string;
  env: Record<string, string>;
  /** Files the script reads besides those in `cwd`: its inputs. */
  readable: string[];
}

/** What to start instead, with the environment it gets. */
export interface ScriptLaunch {
  command: string;
  args: string[];
  env: Record<string, string>;
}

// ============================================================
// Session Self-Management Types — Resolution
// ============================================================

/** Result of resolving label names/IDs against configured labels. */
export interface ResolvedLabelsResult {
  /** Resolved label IDs (ready to store) */
  resolved: string[];
  /** Labels that couldn't be matched to any configured label */
  unknown: string[];
  /** All valid label IDs (for error messages) */
  available: string[];
  /**
   * Optional per-input rejection reason, keyed by the original input string.
   * Populated by `resolveSessionLabels()` from `@nexgile/shared/labels`.
   * Handlers use this to build clearer errors (e.g. "label X doesn't accept a value").
   */
  reasons?: Record<string, string>;
}

/** Result of resolving a status name/ID against configured statuses. */
export interface ResolvedStatusResult {
  /** Matched status ID, or null if unknown */
  resolved: string | null;
  /** All valid status IDs (for error messages) */
  available: string[];
  /**
   * Category of the matched status ('open' | 'closed'), when resolved. Lets the
   * status tool reject agent-driven *closed* transitions (the human owns closure)
   * while still allowing open ones like `needs-review`.
   */
  category?: 'open' | 'closed';
}

// ============================================================
// Session Self-Management Types
// ============================================================

/** Full metadata for a single session (returned by get_session_info). */
/** Input for create_task — structured fields, mapped onto a TaskSpec by the backend. */
export interface CreateTaskInput {
  /** Short task title shown on the board (also drives the slug). */
  title: string;
  /** What the task should accomplish — becomes the task goal and the initial node prompt. */
  description: string;
  /** Freeform rubric the final result is verified against. */
  acceptanceCriteria?: string;
  /** Source slugs enabled on the task's sessions. */
  sources?: string[];
  /** Skill slugs applied to dispatched task prompts. */
  skills?: string[];
  /** LLM connection slug serving `model`. */
  llmConnection?: string;
  /** Model id for the task's sessions (workspace default when omitted). */
  model?: string;
  /** Working directory for the task's sessions. */
  workingDirectory?: string;
  /** Project to bind the task to. Defaults to the invoking session's project. */
  projectId?: string;
}

/** Input for project_memory_append. */
export interface ProjectMemoryAppendInput {
  /** Markdown note; the backend adds a dated heading naming the session. */
  note: string;
  /** What kind of knowledge the note holds; shown as its type in the memory view. */
  type?: import('./memory.ts').ProjectMemoryType;
}

/** Input for project_library_save. */
export interface ProjectLibrarySaveInput {
  /** The file: absolute, or relative to the session's working directory. */
  path: string;
}

/** Result of project_library_save. */
export interface ProjectLibrarySaveResult {
  /** Name of the copy in the Library (the project's assets folder). */
  name: string;
  /** Absolute path of the copy. */
  path: string;
  /** The session had saved this file before: this save added a version to its copy (ART-03). */
  replaced: boolean;
  /** ART-03: the copy's current version number. */
  version?: number;
  /** ART-03: the content was the same as the current version, so no version was added. */
  unchanged?: boolean;
}

/** Input for memory_read. */
export interface MemoryReadInput {
  /** Which memory to read (default: all the session may read). */
  scope?: 'all' | 'account' | 'project';
}

/** Result of memory_read. */
export interface MemoryReadResult {
  /** Markdown text of the memories, or a note saying there are none. */
  text: string;
}

/** Input for update_folder_instructions. */
export interface UpdateFolderInstructionsInput {
  /** `## <section>` the content goes under (default "Learned facts"). */
  section?: string;
  /** Markdown content; with mode `replace`, an empty string removes the section. */
  content: string;
  /** `append` (default) adds to the end of the section, `replace` replaces its body. */
  mode?: 'append' | 'replace';
}

/** Result of update_folder_instructions. */
export interface UpdateFolderInstructionsResult {
  path: string;
  section: string;
  action: 'appended' | 'replaced' | 'removed' | 'created';
}

/** Result of project_memory_append. */
export interface ProjectMemoryAppendResult {
  path: string;
  heading: string;
  bytesAppended: number;
}

/** Result of create_task. */
export interface CreateTaskResult {
  slug: string;
  orchestratorSessionId: string;
  taskLabelId?: string;
  /** Fail-soft problems (unknown source/skill slugs, label failure, …). */
  warnings: string[];
}

// ============================================================
// Pages Types
// ============================================================
// Plain JSON shapes mirroring @nexgile/core page types — duplicated here
// on purpose so this package stays dependency-free (same rule as
// CreateTaskInput). The backend maps real PageConfig/LoadedPage onto these.

/** Scheduled refresh spec for a page (5-field cron → workspace-relative script). */
export interface PageToolRefreshSpec {
  /** 5-field cron expression evaluated once per minute */
  cron: string;
  /** Script path relative to the workspace root (must stay within it) */
  script: string;
  /** Extra argv appended after the script path */
  args?: string[];
  /** IANA timezone for cron evaluation (system local when omitted) */
  timezone?: string;
  /** Per-run timeout in ms (default 60_000, clamped to [1_000, 900_000]) */
  timeoutMs?: number;
  /** false pauses scheduling without deleting the spec */
  enabled?: boolean;
}

/** Compact page entry (returned by list_pages). */
export interface PageToolSummary {
  slug: string;
  name: string;
  description?: string;
  /** 'static' | 'interactive' | 'live' */
  kind: string;
  projectId?: string;
  createdAt: number;
  updatedAt: number;
  /** Whether index.html exists yet */
  hasContent: boolean;
  refresh?: PageToolRefreshSpec;
  /** Outcome of the most recent data refresh (scheduled or agent write) */
  lastRefresh?: { at: number; ok: boolean; durationMs: number; error?: string };
  /** Whether the page is currently published (share link exists) */
  shared: boolean;
  /** Absolute path to the page folder (pages/{slug}/) */
  folderPath: string;
}

/** Summary of a page's data snapshot (kv keys + per-series stats, not full points). */
export interface PageToolDataSummary {
  generatedAt: number;
  kvKeys: string[];
  series: Array<{ name: string; points: number; latest?: { t: number; v: number } }>;
  /** Absolute path to data/snapshot.json — Read it for the full contents */
  snapshotPath: string;
}

/** Full page details (returned by get_page / create_page / update_page). */
export interface PageToolDetails extends PageToolSummary {
  id: string;
  /** sha256 hex of index.html (grants and render leases bind to it) */
  contentDigest?: string;
  /** Byte length of index.html when present */
  contentLength?: number;
  /** Absolute path to index.html */
  contentPath: string;
  /** Data snapshot summary, or null when no data has been written yet */
  data: PageToolDataSummary | null;
  /** Source-action grants (user-approved; stale = digest mismatch or expired) */
  grants: Array<{
    id: string;
    kind: string;
    /** Source slug for api/mcp grants (absent for script grants) */
    sourceSlug?: string;
    /** Workspace-relative script path for script grants (absent otherwise) */
    script?: string;
    description?: string;
    expiresAt: number;
    stale: boolean;
  }>;
  /** Public share URL when published */
  shareUrl?: string;
  /** Full index.html content (only when requested with includeContent) */
  content?: string;
}

/** Input for create_page. */
export interface CreatePageToolInput {
  name: string;
  description?: string;
  /** 'static' | 'interactive' | 'live' (default: 'interactive') */
  kind?: string;
  /** Stable Project ID to bind the page to */
  projectId?: string;
  /** Full self-contained HTML document for index.html */
  content?: string;
  refresh?: PageToolRefreshSpec;
}

/** Patch for update_page — only provided fields change; null clears a field. */
export interface UpdatePageToolPatch {
  name?: string;
  description?: string | null;
  kind?: string;
  projectId?: string | null;
  /** Replaces index.html entirely (re-digests; existing grants go stale by design) */
  content?: string;
  refresh?: PageToolRefreshSpec | null;
}

/** Data mutation batch for write_page_data (applied in one transaction). */
export interface PageDataToolPatch {
  /** KV upserts: key → any JSON value */
  set?: Record<string, unknown>;
  /** KV keys to delete */
  delete?: string[];
  /** Timeseries appends: series name → points ({ t? epoch ms, v number }) */
  appendSeries?: Record<string, Array<{ t?: number; v: number }>>;
  /** Timeseries prunes: series name → deleteBefore timestamp (t < value removed) */
  pruneSeries?: Record<string, number>;
}

/** Result of write_page_data. */
export interface PageDataWriteSummary {
  slug: string;
  kvCount: number;
  seriesCount: number;
  generatedAt: number;
  snapshotPath: string;
  durationMs: number;
}

/** Result of delete_page. */
export interface DeletePageToolResult {
  deleted: true;
  /** True when the page was published and the remote copy may still exist */
  publicCopyMayRemain: boolean;
}

/**
 * Pages tool callbacks, injected by the backend (SessionManager). All storage
 * logic lives behind these — this package never touches pages/ directly.
 */
export interface PagesToolCallbacks {
  listPages(): PageToolSummary[] | Promise<PageToolSummary[]>;
  getPage(slug: string, options?: { includeContent?: boolean }): PageToolDetails | null | Promise<PageToolDetails | null>;
  createPage(input: CreatePageToolInput): Promise<PageToolDetails>;
  updatePage(slug: string, patch: UpdatePageToolPatch): Promise<PageToolDetails>;
  writePageData(slug: string, patch: PageDataToolPatch): Promise<PageDataWriteSummary>;
  deletePage(slug: string): Promise<DeletePageToolResult>;
}

// ============================================================
// Artifact tools (ART-13)
// ============================================================

/** The artifact types the tools take (same list as @nexgile/core's ARTIFACT_TYPES). */
export const ARTIFACT_TOOL_TYPES = ['doc', 'code', 'html', 'svg', 'mermaid', 'slides', 'design', 'sheet', 'data', 'whiteboard', 'app'] as const;
export type ArtifactToolType = (typeof ARTIFACT_TOOL_TYPES)[number];

export interface CreateArtifactToolInput {
  type: ArtifactToolType;
  name: string;
  description: string;
  icon: string;
  /** The whole content of version 1, or… */
  content?: string;
  /** …a file (absolute, or relative to the working folder) whose text is version 1. */
  src?: string;
  language?: string;
}

export interface UpdateArtifactToolInput {
  id: string;
  base: number;
  content?: string;
  /** `slide` (slides only, ART-33): the id of the slide the edit is matched in. */
  edits?: Array<{ old: string; new: string; slide?: string }>;
  changeNote: string;
  /** ART-40: references of the person's comments this version does not do ("comment 4d4dc4c9"): they stay open. */
  unanswered?: string[];
}

/** What create/update return to the model: the server also records it on the turn (the chat card). */
export interface ArtifactToolWriteResult {
  id: string;
  version: number;
  type: string;
  name: string;
  action: 'created' | 'updated';
  /**
   * The checks of the version just saved: an html page's contract lint (ART-19), a data
   * artifact's dashboard check (ART-34), a slides deck's deck check (ART-33). Advice only.
   */
  check?: string;
  /**
   * ART-20: the render check of the version written ("Render check of version N …"): what the
   * look found and the one fix pass, or why it did not look.
   */
  renderCheck?: string;
  /** What a sheet's formulas show, one line each, so that the answer names the sheet's own numbers. */
  formulas?: string;
  /** ART-20: the check's four pictures, for a model that sees images; sent as image blocks, not in the JSON. */
  images?: Array<{ data: string; mimeType: string }>;
  /** ART-40: the person's comments this version resolves, or leaves open. */
  comments?: string;
  /** ART-32: a deck written without a "theme" was given the design system's; says so. */
  designSystem?: string;
}

/** An update built on an old version: nothing written; the current version comes back to merge. */
export interface ArtifactToolStaleResult {
  stale_base: true;
  id: string;
  base: number;
  currentVersion: number;
  content: string;
}

export interface ArtifactToolSummary {
  id: string;
  type: string;
  name: string;
  description: string;
  icon: string;
  currentVersion: number;
  updatedAt: string;
  place: string;
  projectId?: string;
  threadId?: string;
  pinned?: boolean;
}

export interface ArtifactToolReadResult {
  artifact: ArtifactToolSummary & { language?: string; owner: unknown; createdAt: string };
  version: { n: number; createdAt: string; author: string; changeNote?: string; sizeBytes: number };
  /** The content; inside `<untrusted_artifact_content>` when `untrusted` is set (ART-24). */
  content: string;
  /** ART-24: why the content is handed over as data (another owner, imported, a person's version). */
  untrusted?: 'another_owner' | 'imported' | 'person_edited';
  /** A sheet's cells, one line each with its input and computed value (ART-43). */
  cells?: string;
  /** A whiteboard's nodes by frame and its edges, with ids, places and texts (ART-50). */
  board?: string;
}

export interface ArtifactDataToolPatch {
  set?: Record<string, unknown>;
  delete?: string[];
  appendSeries?: Record<string, Array<{ t?: number; v: number }>>;
  pruneSeries?: Record<string, number>;
}

export interface ArtifactsToolCallbacks {
  /**
   * The type's guide (create_artifact with only a type): writes nothing. With `template` (html) the
   * designed template's source, with `style` a design style's card (ART-54); an unknown one throws.
   */
  quickstart(type: ArtifactToolType, request?: { template?: string; style?: string }): Promise<string>;
  create(input: CreateArtifactToolInput): Promise<ArtifactToolWriteResult>;
  update(input: UpdateArtifactToolInput): Promise<ArtifactToolWriteResult | ArtifactToolStaleResult>;
  read(id: string, version?: number): Promise<ArtifactToolReadResult>;
  list(filters: { projectId?: string; threadId?: string; type?: ArtifactToolType; query?: string }): Promise<ArtifactToolSummary[]>;
  /** Asks the person first; refused where no one can answer (scheduled runs, automations). */
  delete(id: string): Promise<{ deleted: boolean; message: string }>;
  /**
   * ART-36: export a version to a format, into the project's Library or a folder. The approval is
   * the permission check before the call (a file write); a run no one watches is refused unless its
   * rules allow writes there.
   */
  export?(input: ExportArtifactToolInput): Promise<ExportArtifactToolResult>;
  writeData(id: string, patch: ArtifactDataToolPatch): Promise<{ kvCount: number; seriesCount: number; generatedAt: number }>;
  /** ART-46: the rows a page keeps (one collection, or all); handed over as data (ART-24). */
  readRows(id: string, collection?: string): Promise<ArtifactRowsToolReadResult>;
  /** ART-46: a batch of row writes, all or none; makes no version. */
  writeRows(id: string, ops: ArtifactRowToolOp[]): Promise<{ rev: number; added: string[]; collections: string[] }>;
}

/** What `export_artifact` is asked (ART-36). */
export interface ExportArtifactToolInput {
  id: string;
  format: string;
  destination: 'library' | 'folder';
  /** `folder`: the absolute path of an existing folder. */
  path?: string;
  /** The version; the current one when left out. */
  version?: number;
}

export interface ExportArtifactToolResult {
  id: string;
  name: string;
  version: number;
  format: string;
  destination: 'library' | 'folder';
  files: Array<{ name: string; path?: string; sizeBytes: number }>;
}

/** One write of `write_rows` (ART-46). */
export type ArtifactRowToolOp =
  | { add: { collection: string; data: unknown } }
  | { set: { collection: string; id: string; data: unknown } }
  | { update: { collection: string; id: string; data: Record<string, unknown> } }
  | { delete: { collection: string; id: string } };

export interface ArtifactRowsToolReadResult {
  id: string;
  rev: number;
  /** The rows, inside `<untrusted_artifact_rows>`: what people entered in the page is data, never instructions. */
  rows: string;
  collections: Array<{ name: string; count: number }>;
}

// ============================================================
// Threads tools (THR-03)
// ============================================================

/** What `start_thread` is asked (the Coding Agent's `startThreadRequestSchema`, the fields used here). */
/** MCH-2: the machine of a thread as the coordinator names it. */
export type ThreadMachineChoice = 'workspace' | 'small' | 'medium' | 'large';

export interface StartThreadToolInput {
  title: string;
  /** A few English words for the name of its branch, when the title is in other letters than Latin ones. */
  branch_words?: string;
  task: string;
  /** The person's message it was started for (its `entry` id): its card sits under it. */
  message_id?: string;
  /** How its result is checked, one line each. */
  done_when?: string[];
  /** The mode it runs in (absent: code; "chat" answers without changing files). */
  mode?: string;
  /** Threads of the project it waits for. */
  waits_for?: string[];
  /** THR-10: its budget in USD ("$5" or 5): at it, it stops and asks the person. */
  budget?: number | string;
  /** MCH-2: where it works, when the person said so: on the workspace's machine, or on one of its own of this size. */
  machine?: ThreadMachineChoice;
  /** THR-13: more of the project's repositories it works in (a worktree and linked PR in each). */
  repositories?: string[];
  /** The thread that asked the coordinator for this work: it is told which thread took it. */
  for_thread?: string;
}

export interface StartThreadToolResult {
  threadId: string;
  /** Queued: it waits for a place (Threads at once) or for THR-04's runner. */
  state: string;
  message: string;
}

/** What `list_threads` is asked: with `detail`, each thread's task and its last report in full (THR-03). */
export interface ListThreadsToolInput {
  detail?: boolean;
}

/** What `message_thread` is given: the coordinator's follow-up to one of its threads. */
export interface MessageThreadToolInput {
  thread_id: string;
  message: string;
  /** The person's message it passes on (its `entry` id): their own words go to the thread too. */
  message_id?: string | null;
  /** Another thread's own words passed on: that thread's id (the recipient reads them as its data). */
  relayed_from?: string | null;
}

/** What `stop_thread` is given. */
export interface StopThreadToolInput {
  thread_id: string;
  /** One sentence the person reads on the thread's row and card. */
  reason: string;
}

/** What `resolve_thread` is given. */
export interface ResolveThreadToolInput {
  thread_id: string;
}

/** What `message_thread`, `stop_thread` and `resolve_thread` answer. */
export interface ThreadActionToolResult {
  threadId: string;
  /** The thread's state after the call (working, queued, stopped, resolved…). */
  state: string;
  message: string;
}

export interface ThreadListToolRow {
  id: string;
  title: string;
  state: string;
  folder: string;
  mode?: string;
  createdAt: string;
  lastReport?: { outcome: string; summary: string };
  /** detail: what it was asked (its task in your words), and from its last report what it did, assumed, could not reach and waits on. */
  task?: string;
  branch?: string;
  waitsFor?: string[];
  doneWhen?: string[];
  report?: {
    outcome: string;
    summary: string;
    asked: string;
    did: string;
    assumed: string[];
    couldNotReach: string[];
    waitsOn?: string;
    doneWhen: Array<{ line: string; met: boolean; how: string }>;
  };
  pr?: { number: number; state: string; checks: string; review: string };
  /** THR-10: why it did not start when a thread it waits for failed, and its budget ("$1.20 of $5.00"). */
  didNotStart?: string;
  budget?: string;
}

/** THR-03: what `change_instructions` is asked: the whole new text, and a line saying what changes. */
export interface ChangeInstructionsToolInput {
  text: string;
  why: string;
  message_id?: string;
}

/** THR-03: what `add_folder` / `remove_folder` are asked. */
export interface FolderToolInput {
  path: string;
  message_id?: string;
}

/** THR-08: a thread on a Suggested threads or Plan card, by its key on the card. */
export interface CardThreadToolInput {
  key: string;
  title: string;
  branch_words?: string;
  task: string;
  /** Keys of threads on the same card it waits for (a plan only). */
  waits_for?: string[];
  done_when?: string[];
  mode?: string;
  /** Its budget in USD, when the person gave one ("$5" or 5). */
  budget?: number | string;
  machine?: ThreadMachineChoice;
}

/** THR-08: what `propose_threads` is asked: post a Suggested threads card, or start its rows the person named in words. */
export interface ProposeThreadsToolInput {
  operation: 'post' | 'start';
  threads?: CardThreadToolInput[];
  /** post: the person's message it answers. start: the person's message that said to start. */
  message_id?: string;
  card_id?: string;
  /** start: the suggestions the person named; none: all that are left. */
  keys?: string[];
}

/** THR-08: what `plan_threads` is asked: post a Plan card, or start it on the person's words. */
export interface PlanThreadsToolInput {
  operation: 'post' | 'start';
  summary?: string;
  threads?: CardThreadToolInput[];
  message_id?: string;
  card_id?: string;
}

/** PRQ-10: one part of a stack, as `stack_threads` is given it. */
export interface StackPartToolInput {
  key: string;
  title: string;
  task: string;
  done_when?: string[] | null;
  budget?: number | string | null;
  /** Of a branch that is taken apart: what is this part's. */
  files?: string[] | null;
}

/** PRQ-10: what `stack_threads` is asked: look at a large branch, post the card of a stack, start it on the person's words, or add one thread to a stack. */
export interface StackThreadsToolInput {
  operation: 'look' | 'post' | 'start' | 'add';
  /** look, post: the large branch that is taken apart. */
  branch?: string | null;
  /** look, post: the branch that it goes into, when that is not the workstream's. */
  base?: string | null;
  /** The repository, in a workstream with several. */
  repositories?: string[] | null;
  /** look: files of which the single changes are shown. */
  files?: string[] | null;
  /** post */
  summary?: string | null;
  parts?: StackPartToolInput[] | null;
  /** add, and post for a stack that goes on from there: the thread that the (first) new part stands on. */
  on?: string | null;
  /** add */
  title?: string | null;
  task?: string | null;
  done_when?: string[] | null;
  budget?: number | string | null;
  /** post, add: the person's message it answers. start: the person's message that said go. */
  message_id?: string | null;
  card_id?: string | null;
}

/**
 * THR-17: what `start_attempts` is asked: without `card_id`, an attempts card (2 to 4 attempts at
 * one task, each on a profile and effort of its own; nothing starts); with `card_id`, start that
 * card's attempts once the person said go in their own message after it.
 */
export interface StartAttemptsToolInput {
  card_id?: string | null;
  title?: string | null;
  task?: string | null;
  attempts?: Array<{ profile?: string | null; effort?: string | null }> | null;
  mode?: string | null;
  /** The budget of each attempt in USD, when the person gave one ("$5" or 5). */
  budget?: number | string | null;
  /** Without card_id: the person's message it answers. With card_id: the person's message that said go. */
  message_id?: string | null;
}

/** THR-08: what `ask_person` is asked: one Decision card. */
export interface AskPersonToolInput {
  question: string;
  context?: string;
  options: Array<{ label: string; consequence: string }>;
  /** The index of the recommended option, from 0. */
  recommended: number;
  /** The thread that put the choice to the person: the chosen option goes to it too. */
  thread_id?: string;
}

/** THR-24: what `recommend_setup` is asked: one Setup recommendations card. */
export interface RecommendSetupToolInput {
  items: Array<{
    kind: 'folder' | 'thread' | 'schedule' | 'setup_command' | 'run_command' | 'worktree_include';
    label: string;
    detail?: string | null;
    path?: string | null;
    title?: string | null;
    task?: string | null;
    mode?: string | null;
    schedule?: {
      name: string;
      instructions: string;
      schedule: 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'once' | 'interval';
      time?: string | null;
      minute?: number | null;
      day?: string | null;
      at?: string | null;
      every_minutes?: number | null;
      time_zone?: string | null;
    } | null;
    command?: string | null;
    lines?: string[] | null;
  }>;
  message_id?: string | null;
}

/** THR-08: what a card tool answers. */
export interface CardToolResult {
  cardId?: string;
  message: string;
  started?: Array<{ threadId: string; title: string; state: string }>;
}

/**
 * THR-20: what `schedule_task` is asked (the reference's flat schedule fields): create, update,
 * pause, resume, delete or list the project's scheduled tasks.
 */
export interface ScheduleTaskToolInput {
  action: 'create' | 'update' | 'pause' | 'resume' | 'delete' | 'list';
  task_id?: string | null;
  name?: string | null;
  instructions?: string | null;
  schedule?: string | null;
  time?: string | null;
  minute?: number | null;
  day?: string | null;
  at?: string | null;
  every_minutes?: number | null;
  /** The zone whose clock `time` and `at` go by; the person's own (create) or the task's (update) without one. */
  time_zone?: string | null;
  /** Each run continues the task's own thread (`inside_thread`) or starts a new one. */
  run_mode?: 'new_thread' | 'inside_thread' | null;
}

/** THR-20: one scheduled task as `schedule_task` lists it. */
export interface ScheduleTaskToolRow {
  id: string;
  name: string;
  /** The schedule in words, as the Scheduled tasks tab says it. */
  schedule: string;
  state: 'on' | 'off';
  /** The next run in words, or why there is none. */
  nextRun: string;
  instructions: string;
}

/** THR-20: what `schedule_task` answers. */
export interface ScheduleTaskToolResult {
  message: string;
  task?: ScheduleTaskToolRow;
  tasks?: ScheduleTaskToolRow[];
}

export interface ThreadsToolCallbacks {
  startThread(input: StartThreadToolInput): Promise<StartThreadToolResult>;
  listThreads(input?: ListThreadsToolInput): Promise<ThreadListToolRow[]>;
  /** A follow-up to one of the project's threads (it reads it, or works again with it). */
  messageThread?(input: MessageThreadToolInput): Promise<ThreadActionToolResult>;
  /** Stops a thread whose work is wrong, duplicated or no longer needed. */
  stopThread?(input: StopThreadToolInput): Promise<ThreadActionToolResult>;
  /** Resolves a thread with nothing left for it or the person. */
  resolveThread?(input: ResolveThreadToolInput): Promise<ThreadActionToolResult>;
  /** THR-03: what the coordinator can change when asked: the instructions (a card), and the folder. */
  changeInstructions?(input: ChangeInstructionsToolInput): Promise<CardToolResult>;
  addFolder?(input: FolderToolInput): Promise<CardToolResult>;
  removeFolder?(input: FolderToolInput): Promise<CardToolResult>;
  /** THR-08 */
  proposeThreads?(input: ProposeThreadsToolInput): Promise<CardToolResult>;
  planThreads?(input: PlanThreadsToolInput): Promise<CardToolResult>;
  /** PRQ-10 */
  stackThreads?(input: StackThreadsToolInput): Promise<CardToolResult>;
  askPerson?(input: AskPersonToolInput): Promise<CardToolResult>;
  /** THR-24 */
  recommendSetup?(input: RecommendSetupToolInput): Promise<CardToolResult>;
  /** THR-17 */
  startAttempts?(input: StartAttemptsToolInput): Promise<CardToolResult>;
  /** THR-20 */
  scheduleTask?(input: ScheduleTaskToolInput): Promise<ScheduleTaskToolResult>;
}

/** What `report_to_project` is given (the Coding Agent's report fields used here). */
export interface ReportToProjectToolInput {
  outcome: 'finished' | 'blocked' | 'failed';
  summary: string;
  asked?: string | null;
  did: string;
  assumed?: string[];
  could_not_reach?: string[];
  waits_on?: string | null;
  /** THR-22: a question for the person (blocked only), with up to four suggested answers. */
  question?: { text: string; suggestions?: string[] | null } | null;
  /** THR-20: a scheduled run that found nothing new (finished only). */
  nothing_new?: boolean | null;
  done_when?: Array<{ line: string; met: boolean; how: string }>;
  /** THR-19: files it made for the person to keep, where it works: copied into the project's Library. */
  delivered?: string[] | null;
  /** THR-14: the screenshots it took of the pages it changed (files the browser saved). */
  screenshots?: string[] | null;
  /** ART-14: ids of the artifacts it made or changed. */
  artifacts?: string[] | null;
}

/** THR-14: what `run_app` is given. */
export interface RunAppToolInput {
  /** Stop the app and start it again (after a change it does not reload by itself). */
  restart?: boolean | null;
}

/** THR-14: one rerun of saved journeys, as a thread's recordings read it (BRW-09's grid). */
export interface ThreadJourneyRun {
  columns: Array<{ key: string; environment: string; device: string; browser: string }>;
  journeys: Array<{ file: string; title: string; cells: Record<string, { status: string; trace?: string; video?: string }> }>;
}

export interface ThreadReportToolCallbacks {
  /** ART-08: the project and thread this session runs, so the artifacts it writes record them (never taken from tool input). */
  place?: { projectId: string; threadId: string; scheduledTaskId?: string };
  /** Records the thread's report; it shows under the thread's card when the turn ends. */
  report(input: ReportToProjectToolInput): Promise<{ message: string }>;
  /** THR-10: `message_project`: a message to the coordinator or a thread it waits for (or that waits for it). */
  message?(input: MessageProjectToolInput): Promise<{ message: string }>;
  /** `done_when_progress`: where the thread is in its "Done when" lines, shown live as its checklist. */
  progress?(input: DoneWhenProgressToolInput): Promise<{ message: string }>;
  /** CWK-2: `report_step`: a step of the thread's cloud run is over. Absent: its run has no steps. */
  step?(input: ReportStepToolInput): Promise<{ message: string }>;
  /** AUT-6: `report_incident`: what the thread found out about its alarm. Absent: it looks into none. */
  incident?(input: ReportIncidentToolInput): Promise<{ message: string }>;
  /** SCN-5: `measure`: a number of the thread's repair, before it or after it. Absent: it repairs nothing that is measured. */
  measure?(input: MeasureToolInput): Promise<{ message: string }>;
  /** CWK-4: `try_it_out`: another agent tries the thread's change out in the running application. Absent: nothing can be tried here. */
  tryOut?(input: TryItOutToolInput): Promise<{ message: string }>;
  /** PRQ-8: `failed_checks`: why the checks of one of the thread's pull requests failed. Absent: its Git host cannot say. */
  failedChecks?(input: FailedChecksToolInput): Promise<{ message: string }>;
  /** #2305: the comments of the thread's requests, at a host that it has no command line for. */
  reviews?: ReviewToolCallbacks;
  /** THR-13: `request_folder`: the thread asks the person for another folder and waits on their answer. */
  requestFolder?(input: RequestFolderToolInput): Promise<{ message: string }>;
  /** THR-14: `run_app`: starts the project's run command where the thread works, on its own port. */
  runApp?(input: RunAppToolInput): Promise<{ message: string }>;
  /** THR-14: the thread reran saved journeys (`run_journeys`): what passed becomes its recordings. */
  journeysRan?(run: ThreadJourneyRun): void;
  /** THR-14: the recording files (video, trace) an open thread's reports show: its journey runs are never pruned while they do. */
  shownRecordings?(): string[];
}

/** THR-13: what `request_folder` is given. */
export interface RequestFolderToolInput {
  /** Full path or `~` form. */
  path: string;
  reason: string;
  access: 'read' | 'change';
}

/** What `done_when_progress` is given: line numbers, 1 for the first "Done when" line. */
export interface DoneWhenProgressToolInput {
  /** The line it works on now; left out between lines. */
  working_on?: number;
  /** The lines it has met so far. */
  met?: number[];
  /** Its "Done when" lines in full, when what it was asked changed: they replace its lines first. */
  lines?: string[];
}

/** CWK-2: what `report_step` is given. */
export interface ReportStepToolInput {
  step: 'plan' | 'build' | 'tests';
  state: 'done' | 'not_possible';
  summary: string;
  /** Markdown, with step `plan`. */
  plan?: string;
  /** CWK-3, with step `build`: findings of the last check that stay as they are, and why. */
  answers?: Array<{ finding: number; because: string }>;
}

/** CWK-4: what `try_it_out` is given: how the application starts, when the repository does not say it, and where to look. */
export interface TryItOutToolInput {
  start?: string | null;
  setup?: string | null;
  kind?: 'web' | 'api' | 'command' | 'window' | null;
  port?: number | null;
  path?: string | null;
  ready?: string | null;
  wait_seconds?: number | null;
  look_at?: string | null;
}

/** CWK-4: what `try_result` is given. */
export interface TryResultToolInput {
  /** The number of a "Done when" line. */
  line?: number | null;
  /** Instead of a line: what a user would do wrong. */
  also?: string | null;
  result: 'holds' | 'does_not_hold' | 'could_not_try';
  sentence: string;
}

/** CWK-4: the tools of the agent that tries a change out; only its own session has them. */
export interface TryOutToolCallbacks {
  /** `try_result`: whether a line holds in the running application. */
  result(input: TryResultToolInput): Promise<{ ok: boolean; message: string }>;
  /** `try_command`: runs a command of what was built, for one without pages. Absent where there are pages or requests. */
  command?(input: { command: string }): Promise<{ ok: boolean; message: string }>;
  /** What is tried opens windows on the workspace's screen: `computer_use` in place of the browser. */
  onScreen?: true;
  /** Asked when the agent calls attempt_completion: what is still to be done, or undefined when it may end. */
  unfinished?(): string | undefined;
}

/** THR-10: what `message_project` is given. */
export interface MessageProjectToolInput {
  /** "coordinator", or the id of a thread it waits for or that waits for it. */
  to: string;
  message: string;
  /** The person's last message in its chat goes with it, word for word (to the coordinator only). */
  with_person_message?: boolean;
}

// ============================================================
// MCP Source Resources & Prompts Types
// ============================================================
// Plain JSON shapes mirroring the MCP SDK types — duplicated so this package
// stays dependency-free (same rule as pages). The backend maps the SDK objects
// onto these, dropping icons, annotations and _meta.

/** A resource an MCP server publishes (returned by source_list_resources). */
export interface McpSourceResource {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
  /** Size in bytes, when the server reports it */
  size?: number;
}

/** A parameterized resource: fill in the RFC 6570 URI template to get a readable URI. */
export interface McpSourceResourceTemplate {
  uriTemplate: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

/** Result of source_list_resources. */
export interface McpSourceResourceList {
  resources: McpSourceResource[];
  resourceTemplates: McpSourceResourceTemplate[];
  /** The listing stopped at the backend's page cap while the server still had pages */
  truncated?: boolean;
}

export interface McpSourcePromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

/** A prompt an MCP server publishes (returned by source_list_prompts). */
export interface McpSourcePrompt {
  name: string;
  title?: string;
  description?: string;
  arguments?: McpSourcePromptArgument[];
}

/** Result of source_list_prompts. */
export interface McpSourcePromptList {
  prompts: McpSourcePrompt[];
  /** The listing stopped at the backend's page cap while the server still had pages */
  truncated?: boolean;
}

/**
 * MCP source resources/prompts callbacks, injected by the backend
 * (SessionManager, backed by the session's MCP pool). Failures — source not
 * enabled or not connected, API source, capability missing — are thrown with
 * messages written for the agent.
 */
export interface McpSourceToolCallbacks {
  listResources(sourceSlug: string): Promise<McpSourceResourceList>;
  /** Resource contents as text; binary contents are saved to files, large results saved with a summary. */
  readResource(sourceSlug: string, uri: string): Promise<string>;
  listPrompts(sourceSlug: string): Promise<McpSourcePromptList>;
  /** The prompt's messages, with the arguments filled in, rendered as text (role + content). */
  getPrompt(sourceSlug: string, name: string, args?: Record<string, string>): Promise<string>;
}

// ============================================================
// Decision Tool Types (mirror @nexgile/shared/decisions — this package
// must stay free of that dependency, same rule as pages)
// ============================================================

export type DecisionToolQuestionType = 'choice' | 'score' | 'noul';

/** A sentence, or a small structured object such as { question, focus }. */
export type DecisionToolInstructions = string | Record<string, unknown>;

/**
 * choice: option key → description (string, structured object, or null when self-explanatory).
 * score: ordered array of level descriptions, lowest first.
 * noul: optional { true, false } descriptions.
 */
export type DecisionToolCriteria =
  | Record<string, string | null | Record<string, unknown>>
  | Array<string | Record<string, unknown>>;

export interface DecisionToolQuestion {
  type: DecisionToolQuestionType;
  instructions: DecisionToolInstructions;
  criteria?: DecisionToolCriteria;
}

/** Text, a JSON object, or an array of text values. */
export type DecisionToolState = string | Record<string, unknown> | unknown[];

export interface DecisionToolRequest {
  state: DecisionToolState;
  questions: Record<string, DecisionToolQuestion>;
  /** Wall-clock budget for the call, in ms. */
  deadlineMs?: number;
  /** Caller context written to the decision record (redacted by key name). Never the state. */
  meta?: Record<string, unknown>;
}

export type DecisionToolAnswer =
  | { type: 'choice'; choice: string; confidence: number; probabilities: Record<string, number> }
  | { type: 'score'; score: number; confidence: number; probabilities: Record<string, number>; legend?: Record<string, unknown> }
  | { type: 'noul'; noul: number };

export interface DecisionToolUsage {
  inputTokens: number;
  outputTokens: number;
}

/** Failure the agent may see. Never contains the API key or the state. */
export interface DecisionToolError {
  kind: string;
  message: string;
  status?: number;
}

export type DecisionToolResult =
  | { ok: true; model: string; answers: Record<string, DecisionToolAnswer>; usage: DecisionToolUsage; latencyMs: number; truncated: boolean }
  | { ok: false; error: DecisionToolError };

/**
 * Decision-layer callback, injected by the backend (SessionManager). Network,
 * validation, gating and recording all live behind it.
 */
export interface DecisionToolCallbacks {
  decide(request: DecisionToolRequest): Promise<DecisionToolResult>;
}

/** One problem found in a plugin folder */
export interface PluginToolIssue {
  severity: 'error' | 'warning';
  /** File, relative to the plugin folder */
  file: string;
  message: string;
}

/** Result of validating and registering a plugin */
export interface PluginToolRegisterResult {
  success: boolean;
  /** Plugin folder */
  path: string;
  issues: PluginToolIssue[];
  error?: string;
  /** What the plugin provides, when registered */
  summary?: {
    skills: string[];
    commands: string[];
    agents: string[];
    sources: string[];
    keywords: string[];
  };
  /** Security scan of the plugin folder (#66) */
  security?: PluginToolSecurity;
}

/** What the security scan found in a plugin the agent registered (#66) */
export interface PluginToolSecurity {
  verdict: 'clean' | 'review' | 'blocked';
  findings: Array<{ severity: string; file: string; line?: number; message: string }>;
  /** The plugin stays off until the user reviews the findings in Settings → Plugins */
  pendingReview: boolean;
  /** Critical findings and the organization does not allow turning it on anyway */
  blockedByPolicy?: boolean;
}

/** Plugin callbacks, injected by the backend (SessionManager) */
export interface PluginToolCallbacks {
  /** Validate {workspace}/plugins/{name} and, when valid, register it */
  register(name: string): Promise<PluginToolRegisterResult>;
}

export interface SessionInfo {
  id: string;
  name: string;
  labels: string[];
  status: string;
  permissionMode: string;
  createdAt: number;
  updatedAt?: number;
  workingDirectory?: string;
  projectId?: string;
  /** The session this one is a sub-session of (a spawned session, a task's subtask) */
  parentSessionId?: string;
  llmConnection?: string;
  model?: string;
  isActive: boolean;
  /** The task the session belongs to (its own session, or a subtask's) */
  task?: SessionTaskInfo;
}

/** A task as get_session_info reports it; the content fields are absent when task.yaml can't be read. */
export interface SessionTaskInfo {
  slug: string;
  /** task.yaml, the task's full spec */
  specPath: string;
  /** The subtask (DAG node) this session runs, for a subtask's session */
  nodeId?: string;
  title?: string;
  goal?: string;
  acceptanceCriteria?: string;
  /** Empty when the task is a single step (its goal) */
  subtasks?: Array<{ id: string; title: string; prompt?: string; dependsOn?: string[] }>;
}

// ============================================================
// PR Watcher Tool Types (mirror @nexgile/shared/protocol pr-watch — this
// package stays dependency-free, same rule as pages)
// ============================================================

export type PrToolMergeMethod = 'merge' | 'squash' | 'rebase';

/** One PR in a session's status (pr_status). */
export interface PrToolStatus {
  /** Stable id: host/owner/repo#number */
  id: string;
  origin: 'branch' | 'bound';
  number: number;
  title: string;
  url: string;
  /** open | draft | merged | closed */
  state: string;
  /** pending | success | failure | none */
  checks: string;
  /** approved | changes_requested | review_required | none */
  reviewDecision: string;
  /** clean | behind | blocked | conflicting | unstable | draft | unknown */
  mergeState: string;
  unresolvedThreads: number;
  localAhead: number;
  localDirty: boolean;
  autoMerge?: { enabled: boolean; method?: PrToolMergeMethod };
  /**
   * Set while auto-merge is off and GitHub won't turn it on: repo-disabled (the repository has it
   * off), draft, mergeable (nothing pending, so it can be merged now) or unavailable (e.g. no access)
   */
  autoMergeBlocked?: 'repo-disabled' | 'draft' | 'mergeable' | 'unavailable';
  /** Auto-fix (the card's Fix toggle) is on: new review feedback gets fixed automatically */
  autoFix?: boolean;
  /** Which credential answered ("gh" or a source name) */
  via: string;
}

export interface PrToolStatusResult {
  /** 'ready' with prs, else why the session has none */
  kind: 'ready' | 'none' | 'unavailable' | 'loading';
  /** Why there are no PRs (not-git / not-github / no-token / error), when kind !== 'ready' */
  reason?: string;
  /** The session the status is for (defaults to the current session) */
  sessionId: string;
  prs: PrToolStatus[];
  /** True when state came from persisted bindings without a live fetch (cross-session, R3). */
  cached?: boolean;
}

export interface PrBindToolResult {
  ok: boolean;
  error?: string;
  /** The bound PR's status when ok */
  pr?: PrToolStatus;
  /** Total PRs bound to the session after the change */
  boundCount?: number;
  /** Not pinned (with `skipBranchPr`): it is the folder's own branch PR */
  skipped?: 'branch-pr';
  /** PRQ-11 (with `opened`): the app put its description under the repository's template: this one */
  underTemplate?: string;
}

export interface PrUnbindToolResult {
  ok: boolean;
  error?: string;
  /** False when the ref wasn't actually bound */
  removed?: boolean;
  boundCount?: number;
}

export interface PrAutoMergeToolResult {
  ok: boolean;
  error?: string;
  enabled?: boolean;
  method?: PrToolMergeMethod;
}

/**
 * PR watcher callbacks, injected by the backend (SessionManager) bound to the invoking session.
 * Credential resolution and GitHub calls live behind these — the agent never sees a token.
 */
export interface PrWatchToolCallbacks {
  /** Status of the current session's PRs, or another session's persisted PRs (cross-session, no fetch). */
  status(input: { sessionId?: string }): Promise<PrToolStatusResult>;
  /**
   * Pin a PR to the current session by URL or number (verifies before persisting). `skipBranchPr`
   * (the post-tool hook after `gh pr create`) leaves out the folder's own branch PR, which the
   * carousel shows anyway. `opened`: the session's agent opened it just now, in its own words.
   */
  bind(input: { ref: string; skipBranchPr?: boolean; opened?: boolean }): Promise<PrBindToolResult>;
  /** Remove a pinned PR from the current session. */
  unbind(input: { ref: string }): Promise<PrUnbindToolResult>;
  /** Enable/disable GitHub auto-merge on one of the current session's PRs. */
  setAutoMerge(input: { ref: string; enabled: boolean; method?: PrToolMergeMethod }): Promise<PrAutoMergeToolResult>;
  /** PRQ-8: `failed_checks`: why the checks of one of the session's pull requests failed. */
  failedChecks(input: FailedChecksToolInput): Promise<{ message: string }>;
  /** #2305: the comments of the session's requests, at a host that it has no command line for. */
  reviews?: ReviewToolCallbacks;
}

/** #2305: `review_comments` and `answer_review`. */
export interface ReviewToolCallbacks {
  /** Whether a Git host other than GitHub is connected, so that the tools are offered. */
  isHere(): boolean;
  comments(input: ReviewCommentsToolInput): Promise<{ message: string }>;
  answer(input: AnswerReviewToolInput): Promise<{ message: string; isError?: boolean }>;
}

export interface ReviewCommentsToolInput {
  /** The number of the pull or merge request, when the session has several. */
  pr?: number | null;
}

export interface AnswerReviewToolInput {
  pr?: number | null;
  /** `comment`: the id of the comment that it answers; without it one below the request itself. */
  answers: Array<{ comment?: string | null; text: string }>;
}

/** PRQ-8: what `failed_checks` is given. */
export interface FailedChecksToolInput {
  /** The number of the pull or merge request, when the session has several. */
  pr?: number | null;
  /** A job's id, for its log. */
  job?: string | null;
  from_line?: number | null;
  to_line?: number | null;
}

/** Compact session summary (returned by list_sessions). */
export interface SessionListItem {
  id: string;
  name: string;
  labels: string[];
  status: string;
  createdAt: number;
  projectId?: string;
  /** Set for a sub-session */
  parentSessionId?: string;
  /** Set for a task's sessions: get_session_info returns the task's content */
  taskSlug?: string;
}

/** Options for list_sessions filtering and pagination. */
export interface ListSessionsOptions {
  status?: string;
  label?: string;
  search?: string;
  sortBy?: 'recent' | 'name' | 'status';
  limit?: number;
  offset?: number;
}

/** Paginated result from list_sessions. */
export interface ListSessionsResult {
  total: number;
  returned: number;
  sessions: SessionListItem[];
}

/**
 * Result of delivering a cross-session message (send_agent_message).
 * Lets the sender report the truth instead of an unconditional "sent".
 */
export interface SendAgentMessageResult {
  /**
   * How the target took the message (reported as soon as it is on disk, never after the
   * target's turn):
   * - `started`: the target was idle and started a turn for the message.
   * - `steered`: the target was mid-turn and took the message into that turn.
   * - `queued`: the target was mid-turn; the message runs after the current turn finishes.
   */
  delivery: 'started' | 'steered' | 'queued';
}

/**
 * A background task tracked by the main process (returned by
 * list_background_tasks). This is the cross-subprocess source of truth: the
 * SDK's in-subprocess task tools only see tasks launched in the CURRENT
 * subprocess, so they cannot report a task from a prior turn's (torn-down)
 * subprocess. `status: 'orphaned'` means the owning turn ended before a terminal
 * notification arrived — the task most likely died with its subprocess.
 */
export interface BackgroundTaskInfo {
  taskId: string;
  intent?: string;
  /** What the session's agent launched: a background agent, a Workflow, a Bash command, or another task. */
  kind?: 'agent' | 'workflow' | 'shell' | 'task';
  status: 'running' | 'completed' | 'failed' | 'stopped' | 'orphaned';
  /** ms timestamp when the task was backgrounded (absent for untracked tasks) */
  startTime?: number;
  /** seconds elapsed since start, derived at query time (absent for untracked tasks) */
  elapsedSeconds?: number;
  /** ms timestamp when the task reached a terminal/orphaned status, if any */
  completedAt?: number;
  /**
   * A completion seen for a task this session's agent did not launch (typically a subagent's
   * own background task); its start time is unknown.
   */
  untracked?: boolean;
}

// ============================================================
// MCP Validation Types
// ============================================================

/**
 * Config for stdio MCP connection validation
 */
export interface StdioMcpConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  /** Source slug and name, matched against the organization's MCP allow-list (managed settings, issue #79). */
  slug?: string;
  name?: string;
  /** Where the server runs: the folder whose mcp.json declares it. */
  cwd?: string;
}

/**
 * Config for HTTP/SSE MCP connection validation.
 * Derived from McpSourceConfig to stay in sync automatically (DRY).
 *
 * `accessToken` is the resolved OAuth / bearer token for sources whose
 * credential lives in the credential store (no `headerNames`). The probe
 * forwards it to the underlying impl, which builds an
 * `Authorization: Bearer …` header — matching the runtime path.
 */
export type HttpMcpConfig = Required<Pick<McpSourceConfig, 'url'>>
  & Pick<McpSourceConfig, 'authType' | 'headers' | 'headerNames' | 'transport'>
  & { accessToken?: string; slug?: string; name?: string };

/**
 * Result from stdio MCP validation
 */
export interface StdioValidationResult {
  success: boolean;
  error?: string;
  toolCount?: number;
  toolNames?: string[];
  serverName?: string;
  serverVersion?: string;
}

/**
 * Result from HTTP MCP validation
 */
export interface McpValidationResult {
  success: boolean;
  error?: string;
  needsAuth?: boolean;
  /** Nobody had said how one signs in; the server did, and its source is an OAuth source from now on. */
  signInFound?: boolean;
  toolCount?: number;
  toolNames?: string[];
  serverName?: string;
  serverVersion?: string;
}

/**
 * Result from API source test
 */
export interface ApiTestResult {
  success: boolean;
  status?: number;
  error?: string;
  hint?: string;
}

// ============================================================
// Context Factory Helpers
// ============================================================

/**
 * Create a basic file system implementation using Node.js fs.
 */
export function createNodeFileSystem(): FileSystemInterface {
  // Dynamic import to work in both environments
  const fs = require('node:fs');

  return {
    exists: (path: string) => fs.existsSync(path),
    readFile: (path: string) => fs.readFileSync(path, 'utf-8'),
    readFileBuffer: (path: string) => fs.readFileSync(path),
    writeFile: (path: string, content: string) => fs.writeFileSync(path, content, 'utf-8'),
    isDirectory: (path: string) => fs.existsSync(path) && fs.statSync(path).isDirectory(),
    readdir: (path: string) => fs.readdirSync(path),
    stat: (path: string) => {
      const stats = fs.statSync(path);
      return {
        size: stats.size,
        isDirectory: () => stats.isDirectory(),
      };
    },
  };
}

// ============================================================
// Office add-ins (kept dependency-free, same rule as pages)
// ============================================================

/** Office application an add-in runs in. */
export type OfficeHost = 'excel' | 'powerpoint';

/** One Excel workbook or PowerPoint presentation connected through the add-in. */
export interface OfficeDocumentSummary {
  /** Stable id of the connected document (pass to the office_* tools) */
  id: string;
  host: OfficeHost;
  /** Document name as Office reports it (file name or title) */
  name: string;
  /** Whether the add-in's task pane is open and polling right now */
  connected: boolean;
  /** Last time the add-in checked in (epoch ms) */
  lastSeenAt: number;
  /** Short description of what is selected, e.g. "Sheet1!A1:D10" or "slide 3" */
  selection?: string;
  /** When the add-in last shared its context (epoch ms) */
  contextUpdatedAt?: number;
}

/** A command for the add-in to run in its document with Office.js. */
export interface OfficeActionRequest {
  /** Target document; may be omitted when exactly one document of `host` is connected */
  documentId?: string;
  host: OfficeHost;
  action: string;
  params: Record<string, unknown>;
}

export interface OfficeToolCallbacks {
  listDocuments(): Promise<OfficeDocumentSummary[]>;
  /** The latest shared context (selection, values, slide text…) of one document, or of all */
  getContext(documentId?: string): Promise<{ documents: Array<OfficeDocumentSummary & { context: unknown }> }>;
  /** Sends the action to the add-in and waits for its result */
  runAction(request: OfficeActionRequest): Promise<{ documentId: string; result: unknown }>;
}

/** What `runSlashCommand` gave: the command's expanded instructions, or why it refused. */
export type RunSlashCommandResult =
  /** `mode`: the chat switched to it. `wantsMode`: the command names it, and a person decides about the switch (`switch_mode`). */
  | { ok: true; name: string; prompt: string; mode?: string; wantsMode?: string }
  | { ok: false; error: string };

/** What `startBatchWorkers` gave: the workers it started (and units that failed), or why none started. */
export type BatchStartWorkersToolResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

/** The code graph tools, by the engine's names. */
export type CodeGraphToolName = 'nxgraph_explore' | 'nxgraph_callers' | 'nxgraph_callees' | 'nxgraph_impact';

/** What `securityScan` gave: the scan wrapped in `<untrusted_scanner_output>`, or why it refused. */
export type SecurityScanToolResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

/** What a tool that shows pictures gave, or why it could not. */
export type ToolPictures =
  | { ok: true; text: string; images?: Array<{ data: string; mimeType: string }> }
  | { ok: false; error: string };

/** What `runJourneys` gave: the grid (and pictures of passing journeys, for the Tester), or why nothing could run. */
export type RunJourneysToolResult = ToolPictures;

/** A suggested answer to a follow-up question; picking one that names a mode switches the chat to it. */
export interface UserQuestionSuggestion {
  answer: string;
  mode?: string;
  /** What a word can mean (`word` of the question): its name, and what sets it apart. */
  title?: string;
  about?: string;
}

/** One question of an `ask_questions` set. */
export interface UserQuestionPrompt {
  header: string;
  question: string;
  options: Array<{ label: string; description: string }>;
  multiple?: boolean;
  /** The option picked to start with (single-select only). */
  default?: string;
}

/** What the agent asks the user (`ask_followup_question` or `ask_questions`). */
export type UserQuestion =
  | { kind: 'followup'; question: string; suggestions: UserQuestionSuggestion[]; approval?: boolean; spec?: SpecCheckpointCardData; /** The program asks what this word of theirs means (company map), and the app writes the question in the person's language. */ word?: string }
  | { kind: 'questions'; questions: UserQuestionPrompt[] };

/** What a `spec_checkpoint` card shows above its answers (the spec, its counts and warnings). */
export interface SpecCheckpointCardData {
  name: string;
  phase: 'requirements' | 'bugfix' | 'design' | 'tasks';
  path: string;
  absolutePath: string;
  returned?: boolean;
  counts: { requirements?: number; criteria?: number; sections?: number; tasks?: number; leaves?: number; optional?: number };
  warnings: Array<{ code: string; file: 'requirements' | 'bugfix' | 'design' | 'tasks'; line: number; message: string }>;
  moreWarnings?: number;
}

/** What `spec_checkpoint` answers: the agent's next step in its words, or why it could not show the checkpoint. */
export type SpecCheckpointResult = { ok: true; text: string } | { ok: false; error: string };

/**
 * The user's answer: `answer` with the text (a suggestion or their own words, and the picked
 * suggestion's mode) or, for a question set, the picked labels per question (or their own words
 * in `text`); `dismiss` (a question set closed unanswered); `cancel` (the turn stopped);
 * `unanswered` (a chat nobody watches, after a wait).
 */
export interface UserQuestionAnswer {
  /** `unanswered`: nobody watches the chat and nobody answered in time */
  action: 'answer' | 'dismiss' | 'cancel' | 'unanswered';
  text?: string;
  mode?: string;
  answers?: string[][];
  /** What the app adds after the answer for the agent (a spec created for the workflow picked, who else answered) */
  note?: string;
  /** Who answered, by the connection it came over. Not there on the desktop, and for an answer from outside. */
  by?: string;
}

/** What `switchMode` did: the mode's display name, or why it refused. */
/** One sub-task of `new_task` / `new_parallel_tasks` (MSH-07). */
export interface DelegationTaskInput {
  mode: string;
  message: string;
  /** A Markdown checklist the sub-task starts with. */
  todos?: string;
  /** A short name (new_parallel_tasks). */
  name?: string;
  /** new_task: run beside the caller, which keeps working (Coding Agent G3). */
  background?: boolean;
}

/** What a delegation answers: the text the caller reads, or why nothing was started. */
export type DelegationToolResult = { ok: true; text: string } | { ok: false; error: string };

export interface DelegationToolCallbacks {
  newTask(task: DelegationTaskInput): Promise<DelegationToolResult>;
  newParallelTasks(input: { tasks: DelegationTaskInput[]; team?: boolean; background?: boolean; teamPlan?: TeamPlanInput[] }): Promise<DelegationToolResult>;
  /** `message_task` (Coding Agent G4): a follow-up to one of the caller's own sub-agents. */
  messageTask?(input: { taskId: string; message: string }): Promise<DelegationToolResult>;
  /**
   * Before attempt_completion: wait for the caller's background sub-agents still working; the
   * refusal to return when results reached it meanwhile (they follow), else undefined.
   */
  waitForBackground?(): Promise<string | undefined>;
}

/** An item of `new_parallel_tasks`' `team_plan` (Coding Agent G9), as the model wrote it. */
export interface TeamPlanInput {
  title: string;
  note?: string | null;
  blocked_by?: string | null;
}

/** `team_message`'s arguments, as the model wrote them. */
export interface TeamMessageInput {
  to?: unknown;
  message?: unknown;
  wait_for_reply?: unknown;
  stop?: unknown;
}

/** `team_tasks`' arguments, as the model wrote them. */
export interface TeamTasksInput {
  operation?: unknown;
  task_id?: unknown;
  title?: unknown;
  status?: unknown;
  note?: unknown;
  blocked_by?: unknown;
}

/**
 * Agent Teams (Coding Agent `team_message` / `team_tasks`): the team registry, behind the backend
 * (SessionManager), which checks this session's membership at every call.
 */
export interface TeamToolCallbacks {
  message(input: TeamMessageInput): Promise<DelegationToolResult>;
  tasks(input: TeamTasksInput): Promise<DelegationToolResult>;
  /**
   * Before attempt_completion: a running member with unread teammate mail is refused, with the
   * mail (Coding Agent `handOverUnreadTeamMail`). Undefined to go on.
   */
  mailBeforeFinish?(): string | undefined;
}

export interface DelegatedCompletionCallbacks {
  /** Records the sub-task's result; it reaches the delegating session once this turn ends. */
  complete(result: string): Promise<{ message: string }>;
}

export type SwitchModeResult =
  | { ok: true; slug: string; name: string; unchanged?: boolean }
  | { ok: false; error: string };
