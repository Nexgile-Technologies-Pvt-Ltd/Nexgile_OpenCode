/**
 * Pi Backend (Subprocess RPC Client)
 *
 * Thin subprocess client for the Pi coding agent. Spawns a pi-agent-server
 * subprocess and communicates via JSONL over stdin/stdout.
 *
 * The subprocess runs the Pi SDK (@earendil-works/pi-coding-agent) in-process,
 * handles tool wrapping, permission enforcement, and LLM queries.
 * This file manages subprocess lifecycle, JSONL protocol, event forwarding,
 * and proxy tool routing for MCP/API sources.
 *
 * Auth is API key based. Keys are retrieved from the credential manager
 * and passed to the subprocess during initialization.
 */

import type { ChildProcess } from 'node:child_process'
import type { AgentEvent } from '@nexgile/core/types'
import type { FileAttachment } from '../utils/files.ts'
import type { LineReader } from '../utils/json-lines.ts'
import type { BackendConfig, BackendRuntimeUpdate, ChatOptions, PendingSteer, RedirectMetadata, SdkMcpServerConfig } from './backend/types.ts'
import { AbortReason } from './backend/types.ts'
import type { ThinkingLevel } from './thinking-levels.ts'
import { getModelById } from '../config/models.ts'
import { BaseAgent } from './base-agent.ts'
import type { Workspace } from '../config/storage.ts'
import { PiEventAdapter } from './backend/pi/event-adapter.ts'
import type { PiCompactResult, PiLargeResultGateRequest } from './backend/pi/protocol.ts'
import { EventQueue } from './backend/event-queue.ts'
import type { ProjectPromptContext } from '../projects/types.ts'
import type { SessionToolContext } from './claude-context.ts'
import type { McpClientPool, ProxyToolDef } from '../mcp/mcp-pool.ts'
import { join } from 'path'
import { homedir } from 'os'
import type { AgentError } from './errors.ts'
import type { AgentKeyGrant } from './key-broker.ts'
import type { PermissionRemember } from './core/permission-remember.ts'
import type { LLMQueryOptions, LLMQueryRequest, LLMQueryResult } from './llm-tool.ts'
import type { PendingEphemeralRequest } from './pi-agent/helpers.ts'
import * as subprocess from './pi-agent/subprocess.ts'
import type { SessionMemoryPolicy } from '@nexgile/session-tools-core'
import { getSessionMemoryPolicy } from '../memory/session-policy.ts'
import { formatMemoryPolicyChangeNotice } from '../memory/prompt.ts'
import * as auth from './pi-agent/auth.ts'
import * as subprocessMessages from './pi-agent/subprocess-messages.ts'
import * as toolCalls from './pi-agent/tool-calls.ts'
import * as subprocessRequests from './pi-agent/subprocess-requests.ts'
import * as chat from './pi-agent/chat.ts'
import * as control from './pi-agent/control.ts'
import * as miniAndErrors from './pi-agent/mini-and-errors.ts'
import { getProxyEnvVars } from '../config/proxy-env.ts'
import { withStartupManagedAuthEnv } from '../config/llm-connections.ts'
import { AGENT_VIEW_ENV } from '../sandbox/agent-view.ts'
import { COMMAND_ENV_DENY_ENV, withoutDeniedEnv } from '../sandbox/command-env.ts'
import { setByTheClaudeProgram } from '../sandbox/own-system.ts'
import { OWN_SECRETS_ROOT_ENV } from '../sandbox/session-secrets.ts'
import { isSandboxForced } from '../sandbox/settings.ts'
import { getExtraCommandEnv, getSecretCommandEnv } from './extra-env.ts'
import { NO_RULES, type ProcessRules, rulesInForce } from '../rule-sets/in-force.ts'
import { SECRET_ENV_NAMES_ENV } from './secret-output.ts'
import { secretNamesOf } from './secret-names.ts'
import { PiSteerTracker } from './pi-agent/steer-tracker.ts'
import { afterCallInEditor } from './editor/index.ts'

export { PI_BACKEND_SESSION_TOOL_NAMES } from './pi-agent/helpers.ts'

// Method bodies of PiAgent live in ./pi-agent/*.ts (issue #90). Each is a function that
// takes `this: PiAgent`, and the method here calls it with `.call(this, ...)`. Small methods,
// the constructor, accessors, static members and methods that use `super` stay in this file.
// Members are not marked `private` because those modules use them.
/**
 * The Pi subprocess's environment. The Pi SDK authenticates from it, and its agent runs shell
 * commands with it, so it never carries a connection's credentials from process.env: the auth
 * variables Craft manages are at their startup values (the user's own). The session's own
 * values (a Bedrock connection's IAM keys) go in after that.
 */
export function buildPiSubprocessEnv(input: {
  envOverrides?: Record<string, string>;
  awsEnv: Record<string, string>;
  /** The provider's own endpoint variables (PRV-05, `buildProviderEnv`) */
  providerEnv?: Record<string, string>;
  sessionDir?: string;
}): NodeJS.ProcessEnv {
  const providerEnv = input.providerEnv ?? {};
  // Its commands inherit what the provider's sign-in needs (a Bedrock key)
  const ofConnection = secretNamesOf({ ...input.awsEnv, ...providerEnv });
  const secretNames = [...Object.keys(getSecretCommandEnv()), input.envOverrides?.[SECRET_ENV_NAMES_ENV], ...ofConnection].filter(Boolean).join(',');
  return {
    // Without the runner's variables and the AI connections' credentials in the cloud (RUN-16); as is on the desktop. Where people's own
    // secrets are (CTL-8) stays: the subprocess gives them to its commands' sandboxes and keeps them out of what its tools answer
    ...withoutDeniedEnv(withStartupManagedAuthEnv(process.env), name => name === OWN_SECRETS_ROOT_ENV),
    ...getProxyEnvVars(),
    // The cloud runner's workspace secrets (RUN-04) and the variables of its environment (MCH-3); empty on the desktop
    ...getExtraCommandEnv(),
    ...input.envOverrides,
    // Which of these are secret: the subprocess keeps their values out of what its tools answer
    ...(secretNames ? { [SECRET_ENV_NAMES_ENV]: secretNames } : {}),
    ...input.awsEnv,
    ...providerEnv,
    // RUN-16: the subprocess needs these and the connection's provider variables, its Bash commands must not get them
    ...(isSandboxForced() ? { [COMMAND_ENV_DENY_ENV]: [...Object.keys(input.awsEnv), ...Object.keys(providerEnv), OWN_SECRETS_ROOT_ENV, ...AGENT_VIEW_ENV, ...setByTheClaudeProgram()].join(',') } : {}),
    // Pass session dir for cross-process toolMetadataStore
    ...(input.sessionDir ? { NEXGILE_SESSION_DIR: input.sessionDir } : {}),
    // Propagate debug mode
    NEXGILE_DEBUG: (process.argv.includes('--debug') || process.env.NEXGILE_DEBUG === '1') ? '1' : '0',
  };
}

/** CTL-6: what a process knows of rules that was told nothing. */
export const NO_RULES_TOLD = JSON.stringify({ ...NO_RULES, without: [] } satisfies ProcessRules);

/**
 * Backend implementation using the Pi coding agent SDK via subprocess.
 *
 * Spawns a pi-agent-server subprocess and communicates via JSONL protocol.
 * Extends BaseAgent for common functionality (permission mode, source management,
 * planning heuristics, config watching, usage tracking).
 */
export class PiAgent extends BaseAgent {
  protected backendName = 'Nexgile Code Backend';

  // ============================================================
  // Subprocess State
  // ============================================================

  // Subprocess process handle
  subprocess: ChildProcess | null = null;

  stdoutLines: LineReader | null = null;

  subprocessReady: Promise<void> | null = null;

  /** The folder the subprocess was started in */
  subprocessCwd: string | null = null;
  /** The start of the subprocess under way, which every caller of ensureSubprocess waits for */
  subprocessStarting: Promise<void> | null = null;
  /** The agent was ended (`destroy`, `disposeForRestart`): a start still under way must leave no process behind */
  isEnded = false;

  subprocessReadyResolve: (() => void) | null = null;

  /** Fails the ready wait when the subprocess exits or is stopped before it reports ready */
  subprocessReadyReject: ((error: Error) => void) | null = null;

  /** RUN-23: the cloud key proxy's grant the running subprocess holds, whose refusal names a refused credential. */
  keyGrant: AgentKeyGrant | null = null;

  // Pi session ID (managed by subprocess, reported back)
  piSessionId: string | null = null;

  // Proxy tool set last sent to the current subprocess (JSON; null: none yet), see syncProxyTools
  sentProxyTools: string | null = null;

  // State
  _isProcessing: boolean = false;
  /**
   * The subprocess reported this turn's agent run (`agent_start`) and not its end yet. A steer
   * reaches the turn only then: pi-agent-server handles its stdin concurrently and creates its
   * Pi session while handling the prompt, so a steer sent earlier is dropped ("Steer ignored —
   * no active session") although redirect() reported it delivered.
   */
  agentRunActive = false;

  abortReason?: AbortReason;
  /** Of the turn under way: its message is in the subprocess's conversation (ChatOptions). */
  onPromptHeard?: () => void;

  /** Aborted when the current turn stops; tool checks started in the turn watch it. */
  turnAbort = new AbortController();

  /** Messages steered into the running turn that the model has not read yet (takePendingSteers). */
  steers = new PiSteerTracker();

  // Event adapter
  adapter: PiEventAdapter;

  // Event queue for streaming (AsyncGenerator pattern over subprocess JSONL)
  eventQueue = new EventQueue();

  // Error deduplication — suppress identical consecutive errors after a threshold
  // to prevent a broken subprocess from flooding the user's session.
  lastSubprocessError: string | null = null;

  subprocessErrorRepeatCount = 0;

  static readonly MAX_IDENTICAL_SUBPROCESS_ERRORS = 3;

  // Pinned system-prompt components. Claude already pins these for SDK resume
  // consistency; Pi gets the same behavior so preferences/project context do
  // not silently mutate the cached system prefix mid-session.
  pinnedPreferencesPrompt: string | null = null;

  pinnedIncludeCoAuthoredBy: boolean | null = null;

  pinnedProjectContext: ProjectPromptContext | null = null;

  /** Memory policy pinned with the system prompt; a later change is announced per turn. */
  pinnedMemoryPolicy: SessionMemoryPolicy | null = null;

  promptDriftNotified = false;

  resolveProjectContext(memoryPolicy?: SessionMemoryPolicy): ProjectPromptContext | null {
    return subprocess.resolveProjectContext.call(this, memoryPolicy)
  }

  /** The session's memory policy now (live from SessionManager when registered). */
  currentMemoryPolicy(): SessionMemoryPolicy {
    return getSessionMemoryPolicy(this.config.session?.id, this.config.workspace.rootPath, this.config.session)
  }

  /** Per-turn notice when the memory policy changed since the prompt was pinned. */
  memoryPolicyNotice(): string | null {
    return formatMemoryPolicyChangeNotice(this.pinnedMemoryPolicy, this.currentMemoryPolicy())
  }

  resetSubprocessErrorDedup(): void {
    this.lastSubprocessError = null;
    this.subprocessErrorRepeatCount = 0;
  }

  clearPinnedPromptSnapshot(): void {
    this.pinnedPreferencesPrompt = null;
    this.pinnedIncludeCoAuthoredBy = null;
    this.pinnedProjectContext = null;
    this.pinnedMemoryPolicy = null;
    this.promptDriftNotified = false;
  }

  // Ring buffer of recent subprocess stderr. Always on (independent of NEXGILE_DEBUG)
  // so that connection-test and other failures can surface what the subprocess
  // actually said, instead of a bare "timed out" with no context.
  stderrBuffer: string[] = [];

  stderrBufferBytes = 0;

  static readonly STDERR_BUFFER_MAX_BYTES = 8 * 1024;

  recordStderr(chunk: string): void {
    return subprocess.recordStderr.call(this, chunk)
  }

  /** Returns the most recent subprocess stderr output (up to ~8KB). Empty string if nothing captured. */
  getRecentStderr(): string {
    return this.stderrBuffer.join('');
  }

  /** Index of the SDK turn (model response) in progress; the step key for Supervised mode (#35). */
  supervisedStep = 0;

  // Pending permission requests (used by handlePreToolUseRequest for ask-mode prompting)
  pendingPermissions: Map<string, {
    resolve: (allowed: boolean) => void;
    toolName: string;
    /** What "Always Allow" stores, as computed by the permission check. */
    remember?: PermissionRemember;
  }> = new Map();

  // Pending tool executions (correlation map for subprocess tool_execute_request -> main process -> tool_execute_response)
  pendingToolExecutions: Map<string, {
    resolve: (result: { content: string; isError: boolean }) => void;
    reject: (error: Error) => void;
  }> = new Map();

  // Pending utility requests own their timeout handles so every terminal path
  // (result, error, timeout, exit, teardown) can release the timer immediately.
  pendingMiniCompletions = new Map<string, PendingEphemeralRequest<string | null>>();

  // Separate from pendingMiniCompletions because the payload shape differs:
  // queryLlm returns a full LLMQueryResult, not just text.
  pendingLlmQueries = new Map<string, PendingEphemeralRequest<LLMQueryResult>>();

  // Pending ensure_session_ready requests (branch preflight handshake)
  pendingEnsureSessionReady: Map<string, {
    resolve: (sessionId: string | null) => void;
    reject: (error: Error) => void;
  }> = new Map();

  // Invalidates a manual compact continuation if stop/dispose wins its await.
  compactionEpoch = 0;

  // Host-side deadline for a manual compact RPC. GPT-backed compactions on large
  // conversations legitimately take 60-120 s (one blocking summary call, no
  // progress stream); 5 min covers realistic cases. Overridable for tests.
  compactTimeoutMs = 300_000;

  // Pending compact requests (manual compaction RPC)
  pendingCompactions: Map<string, {
    resolve: (result: PiCompactResult) => void;
    reject: (error: Error) => void;
  }> = new Map();

  // Pending auto-compaction toggle requests
  pendingAutoCompactionToggles: Map<string, {
    resolve: (enabled: boolean) => void;
    reject: (error: Error) => void;
  }> = new Map();

  // Pending runtime config updates (custom endpoint model capability refresh)
  pendingRuntimeConfigUpdates: Map<string, {
    resolve: (updated: boolean) => void;
    reject: (error: Error) => void;
  }> = new Map();

  // Metadata captured before PreToolUse stripping, keyed by toolCallId.
  // This provides a deterministic bridge when side-channel metadata store misses.
  preToolMetadataByCallId: Map<string, {
    intent?: string;
    displayName?: string;
    capturedAt: number;
  }> = new Map();

  // Calls whose Pre Tool Use hooks already ran (E7-2): a proxy tool asks for approval twice.
  preToolHooksRunByCallId: Map<string, { context: string | null; postToolHooks: boolean }> = new Map();

  // Pool reference for convenience (from this.config.mcpPool)
  get mcpPool(): McpClientPool | undefined { return this.config.mcpPool; }

  // Cached session tool context (lazy-created on first session tool call)
  _sessionToolContext: SessionToolContext | null = null;

  // RPC request counter for unique IDs
  rpcIdCounter: number = 0;

  // OAuth token refresh (ChatGPT Plus)
  /**
   * @deprecated Use onBackendAuthRequired (inherited from BaseAgent) instead.
   * Kept as a getter/setter alias for backward compatibility.
   */
  get onChatGptAuthRequired(): ((reason: string) => void) | null {
    return this.onBackendAuthRequired;
  }

  set onChatGptAuthRequired(cb: ((reason: string) => void) | null) {
    this.onBackendAuthRequired = cb;
  }

  tokenRefreshInProgress: Promise<void> | null = null;

  // Global mutex: keyed by connectionSlug so multiple PiAgent instances
  // sharing the same connection don't race concurrent token refreshes.
  static globalRefreshMutex: Map<string, Promise<void>> = new Map();

  // ============================================================
  // Constructor
  // ============================================================

  constructor(config: BackendConfig) {
    const resolvedModel = config.model || '';
    const modelDef = getModelById(resolvedModel);
    super(config, resolvedModel, modelDef?.contextWindow);

    this._supportsBranching = true;

    this.piSessionId = config.session?.sdkSessionId || null;
    this.adapter = new PiEventAdapter();
    if (modelDef?.contextWindow) {
      this.adapter.setContextWindow(modelDef.contextWindow);
    }
    if (config.miniModel) {
      this.adapter.setMiniModel(config.miniModel);
    }

    // Set session dir on adapter for concurrent-safe toolMetadataStore lookups
    if (config.session?.id && config.workspace.rootPath) {
      this.adapter.setSessionDir(join(config.workspace.rootPath, 'sessions', config.session.id));
    }

    // Wire the adapter's async recovery fallbacks into the event queue. They
    // fire when the SDK doesn't follow through on a recovery it announced:
    // no compaction_start after a held overflow agent_end (e.g.
    // _overflowRecoveryAttempted was already true), or no auto_retry_start /
    // retried agent_start after an agent_end { willRetry: true }. They run
    // outside adaptEvent() so they can't yield through the generator —
    // instead, they call these callbacks to enqueue the parked error and
    // terminate the iterator.
    this.adapter.setRecoveryFallbackHandlers(
      (event) => this.eventQueue.enqueue(event),
      () => this.eventQueue.complete(),
    );

    if (!config.isHeadless) {
      this.startConfigWatcher();
    }
  }

  assertBackendSessionToolParity(): void {
    return subprocess.assertBackendSessionToolParity.call(this)
  }

  ensureSubprocess(): Promise<void> {
    return subprocess.ensureSubprocess.call(this)
  }

  spawnSubprocess(): Promise<void> {
    return subprocess.spawnSubprocess.call(this)
  }

  buildProxyToolDefs(): ProxyToolDef[] {
    return subprocess.buildProxyToolDefs.call(this)
  }

  syncProxyTools(): void {
    return subprocess.syncProxyTools.call(this)
  }

  getPiAuth(): Promise<{
    provider: string;
    credential:
      | { type: 'api_key'; key: string }
      | { type: 'oauth'; access: string; refresh: string; expires: number }
      | { type: 'iam'; accessKeyId: string; secretAccessKey: string; region?: string; sessionToken?: string }
      | { type: 'ambient' }
  } | null> {
    return auth.getPiAuth.call(this)
  }

  buildAwsEnv(
    piAuth: Awaited<ReturnType<PiAgent['getPiAuth']>>,
    runtime: { piAuthProvider?: string },
  ): Record<string, string> {
    return auth.buildAwsEnv.call(this, piAuth, runtime)
  }

  buildProviderEnv(runtime: { piAuthProvider?: string }): Promise<Record<string, string>> {
    return auth.buildProviderEnv.call(this, runtime)
  }

  refreshAndPushTokens(): Promise<void> {
    return auth.refreshAndPushTokens.call(this)
  }

  getApiKey(): Promise<string | null> {
    return auth.getApiKey.call(this)
  }

  handleLargeResultGateRequest(msg: PiLargeResultGateRequest): Promise<void> {
    return subprocessMessages.handleLargeResultGateRequest.call(this, msg)
  }

  send(cmd: Record<string, unknown>): void {
    return subprocessMessages.send.call(this, cmd)
  }

  handleLine(line: string): void {
    return subprocessMessages.handleLine.call(this, line)
  }

  handleSubprocessEvent(event: Record<string, unknown>): void {
    return subprocessMessages.handleSubprocessEvent.call(this, event)
  }

  handlePreToolUseRequest(req: {
    requestId: string;
    toolName: string;
    toolCallId?: string;
    input: Record<string, unknown>;
  }): Promise<void> {
    return toolCalls.handlePreToolUseRequest.call(this, req)
  }

  handleToolExecuteRequest(request: {
    requestId: string;
    toolName: string;
    toolCallId?: string;
    args: Record<string, unknown>;
  }): Promise<void> {
    return toolCalls.handleToolExecuteRequest.call(this, request)
  }

  routeToolCall(
    toolName: string,
    args: Record<string, unknown>,
    intent?: string,
  ): Promise<{ content: string; isError: boolean; images?: Array<{ data: string; mimeType: string }> }> {
    return toolCalls.routeToolCall.call(this, toolName, args, intent)
  }

  getSessionToolContext(): SessionToolContext {
    return toolCalls.getSessionToolContext.call(this)
  }

  executeSessionTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<{ content: string; isError: boolean; images?: Array<{ data: string; mimeType: string }> }> {
    return toolCalls.executeSessionTool.call(this, toolName, args)
  }

  /**
   * Handle session_tool_completed from subprocess.
   *
   * NOTE: For proxy-executed session tools, callbacks (onPlanSubmitted, etc.)
   * are already fired by executeSessionTool() via the SessionToolContext.
   * The subprocess sends this event because handleSessionEvent() detects the
   * mcp__session__ prefix; firing callbacks again here would double-fire them.
   */
  handleSessionToolCompleted(msg: Record<string, unknown>): void {
    const toolName = msg.toolName as string;
    const isError = msg.isError as boolean;
    this.debug(`Session tool completed: ${toolName} (isError=${isError})`);
    // Callbacks already handled by executeSessionTool() — no-op.
  }

  takePendingEphemeral<T>(
    map: Map<string, PendingEphemeralRequest<T>>,
    id: string,
  ): PendingEphemeralRequest<T> | undefined {
    const pending = map.get(id);
    if (!pending) return undefined;
    map.delete(id);
    clearTimeout(pending.timeout);
    return pending;
  }

  rejectPendingEphemeralMap<T>(
    map: Map<string, PendingEphemeralRequest<T>>,
    error: Error,
  ): void {
    for (const [id, pending] of map) {
      map.delete(id);
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
  }

  rejectAllPendingEphemeral(error: Error): void {
    this.rejectPendingEphemeralMap(this.pendingMiniCompletions, error);
    this.rejectPendingEphemeralMap(this.pendingLlmQueries, error);
  }

  /**
   * Handle mini_completion_result from subprocess.
   */
  handleMiniCompletionResult(msg: Record<string, unknown>): void {
    const id = msg.id as string;
    const text = msg.text as string | null;
    this.takePendingEphemeral(this.pendingMiniCompletions, id)?.resolve(text);
  }

  handleEnsureSessionReadyResult(msg: Record<string, unknown>): void {
    return subprocessRequests.handleEnsureSessionReadyResult.call(this, msg)
  }

  handleCompactResult(msg: Record<string, unknown>): void {
    return subprocessRequests.handleCompactResult.call(this, msg)
  }

  handleSetAutoCompactionResult(msg: Record<string, unknown>): void {
    return subprocessRequests.handleSetAutoCompactionResult.call(this, msg)
  }

  handleRuntimeConfigUpdateResult(msg: Record<string, unknown>): void {
    return subprocessRequests.handleRuntimeConfigUpdateResult.call(this, msg)
  }

  handleSubprocessExit(code: number | null, signal: string | null): void {
    return subprocessRequests.handleSubprocessExit.call(this, code, signal)
  }

  requestEnsureSessionReady(): Promise<string | null> {
    return subprocessRequests.requestEnsureSessionReady.call(this)
  }

  requestCompact(customInstructions?: string): Promise<PiCompactResult> {
    return subprocessRequests.requestCompact.call(this, customInstructions)
  }

  requestSetAutoCompaction(enabled: boolean): Promise<boolean> {
    return subprocessRequests.requestSetAutoCompaction.call(this, enabled)
  }

  requestRuntimeConfigUpdate(update: BackendRuntimeUpdate): Promise<boolean> {
    return subprocessRequests.requestRuntimeConfigUpdate.call(this, update)
  }

  startAhead(): Promise<void> {
    return this.ensureSubprocess()
  }

  override ensureBranchReady(): Promise<void> {
    return subprocessRequests.ensureBranchReady.call(this)
  }

  protected chatImpl(
    messageParam: string,
    attachments?: FileAttachment[],
    options?: ChatOptions
  ): AsyncGenerator<AgentEvent> {
    return chat.chatImpl.call(this, messageParam, attachments, options)
  }

  respondToPermission(requestId: string, allowed: boolean, alwaysAllow?: boolean): string[] {
    return control.respondToPermission.call(this, requestId, allowed, alwaysAllow)
  }

  updateRuntimeConfig(update: BackendRuntimeUpdate): Promise<boolean> {
    return control.updateRuntimeConfig.call(this, update)
  }

  override setModel(model: string): void {
    const previousModel = this.getModel();
    super.setModel(model);
    // Forward to subprocess so it uses the new model on next turn
    if (this.subprocess) {
      this.debug(`Forwarding model change to subprocess: ${previousModel} → ${model}`);
      this.send({ type: 'set_model', model });
    } else {
      this.debug(`Model updated but no subprocess to forward to: ${previousModel} → ${model}`);
    }
  }

  /** Multi-root (E2-10): the subprocess's bash sandbox lets commands write in the extra folders too. */
  override updateAdditionalDirectories(dirs: string[]): void {
    super.updateAdditionalDirectories(dirs);
    if (this.subprocess) this.send({ type: 'set_additional_directories', dirs });
  }

  /** What the subprocess was last told of the rules of its chat; it begins without any. */
  rulesTold = NO_RULES_TOLD;

  /** CTL-6: what of the rules the subprocess holds itself. It hears of them before its first command, and before the next one after each change; without any, nothing. */
  rulesForProcess(): ProcessRules {
    const { rules: { network }, saidBy, because } = rulesInForce(this.config.session?.id);
    const held = network ? { rules: { network }, saidBy: { network: saidBy.network ?? [] }, ...(because && { because }) } : NO_RULES;
    return { ...held, without: this.secretsTakenAway() };
  }

  override rulesChanged(): void {
    if (!this.subprocess) return;
    const rules = this.rulesForProcess();
    const told = JSON.stringify(rules);
    if (told === this.rulesTold) return;
    this.rulesTold = told;
    this.send({ type: 'set_rules', rules });
  }

  override setThinkingLevel(level: ThinkingLevel): void {
    const previousLevel = this.getThinkingLevel();
    super.setThinkingLevel(level);
    // Forward to subprocess so it uses the new thinking level on next turn
    if (this.subprocess) {
      this.debug(`Forwarding thinking level change to subprocess: ${previousLevel} → ${level}`);
      this.send({ type: 'set_thinking_level', level });
    } else {
      this.debug(`Thinking level updated but no subprocess to forward to: ${previousLevel} → ${level}`);
    }
  }

  // ============================================================
  // Source / MCP Integration
  // ============================================================

  override async setSourceServers(
    mcpServers: Record<string, SdkMcpServerConfig>,
    apiServers: Record<string, unknown>,
    intendedSlugs?: string[]
  ): Promise<void> {
    // BaseAgent.setSourceServers() handles:
    //   1. SourceManager state tracking (active slugs)
    //   2. McpClientPool sync (connecting/disconnecting MCP + API sources)
    await super.setSourceServers(mcpServers, apiServers, intendedSlugs);

    this.syncProxyTools();
  }

  // ============================================================
  // Lifecycle
  // ============================================================

  isProcessing(): boolean {
    return this._isProcessing;
  }

  abort(reason?: string): Promise<void> {
    this.markTurnInterrupted()
    return control.abort.call(this, reason)
  }

  forceAbort(reason: AbortReason): void {
    this.markTurnInterrupted(reason)
    return control.forceAbort.call(this, reason)
  }

  /**
   * Redirect mid-stream via Pi SDK's steer().
   * Delivers the message after the current tool finishes, skips remaining
   * queued tools, and continues with full context intact.
   * Events flow through the existing generator — no abort needed.
   */
  override canSteerNow(): boolean {
    return this._isProcessing && this.agentRunActive && !!this.subprocess && !this.isCompactionInFlight();
  }

  override redirect(message: string, metadata?: RedirectMetadata): boolean {
    return control.redirect.call(this, message, metadata)
  }

  /**
   * Transfer the steers the model has not read yet to the host (a Stop, a handoff or a teardown),
   * and have the subprocess drop them from its queue so they are not delivered with a later prompt.
   */
  takePendingSteers(): PendingSteer[] {
    return control.takePendingSteers.call(this)
  }

  /**
   * Post Tool Use hooks (E7-2) for a call the subprocess finished: their output goes back
   * to it and is added after the tool's result. Always answers (an empty context on failure).
   */
  async handlePostToolUseRequest(req: {
    requestId: string;
    toolName: string;
    toolCallId?: string;
    input: Record<string, unknown>;
    output: string;
    isError: boolean;
  }): Promise<void> {
    const context = await this.runPostToolUseHooks(req.toolName, req.input, req.output, req.isError, this.turnAbort.signal, req.toolCallId);
    // After the hooks, which may have put the file into its form: the editor shows what stands there now (CLI-3)
    await afterCallInEditor({ sessionId: this.config.session?.id, toolName: req.toolName, callId: req.toolCallId, input: req.input, cwd: this.resolvedCwd() });
    this.send({ type: 'post_tool_use_response', requestId: req.requestId, ...(context ? { context } : {}) });
  }

  /** A pending manual compact RPC owns the turn; see AgentBackend.isCompactionInFlight. */
  override isCompactionInFlight(): boolean {
    return this.pendingCompactions.size > 0;
  }

  // ============================================================
  // Session ID overrides — Pi maintains its own subprocess session id
  // ============================================================

  override getSessionId(): string | null {
    return this.piSessionId;
  }

  override setSessionId(sessionId: string | null): void {
    this.piSessionId = sessionId;
  }

  override setWorkspace(workspace: Workspace): void {
    super.setWorkspace(workspace);
    this.piSessionId = null;
    this._sessionToolContext = null;
    this.killSubprocess();
  }

  override clearHistory(): void {
    this.piSessionId = null;
    this.killSubprocess();
    super.clearHistory();
    this.debug('History cleared - next chat will start new subprocess');
  }

  override destroy(): void {
    control.destroy.call(this)
    // The common cleanup too, as ClaudeAgent does: hooks.json SessionEnd, the session's mode and
    // tool policy, the MCP pool (a deleted chat's pool is not closed anywhere else)
    super.destroy()
  }

  disposeForRestart(): Promise<void> {
    return control.disposeForRestart.call(this)
  }

  hasIdleProcess(): boolean {
    return control.hasIdleProcess.call(this)
  }

  endIdleProcess(): Promise<void> {
    return control.endIdleProcess.call(this)
  }

  /**
   * Reconnect by killing subprocess -- next chat() will spawn fresh.
   */
  async reconnect(): Promise<void> {
    this.killSubprocess();
    this.debug('PiAgent reconnected (subprocess will be respawned on next chat)');
  }

  /** Whether the subprocess was started in a folder that is not the chat's any more */
  inFormerFolder(): boolean {
    return this.subprocess !== null && this.subprocessCwd !== null && this.subprocessCwd !== this.resolvedCwd();
  }

  leaveFormerFolder(): Promise<void> {
    return control.leaveFormerFolder.call(this)
  }

  killSubprocessGracefully(timeoutMs = 2_000): Promise<void> {
    return control.killSubprocessGracefully.call(this, timeoutMs)
  }

  /**
   * Kill the subprocess and clean up resources.
   */
  cancelPendingCompactions(): void {
    this.compactionEpoch++;
    for (const pending of this.pendingCompactions.values()) {
      pending.reject(new Error('Compaction aborted'));
    }
    this.pendingCompactions.clear();
  }

  killSubprocess(): void {
    return control.killSubprocess.call(this)
  }

  runMiniCompletion(prompt: string): Promise<string | null> {
    // Managed settings (issue #79): no completion when the organization allows none of this agent's models
    if (!this.hasAllowedUtilityModel()) return Promise.resolve(null)
    return miniAndErrors.runMiniCompletion.call(this, prompt)
  }

  queryLlm(request: LLMQueryRequest, options?: LLMQueryOptions): Promise<LLMQueryResult> {
    let allowed: LLMQueryRequest
    try {
      allowed = this.applyManagedQueryModel(request)
    } catch (error) {
      return Promise.reject(error)
    }
    return miniAndErrors.queryLlm.call(this, allowed, options)
  }

  // ============================================================
  // Helpers
  // ============================================================

  /**
   * Resolve working directory to an absolute path.
   * BaseAgent stores paths with tilde (~) but Node.js spawn doesn't expand tilde.
   */
  resolvedCwd(): string {
    const wd = this.workingDirectory;
    if (wd.startsWith('~/')) return join(homedir(), wd.slice(2));
    if (wd === '~') return homedir();
    return wd;
  }

  parsePiError(error: Error): AgentError {
    return miniAndErrors.parsePiError.call(this, error)
  }

  // ============================================================
  // Debug
  // ============================================================

  protected override debug(message: string): void {
    this.onDebug?.(`[pi] ${message}`);
  }
}

// Alias for consistency with other backend naming
export { PiAgent as PiBackend };
