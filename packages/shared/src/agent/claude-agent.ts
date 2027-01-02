import type {
  Query,
  SDKMessage,
  SDKUserMessage,
  SDKAssistantMessageError,
  Options,
} from '@anthropic-ai/claude-agent-sdk'
import { BaseAgent, type MiniAgentConfig } from './base-agent.ts'
import type { PostInitResult } from './backend/types.ts'
import type { AgentError } from './errors.ts'
import type { ClaudeSdkApiError } from './claude-sdk-error-mapper.ts'
import { loadConfigDefaults, type Workspace, getLlmConnection } from '../config/storage.ts'
import { createRequestRateLimiter } from './core/request-rate-limit.ts'
import { AUTO_MODEL_ID, DEFAULT_MODEL, getModelContextWindow } from '../config/models.ts'
import type { FileAttachment } from '../utils/files.ts'
import type { LLMQueryOptions, LLMQueryRequest, LLMQueryResult } from './llm-tool.ts'
import { debug } from '../utils/debug.ts'
import { PendingSteers } from './backend/claude/pending-steers.ts'
import type { ClaudeAuthFailure } from './backend/claude/auth-failure.ts'
import type { HeldClaudeGrant } from './key-broker.ts'
import type { RedirectMetadata, PendingSteer } from './backend/types.ts'
import { resolveKeepBackgroundTasksAlive, type PushableInputStream } from './backend/claude/persistent-input.ts'
import type { LiveMcpServers } from './backend/claude/live-mcp-servers.ts'
import {
  clearPlanFileState,
  registerSessionScopedToolCallbacks,
  unregisterSessionScopedToolCallbacks,
  cleanupSessionScopedTools,
  type AuthRequest,
} from './session-scoped-tools.ts'
import type { SdkAutomationInput } from '../automations/index.ts'
import {
  getPermissionMode,
  setPermissionMode,
  cyclePermissionMode,
  initializeModeState,
  cleanupModeState,
  type PermissionMode,
  PERMISSION_MODE_CONFIG,
} from './mode-manager.ts'
import { getSessionPath } from '../sessions/storage.ts'
import { SessionSandbox } from '../sandbox/session-sandbox.ts'
import type { LoadedSource } from '../sources/types.ts'
import type { ChatOptions, PermissionCallback } from './backend/types.ts'
import { isExistingDirectory } from './spawn-helpers.ts'
import type { AgentEvent } from '@nexgile/core/types'
import { ToolIndex } from './tool-matching.ts'
import { ClaudeEventAdapter } from './backend/claude/event-adapter.ts'
import { AbortReason, type RecoveryMessage } from './core/index.ts'
import { HANDOFF_TOOL_NAMES, type ClaudeAgentConfig } from './claude-agent/constants.ts'
import type { PendingPermission } from './claude-agent/global-permissions.ts'
import { SUPERVISED_REVIEW_PERMISSION_TYPE, SUPERVISED_REVIEW_TOOL_NAME, type SupervisedReviewPrompt } from './core/supervised-review.ts'
import type { OwnTurn, TurnPrompt } from './claude-agent/persistent-query.ts'
import * as persistentQuery from './claude-agent/persistent-query.ts'
import * as lifecycle from './claude-agent/lifecycle.ts'
import { getSessionMemoryPolicy } from '../memory/session-policy.ts'
import { formatMemoryPolicyChangeNotice } from '../memory/prompt.ts'
import { isSessionKeptApart } from './session-scoped-tool-callback-registry.ts'
import * as chatTurnModule from './claude-agent/chat-turn.ts'
import * as promptBuilding from './claude-agent/prompt-building.ts'
import * as errors from './claude-agent/errors.ts'
import * as turnControl from './claude-agent/turn-control.ts'
import * as miniAgent from './claude-agent/mini-agent.ts'

export type { ClaudeAgentConfig } from './claude-agent/constants.ts'
export { resolveClaudeThinkingOptions, claudeThinkingKey } from './claude-agent/thinking-options.ts'
export { setGlobalPermissionHandler, requestToolPermission, resolveGlobalPermission, clearGlobalPermissions } from './claude-agent/global-permissions.ts'
export { jsonPropToZod } from './claude-agent/source-proxy-servers.ts'

// Re-export permission mode functions for application usage
export {
  // Permission mode API
  getPermissionMode,
  setPermissionMode,
  cyclePermissionMode,
  subscribeModeChanges,
  type PermissionMode,
  PERMISSION_MODE_ORDER,
  PERMISSION_MODE_CONFIG,
} from './mode-manager.ts';

export type { AgentEvent };

// Re-export types for UI components
export type { LoadedSource } from '../sources/types.ts';

export { AbortReason, type RecoveryMessage };

// Method bodies of ClaudeAgent live in ./claude-agent/*.ts (issue #90). Each is a function that
// takes `this: ClaudeAgent`, and the method here calls it with `.call(this, ...)`. Small methods,
// the constructor, accessors and methods that use `super` stay in this file. Members are not
// marked `private` because those modules use them.
export class ClaudeAgent extends BaseAgent {
  protected backendName = 'Claude';

  // The constructor's whole config is the inherited this.config (see ClaudeAgentConfig)
  currentQuery: Query | null = null;

  currentQueryAbortController: AbortController | null = null;

  lastAbortReason: AbortReason | null = null;

  sessionId: string | null = null;

  // Whether the most recent user turn included image/PDF attachments. Read by
  // mapSDKErrorToTypedError to decide whether attachment-related hints belong
  // in the invalid_request error message.
  lastTurnHadAttachments: boolean = false;

  branchFromSdkSessionId: string | null = null;

  branchFromSdkCwd: string | null = null;

  branchFromSdkTurnId: string | null = null;

  isHeadless: boolean = false;

  pendingPermissions: Map<string, PendingPermission> = new Map();

  // Supervised mode (#35): the step (model response) each tool call belongs to.
  supervisedLatestStep = '';
  private supervisedStepByToolUse = new Map<string, string>();

  /** Record the step of an assistant message's tool calls (main agent only). */
  noteSupervisedStep(message: { id?: string; content?: unknown[] }): void {
    const step = message.id ? `claude-${message.id}` : this.supervisedLatestStep;
    if (!step) return;
    this.supervisedLatestStep = step;
    for (const block of message.content ?? []) {
      const toolUse = block as { type?: string; id?: string };
      if (toolUse?.type === 'tool_use' && toolUse.id) this.supervisedStepByToolUse.set(toolUse.id, step);
    }
    if (this.supervisedStepByToolUse.size > 500) {
      const oldest = this.supervisedStepByToolUse.keys().next().value;
      if (oldest) this.supervisedStepByToolUse.delete(oldest);
    }
  }

  /**
   * The step of a tool call. The SDK can run the PreToolUse hook before the turn loop has read
   * the assistant message that holds the call, so wait briefly for it.
   */
  async supervisedStepFor(toolUseId: string): Promise<string> {
    for (let waited = 0; waited < 3000; waited += 25) {
      const step = this.supervisedStepByToolUse.get(toolUseId);
      if (step) return step;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return this.supervisedLatestStep || `claude-call-${toolUseId}`;
  }

  /** Ask the user to review the run's file edits (Supervised mode, #35). */
  askSupervisedReview(prompt: SupervisedReviewPrompt): Promise<boolean> {
    if (!this.onPermissionRequest) return Promise.resolve(true);
    const requestId = `review-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const answer = new Promise<boolean>((resolve) => {
      this.pendingPermissions.set(requestId, { resolve, toolName: SUPERVISED_REVIEW_TOOL_NAME, command: '' });
    });
    this.onPermissionRequest({
      requestId,
      toolName: SUPERVISED_REVIEW_TOOL_NAME,
      description: prompt.description,
      type: SUPERVISED_REVIEW_PERMISSION_TYPE,
      canRemember: false,
      reviewToolCallIds: prompt.reviewToolCallIds,
      reviewFiles: prompt.reviewFiles,
    });
    return answer.finally(() => this.pendingPermissions.delete(requestId));
  }

  // Permission whitelists are now managed by this.permissionManager (inherited from BaseAgent)
  // Source state tracking is now managed by this.sourceManager (inherited from BaseAgent)
  // Source MCP connections are managed by this.config.mcpPool (centralized in main process)
  // Both MCP sources and API sources are routed through the pool.
  // Safe mode state - user-controlled read-only exploration mode
  safeMode: boolean = false;

  // Event adapter for SDK message → AgentEvent conversion (testable, pluggable)
  eventAdapter!: ClaudeEventAdapter;

  // Thinking level is managed by BaseAgent
  // Pinned system prompt components (captured on first chat, used for consistency after compaction)
  pinnedPreferencesPrompt: string | null = null;

  pinnedIncludeCoAuthoredBy: boolean | null = null;

  pinnedProjectContext: import('../projects/types.ts').ProjectPromptContext | null = null;

  /** Memory policy pinned with the system prompt; a later change is announced per turn. */
  pinnedMemoryPolicy: import('@nexgile/session-tools-core').SessionMemoryPolicy | null = null;

  // Track if preference drift notification has been shown this session
  preferencesDriftNotified: boolean = false;

  // Captured stderr from SDK subprocess (for error diagnostics when process exits with code 1)
  lastStderrOutput: string[] = [];

  /** Accepted text steers, owned by the foreground turn. */
  pendingSteers = new PendingSteers();
  /** Why the last postInit() could not resolve this connection's credentials; null once it could (lifecycle.ts). */
  authFailure: ClaudeAuthFailure | null = null;
  /** This connection's credentials and endpoint for its CLI processes: the last successful postInit()'s, else config.connectionEnv. */
  connectionEnv: Record<string, string> | null = null;
  /** RUN-20: the key proxy grant this agent's CLI processes hold in the cloud runner (lifecycle.ts); null on the desktop. */
  keyGrant: HeldClaudeGrant | null = null;
  /** The grant's session when the agent has none (a temporary agent). */
  readonly keyGrantSessionId = `claude-agent:${crypto.randomUUID()}`;
  /** Isolated execution for the SDK's Bash tool (issue #11): network policy proxy and path rules. */
  private sessionSandbox: SessionSandbox | null = null;

  getSessionSandbox(sessionId: string): SessionSandbox {
    this.sessionSandbox ??= new SessionSandbox({
      sessionId,
      sessionPath: getSessionPath(this.workspaceRootPath, sessionId),
      // a session kept apart sees its own folder of the workspace's only
      ...(isSessionKeptApart(sessionId) ? {} : { workspaceRootPath: this.workspaceRootPath }),
      ownSecretsOf: () => sessionId,
      log: (msg) => this.onDebug?.(msg),
    });
    return this.sessionSandbox;
  }

  /**
   * WS2 keep-alive: when true, use one long-lived streaming-input `query()` per
   * session so background sub-agents survive across turns (instead of a fresh
   * per-turn subprocess that tears them down at turn end). Resolved once from
   * `NEXGILE_KEEP_BG_AGENTS_ALIVE` via the shared resolver. Default is ON (opt-out);
   * set `NEXGILE_KEEP_BG_AGENTS_ALIVE=0` to force the per-turn kill-switch path.
   */
  readonly keepBackgroundTasksAlive: boolean = resolveKeepBackgroundTasksAlive();

  // ── WS2 persistent streaming-input query state (flag ON only) ─────────────
  /** Pushable prompt feeding the one long-lived `query()`; `push()` per turn, `end()` to tear down. */
  persistentInput: PushableInputStream<SDKUserMessage> | null = null;

  /** The sole iterator over the persistent query — owned exclusively by the consumer loop. */
  persistentIterator: AsyncIterator<SDKMessage> | null = null;

  /** AbortController bound to the persistent query for its whole life (hard-kill backstop). */
  persistentAbortController: AbortController | null = null;

  /**
   * Thinking the live persistent query runs with (claudeThinkingKey); null when there is no query
   * or it is unknown (an update failed or timed out and may still land), so the next turn applies.
   */
  persistentThinkingKey: string | null = null;

  /**
   * Model the live persistent query runs, as passed (with a `[1m]` suffix; '' for the CLI's default);
   * null when there is no query or it is unknown (an update failed or timed out), so the next turn sets it.
   */
  persistentModel: string | null = null;

  /**
   * MCP servers the live persistent query serves (liveMcpServers); null when there is no query or it
   * is unknown (an update failed or timed out and may still land), so the next turn sets them all.
   */
  persistentMcpServers: LiveMcpServers | null = null;
  /** The folders the live query was started with (persistentFoldersKey); null before one starts. */
  persistentFoldersKey: string | null = null;
  /** The tools the live query was started without (persistentToolsKey); null before one starts. */
  persistentToolsKey: string | null = null;
  /** Whether the live query was started with the 1M context window on (persistentContextKey, COW-04); null before one starts. */
  persistentContextKey: string | null = null;
  /** Which plugins of its own the live query's program may have (persistentPluginsKey, CTL-14); null before one starts. */
  persistentPluginsKey: string | null = null;
  /** What the repository forbade, and the sub-agents, when the live query started (persistentRulesKey); null before one starts. */
  persistentRulesKey: string | null = null;

  /** True while the single always-on consumer loop is running. */
  /** The iterator the running consumer drains; a consumer only ever serves its own query. */
  persistentConsumerIterator: AsyncIterator<SDKMessage> | null = null;

  /** The current turn's SDK-message channel; the consumer routes into it, chatImpl drains it. */
  activeTurnChannel: PushableInputStream<SDKMessage> | null = null;

  /**
   * The keep-alive turn in flight. forceAbort marks it aborted: a Stop tears the persistent query
   * down and merely ends the turn's channel, so the turn must learn it was aborted from here.
   */
  activeTurnState: { aborted: boolean } | null = null;

  /** Sink for background task events that arrive between turns (wired by the session layer). */
  onBackgroundEvent: ((event: AgentEvent) => void) | null = null;

  /** The Claude engine guesses the next message itself (`promptSuggestions`), so the host asks no model. */
  readonly reportsPromptSuggestions = true;

  /**
   * A turn stopped with `stopTurn` that the CLI has not ended yet. Its leftover messages, up to and
   * including its `result`, belong to no turn (least of all the next one, already waiting).
   */
  stoppedTurn: { fallback: ReturnType<typeof setTimeout>; prompt?: TurnPrompt | null } | null = null;
  /** The message of the app's turn that runs on the live query; null for one that shows a turn of the program's own. */
  turnPrompt: TurnPrompt | null = null;
  /** Whether the program says which message it works at (`command_lifecycle`). One that does not ends the app's turn with its next `result`. */
  tellsWhoseTurn = false;
  /** A turn that the program began by itself and that the app does not show yet. */
  ownTurn: OwnTurn | null = null;
  onOwnTurn: (() => void) | null = null;

  teardownPersistentQuery(reason: string = 'teardown'): void {
    return persistentQuery.teardownPersistentQuery.call(this, reason)
  }

  beginPersistentTurn(prompt: SDKUserMessage, options: Options, thinking: Partial<Options>, goesOn?: boolean): Promise<AsyncIterable<SDKMessage>> {
    return persistentQuery.beginPersistentTurn.call(this, prompt, options, thinking, goesOn)
  }

  syncPersistentModel(model: string | undefined): Promise<void> {
    return persistentQuery.syncPersistentModel.call(this, model)
  }

  syncPersistentThinking(thinking: Partial<Options>): Promise<void> {
    return persistentQuery.syncPersistentThinking.call(this, thinking)
  }

  syncPersistentMcpServers(servers: Options['mcpServers']): Promise<void> {
    return persistentQuery.syncPersistentMcpServers.call(this, servers)
  }

  startPersistentConsumer(): void {
    return persistentQuery.startPersistentConsumer.call(this)
  }

  routeBackgroundMessage(message: SDKMessage): void {
    return persistentQuery.routeBackgroundMessage.call(this, message)
  }

  /** Told when the program begins a turn by itself: the host shows it with a turn of its own (`ChatOptions.goesOnWithOwnTurn`). */
  setOwnTurnSink(sink: (() => void) | null): void {
    this.onOwnTurn = sink;
  }

  hasOwnTurn(): boolean {
    return this.ownTurn !== null;
  }

  /** Wire the between-turns background-event sink (SessionManager forwards to registry/renderer). */
  setBackgroundEventSink(sink: ((event: AgentEvent) => void) | null): void {
    this.onBackgroundEvent = sink;
  }

  /**
   * Stop one background task (shell, agent or workflow) through the live query. The SDK confirms
   * with a task_notification (status 'stopped'), which resolves the task's chip. False when no query
   * is alive: the task ended with the subprocess that ran it.
   */
  async stopBackgroundTask(taskId: string): Promise<boolean> {
    const live = this.currentQuery;
    if (!live) return false;
    await live.stopTask(taskId);
    return true;
  }

  /**
   * Get the session ID for mode operations.
   * Returns a temp ID if no session is configured (shouldn't happen in practice).
   */
  get modeSessionId(): string {
    return this.config.session?.id || `temp-${Date.now()}`;
  }

  /**
   * Get the workspace root path for workspace-scoped operations.
   */
  get workspaceRootPath(): string {
    return this.config.workspace.rootPath;
  }

  resolveProjectContext(
    memoryPolicy?: import('@nexgile/session-tools-core').SessionMemoryPolicy,
  ): import('../projects/types.ts').ProjectPromptContext | null {
    return lifecycle.resolveProjectContext.call(this, memoryPolicy)
  }

  /** The session's memory policy now (live from SessionManager when registered). */
  currentMemoryPolicy(): import('@nexgile/session-tools-core').SessionMemoryPolicy {
    return getSessionMemoryPolicy(this.config.session?.id, this.workspaceRootPath, this.config.session)
  }

  /** Per-turn notice when the memory policy changed since the prompt was pinned. */
  memoryPolicyNotice(): string | null {
    return formatMemoryPolicyChangeNotice(this.pinnedMemoryPolicy, this.currentMemoryPolicy())
  }

  // Callback for permission requests - set by application to receive permission prompts
  public onPermissionRequest: PermissionCallback | null = null;

  // Debug callback for status messages
  public onDebug: ((message: string) => void) | null = null;

  /** Callback when permission mode changes */
  public onPermissionModeChange: ((mode: PermissionMode) => void) | null = null;

  // Callback when a plan is submitted - set by application to display plan message
  public onPlanSubmitted: ((planPath: string) => void) | null = null;

  /**
   * Set while a session tool that hands the turn to the UI (SubmitPlan, an auth tool) is still
   * running: `interruptForHandoff` then only marks the interrupt, and the tool's result releases it.
   */
  toolHandoff: { interrupt: boolean; timer: ReturnType<typeof setTimeout> | null } | null = null;

  /** The shortening that the program just made is followed by what holds for the work (`contextAfterSummary`). */
  isSaidAgain = false;

  /** Test seam for `HANDOFF_RESULT_WAIT_MS`. */
  handoffResultWaitMs?: number;

  /** Test seam for STOPPED_TURN_RESULT_WAIT_MS. */
  stoppedTurnResultWaitMs?: number;

  // Callback when authentication is requested (unified auth flow)
  // This follows the SubmitPlan pattern:
  // 1. Tool calls onAuthRequest
  // 2. Session manager creates auth-request message and calls interruptForHandoff (which waits
  //    for the tool's result, see `toolHandoff`)
  // 3. User completes auth in UI
  // 4. Auth result is sent as a "faked user message"
  // 5. Agent resumes and processes the result
  public onAuthRequest: ((request: AuthRequest) => void) | null = null;

  // Callback when a source config changes (hot-reload from file watcher)
  public onSourceChange: ((slug: string, source: LoadedSource | null) => void) | null = null;

  // onSourcesListChange, onConfigValidationError, and onSourceActivationRequest are inherited from BaseAgent

  // Callback when token usage is updated (for context window display).
  // Note: Full UsageTracker integration is planned for Phase 4 refactoring.
  public onUsageUpdate: ((update: { inputTokens: number; contextWindow?: number; cacheHitRate?: number }) => void) | null = null;

  constructor(config: ClaudeAgentConfig) {
    // Resolve model: prioritize session model > config model > current Anthropic default.
    // An "Auto" session picks its model per turn (setModel before each chat): start on the resolved one.
    const sessionModel = config.session?.model === AUTO_MODEL_ID ? undefined : config.session?.model;
    const model = sessionModel ?? config.model ?? DEFAULT_MODEL;

    // Context window from registry (1M for Opus/Sonnet 4.6, 200K for others)
    const CLAUDE_CONTEXT_WINDOW = getModelContextWindow(model) ?? 200_000;

    // BaseAgent gets the whole config as this.config (and initializes model, thinkingLevel, profile,
    // permissionManager, sourceManager, etc.). Never rebuild it from a field list: see ClaudeAgentConfig.
    super({ ...config, provider: 'anthropic', model }, DEFAULT_MODEL, CLAUDE_CONTEXT_WINDOW);

    this.isHeadless = config.isHeadless ?? false;
    this.automationSystem = config.automationSystem;
    this.connectionEnv = config.connectionEnv ?? null;

    // Initialize event adapter for SDK message → AgentEvent conversion
    this.eventAdapter = new ClaudeEventAdapter({
      onDebug: (msg) => this.onDebug?.(msg),
      mapSDKError: (errorCode) => this.mapSDKErrorToTypedError(errorCode),
    });

    // Log which model is being used (helpful for debugging custom models)
    this.debug(`Using model: ${model}`);

    // Initialize sessionId from session config for conversation resumption
    if (config.session?.sdkSessionId) {
      this.sessionId = config.session.sdkSessionId;
    }
    // Initialize branch params for SDK-level fork (resume parent + forkSession)
    if (config.session?.branchFromSdkSessionId) {
      this.branchFromSdkSessionId = config.session.branchFromSdkSessionId;
      this.branchFromSdkCwd = config.session.branchFromSdkCwd ?? null;
      this.branchFromSdkTurnId = config.session.branchFromSdkTurnId ?? null;
    }

    // Initialize permission mode state with callbacks
    const sessionId = this.modeSessionId;
    // Get initial mode: from session, or from global default
    const globalDefaults = loadConfigDefaults();
    const initialMode: PermissionMode = config.session?.permissionMode ?? globalDefaults.workspaceDefaults.permissionMode;

    initializeModeState(sessionId, initialMode, {
      onStateChange: (state) => {
        // Sync permission mode state with agent
        this.safeMode = state.permissionMode === 'safe';
        // Notify UI of permission mode changes
        this.onPermissionModeChange?.(state.permissionMode);
      },
    });

    // Register session-scoped tool callbacks
    registerSessionScopedToolCallbacks(sessionId, {
      onPlanSubmitted: (planPath) => {
        this.onDebug?.(`[ClaudeAgent] onPlanSubmitted received: ${planPath}`);
        this.beginToolHandoff();
        this.onPlanSubmitted?.(planPath);
      },
      onAuthRequest: (request) => {
        this.onDebug?.(`[ClaudeAgent] onAuthRequest received: ${request.sourceSlug} (type: ${request.type})`);
        this.beginToolHandoff();
        this.onAuthRequest?.(request);
      },
      queryFn: (request) => this.queryLlm(request),
      spawnSessionFn: (input) => this.preExecuteSpawnSession(input),
      browserModelVision: () => this.browserModelVision(),
      computerUseModelSupport: () => this.computerUseModelSupport(),
      onBrowserTextOnly: (model) => this.onBrowserTextOnly?.(model),
    });

    // Start config watcher for hot-reloading source changes
    // Only start in non-headless mode to avoid overhead in batch/script scenarios
    if (!this.isHeadless) {
      this.startConfigWatcher();
    }
  }

  override postInit(): Promise<PostInitResult> {
    return lifecycle.postInit.call(this)
  }

  /** Fail closed: see lifecycle.recheckAuthFailure. Returns what still fails, or null. */
  recheckAuthFailure(): Promise<ClaudeAuthFailure | null> {
    return lifecycle.recheckAuthFailure.call(this)
  }

  // Config watcher methods (startConfigWatcher, stopConfigWatcher) are now inherited from BaseAgent
  // Thinking level methods (setThinkingLevel, getThinkingLevel) are inherited from BaseAgent

  // "Always Allow" keys come with each prompt (PromptInfo.remember) and are applied via
  // this.permissionManager.remember(); see core/permission-remember.ts

  /**
   * The profile's rate limit (PRV-04): the main agent's requests start at least
   * `modelSettings.rateLimitSeconds` apart. A request's start is recorded when its
   * response begins (`noteRequestStarted`), and the hooks that run before the next
   * request (UserPromptSubmit, PostToolUse) wait for the slot.
   */
  private readonly requestRateLimiter = createRequestRateLimiter(() => {
    const connection = this.config.connectionSlug ? getLlmConnection(this.config.connectionSlug) : null;
    return connection?.modelSettings?.rateLimitSeconds;
  });

  /** Waits until the profile's rate limit lets the next request go. */
  async waitForRequestSlot(): Promise<{ continue: true }> {
    await this.requestRateLimiter.wait(undefined, false);
    return { continue: true };
  }

  /** A main-agent model response began (its request went out). */
  noteRequestStarted(): void {
    this.requestRateLimiter.markStart();
  }

  /** Whether this session talks to Anthropic directly, where the Agent tool's model aliases resolve. */
  usesFirstPartyClaude(): boolean {
    const connection = this.config.connectionSlug ? getLlmConnection(this.config.connectionSlug) : null;
    // A Microsoft Foundry key is `api_key` too, but its models are deployment names (COW-03).
    return connection?.providerType === 'anthropic' && !connection.foundry
      && (connection.authType === 'oauth' || connection.authType === 'api_key');
  }

  respondToPermission(requestId: string, allowed: boolean, alwaysAllow: boolean = false): string[] {
    return lifecycle.respondToPermission.call(this, requestId, allowed, alwaysAllow)
  }

  // isInSafeMode() is now inherited from BaseAgent

  async getToken(): Promise<string | null> {
    // Only return token if explicitly provided via config
    // Sources handle their own authentication
    return this.config.mcpToken ?? null;
  }

  protected async *chatImpl(
    userMessage: string,
    attachments?: FileAttachment[],
    options?: ChatOptions
  ): AsyncGenerator<AgentEvent> {
    yield* this.pendingSteers.runTurn(this.chatTurn(userMessage, attachments, options));
  }

  /** One turn of the program. What failed is asked again with this and not with `chat`: the message has the turn's context by then, and `chat` would take the words in it for the person's own. */
  chatTurn(
    userMessage: string,
    attachments?: FileAttachment[],
    options?: ChatOptions
  ): AsyncGenerator<AgentEvent> {
    return chatTurnModule.chatTurn.call(this, userMessage, attachments, options)
  }

  buildTextPrompt(text: string, attachments?: FileAttachment[]): string {
    return promptBuilding.buildTextPrompt.call(this, text, attachments)
  }

  buildSDKUserMessage(text: string, attachments?: FileAttachment[]): SDKUserMessage {
    return promptBuilding.buildSDKUserMessage.call(this, text, attachments)
  }

  mapImageMediaType(mimeType?: string): 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | null {
    return promptBuilding.mapImageMediaType.call(this, mimeType)
  }

  parseApiErrorFromDebugLog(): Promise<ClaudeSdkApiError | null> {
    return errors.parseApiErrorFromDebugLog.call(this)
  }

  getCapturedApiErrorForSession() {
    return errors.getCapturedApiErrorForSession.call(this)
  }

  mapSDKErrorToTypedError(
    errorCode: SDKAssistantMessageError
  ): Promise<{ type: 'typed_error'; error: AgentError }> {
    return errors.mapSDKErrorToTypedError.call(this, errorCode)
  }

  detectInactiveSourceToolError(
    event: AgentEvent,
    toolIndex: ToolIndex
  ): { sourceSlug: string; toolName: string; input: unknown } | null {
    return errors.detectInactiveSourceToolError.call(this, event, toolIndex)
  }

  clearHistory(): void {
    return turnControl.clearHistory.call(this)
  }

  override redirect(message: string, metadata?: RedirectMetadata): boolean {
    return turnControl.redirect.call(this, message, metadata)
  }

  override canSteerNow(): boolean {
    return !!this.currentQuery && !!this.currentQueryAbortController && this.pendingSteers.isAccepting() && !this.isCompactionInFlight();
  }

  takePendingSteers(): PendingSteer[] {
    this.pendingSteers.pause();
    return this.pendingSteers.drain();
  }

  /**
   * A /compact turn is running. Claude steers are delivered at the next tool
   * call, which a compaction turn never makes, so the session layer queues
   * the message for replay instead (OSS #1058).
   */
  override isCompactionInFlight(): boolean {
    // Optional chaining: partially constructed agents (teardown, prototype-based
    // test fixtures) have no adapter and must read as "not compacting".
    return this.isProcessing() && this.eventAdapter?.isManualCompactionRequested() === true;
  }

  pinCreatedPrHook(input: SdkAutomationInput): Promise<{
    continue: boolean;
    hookSpecificOutput?: { hookEventName: 'PostToolUse'; additionalContext: string };
  }> {
    return turnControl.pinCreatedPrHook.call(this, input)
  }

  enforceCommandTimeoutHook(input: SdkAutomationInput): Promise<{
    continue: boolean;
    hookSpecificOutput?: { hookEventName: 'PostToolUse'; additionalContext: string };
  }> {
    return turnControl.enforceCommandTimeoutHook.call(this, input)
  }

  replaceToolOutput(input: SdkAutomationInput, signal?: AbortSignal): Promise<{
    continue: boolean;
    hookSpecificOutput?: { hookEventName: 'PostToolUse'; updatedToolOutput?: unknown; additionalContext?: string };
  }> {
    return turnControl.replaceToolOutput.call(this, input, signal)
  }

  guardLargeMcpToolOutput(input: SdkAutomationInput): Promise<{
    continue: boolean;
    hookSpecificOutput?: { hookEventName: 'PostToolUse'; updatedToolOutput: unknown };
  }> {
    return turnControl.guardLargeMcpToolOutput.call(this, input)
  }

  /** hooks.json PreToolUse `ask` answers by tool call id, read by the permission pipeline (MSH-14). */
  readonly hooksJsonAsks = new Map<string, string>()

  /** The SDK asks before an automatic condense; its PreCompact callback runs the hooks.json hooks. */
  /** The SDK's PostCompact callback hands over a condense's summary (hooks-json-sdk.ts). */
  protected override givesClaudeMd(): boolean {
    return true;
  }

  protected override reportsCompactSummaryApart(): boolean {
    return true;
  }

  protected override firesAutoPreCompactItself(): boolean {
    return true
  }

  agentPostToolUseHook(input: SdkAutomationInput): Promise<{
    continue: boolean;
    hookSpecificOutput?: { hookEventName: 'PostToolUse' | 'PostToolUseFailure'; additionalContext: string };
  }> {
    return turnControl.agentPostToolUseHook.call(this, input)
  }

  filterIgnoredSearchOutput(input: SdkAutomationInput): Promise<{
    continue: boolean;
    hookSpecificOutput?: { hookEventName: 'PostToolUse'; updatedToolOutput: unknown };
  }> {
    return turnControl.filterIgnoredSearchOutput.call(this, input)
  }

  override interruptForHandoff(reason: AbortReason): void {
    return turnControl.interruptForHandoff.call(this, reason)
  }

  /** A session tool is handing the turn to the UI; its handoff interrupt waits for its result. */
  beginToolHandoff(): void {
    if (this.toolHandoff?.timer) clearTimeout(this.toolHandoff.timer);
    this.toolHandoff = { interrupt: false, timer: null };
  }

  /** The tool that handed the turn to the UI has its result in the transcript: interrupt now. */
  releaseToolHandoffOn(event: AgentEvent): void {
    if (this.toolHandoff && event.type === 'tool_result' && HANDOFF_TOOL_NAMES.has(event.toolName ?? '')) this.releaseToolHandoff();
  }

  /** Run the handoff interrupt deferred by `interruptForHandoff`, if one was asked for. */
  releaseToolHandoff(): void {
    const handoff = this.toolHandoff;
    if (!handoff) return;
    this.toolHandoff = null;
    if (handoff.timer) clearTimeout(handoff.timer);
    if (handoff.interrupt) this.interruptCurrentQuery();
  }

  interruptCurrentQuery(): void {
    void this.currentQuery?.interrupt().catch((error) => {
      this.debug(`Claude handoff interrupt failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  stopTurn(reason: AbortReason = AbortReason.UserStop): boolean {
    this.markTurnInterrupted(reason)
    return turnControl.stopTurn.call(this, reason)
  }

  answerInactiveSourceCall(sourceSlug: string, sourceExists: boolean) {
    return turnControl.answerInactiveSourceCall.call(this, sourceSlug, sourceExists)
  }

  /**
   * End the turn after a source activation; the host re-sends the request as a new turn, which gets
   * the source's tools. With keep-alive the turn is stopped like a user Stop (nothing to do when it
   * already ended), so the query and its background agents live on and that turn sets the new servers
   * on it (syncPersistentMcpServers); a per-turn query is aborted and the next one starts with them.
   */
  endTurnForSourceActivation(): void {
    if (this.keepBackgroundTasksAlive && this.persistentInput) {
      this.stopTurn(AbortReason.SourceActivated);
      return;
    }
    this.forceAbort(AbortReason.SourceActivated);
  }

  forceAbort(reason: AbortReason = AbortReason.UserStop): void {
    this.markTurnInterrupted(reason)
    return turnControl.forceAbort.call(this, reason)
  }

  getModel(): string {
    return this._model;
  }

  /**
   * Get the list of SDK tools (captured from init message)
   */
  getSdkTools(): string[] {
    return this.eventAdapter.sdkTools;
  }

  setModel(model: string): void {
    super.setModel(model);
  }

  // ============================================================
  // Mini Agent Mode (uses centralized constants from BaseAgent)
  // ============================================================

  /**
   * Check if running in mini agent mode.
   * Uses the centralized `systemPromptPreset` flag from BaseAgent.
   */
  isMiniAgent(): boolean {
    return this.config.systemPromptPreset === 'mini';
  }

  getMiniAgentConfig(): MiniAgentConfig {
    return miniAgent.getMiniAgentConfig.call(this)
  }

  // getMiniSystemPrompt() and filterMcpServersForMiniAgent() are inherited from BaseAgent

  getWorkspace(): Workspace {
    return this.config.workspace;
  }

  setWorkspace(workspace: Workspace): void {
    this.config.workspace = workspace;
    // Clear session when switching workspaces - caller should set session separately if needed
    this.sessionId = null;
    // Note: MCP proxy needs to be reinitialized by the caller (useAgent hook)
  }

  getSessionId(): string | null {
    return this.sessionId;
  }

  setSessionId(sessionId: string | null): void {
    this.sessionId = sessionId;
  }

  /**
   * Update the working directory for this agent's session.
   * Called when user changes the working directory in the UI.
   */
  updateWorkingDirectory(path: string): void {
    const previous = this.config.session?.workingDirectory;
    if (this.config.session) {
      this.config.session.workingDirectory = path;
    }
    this.hooksFollowFolder(previous ?? this.workingDirectory, path);
  }

  /**
   * Set source servers (user-defined sources)
   * These are MCP servers and API tools added via the source selector UI
   * @param mcpServers Pre-built MCP server configs with auth headers
   * @param apiServers In-process MCP servers for REST APIs
   * @param intendedSlugs Optional list of source slugs that should be considered active
   *                      (what the UI shows as active, even if build failed)
   */

  // isSourceServerActive, getActiveSourceServerNames, setAllSources, getAllSources, markSourceUnseen
  // are now inherited from BaseAgent and delegate to this.sourceManager

  // setTemporaryClarifications is now inherited from BaseAgent

  async close(): Promise<void> {
    this.forceAbort();
  }

  // ============================================================
  // AgentBackend Interface Methods
  // ============================================================

  /**
   * Abort current query (async interface for AgentBackend compatibility).
   * Wraps forceAbort() in a Promise.
   */
  async abort(reason?: string): Promise<void> {
    this.forceAbort();
  }

  /**
   * Destroy the agent and clean up resources.
   * Calls super.destroy() for base cleanup, then Claude-specific cleanup.
   */
  destroy(): void {
    // Never let a suspended hook inject into a subsequent turn.
    this.pendingSteers.pause();
    // Claude-specific cleanup first
    this.currentQueryAbortController?.abort();
    // WS2: tear down the persistent streaming-input query (if any) so no
    // subprocess/background sub-agents leak past the agent's lifetime.
    this.teardownPersistentQuery('destroy');
    this.pendingPermissions.clear();
    void this.sessionSandbox?.dispose();
    this.sessionSandbox = null;

    // Clear pinned system prompt state
    this.pinnedPreferencesPrompt = null;
    this.pinnedIncludeCoAuthoredBy = null;
    this.pinnedProjectContext = null;
    this.preferencesDriftNotified = false;

    // Clear Claude-specific callbacks (not handled by BaseAgent)
    this.onSourcesListChange = null;
    this.onConfigValidationError = null;
    this.onUsageUpdate = null;

    // Clean up session-specific state
    const configSessionId = this.config.session?.id;
    if (configSessionId) {
      clearPlanFileState(configSessionId);
      unregisterSessionScopedToolCallbacks(configSessionId);
      cleanupSessionScopedTools(configSessionId);
      cleanupModeState(configSessionId);
    }

    // Clear session
    this.sessionId = null;
    // Its CLI processes are gone: the key proxy token goes with them (RUN-20)
    lifecycle.releaseKeyGrant.call(this);

    // Base cleanup (stops config watcher, clears whitelists, resets source trackers)
    super.destroy();
  }

  /** The keep-alive CLI between two turns. */
  hasIdleProcess(): boolean {
    return this.persistentInput !== null && this.activeTurnChannel === null && this.stoppedTurn === null && (!this.ownTurn || this.ownTurn.result !== null);
  }

  async endIdleProcess(): Promise<void> {
    if (this.hasIdleProcess()) this.teardownPersistentQuery('idle');
  }

  /**
   * Check if currently processing a query.
   */
  isProcessing(): boolean {
    return this.currentQuery !== null;
  }

  /**
   * Get current permission mode.
   */
  getPermissionMode(): PermissionMode {
    return getPermissionMode(this.modeSessionId);
  }

  /**
   * Set permission mode.
   */
  setPermissionMode(mode: PermissionMode): void {
    setPermissionMode(this.modeSessionId, mode);
  }

  /**
   * Cycle to next permission mode.
   */
  cyclePermissionMode(): PermissionMode {
    return cyclePermissionMode(this.modeSessionId);
  }

  // getActiveSourceSlugs() is now inherited from BaseAgent

  // ============================================================
  // Branch preflight
  // ============================================================

  /**
   * Branch preflight is intentionally a no-op for Claude sessions.
   *
   * The SDK's fork mechanism (resume + forkSession) runs naturally on the
   * first user message in chat(). Attempting to pre-fork with a separate
   * SDK subprocess is unreliable — the forked session gets garbage-collected
   * by Anthropic before the user sends their first message, or the subprocess
   * crashes during initialization.
   *
   * Defense-in-depth recovery in chat() handles fork failures:
   * - wasResuming covers branchFromSdkSessionId
   * - Session-expired detection checks errorMsg, rawErrorMsg, and stderr
   * - branchFromSdkSessionId is cleared on recovery to prevent retry loops
   */
  override async ensureBranchReady(): Promise<void> {
    // No preflight needed — fork happens on first chat() call via
    // resume: branchFromSdkSessionId + forkSession: true
  }

  runMiniCompletion(prompt: string): Promise<string | null> {
    // Managed settings (issue #79): no completion when the organization allows none of this agent's models
    if (!this.hasAllowedUtilityModel()) return Promise.resolve(null)
    return miniAgent.runMiniCompletion.call(this, prompt)
  }

  /**
   * Pick the first existing directory among the cwd candidates.
   *
   * `branchFromSdkCwd` is consulted only on the first attempt of a branched
   * session — pre-spawn detection (in `chat()`) routes stale-branch cases
   * through `recoverFromStaleBranchFork` before this method runs, so the
   * branch candidate here is only relevant in the rare race where the cwd
   * vanishes between the pre-spawn check and the actual spawn.
   */
  resolveSpawnCwd({
    isRetry,
    sessionId,
  }: {
    isRetry: boolean;
    sessionId: string | null;
  }): string {
    const candidates: Array<string | null | undefined> = [
      !isRetry && this.branchFromSdkSessionId ? this.branchFromSdkCwd : null,
      this.config.session?.sdkCwd,
      sessionId ? getSessionPath(this.workspaceRootPath, sessionId) : null,
      this.workspaceRootPath,
    ];
    for (const c of candidates) {
      if (isExistingDirectory(c)) return c!;
    }
    // workspaceRootPath itself is missing — pathological, but we have nothing
    // better to fall back to. Let the SDK surface the spawn failure.
    debug('[ClaudeAgent] No cwd candidate exists; falling back to workspaceRootPath anyway', {
      candidates,
    });
    return this.workspaceRootPath;
  }

  recoverFromStaleBranchFork(
    userMessage: string,
    attachments: FileAttachment[] | undefined,
    isPreSpawn: boolean,
  ): AsyncGenerator<AgentEvent> {
    return miniAgent.recoverFromStaleBranchFork.call(this, userMessage, attachments, isPreSpawn)
  }

  beginAnew(userMessage: string): Promise<string> {
    return miniAgent.beginAnew.call(this, userMessage)
  }

  generateBranchFallbackContext(): Promise<string | null> {
    return miniAgent.generateBranchFallbackContext.call(this)
  }

  queryLlm(request: LLMQueryRequest, options?: LLMQueryOptions): Promise<LLMQueryResult> {
    let allowed: LLMQueryRequest
    try {
      allowed = this.applyManagedQueryModel(request)
    } catch (error) {
      return Promise.reject(error)
    }
    return miniAgent.queryLlm.call(this, allowed, options)
  }
}

// ============================================================
// Backward Compatibility Exports
// ============================================================
// These aliases allow gradual migration from CraftAgent to ClaudeAgent.
// Once all consumers are updated, these can be removed.

/** @deprecated Use ClaudeAgent instead */
export { ClaudeAgent as CraftAgent };

/** @deprecated Use ClaudeAgentConfig instead */
export type { ClaudeAgentConfig as CraftAgentConfig };
