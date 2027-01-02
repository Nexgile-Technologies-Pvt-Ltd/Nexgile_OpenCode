#!/usr/bin/env node
/**
 * Pi Agent Server
 *
 * Out-of-process Pi agent server communicating via JSONL over stdio.
 * Wraps @earendil-works/pi-coding-agent SDK and communicates with the main
 * Electron process using a line-delimited JSON protocol.
 *
 * The main process spawns this as a child process. All Pi SDK interactions
 * (session creation, prompting, tool execution, permissions) happen here,
 * with events forwarded back to the main process for UI rendering.
 *
 * This design isolates the Pi SDK's ESM + heavy dependencies into a
 * separate process, avoiding bundling issues in the Electron main process.
 */

import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { atPriceNow, countAtPriceNow } from './billed-price.ts';
import { askAgainAfterPassingFaults } from './worth-asking-again.ts';
import { createPortableFindTool } from './tools/find.ts';
import { offerRipgrep } from './tools/ripgrep-path.ts';
import { createFolderTool, createTextEditTool, createTextReadTool, createTextWriteTool, isWrittenByCommand, mayReplace, mayReplaceByCommand } from './tools/text-files.ts';
import { writtenTexts } from './tools/written-texts.ts';
import { SeenFiles } from './tools/seen-files.ts';

// Pi SDK
import {
  createAgentSession,
  SessionManager as PiSessionManager,
  ModelRegistry as PiModelRegistry,
  ModelRuntime as PiModelRuntime,
  createBashToolDefinition,
  createGrepToolDefinition,
  type BashOperations,
} from '@earendil-works/pi-coding-agent';
import type {
  AgentSession,
  AgentSessionEvent,
  AgentToolResult,
  CreateAgentSessionOptions,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';

// Pi AI types
import { InMemoryCredentialStore, InMemoryModelsStore } from '@earendil-works/pi-ai';
import type { TextContent as PiTextContent } from '@earendil-works/pi-ai';

// Pre-register the Bedrock provider module so the Pi SDK doesn't attempt a
// dynamic import of "./amazon-bedrock.js" — which fails in the bundled output
// because bun collapses everything into a single file.
// pi-ai is deduped (single hoisted copy), so one registration covers both
// pi-ai and pi-agent-core module scopes.
import { setBedrockProviderModule } from '@earendil-works/pi-ai/api/bedrock-converse-stream.lazy';
import { bedrockProviderModule } from '@earendil-works/pi-ai/bedrock-provider';
setBedrockProviderModule(bedrockProviderModule);

// Same single-file-bundle problem for OAuth flows: lazyOAuth loads flow modules
// through a bundler-opaque variable-specifier dynamic import, so toAuth/refresh
// on any oauth credential (openai-codex, github-copilot) throws
// "Cannot find module './<flow>.js'" at runtime — surfaced as
// "OAuth auth derivation failed". Statically register all flows instead.
import { registerBunOAuthFlows } from '@earendil-works/pi-ai/bun-oauth';
registerBunOAuthFlows();

// Model resolution (extracted for testability + custom-endpoint isolation)
import { resolvePiModel, isDeniedMiniModelId, isModelUsableWithAuth } from './model-resolution.ts';
import {
  connectionPiProvider,
  hasCustomEndpoint,
  hideBlockedProviders,
  pickCustomEndpointUtilityModel,
  sessionModelProviderError,
  syncPiCredentialStore,
} from './credential-routing.ts';
import { pickProviderAppropriateMiniModel } from './pick-mini-model.ts';
import { queryMiniModel } from './mini-model-query.ts';
import { createSizedToolSearchExtension } from './small-window-tool-search.ts';
import { buildToolAllowlist, TOOL_SEARCH_TOOL_NAME } from './tool-allowlist.ts';
import { withBashCommandAlias } from './bash-command-alias.ts';
import { withConflictMarkerResult } from './conflict-marker-result.ts';
import { withSearchResult } from './search-result.ts';
import { withLineNumberAdvice } from './line-number-advice.ts';
import { withTimeLimitAdvice } from './time-limit-advice.ts';
import { createFindTool } from './windows-find.ts';
import {
  NEXGILE_PI_EPHEMERAL_QUERY_DEADLINE_MS,
  NEXGILE_PI_RETRY_SETTINGS,
  createCraftSettingsManager,
  withManualCompactionSettings,
} from './session-settings.ts';
import {
  EphemeralQueryCancelledError,
  EphemeralQueryCoordinator,
  isEphemeralQueryCancellation,
  type EphemeralQueryContext,
  type EphemeralQueryResource,
} from './ephemeral-query-lifecycle.ts';
import {
  DEFAULT_CUSTOM_ENDPOINT_MAX_TOKENS,
  normalizeCustomEndpointModelEntry,
  outputLimitIsAssumed,
  stripPiPrefix,
  type CustomEndpointApi,
  type CustomEndpointConfig,
  type CustomEndpointModelConfig,
  type CustomEndpointModelEntry,
  type CustomEndpointModelOverrides,
} from './custom-endpoint-models.ts';

// Direct source imports from shared (bundled by bun build)
import { readLines } from '../../shared/src/utils/json-lines.ts';
import { handleLargeResponse, estimateTokens, resultTokenLimit, setLargeResultFilter } from '../../shared/src/utils/large-response.ts';
import { getSessionPlansPath, getSessionPath } from '../../shared/src/sessions/storage.ts';
import { NO_ANSWER_WITHIN_LIMIT } from '../../shared/src/agent/llm-tool.ts';
import type { LLMQueryRequest, LLMQueryResult } from '../../shared/src/agent/llm-tool.ts';
import { PI_TOOL_NAME_MAP, THINKING_TO_PI } from '../../shared/src/agent/backend/pi/constants.ts';
import { getDefaultSummarizationModel } from '../../shared/src/config/models.ts';
import { createWebFetchTool } from './tools/web-fetch.ts';
import { createUpdateTodoListTool } from './tools/todo/update-todo-list.ts';
import { createLiveSearchProvider } from './tools/search/resolve-provider.ts';
import { createSearchTool } from './tools/search/create-search-tool.ts';
import { searchCostUsd } from './tools/search/use.ts';
import { allowCraftMetadataProperties, stripCraftMetadata } from './craft-metadata-schema.ts';
import {
  createCraftResourceLoader,
  createSystemPromptOverride,
  type SystemPromptOverride,
} from './system-prompt-override.ts';
import { askForMoreOutput, AssumedOutputLimits } from './output-limit.ts';
import { keepSummariesShort } from './summary-length.ts';
import { createRequestBodyExtension, type RequestBodyContext } from './request-body-extras.ts';
import { createProviderWaitExtension, type ProviderWaitEvent } from './provider-wait.ts';
import type { ProviderOptions } from '../../shared/src/config/provider-options.ts';
import type { ProfileModelSettings } from '../../shared/src/config/profile-settings.ts';
import { applyCustomModelInfo, createRequestRateLimiter } from './model-settings.ts';
import { readContextUsage, deferContextUsage } from './context-usage.ts';
import { waitForCompaction, MANUAL_COMPACT_WAIT_MS, PROMPT_COMPACT_WAIT_MS } from './compaction-wait.ts';
import { dropSteers, WaitingSteers } from './steer-queue.ts';
import { pieceOnly, type ForwardedMessageUpdate } from './message-update.ts';
import type { PiCompactResult, PiContextUsagePayload, PiIgnoreResultFilter, PiAfterSummaryRequest, PiAfterSummaryResponse, PiLargeResultGateRequest, PiLargeResultGateResponse } from '../../shared/src/agent/backend/pi/protocol.ts';
import { applyIgnoreResultFilter } from './ignore-result-filter.ts';
import { createLargeResultGateClient } from './large-result-gate.ts';
import { AFTER_SUMMARY_MESSAGE, createAfterSummary, SAID_AGAIN_RULE } from './after-summary.ts';
import { addCommandTimeoutNote, appliedCommandTimeout } from '../../shared/src/agent/core/command-timeout.ts';
import type { PiCredential } from './adapt-credential.ts';
import { resolveCraftAgentDir } from './agent-dir.ts';
import { withBoundedOutput } from './bounded-output.ts';
import { createSandboxedBashOperations } from './sandboxed-bash.ts';
import { chatRules, refusedAddress, setChatRules, withoutTakenAway } from './chat-rules.ts';
import { createProfileBashToolDefinition } from './profile-shell.ts';
import { withHookCommandEnv } from './hook-env-bash.ts';
import { shownIn, withOutputInEditor } from './shown-in-editor.ts';
import { asJudged, toJudge } from './known-arguments.ts';
import { editorWrites } from './through-editor.ts';
import { turns } from './turns.ts';
import { hookEnvDir } from '../../shared/src/hooks/env-file.ts';
import { maskTexts, ownSecretMask, SECRET_ENV_NAMES_ENV, sessionSecretMask, showsSecrets, together, type SecretMask } from '../../shared/src/agent/secret-output.ts';
import { withHiddenValues } from './hidden-values.ts';
import { withoutUnseenWords } from '../../shared/src/agent/unseen-words.ts';
import type { TerminalProfile } from '../../shared/src/terminal/profiles.ts';
import { SessionSandbox } from '../../shared/src/sandbox/session-sandbox.ts';
import { isSandboxForced } from '../../shared/src/sandbox/settings.ts';
import { setCloudDenyList, type CloudDenyEntry } from '../../shared/src/agent/core/cloud-path-guard.ts';
import { OWN_SECRETS_ROOT_ENV } from '../../shared/src/sandbox/session-secrets.ts';
import type { ProcessRules } from '../../shared/src/rule-sets/in-force.ts';
import { regionalProviderBaseUrl, toPiProviderId } from '../../shared/src/config/pi-provider-ids.ts';
import { providerEndpointEnv, providerEndpointOverrides } from './provider-endpoint-env.ts';
import { createMistakeLimitGate } from './mistake-limit-gate.ts';
import { createStepLimitGate } from './step-limit-gate.ts';
import { customEndpointApiKey, customEndpointProviderConfig } from './provider-runtime.ts';
import { keepToOwnFile, newestOwnFile } from './own-session-file.ts';

// ============================================================
// Types — JSONL Protocol
// ============================================================

/** Init message from main process — configures the Pi agent server */
interface InitMessage {
  type: 'init';
  apiKey: string;
  model: string;
  cwd: string;
  thinkingLevel: string;
  workspaceRootPath: string;
  sessionId: string;
  sessionPath: string;
  workingDirectory: string;
  /** Multi-root (E2-10): the session's other folders, writable in the bash sandbox too */
  additionalDirectories?: string[];
  /** The bash sandbox leaves the workspace's folder hidden (the other sessions in it) but the session's own (`setSessionKeptApart`) */
  keptApart?: boolean;
  plansFolderPath: string;
  miniModel?: string;
  agentDir?: string;
  providerType?: string;
  authType?: string;
  workspaceId?: string;
  baseUrl?: string;
  branchFromSdkSessionId?: string;
  branchFromSessionPath?: string;
  branchFromSdkTurnId?: string;
  customEndpoint?: CustomEndpointConfig;
  customModels?: CustomEndpointModelConfig[];
  /** Compact once context reaches this many tokens (config.json `autoCompactWindow`). */
  autoCompactWindow?: number;
  /**
   * The connection's provider, also when there is no piAuth (`environment` auth): the only
   * provider the session may authenticate (credential-routing.ts).
   */
  piAuthProvider?: string;
  piAuth?: { provider: string; credential: PiCredential };
  /** Provider-specific options of the connection (PRV-02, `LlmConnection.providerOptions`). */
  providerOptions?: ProviderOptions;
  /** Model settings of the connection's profile (PRV-04, `LlmConnection.modelSettings`). */
  modelSettings?: ProfileModelSettings;
  /** Default terminal profile (#32): the bash tool runs commands in this shell. Unset: bash. */
  shellProfile?: TerminalProfile;
  ripgrepPath?: string;
  /** In a cloud workspace: what the file tools of this chat may not open, whatever a command put in the place of a file (#2305) */
  closedPlaces?: CloudDenyEntry[];
}

interface RuntimeConfigUpdateMessage {
  type: 'update_runtime_config';
  id: string;
  model: string;
  providerType?: string;
  authType?: string;
  baseUrl?: string;
  customEndpoint?: CustomEndpointConfig;
  customModels?: CustomEndpointModelConfig[];
}

/** Messages from main process (stdin) */
/** A main-process tool result; `images` are optional image blocks for the model. */
type ProxyToolExecResult = {
  content: string;
  isError: boolean;
  images?: Array<{ data: string; mimeType: string }>;
  /** The agent stops after this tool batch (an accepted attempt_completion: the turn's answer is given) */
  terminate?: boolean;
};

type InboundMessage =
  | InitMessage
  /** `steps`: how often the model may be asked in this run at most. */
  | { type: 'prompt'; id: string; message: string; systemPrompt: string; images?: Array<{ type: 'image'; data: string; mimeType: string }>; steps?: number }
  /** The whole proxy tool set: it replaces the previous one. */
  | { type: 'register_tools'; tools: ProxyToolDef[]; disabledTools?: string[] }
  | { type: 'tool_execute_response'; requestId: string; result: ProxyToolExecResult }
  | { type: 'pre_tool_use_response'; requestId: string; action: 'allow' | 'block' | 'modify'; input?: Record<string, unknown>; reason?: string; ignoreFilter?: PiIgnoreResultFilter; hookContext?: string; postToolHooks?: boolean; looksAtResults?: boolean; showsIn?: string; writesInEditor?: boolean }
  /** Whether the editor that the chat is used from wrote the file (CLI-3). */
  | { type: 'write_in_editor_response'; requestId: string; isWritten: boolean }
  /** What the answer of a tool is under the organisation's rules for messages (CTL-13); `error`: nobody could say it. */
  | { type: 'look_at_result_response'; requestId: string; value?: unknown; error?: string }
  /** Post Tool Use hooks' output for a call (E7-2), appended to its result. */
  | { type: 'post_tool_use_response'; requestId: string; context?: string }
  | PiLargeResultGateResponse
  | PiAfterSummaryResponse
  | { type: 'abort' }
  | { type: 'mini_completion'; id: string; prompt: string }
  | { type: 'llm_query'; id: string; request: LLMQueryRequest; stream?: boolean; deadlineMs?: number }
  | { type: 'cancel_ephemeral_query'; id: string }
  | { type: 'ensure_session_ready'; id: string }
  | { type: 'set_model'; model: string }
  | { type: 'set_thinking_level'; level: string }
  /** Multi-root (E2-10): the session's extra folders changed */
  | { type: 'set_additional_directories'; dirs: string[] }
  /** CTL-6: what this process holds itself of the sets of rules of its chat */
  | { type: 'set_rules'; rules: ProcessRules }
  | { type: 'compact'; id: string; customInstructions?: string }
  | { type: 'set_auto_compaction'; id: string; enabled: boolean }
  | RuntimeConfigUpdateMessage
  | { type: 'steer'; message: string }
  /** Steers the host took back (a Stop before the model read them): leave the SDK's queue */
  | { type: 'drop_steers'; texts: string[] }
  | { type: 'token_update'; piAuth: { provider: string; credential: PiCredential } }
  | { type: 'shutdown' };

/** The SDK tool-search extension's tool (Load tools when needed, MCP-09). */

/** Proxy tool definition from main process */
interface ProxyToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Load tools when needed (MCP-09): registered `deferred`, loaded by `tool_search` */
  deferred?: boolean;
}

/** Canonical tool metadata propagated on Pi tool start events */
interface ToolExecutionMetadata {
  intent?: string;
  displayName?: string;
  source: 'interceptor';
}

type EnrichedToolExecutionStartEvent = Extract<AgentSessionEvent, { type: 'tool_execution_start' }> & {
  toolMetadata?: ToolExecutionMetadata;
};

type OutboundAgentEvent = (AgentSessionEvent | ForwardedMessageUpdate | EnrichedToolExecutionStartEvent | { type: 'context_usage' } | ProviderWaitEvent) & PiContextUsagePayload;

/** Messages to main process (stdout) */
interface OutboundReady { type: 'ready'; sessionId: string | null }
interface OutboundEvent { type: 'event'; event: OutboundAgentEvent }
interface OutboundPreToolUseReq {
  type: 'pre_tool_use_request';
  requestId: string;
  toolName: string;
  toolCallId?: string;
  input: Record<string, unknown>;
}
/** After a call whose pre_tool_use_response asked for it (`postToolHooks`): run the Post Tool Use hooks (E7-2). */
interface OutboundPostToolUseReq {
  type: 'post_tool_use_request';
  requestId: string;
  toolName: string;
  toolCallId?: string;
  input: Record<string, unknown>;
  output: string;
  isError: boolean;
}
/** After a call whose pre_tool_use_response asked for it (`looksAtResults`): what of the answer goes on (CTL-13). */
interface OutboundLookAtResultReq { type: 'look_at_result_request'; requestId: string; toolName: string; toolCallId: string; input: Record<string, unknown>; value: unknown }
/** A call whose pre_tool_use_response said `writesInEditor` writes a file: the editor may do it (CLI-3). */
interface OutboundWriteInEditorReq { type: 'write_in_editor_request'; requestId: string; toolCallId: string; path: string; text: string }
interface OutboundToolExecReq { type: 'tool_execute_request'; requestId: string; toolName: string; toolCallId?: string; args: Record<string, unknown> }
interface OutboundSessionToolCompleted { type: 'session_tool_completed'; toolName: string; args: Record<string, unknown>; isError: boolean }
interface OutboundMiniResult { type: 'mini_completion_result'; id: string; text: string | null }
/**
 * What one side request used (a title, call_llm), also when it failed or was stopped: no turn's usage holds it. `isOfTurn`: the summary that takes the place of the
 * older part of this chat. The turn that goes on with it pays for it.
 */
interface OutboundSideUsage { type: 'side_usage'; model: string; tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }; costUsd: number; isOfTurn?: true }
/** A piece of a streamed queryLlm answer (sent when the llm_query asked for `stream`) */
interface OutboundLlmQueryDelta { type: 'llm_query_delta'; id: string; delta: string }
interface OutboundLlmQueryResult {
  type: 'llm_query_result';
  id: string;
  result: LLMQueryResult | null;
  errorMessage?: string;
  /**
   * When set, signals the main process that a generic `error` with the same code
   * was also emitted on the error channel (for centralized auth-refresh detection).
   */
  errorCode?: string;
}
interface OutboundEnsureSessionReadyResult { type: 'ensure_session_ready_result'; id: string; sessionId: string | null }
interface OutboundCompactResult {
  type: 'compact_result';
  id: string;
  success: boolean;
  result?: PiCompactResult;
  errorMessage?: string;
}
interface OutboundSetAutoCompactionResult {
  type: 'set_auto_compaction_result';
  id: string;
  success: boolean;
  enabled: boolean;
  errorMessage?: string;
}
interface OutboundRuntimeConfigUpdateResult {
  type: 'update_runtime_config_result';
  id: string;
  success: boolean;
  updated: boolean;
  errorMessage?: string;
}
interface OutboundSessionIdUpdate { type: 'session_id_update'; sessionId: string }
/** LST-3: a set of rules kept a command or a fetched page from this host. */
interface OutboundAddressRefused { type: 'address_refused'; host: string }
interface OutboundError { type: 'error'; message: string; code?: string; id?: string }

type OutboundMessage =
  | OutboundReady
  | OutboundEvent
  | OutboundPreToolUseReq
  | OutboundPostToolUseReq
  | OutboundLookAtResultReq
  | OutboundWriteInEditorReq
  | OutboundToolExecReq
  | OutboundSessionToolCompleted
  | OutboundMiniResult
  | OutboundLlmQueryResult
  | OutboundLlmQueryDelta
  | OutboundSideUsage
  | OutboundEnsureSessionReadyResult
  | OutboundCompactResult
  | OutboundSetAutoCompactionResult
  | OutboundRuntimeConfigUpdateResult
  | OutboundSessionIdUpdate
  | OutboundAddressRefused
  | PiLargeResultGateRequest
  | PiAfterSummaryRequest
  | OutboundError;

// ============================================================
// State
// ============================================================

let piSession: AgentSession | null = null;
// Forces Craft's system prompt onto piSession (see system-prompt-override.ts);
// recreated together with the session.
let piSessionPromptOverride: SystemPromptOverride | null = null;
/**
 * The session being made, which every message that needs one shares. Messages are handled
 * concurrently: a new chat's set_auto_compaction and its first prompt each made a session, and
 * the system prompt could be put on the one that did not answer.
 */
let sessionStarting: Promise<AgentSession> | null = null;
// A stop must also cancel a manual compact still waiting for auto-compaction.
let compactionEpoch = 0;
/**
 * The abort the host asked for, while the aborted run is still ending (#594): its events are not sent, since the host
 * ended its turn when it asked, and a prompt waits for it, at most PROMPT_ABORT_WAIT_MS.
 */
let abortInFlight: Promise<void> | null = null;
/** How often the host stopped a run. A prompt that was still being prepared then does not begin, and nobody would see what it did. */
let stops = 0;
const PROMPT_ABORT_WAIT_MS = 10_000;
// Steering and dropping steers run one after another, in the order the host sent them.
let steerChain: Promise<void> = Promise.resolve();
// Steers sent while no session will run the next prompt (see WaitingSteers).
const waitingSteers = new WaitingSteers();
let piModelRegistry: PiModelRegistry | null = null;
let moduleCredentialStore: InMemoryCredentialStore | null = null;
// Cached runtime build shared by the main session and ephemeral queryLlm
// sessions — see createAuthenticatedRuntime. Cached as a promise so concurrent
// first callers coalesce onto one build instead of racing.
let moduleRuntimePromise: Promise<{
  modelRuntime: PiModelRuntime;
  modelRegistry: PiModelRegistry;
}> | null = null;
let unsubscribeEvents: (() => void) | null = null;

const ephemeralQueries = new EphemeralQueryCoordinator();
let localEphemeralQueryCounter = 0;

function nextLocalEphemeralQueryId(source: string): string {
  localEphemeralQueryCounter += 1;
  return `${source}-${localEphemeralQueryCounter}`;
}

// Init config (set on 'init' message)
let initConfig: Extract<InboundMessage, { type: 'init' }> | null = null;

// Mutable state
let currentUserMessage = '';

// Pending promises for async handshakes
type PreToolUseResponse = { action: string; input?: Record<string, unknown>; reason?: string; ignoreFilter?: PiIgnoreResultFilter; showsIn?: string; writesInEditor?: boolean } & ToolHooks;
const pendingPreToolUse = new Map<string, { resolve: (response: PreToolUseResponse) => void }>();
const pendingPostToolUse = new Map<string, { resolve: (context: string | undefined) => void }>();
const pendingLooks = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
const pendingEditorWrites = new Map<string, { resolve: (isWritten: boolean) => void; reject: (error: Error) => void }>();
const pendingToolExecutions = new Map<string, { resolve: (result: ProxyToolExecResult) => void }>();

// Pending session MCP tool calls for completion detection
const pendingSessionToolCalls = new Map<string, { toolName: string; arguments: Record<string, unknown> }>();

// Proxy tool definitions from main process
let proxyToolDefs: ProxyToolDef[] = [];

// Speculative prefetch for read-only tools (enables parallel execution despite Pi SDK's sequential loop).
// When the LLM emits multiple call_llm tool calls in a single message, we fire all requests
// to the main process in parallel on message_end (before executeToolCalls iterates sequentially).
// Each proxy tool's execute() then hits the cache instead of sending a new request.
const PREFETCHABLE_TOOLS = new Set(['call_llm']);
const prefetchCache = new Map<string, Promise<{ content: string; isError: boolean }>>();

function isPrefetchableTool(toolName: string): boolean {
  const stripped = toolName.replace(/^(mcp__session__|session__)/, '');
  return PREFETCHABLE_TOOLS.has(stripped);
}

// Flag: proxy tools changed since last session creation — session needs recreation
let toolsChanged = false;
/** Pi's own tools the session's mode leaves out (MSH-01), sent with register_tools. */
let disabledToolNames: string[] = [];

// ============================================================
// JSONL I/O
// ============================================================

function send(msg: OutboundMessage): void {
  const line = JSON.stringify(msg);
  process.stdout.write(line + '\n');
}

function debugLog(message: string): void {
  // Write debug messages to stderr so they don't interfere with JSONL protocol
  process.stderr.write(`[pi-server] ${message}\n`);
}

// Large tool results (decision model, toggle `largeResults`): handleLargeResponse asks the
// main process for the parts the agent's intent needs before summarizing.
const largeResultGate = createLargeResultGateClient(send);
setLargeResultFilter(largeResultGate.filter);

/** The tokens after which a chat on this model is shortened, at the latest. */
const roomOf = (model: { contextWindow: number }): number => Math.min(model.contextWindow, initConfig?.autoCompactWindow ?? Infinity);

// What the host told the agent once, said again behind a summary in the middle of a run
const afterSummary = createAfterSummary({
  send,
  windowOf: () => (piSession?.model ? roomOf(piSession.model) : 0),
  append: text => { piSession?.sessionManager.appendCustomMessageEntry(AFTER_SUMMARY_MESSAGE, text, false); },
});

// ============================================================
// Pi Session Management
// ============================================================

function resolvedCwd(): string {
  const wd = initConfig?.cwd || initConfig?.workingDirectory || process.cwd();
  if (wd.startsWith('~/')) return join(homedir(), wd.slice(2));
  if (wd === '~') return homedir();
  return wd;
}

/**
 * Expose the active Pi model API/provider/base URL to the interceptor process.
 * This gives the interceptor a robust routing hint (instead of brittle URL-only matching).
 */
function setInterceptorApiHints(model: { api?: string; provider?: string; baseUrl?: string } | undefined): void {
  if (!model) {
    delete process.env.NEXGILE_PI_MODEL_API;
    delete process.env.NEXGILE_PI_MODEL_PROVIDER;
    delete process.env.NEXGILE_PI_MODEL_BASE_URL;
    return;
  }

  process.env.NEXGILE_PI_MODEL_API = model.api || '';
  process.env.NEXGILE_PI_MODEL_PROVIDER = model.provider || '';
  process.env.NEXGILE_PI_MODEL_BASE_URL = model.baseUrl || '';

  debugLog(
    `[interceptor-hint] api=${process.env.NEXGILE_PI_MODEL_API || '-'} provider=${process.env.NEXGILE_PI_MODEL_PROVIDER || '-'} baseUrl=${process.env.NEXGILE_PI_MODEL_BASE_URL || '-'}`,
  );
}

/**
 * Resolve the API key for custom endpoint auth.
 * Returns empty string for local endpoints (Ollama etc.) that don't need auth.
 */
function resolveCustomEndpointApiKey(): string {
  const { key, missing } = customEndpointApiKey(initConfig);
  if (missing) debugLog('[custom-endpoint] Warning: no API key found for non-localhost endpoint — requests will likely fail');
  return key;
}

/** Model IDs currently registered under the custom-endpoint provider */
let customEndpointModelIds: Set<string> = new Set();

/**
 * A regional preset (OpenAI EU/US): the SDK provider whose built-in models all go to the
 * region's API, set at init (pi-provider-ids.ts `regionalProviderBaseUrl`).
 */
let pinnedProviderEndpoint: { provider: string; baseUrl: string } | null = null;

/**
 * Register (or re-register) the custom-endpoint provider with the given models.
 * Note: registerProvider replaces the entire provider, so we maintain a Set of all
 * known model IDs and always pass the full set.
 */
const customModelOverrides = new Map<string, CustomEndpointModelOverrides>();

/** The custom endpoint's models that nobody gave an output limit: more is asked for first (#1348). */
const assumedOutputLimits = new AssumedOutputLimits(id => outputLimitIsAssumed(initConfig?.customEndpoint, customModelOverrides.get(id)));

function registerCustomEndpointModels(
  registry: PiModelRegistry,
  api: CustomEndpointApi,
  baseUrl: string,
  models: CustomEndpointModelEntry[],
): void {
  for (const m of models) {
    customEndpointModelIds.add(m.id);
    const { id: _id, ...overrides } = m;
    if (Object.keys(overrides).length > 0) customModelOverrides.set(m.id, overrides);
  }
  const allIds = [...customEndpointModelIds];
  resolveCustomEndpointApiKey(); // logs a missing key
  registry.registerProvider('custom-endpoint', customEndpointProviderConfig(initConfig ?? {}, api, baseUrl, allIds, id => customModelOverrides.get(id)) as never);
  debugLog(`Registered custom endpoint: ${baseUrl} with ${allIds.length} model(s) [${allIds.join(', ')}], api: ${api}`);
}

/**
 * Register one more model for the custom endpoint and return it: a session model,
 * set_model or a runtime update can name a model the connection's list doesn't have,
 * and the endpoint is the only place a custom-endpoint session's model may run.
 */
function registerCustomEndpointModel(registry: PiModelRegistry, modelId: string): ReturnType<PiModelRegistry['find']> {
  const api = initConfig?.customEndpoint?.api;
  const baseUrl = initConfig?.baseUrl?.trim();
  if (!api || !baseUrl) return undefined;
  const bareId = stripPiPrefix(modelId);
  registerCustomEndpointModels(registry, api, baseUrl, [{ id: bareId }]);
  return registry.find('custom-endpoint', bareId) ?? undefined;
}

/**
 * Get the shared credential store + model runtime + registry, (re-)injecting
 * the user's credentials on every call. Used by both the main session and
 * ephemeral queryLlm sessions.
 *
 * The runtime + registry are cached at module scope: ModelRuntime.create
 * composes the full builtin provider catalog and runs an availability refresh,
 * which is pure waste to repeat per queryLlm call. Sharing is safe because
 * the SDK's RuntimeCredentials wrapper reads through to the store without
 * caching — the credential writes below (and token_update's) are immediately
 * visible through the cached runtime. Sharing one registry also means
 * set_model / update_runtime_config mutate the registry every consumer
 * resolves from, instead of only the main session's copy.
 */
async function createAuthenticatedRuntime(): Promise<{
  modelRuntime: PiModelRuntime;
  modelRegistry: PiModelRegistry;
}> {
  // Reuse the module-level credential store if already created (allows token_update
  // to mutate it). Only create a new one on first call or after re-init.
  if (!moduleCredentialStore) {
    moduleCredentialStore = new InMemoryCredentialStore();
  }
  const credentials = moduleCredentialStore;
  // The connection's credential plus blocking entries for every other provider (for a
  // custom endpoint, whose key goes to the endpoint alone, for all of them), before the
  // runtime takes its first look at which providers authenticate (credential-routing.ts).
  await syncPiCredentialStore(credentials, initConfig, debugLog);

  if (!moduleRuntimePromise) {
    const build = async (): Promise<{
      modelRuntime: PiModelRuntime;
      modelRegistry: PiModelRegistry;
    }> => {
      // In-memory runtime: no auth.json/models.json file IO, no create-time network refresh.
      const modelRuntime = await PiModelRuntime.create({
        credentials,
        modelsPath: null,
        modelsStore: new InMemoryModelsStore(),
      });
      hideBlockedProviders(modelRuntime, credentials);
      countAtPriceNow(modelRuntime, () => initConfig?.providerOptions?.bedrock?.serviceTier);
      askAgainAfterPassingFaults(modelRuntime);
      askForMoreOutput(modelRuntime, assumedOutputLimits, debugLog);
      keepSummariesShort(modelRuntime, roomOf, debugLog, () => (afterSummary.isFollowed() ? SAID_AGAIN_RULE : null), (model, { input, output, cacheRead, cacheWrite, cost }) => {
        if (input + output + cacheRead + cacheWrite > 0) send({ type: 'side_usage', model, tokens: { input, output, cacheRead, cacheWrite }, costUsd: cost.total, isOfTurn: true });
      });
      const modelRegistry = new PiModelRegistry(modelRuntime);

      // A regional preset: the provider's built-in models, all at the region's API (a
      // registration without models only replaces their base URL).
      if (pinnedProviderEndpoint) {
        modelRegistry.registerProvider(pinnedProviderEndpoint.provider, { baseUrl: pinnedProviderEndpoint.baseUrl });
        debugLog(`Regional API: ${pinnedProviderEndpoint.provider} models go to ${pinnedProviderEndpoint.baseUrl}`);
      }

      // Register custom endpoint models dynamically via Pi SDK's registerProvider API.
      // This makes arbitrary OpenAI/Anthropic-compatible endpoints work through the Pi SDK
      // by creating synthetic Model<Api> objects that the SDK requires. One-time per cache
      // lifetime: later config changes re-register via update_runtime_config, which
      // operates on this same shared registry.
      const baseUrl = initConfig?.baseUrl?.trim();
      if (baseUrl && initConfig?.customEndpoint) {
        const { api } = initConfig.customEndpoint;
        const modelEntries: CustomEndpointModelEntry[] = (initConfig.customModels?.length
          ? initConfig.customModels
          : [initConfig.model || 'default']
        ).map(normalizeCustomEndpointModelEntry);
        customEndpointModelIds = new Set();  // Reset on fresh registry creation
        registerCustomEndpointModels(modelRegistry, api, baseUrl, modelEntries);
      } else if (baseUrl && !pinnedProviderEndpoint) {
        debugLog('Custom endpoint without protocol config — models may not resolve. Set customEndpoint.api for proper routing.');
      }

      applyProviderBaseUrlOverride(modelRegistry);

      // Publish at creation (not in ensureSession) so update_runtime_config can
      // re-register custom endpoint models even before any session exists.
      piModelRegistry = modelRegistry;
      return { modelRuntime, modelRegistry };
    };
    moduleRuntimePromise = build().catch((error) => {
      // Don't cache a failed build — let the next caller retry.
      moduleRuntimePromise = null;
      throw error;
    });
  }
  return moduleRuntimePromise;
}

// Isolated execution for the bash tool (issue #11): one sandbox per session.
let sessionSandbox: SessionSandbox | null = null;
/** What the model last saw of each file (`write` asks it). */
let seenFiles: SeenFiles | null = null;
const addressRefused = (host: string): void => send({ type: 'address_refused', host });
function getSessionSandbox(): SessionSandbox {
  if (!initConfig) throw new Error('Cannot create sandbox: init not received');
  sessionSandbox ??= new SessionSandbox({
    sessionId: initConfig.sessionId,
    sessionPath: initConfig.sessionPath || getSessionPath(initConfig.workspaceRootPath, initConfig.sessionId),
    ...(initConfig.keptApart ? {} : { workspaceRootPath: initConfig.workspaceRootPath }),
    // Multi-root (E2-10): file tools take absolute paths anywhere (the main process's
    // pre-tool-use checks confine them); bash in the sandbox may write in these folders too.
    additionalDirectories: () => initConfig?.additionalDirectories ?? [],
    rulesOf: chatRules,
    onRuledOut: addressRefused,
    ownSecretsOf: () => initConfig?.sessionId ?? null,
    log: debugLog,
  });
  return sessionSandbox;
}

function ensureSession(): Promise<AgentSession> {
  if (piSession) return Promise.resolve(piSession);
  if (!sessionStarting) {
    const starting = createMainSession().finally(() => {
      if (sessionStarting === starting) sessionStarting = null;
    });
    sessionStarting = starting;
  }
  return sessionStarting;
}

/**
 * Wait for the session being made, so that a change meant for it is not lost. Callers check
 * `sessionStarting` first: without one they go on in the same tick, in the messages' order.
 */
async function waitForSessionStart(): Promise<void> {
  // A failed start is reported to the message that asked for the session
  await sessionStarting?.catch(() => undefined);
}

/** Make the chat's session. Only ensureSession calls this. */
async function createMainSession(): Promise<AgentSession> {
  if (!initConfig) throw new Error('Cannot create session: init not received');

  const cwd = resolvedCwd();

  const { modelRuntime, modelRegistry } = await createAuthenticatedRuntime();

  // Build tools: coding tools + web tools wrapped with permission hooks + proxy tools.
  // Search provider is selected based on the user's LLM connection (resolve-provider.ts):
  //   - OpenAI/OpenRouter → Responses API built-in web_search
  //   - ChatGPT Plus (openai-codex) → ChatGPT backend responses endpoint
  //   - Google → Gemini API with googleSearch grounding
  //   - Others, and custom endpoints (a base URL that isn't the provider's official
  //     API) → DuckDuckGo fallback, so their key never reaches the provider
  //
  // IMPORTANT: resolved on each search call from the live initConfig, so token_update
  // (piAuth), set_model (the model the ChatGPT backend searches with, instead of a
  // hardcoded one, craft-agents-oss#1023) and update_runtime_config (baseUrl; it
  // replaces initConfig) take effect without recreating the session.
  // What a search at the model's provider used is in no turn's usage: it is told like the other requests beside the turns
  const searchTool = createSearchTool(createLiveSearchProvider(() => initConfig, use => {
    const provider = initConfig && connectionPiProvider(initConfig);
    const model = provider ? modelRegistry.find(provider, use.model) : undefined;
    const prices = model && atPriceNow(model, undefined).cost;
    send({ type: 'side_usage', model: use.model, tokens: use.tokens, costUsd: searchCostUsd(use, prices) });
  }));
  const webFetchTool = createWebFetchTool(() =>
    initConfig ? getSessionPath(initConfig.workspaceRootPath, initConfig.sessionId) : null,
    () => refusedAddress(addressRefused),
  );
  const webTools = [searchTool, webFetchTool];
  // Variables the session's hooks keep for the agent's commands (CLAUDE_ENV_FILE)
  const withHookEnvFiles = (operations: BashOperations) => withOutputInEditor(withHookCommandEnv(withoutTakenAway(withHiddenValues(withBoundedOutput(operations), secretMask)), () =>
    initConfig?.workspaceRootPath && initConfig.sessionId
      ? hookEnvDir(getSessionPath(initConfig.workspaceRootPath, initConfig.sessionId))
      : undefined,
  ));

  // Pi SDK tool registration contract (1.x):
  //   - `customTools` accepts ToolDefinition[] — our hook-wrapped objects go here.
  //     A custom tool replaces the built-in of the same name in _refreshToolRegistry,
  //     so our hooked versions take effect (permissions + large-response summarization).
  //   - `tools` is an allowlist of tool names (`*` patterns and `+name`/`-name`
  //     modifiers also exist — keep plain names) and MUST name every tool we want
  //     active: unlisted built-in, custom and extension tools are filtered out, and a
  //     named tool is activated even when it is not a default. Our source proxies are
  //     `mcp__<slug>__<tool>`, so the allowlist also filters Pi-side MCP tools.
  //   - Do NOT pass tool *objects* to `tools` — names are matched as strings, so
  //     objects match nothing → zero tools active.
  offerRipgrep(initConfig.ripgrepPath);
  seenFiles = new SeenFiles(initConfig.sessionPath, initConfig.branchFromSessionPath);
  const builtinDefs = [
    withLineNumberAdvice(createTextReadTool(cwd, seenFiles)),
    withTimeLimitAdvice(initConfig.shellProfile
      ? createProfileBashToolDefinition(cwd, initConfig.shellProfile, getSessionSandbox(), withHookEnvFiles)
      : createBashToolDefinition(cwd, { operations: withHookEnvFiles(createSandboxedBashOperations(getSessionSandbox())) })),
    createTextEditTool(cwd, seenFiles),
    createTextWriteTool(cwd, seenFiles),
    createGrepToolDefinition(cwd),
    // With the app's ripgrep where fd cannot search; without it, Pi's own with the repair for Windows.
    initConfig.ripgrepPath
      ? createPortableFindTool(cwd, initConfig.ripgrepPath, isSandboxForced() ? null : undefined)
      : createFindTool(cwd),
    createFolderTool(cwd),
    // The Coding Agent's to-do list (Claude has TodoWrite); every mode keeps it
    createUpdateTodoListTool(),
  ];
  // Tools registered from here on are not in this session: they set the flag again
  toolsChanged = false;
  const proxyTools = buildProxyTools();
  const disabled = new Set(disabledToolNames);
  const isOn = (tool: ToolDefinition<any, any>) => !disabled.has(tool.name);
  const wrappedAll = [...wrapToolsWithHooks([...builtinDefs, ...webTools].filter(isOn), true), ...wrapToolsWithHooks(proxyTools.filter(isOn))];
  // Load tools when needed (MCP-09): deferred MCP tools are registered but not declared; tool_search loads them
  const deferredNames = new Set(proxyToolDefs.filter(def => def.deferred).map(def => def.name));
  const toolAllowlist = buildToolAllowlist(wrappedAll.map(t => t.name), deferredNames);
  debugLog(`Session tools: ${builtinDefs.length} builtin + ${webTools.length} web + ${proxyTools.length} proxy = ${wrappedAll.length} total`);

  // Build session options.
  // settingsManager: explicit in-memory settings (retry policy, compaction)
  // instead of the SDK default that merges `<cwd>/.pi/settings.json` from the
  // user's working directory and writes to `<agentDir>/settings.json`.
  const settingsManager = createCraftSettingsManager('main', { autoCompactWindow: initConfig.autoCompactWindow });
  // Resource isolation: never resolve extensions/skills from ~/.pi/agent.
  const agentDir = resolveCraftAgentDir(initConfig);
  const sessionOptions: CreateAgentSessionOptions = {
    cwd,
    agentDir,
    modelRuntime,
    customTools: wrappedAll,
    tools: toolAllowlist,
    settingsManager,
  };

  if (initConfig.sessionPath) {
    // Session resume: use a per-Craft-session directory so the Pi SDK can
    // persist and resume its own session across subprocess restarts.
    // continueRecent() loads the existing session if one exists, otherwise
    // creates a new one — so this handles both first-run and resume.
    const sessionDir = join(initConfig.sessionPath, '.pi-sessions');
    mkdirSync(sessionDir, { recursive: true });

    // A branch forks from its parent once. Later (the session rebuilt for new tools, the app
    // restarted) it continues its own file: forking again replaced its history with the parent's.
    if (initConfig.branchFromSessionPath && !newestOwnFile(sessionDir)) {
      // Branching: fork from the parent session's Pi session file.
      // Branches must not silently degrade to fresh sessions.
      const parentPiSessionDir = join(initConfig.branchFromSessionPath, '.pi-sessions');
      const parentPiSessionFile = newestOwnFile(parentPiSessionDir);
      if (!parentPiSessionFile) {
        throw new Error(`Pi branch preflight failed: no parent Pi session file found in ${parentPiSessionDir}`);
      }

      debugLog(`Forking Pi session from parent: ${parentPiSessionFile}`);
      const forkedSessionManager = keepToOwnFile(PiSessionManager.forkFrom(parentPiSessionFile, cwd, sessionDir));

      // Strict branch cutoff: move leaf to the selected parent entry if provided.
      // This is Pi's equivalent of Claude resumeSessionAt.
      if (initConfig.branchFromSdkTurnId) {
        const anchorId = initConfig.branchFromSdkTurnId;
        const anchorEntry = forkedSessionManager.getEntry(anchorId);
        if (!anchorEntry) {
          throw new Error(`Pi branch preflight failed: branch anchor not found: ${anchorId}`);
        }
        forkedSessionManager.branch(anchorId);
        // branch() moves the leaf in memory only: the file reopened before the branch's first
        // message would take its last entry, the parent's latest, as the leaf. An entry under the
        // anchor (not part of the model's context) keeps the cutoff in the file.
        forkedSessionManager.appendCustomEntry('craft-branch-point', { anchorId });
        debugLog(`Applied Pi branch cutoff at entry: ${anchorId}`);
      }

      sessionOptions.sessionManager = forkedSessionManager;
    } else {
      // The chat's own file, whichever folder it was written in: continueRecent passes over the file of another
      // folder, so a chat whose folder was changed went on without its history.
      const ownFile = newestOwnFile(sessionDir);
      sessionOptions.sessionManager = keepToOwnFile(ownFile
        ? PiSessionManager.open(ownFile, sessionDir, cwd)
        : PiSessionManager.create(cwd, sessionDir));
    }

  }

  // Set model if specified. With a custom endpoint the session always runs on an
  // endpoint model: one the connection's list doesn't have is registered for the
  // endpoint (as set_model does), and a session without a model takes the first
  // registered one. The Pi SDK's own default would be a built-in model of the vendor
  // the endpoint's credential is labelled with. Any other session whose model doesn't
  // resolve gets the SDK's default model of the connection's provider: the only provider
  // that authenticates (credential-routing.ts), checked once the session exists.
  const customEndpointOnly = hasCustomEndpoint(initConfig);
  const authProvider = connectionPiProvider(initConfig);
  const sessionModelId = initConfig.model || (customEndpointOnly ? [...customEndpointModelIds][0] : undefined);
  if (sessionModelId) {
    try {
      const piModel = withProfileModelInfo(resolvePiModel(modelRegistry, sessionModelId, authProvider, customEndpointOnly)
        ?? (customEndpointOnly ? registerCustomEndpointModel(modelRegistry, sessionModelId) : undefined));
      if (piModel) {
        // Verify resolved model's provider is compatible with the authenticated provider.
        // Without this, a model that resolves to a different provider (e.g. azure
        // when authed as github-copilot) would cause "No API key found" at runtime.
        if (isModelUsableWithAuth(piModel.provider, authProvider, customEndpointOnly)) {
          sessionOptions.model = piModel;
          setInterceptorApiHints(piModel as { api?: string; provider?: string; baseUrl?: string });
        } else {
          debugLog(`Model ${sessionModelId} resolved to incompatible provider ${piModel.provider} (expected ${authProvider}), skipping`);
          setInterceptorApiHints(undefined);
        }
      } else {
        debugLog(`Model ${sessionModelId} did not resolve; the Pi SDK picks its default model of ${authProvider ?? 'any provider that authenticates'}`);
        setInterceptorApiHints(undefined);
      }
    } catch {
      debugLog(`Could not resolve Pi model: ${sessionModelId}`);
      setInterceptorApiHints(undefined);
    }
  } else {
    setInterceptorApiHints(undefined);
  }
  if (customEndpointOnly && !sessionOptions.model) {
    throw new Error(`No model for the custom endpoint (session model: ${initConfig.model || 'none'}); not starting the session on the Pi SDK's default model`);
  }

  // Set thinking level
  const piThinkingLevel = THINKING_TO_PI[initConfig.thinkingLevel as keyof typeof THINKING_TO_PI];
  if (piThinkingLevel) {
    sessionOptions.thinkingLevel = piThinkingLevel;
  }

  // Craft's system prompt is forced through a before_agent_start extension
  // registered on the resource loader (see system-prompt-override.ts). The
  // loader otherwise mirrors the one createAgentSession would build itself.
  const systemPromptOverride = createSystemPromptOverride();
  sessionOptions.resourceLoader = await createCraftResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    systemPromptOverride,
    // LM Studio speculative decoding and other per-connection body fields (PRV-01)
    extraExtensions: [
      createRequestBodyExtension(mainRequestBodyContext, chatRateLimiter, () => chatMistakeGate.wait().then(() => chatStepGate.wait())),
      createProviderWaitExtension((event) => send({ type: 'event', event }), NEXGILE_PI_RETRY_SETTINGS.provider),
      afterSummary.extension,
      ...(toolAllowlist.includes(TOOL_SEARCH_TOOL_NAME) ? [createSizedToolSearchExtension()] : []),
    ],
  });

  // Create the session — tools flow through customTools + allowlist (see comment above).
  const { session } = await createAgentSession(sessionOptions);
  // The model the SDK picked when none was set (or restored from the session file) must
  // belong to the connection too; the blocked store already keeps other providers out.
  const modelError = sessionModelProviderError(session.model?.provider, initConfig);
  if (modelError) {
    session.dispose();
    throw new Error(`${modelError}; not starting the session (session model: ${initConfig.model || 'none'})`);
  }
  if (!sessionOptions.model && session.model) {
    debugLog(`Session runs on the Pi SDK's default model: ${session.model.provider}/${session.model.id}`);
  }
  piSession = session;
  piSessionPromptOverride = systemPromptOverride;

  debugLog(`Created Pi session: ${session.sessionId} (${wrappedAll.length} tools)`);

  // Notify main process of session ID
  send({ type: 'session_id_update', sessionId: session.sessionId });

  return session;
}


// ============================================================
// Tool Wrapping (Permission Enforcement + Large Response Summarization)
// ============================================================

/**
 * Shared permission enforcement for both coding tools and proxy tools.
 * Checks mode-manager rules and, in Ask mode, prompts the user via the
 * pending-permissions handshake. Throws on deny or block.
 */
/**
 * Send pre_tool_use_request to main process and wait for response.
 * Returns the (potentially modified) input if approved, throws if blocked.
 * All permission checking, transforms, and source activation happen in the main process.
 */
async function requestPreToolUseApproval(
  sdkToolName: string,
  input: Record<string, unknown>,
  toolCallId?: string,
  onIgnoreFilter?: (filter: PiIgnoreResultFilter) => void,
  onHooks?: (hooks: ToolHooks) => void,
  onEditor?: (editor: { showsIn?: string; writesInEditor?: boolean }) => void,
): Promise<Record<string, unknown>> {
  const requestId = `pi-ptu-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  send({
    type: 'pre_tool_use_request',
    requestId,
    toolName: sdkToolName,
    ...(toolCallId ? { toolCallId } : {}),
    input,
  });

  const response = await new Promise<PreToolUseResponse>((resolve) => {
    pendingPreToolUse.set(requestId, { resolve });
  });

  if (response.action === 'block') {
    throw new Error(response.reason || `Tool "${sdkToolName}" is not allowed`);
  }
  if (response.ignoreFilter) onIgnoreFilter?.(response.ignoreFilter);
  onEditor?.(response);
  if (response.hookContext || response.postToolHooks || response.looksAtResults) {
    onHooks?.({ hookContext: response.hookContext, postToolHooks: response.postToolHooks, looksAtResults: response.looksAtResults });
  }

  return response.action === 'modify' && response.input ? response.input : input;
}

/** Run the call's Post Tool Use hooks in the main process (E7-2); their output, or undefined. */
async function requestPostToolUseHooks(
  sdkToolName: string,
  input: Record<string, unknown>,
  output: string,
  isError: boolean,
  toolCallId?: string,
): Promise<string | undefined> {
  const requestId = `pi-post-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const response = new Promise<string | undefined>((resolve) => {
    pendingPostToolUse.set(requestId, { resolve });
  });
  send({
    type: 'post_tool_use_request',
    requestId,
    toolName: sdkToolName,
    ...(toolCallId ? { toolCallId } : {}),
    input,
    output: output.length > 32_000 ? output.slice(0, 32_000) : output,
    isError,
  });
  return response;
}

interface ToolHooks {
  hookContext?: string;
  postToolHooks?: boolean;
  looksAtResults?: boolean;
}

/** The answer of a tool under the organisation's rules for messages (CTL-13), as the main process knows them. Throws when nobody could look at it. */
function underMessageRules<T>(toolName: string, input: Record<string, unknown>, toolCallId: string, value: T): Promise<T> {
  const requestId = `pi-look-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const looked = new Promise<unknown>((resolve, reject) => {
    pendingLooks.set(requestId, { resolve, reject });
  });
  send({ type: 'look_at_result_request', requestId, toolName, toolCallId, input, value });
  return looked as Promise<T>;
}

/** The editor that the chat is used from writes the file; false: it did not, and the tool does. */
function writeInEditor(toolCallId: string, path: string, text: string): Promise<boolean> {
  const requestId = `pi-editor-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const written = new Promise<boolean>((resolve, reject) => {
    pendingEditorWrites.set(requestId, { resolve, reject });
  });
  send({ type: 'write_in_editor_request', requestId, toolCallId, path, text });
  return written;
}

/** Hook output (E7-2) added after a tool's result: a Pre Tool Use hook's, then the Post Tool Use hooks'. */
async function toolHookText(
  hooks: ToolHooks | undefined,
  sdkToolName: string,
  input: Record<string, unknown>,
  output: string,
  isError: boolean,
  toolCallId?: string,
): Promise<string | null> {
  if (!hooks) return null;
  let postContext: string | undefined;
  if (hooks.postToolHooks) {
    try {
      postContext = await requestPostToolUseHooks(sdkToolName, input, output, isError, toolCallId);
    } catch (error) {
      debugLog(`Post Tool Use hooks failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  let text = [hooks.hookContext, postContext].filter(Boolean).join('\n');
  if (text && hooks.looksAtResults && toolCallId) text = await underMessageRules(sdkToolName, input, toolCallId, text);
  return text ? `\n\n<tool_hooks>\n${text}\n</tool_hooks>` : null;
}

/** Keeps the values of the workspace's and the project's secrets, and of people's own, out of the tools' answers; null when there can be none. */
const fixedMask = sessionSecretMask(process.env);
/** People's own come and go while this process runs (CTL-8). */
const maskNow = () => together(fixedMask, ownSecretMask());
const secretMask: SecretMask | null = process.env[OWN_SECRETS_ROOT_ENV]
  ? Object.assign((text: string) => maskNow()?.(text) ?? text, { opensAt: (text: string) => maskNow()?.opensAt(text) ?? text.length })
  : fixedMask;
delete process.env[SECRET_ENV_NAMES_ENV];

/** A model may ask for hundreds of commands in one message; so many of them are at work at once (LST-4). */
const COMMANDS_AT_ONCE = 16;
const inTurn = turns(COMMANDS_AT_ONCE);

/** `isOwn`: a tool of this process. What another server's tool knows, that server says, and its schema may leave something out. */
function wrapToolsWithHooks(tools: ToolDefinition<any, any>[], isOwn = false): ToolDefinition<any, any>[] {
  return tools.map(tool => wrapSingleTool(tool, isOwn));
}

function wrapSingleTool(tool: ToolDefinition<any, any>, isOwn: boolean): ToolDefinition<any, any> {
  const originalExecute = withSearchResult(withConflictMarkerResult(tool)).execute;
  const parameters = allowCraftMetadataProperties(tool.parameters);

  const wrappedExecute: ToolDefinition<any, any>['execute'] = async (
    toolCallId,
    params,
    signal,
    onUpdate,
    ctx,
  ) => {
    const sdkToolName = PI_TOOL_NAME_MAP[tool.name] || tool.name;
    let inputObj: Record<string, unknown> = { ...(params as Record<string, unknown>) };

    // Extract intent before main process strips metadata (used for summarization)
    const intent = typeof inputObj._intent === 'string' ? inputObj._intent : undefined;

    if (isOwn) inputObj = toJudge(sdkToolName, inputObj, tool.parameters, resolvedCwd());
    const seen = isOwn ? seenFiles : null;
    if (sdkToolName === 'Write' && seen) await mayReplace(resolvedCwd(), inputObj, seen);
    const textsOf = (command: unknown) => (sdkToolName === 'Bash' && typeof command === 'string' ? writtenTexts(command, resolvedCwd()) : []);
    if (seen) await mayReplaceByCommand(textsOf(inputObj.command), seen);

    // Send to main process for permission checking + transforms
    let ignoreFilter: PiIgnoreResultFilter | undefined;
    let toolHooks: ToolHooks | undefined;
    let editor: { showsIn?: string; writesInEditor?: boolean } = {};
    inputObj = await requestPreToolUseApproval(
      sdkToolName,
      inputObj,
      toolCallId,
      (filter) => { ignoreFilter = filter; },
      (hooks) => { toolHooks = hooks; },
      (answer) => { editor = answer; },
    );

    if (isOwn) inputObj = asJudged(inputObj, tool.parameters);

    // Metadata is for Craft UI only. Keep a final defensive strip here so the
    // upstream Pi tool implementation always receives clean executable args,
    // even if a future pre-tool-use path returns `allow` without modification.
    inputObj = stripCraftMetadata(inputObj);

    // Execute original tool with (potentially modified) input. When the app's terminal command
    // timeout set (or lowered) bash's `timeout` and the command ran past it, Pi has killed it and
    // fails the call with "Command timed out after N seconds"; add which setting that was.
    const appliedTimeout = appliedCommandTimeout(sdkToolName, params as Record<string, unknown>, inputObj);
    const mask = showsSecrets(sdkToolName, inputObj, resolvedCwd()) ? null : secretMask;
    const looks = toolHooks?.looksAtResults === true;
    let rawResult: Awaited<ReturnType<typeof originalExecute>>;
    // What a call printed so far is shown only where its result has no text, so that is soon enough to look at it (CTL-13)
    let latest: typeof rawResult | undefined;
    const update: typeof onUpdate = onUpdate && (looks ? partial => { latest = partial; } : partial => onUpdate(withoutUnseenWords(mask ? maskTexts(partial, mask) : partial)));
    try {
      const inEditor = editor.writesInEditor ? (path: string, text: string) => writeInEditor(toolCallId, path, text) : undefined;
      const execute = () => shownIn.run(editor.showsIn, () => editorWrites.run(inEditor, () => originalExecute(toolCallId, inputObj, signal, update, ctx)));
      const run = async () => {
        const texts = textsOf(inputObj.command);
        if (!seen || texts.length === 0) return execute();
        await mayReplaceByCommand(texts, seen);
        try {
          return await execute();
        } finally {
          await isWrittenByCommand(texts, seen);
        }
      };
      rawResult = await (sdkToolName === 'Bash' ? inTurn(run, signal) : execute());
      rawResult = withoutUnseenWords(mask ? maskTexts(rawResult, mask) : rawResult);
    } catch (error) {
      if (error instanceof Error) error.message = withoutUnseenWords(mask ? mask(error.message) : error.message);
      if (looks && error instanceof Error) error.message = await underMessageRules(sdkToolName, inputObj, toolCallId, error.message);
      const failure = addCommandTimeoutNote(error, appliedTimeout);
      // Post Tool Use hooks (E7-2) also run on a failed call; their output joins the error.
      const hookText = await toolHookText(toolHooks, sdkToolName, inputObj, failure instanceof Error ? failure.message : String(failure), true, toolCallId);
      if (hookText) throw new Error(`${failure instanceof Error ? failure.message : String(failure)}${hookText}`);
      throw failure;
    }
    // Search / list results: drop paths excluded by the agent ignore files (E6-4)
    let filteredResult = ignoreFilter ? applyIgnoreResultFilter(rawResult, ignoreFilter) : rawResult;
    if (looks) {
      filteredResult = { ...filteredResult, ...await underMessageRules(sdkToolName, inputObj, toolCallId, filteredResult) };
      if (latest && onUpdate && !filteredResult.content.some(part => part.type === 'text' && part.text)) {
        onUpdate(await underMessageRules(sdkToolName, inputObj, toolCallId, withoutUnseenWords(mask ? maskTexts(latest, mask) : latest)));
      }
    }

    // Hook output (E7-2): the model reads it right after the tool's result.
    const hookText = toolHooks
      ? await toolHookText(
          toolHooks,
          sdkToolName,
          inputObj,
          filteredResult.content.filter((c): c is PiTextContent => c.type === 'text').map(c => c.text).join(''),
          !!(filteredResult as { isError?: boolean }).isError,
          toolCallId,
        )
      : null;
    const result = hookText
      ? { ...filteredResult, content: [...filteredResult.content, { type: 'text' as const, text: hookText }] }
      : filteredResult;

    // --- Post-execute: large response summarization ---

    const resultText = result.content
      .filter((c): c is PiTextContent => c.type === 'text')
      .map(c => c.text)
      .join('');

    // Source the active model's contextWindow each call so the threshold
    // tracks set_model mid-session, not the model that was active at session
    // creation. Falls back to the fixed default when the model isn't set yet.
    const modelContextWindow = piSession?.agent.state.model?.contextWindow;
    // The app's own guides get a larger cap: a summary of one drops the rules it was read for.
    if (estimateTokens(resultText) > resultTokenLimit(modelContextWindow, sdkToolName, inputObj as Record<string, unknown>) && initConfig) {
      try {
        const sessionPath = getSessionPath(
          initConfig.workspaceRootPath,
          initConfig.sessionId,
        );

        const largeResult = await handleLargeResponse({
          text: resultText,
          sessionPath,
          context: {
            toolName: sdkToolName,
            input: inputObj,
            intent,
            userRequest: currentUserMessage,
          },
          summarize: runMiniCompletion,
          contextWindow: modelContextWindow,
        });

        if (largeResult) {
          return {
            content: [{ type: 'text', text: largeResult.message }],
            details: result.details,
            ...(result.isError ? { isError: true } : {}),
          };
        }
      } catch (error) {
        debugLog(
          `Large response handling failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return result;
  };

  return withBashCommandAlias({
    ...tool,
    parameters,
    execute: wrappedExecute,
  });
}

// ============================================================
// Proxy Tools (tools executed in main process)
// ============================================================

/**
 * A main-process tool result as a Pi tool result. Failures are flagged with
 * `isError` (Pi >=0.99) so the model gets an error tool result and
 * `tool_execution_end.isError` marks the call failed in Craft, as a thrown error
 * would; before, they reached both as successes.
 */
function proxyToolResult(result: ProxyToolExecResult): AgentToolResult<undefined> {
  return {
    content: [
      { type: 'text', text: result.content },
      // Screenshots (computer_use) reach the model as image blocks.
      ...(result.images ?? []).map(image => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType })),
    ],
    details: undefined,
    ...(result.isError ? { isError: true } : {}),
    ...(result.terminate ? { terminate: true } : {}),
  };
}

function buildProxyTools(): ToolDefinition<any, any>[] {
  debugLog(`Building proxy tools from ${proxyToolDefs.length} definitions: ${proxyToolDefs.map(t => t.name).join(', ')}`);

  return proxyToolDefs.map<ToolDefinition<any, any>>(def => ({
    name: def.name,
    // Load tools when needed (MCP-09): left out of requests until tool_search loads it
    ...(def.deferred ? { exposure: 'deferred' as const } : {}),
    label: def.name
      .replace(/^mcp__.*?__/, '')
      .replace(/_/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2'),
    description: def.description,
    // Pi SDK omits tools without promptSnippet from the system prompt's
    // "Available tools" section, making them invisible to the LLM.
    // Derive a snippet from the description so proxy tools are listed.
    promptSnippet: def.description.length > 200
      ? def.description.slice(0, 197) + '...'
      : def.description,
    parameters: def.inputSchema,
    execute: async (
      toolCallId: string,
      params: any,
    ): Promise<AgentToolResult<any>> => {
      // Check speculative prefetch cache first (parallel call_llm optimization).
      // If this tool was prefetched on message_end, the request is already in-flight —
      // just await the result instead of sending a duplicate request.
      const prefetched = prefetchCache.get(toolCallId);
      if (prefetched) {
        prefetchCache.delete(toolCallId);
        debugLog(`Prefetch cache hit for ${def.name} (toolCallId: ${toolCallId})`);
        const result = await prefetched;
        return proxyToolResult(result);
      }

      const inputObj = params as Record<string, unknown>;

      // Permission checking via main process
      const approvedInput = await requestPreToolUseApproval(def.name, inputObj, toolCallId);

      // Execute via main process
      const requestId = `proxy-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      send({
        type: 'tool_execute_request',
        requestId,
        toolName: def.name,
        toolCallId,
        args: approvedInput,
      });

      const result = await new Promise<ProxyToolExecResult>((resolve) => {
        pendingToolExecutions.set(requestId, { resolve });
      });

      return proxyToolResult(result);
    },
  }));
}

// ============================================================
// LLM Query (ephemeral session for call_llm + mini completions)
// ============================================================

async function queryLlm(
  request: LLMQueryRequest,
  lifecycle: EphemeralQueryContext,
  onTextDelta?: (delta: string) => void,
): Promise<LLMQueryResult> {
  lifecycle.throwIfCancelled();
  if (!initConfig) throw new Error('Cannot run queryLlm: init not received');

  debugLog('[queryLlm] Starting');

  // Create authenticated runtime upfront — used by both the provider guard and the ephemeral
  // session; it also registers the custom endpoint's models.
  const { modelRuntime, modelRegistry } = await createAuthenticatedRuntime();
  lifecycle.throwIfCancelled();

  const authProvider = connectionPiProvider(initConfig);
  const customEndpointOnly = hasCustomEndpoint(initConfig);
  let model: string;

  if (customEndpointOnly) {
    // A custom endpoint's key goes to the endpoint alone: a model the endpoint hasn't
    // registered falls back to one it has, never to a vendor's mini model or Haiku.
    const requested = request.model ?? initConfig.miniModel;
    const endpointModel = pickCustomEndpointUtilityModel(requested, initConfig, customEndpointModelIds);
    if (!endpointModel) throw new Error('No model is registered for the custom endpoint');
    if (requested && endpointModel !== requested) {
      debugLog(`[queryLlm] Model ${requested} is not registered for the custom endpoint, using ${endpointModel}`);
    }
    model = endpointModel;
  } else {
    // Pick mini model. If the configured miniModel uses a different provider than
    // what the user authenticated with (e.g. gemini-2.5-pro when only anthropic
    // credentials exist), fall back to the default summarization model which uses
    // the same provider family.
    model = request.model ?? initConfig.miniModel ?? getDefaultSummarizationModel();

    // Keep the mini model on the connection's provider: it is the only one that
    // authenticates (credential-routing.ts).
    if (authProvider) {
      const bareModel = model.startsWith('pi/') ? model.slice(3) : model;
      const resolved = resolvePiModel(modelRegistry, bareModel, authProvider, false);
      if (!isModelUsableWithAuth(resolved?.provider, authProvider, false) || isDeniedMiniModelId(model, authProvider)) {
        // Anthropic: keep Haiku (the cheap/fast mini). For every other provider
        // Haiku is unresolvable, so walk PI_PREFERRED_DEFAULTS for a model that
        // actually works under the user's auth.
        const providerDefault = authProvider === 'anthropic'
          ? undefined
          : pickProviderAppropriateMiniModel(authProvider, modelRegistry, false);
        const fallback = providerDefault ?? getDefaultSummarizationModel();
        debugLog(`[queryLlm] Model ${bareModel} incompatible with ${authProvider} (resolved: ${resolved?.provider}), falling back to ${fallback}`);
        model = fallback;
      }
    }
  }

  // Usage of the last attempt (a model fallback starts a new one)
  let usage: Pick<LLMQueryResult, 'inputTokens' | 'outputTokens' | 'cached' | 'costUsd'> = {};
  const runQueryWithModel = async (modelId: string): Promise<string> => {
    usage = {};
    lifecycle.throwIfCancelled();
    debugLog(`[queryLlm] Using model: ${modelId}`);

    // Resolve model — fail fast if unresolvable so we don't let the Pi SDK
    // fall back to its own internal default (which may require a provider
    // the user hasn't authenticated with, surfacing as a misleading
    // "No API key found for <provider>" error).
    const piModel = resolvePiModel(modelRegistry, modelId, authProvider, customEndpointOnly);
    if (!piModel) {
      throw new Error(
        `Could not resolve mini model "${modelId}" for provider "${authProvider ?? (customEndpointOnly ? 'custom-endpoint' : '(unknown)')}"`,
      );
    }

    // Create minimal ephemeral session: no tools (an empty allowlist also keeps
    // extension and MCP tools out), and the same isolated agentDir as the main
    // session plus the system-prompt override.
    const ephemeralSettings = createCraftSettingsManager('ephemeral');
    const ephemeralPromptOverride = createSystemPromptOverride();
    const ephemeralAgentDir = resolveCraftAgentDir(initConfig!);
    const ephemeralOptions: CreateAgentSessionOptions = {
      cwd: resolvedCwd(),
      agentDir: ephemeralAgentDir,
      modelRuntime,
      tools: [],
      sessionManager: PiSessionManager.inMemory(),
      settingsManager: ephemeralSettings,
      model: piModel,
      ...(request.thinking === 'off' ? { thinkingLevel: 'off' as const } : {}),
      resourceLoader: await createCraftResourceLoader({
        cwd: resolvedCwd(),
        agentDir: ephemeralAgentDir,
        settingsManager: ephemeralSettings,
        systemPromptOverride: ephemeralPromptOverride,
        // The caller's maxTokens (call_llm, a page's ai.complete) is sent as the request's output limit, also a higher
        // one than the model's while that is only assumed; asked again after a refusal, the model's own holds
        extraExtensions: [createRequestBodyExtension(() => ({
          ...requestBodyContext(),
          ...(request.maxTokens ? {
            maxOutputTokens: request.maxTokens,
            raiseOutputLimit: request.maxTokens > DEFAULT_CUSTOM_ENDPOINT_MAX_TOKENS && assumedOutputLimits.mayAskMore(stripPiPrefix(modelId)),
          } : {}),
        }))],
      }),
    };

    const { session: ephemeralSession } = await createAgentSession(ephemeralOptions);
    const resource: EphemeralQueryResource = {
      abort: () => ephemeralSession.abort(),
      dispose: () => ephemeralSession.dispose(),
    };
    lifecycle.setResource(resource);

    let unsub: (() => void) | undefined;
    const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    try {
      // Pi SDK ignores options.model for ephemeral sessions (same issue as options.tools).
      // Explicitly set the model after creation to ensure the mini model is used.
      try {
        await ephemeralSession.setModel(piModel);
      } catch {
        debugLog(`[queryLlm] Failed to set model on ephemeral session, proceeding with default`);
      }
      lifecycle.throwIfCancelled();

      debugLog(`[queryLlm] Created ephemeral session: ${ephemeralSession.sessionId}`);

      // Force the system prompt via the before_agent_start override registered
      // on this session's resource loader (see system-prompt-override.ts).
      const promptForSession =
        request.systemPrompt ?? 'Reply with ONLY the requested text. No explanation.';
      ephemeralPromptOverride.set(promptForSession);

      // Collect response text and errors from events. `prompt()` resolves only
      // after SDK retries/continuations settle, so the request-level coordinator
      // owns the one actual deadline around this call.
      let result = '';
      let lastError = '';

      unsub = ephemeralSession.subscribe((event: AgentSessionEvent) => {
        if (event.type === 'message_update' && onTextDelta) {
          const amEvent = (event as { assistantMessageEvent?: { type?: string; delta?: string } }).assistantMessageEvent;
          if (amEvent?.type === 'text_delta' && amEvent.delta) onTextDelta(amEvent.delta);
          return;
        }
        if (event.type !== 'message_end') return;

        // Only capture assistant messages — Pi SDK emits message_end for user messages too.
        const msg = event.message as {
          role?: string;
          content?: string | Array<{ type: string; text?: string }>;
          stopReason?: string;
          errorMessage?: string;
        };
        if (msg.role !== 'assistant') return;
        const msgUsage = (event.message as { usage?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; cost?: { total?: number } } }).usage;
        if (msgUsage) {
          tokens.input += msgUsage.input ?? 0;
          tokens.output += msgUsage.output ?? 0;
          tokens.cacheRead += msgUsage.cacheRead ?? 0;
          tokens.cacheWrite += msgUsage.cacheWrite ?? 0;
          usage = {
            inputTokens: (usage.inputTokens ?? 0) + (msgUsage.input ?? 0),
            outputTokens: (usage.outputTokens ?? 0) + (msgUsage.output ?? 0),
            ...(tokens.cacheRead + tokens.cacheWrite > 0 ? { cached: { read: tokens.cacheRead, write: tokens.cacheWrite } } : {}),
            costUsd: (usage.costUsd ?? 0) + (msgUsage.cost?.total ?? 0),
          };
        }

        // Capture API errors from message_end (e.g. auth failures, model errors), and a model that thought until its limit
        if (msg.stopReason === 'error' && msg.errorMessage) {
          lastError = msg.errorMessage;
          debugLog(`[queryLlm] API error in message_end: ${msg.errorMessage}`);
        } else if (msg.stopReason === 'length') {
          lastError = NO_ANSWER_WITHIN_LIMIT;
          debugLog('[queryLlm] The model reached its output limit');
        }

        if (typeof msg.content === 'string') {
          result = msg.content;
        } else if (Array.isArray(msg.content)) {
          result = msg.content
            .filter((c) => c.type === 'text' && c.text)
            .map((c) => c.text!)
            .join('');
        }
      });

      lifecycle.throwIfCancelled();
      await ephemeralSession.prompt(request.prompt);
      lifecycle.throwIfCancelled();
      debugLog(`[queryLlm] Result length: ${result.trim().length}`);

      // If we got no text but captured an error, throw so callers see the real issue.
      if (!result.trim() && lastError) {
        throw new Error(lastError);
      }

      return result.trim();
    } finally {
      unsub?.();
      lifecycle.clearResource(resource);
      ephemeralSession.dispose();
      if (tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite > 0) send({ type: 'side_usage', model: modelId, tokens, costUsd: usage.costUsd ?? 0 });
    }
  };

  const result = await queryMiniModel({
    model,
    miniModel: initConfig.miniModel,
    sessionModel: initConfig.model,
    authProvider,
    modelRegistry,
    customEndpointOnly,
    onFallback: (rejectedModel, retryModel) => {
      debugLog(`[queryLlm] Model ${rejectedModel} unavailable, retrying with ${retryModel}`);
    },
  }, runQueryWithModel);
  return { ...result, ...usage };
}

function runEphemeralLlmQuery(
  id: string,
  request: LLMQueryRequest,
  onTextDelta?: (delta: string) => void,
  deadlineMs = NEXGILE_PI_EPHEMERAL_QUERY_DEADLINE_MS,
): Promise<LLMQueryResult> {
  return ephemeralQueries.run(
    id,
    deadlineMs,
    lifecycle => queryLlm(request, lifecycle, onTextDelta),
  );
}

async function runMiniCompletion(prompt: string): Promise<string | null> {
  try {
    const result = await runEphemeralLlmQuery(
      nextLocalEphemeralQueryId('summary'),
      { prompt },
    );
    const text = result.text || null;
    debugLog(`[runMiniCompletion] Result: ${text ? `"${text.slice(0, 200)}"` : 'null'}`);
    return text;
  } catch (error) {
    debugLog(`[runMiniCompletion] Failed: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

// ============================================================
// Event Handling
// ============================================================

function extractToolExecutionMetadata(args: Record<string, unknown> | undefined): ToolExecutionMetadata | undefined {
  if (!args) return undefined;

  const intent = typeof args._intent === 'string' ? args._intent : undefined;
  const displayName = typeof args._displayName === 'string' ? args._displayName : undefined;

  if (!intent && !displayName) return undefined;

  return {
    intent,
    displayName,
    source: 'interceptor',
  };
}

function handleSessionEvent(event: AgentSessionEvent): void {
  // The host ended its turn when it asked for the abort: what the aborted run still does is not sent (#594)
  if (abortInFlight) {
    if (event.type === 'tool_execution_end') pendingSessionToolCalls.delete(event.toolCallId);
    if (event.type === 'agent_end') debugLog('The aborted run ended; its events were not sent');
    return;
  }
  let forwardedEvent: OutboundAgentEvent = event;

  // Log API errors for debugging and attach provider-native turn anchor for branch cutoffs.
  if (event.type === 'message_end') {
    const msg = event.message as { role?: string; stopReason?: string; errorMessage?: string } | undefined;
    if (msg?.stopReason === 'error') {
      debugLog(`API error in message_end: ${msg.errorMessage || 'unknown'}`);
    }

    if (msg?.role === 'assistant' && piSession) {
      // The SDK's post-compaction usage gate reads the journal, which is only
      // appended after this callback returns. Defer rather than report an old count.
      deferContextUsage(piSession, () => piSession, (payload) => {
        send({ type: 'event', event: { type: 'context_usage', ...payload } });
      });
      // CRITICAL: do NOT read `getLeafId()` here.
      //
      // The Pi SDK fires `message_end` synchronously BEFORE calling
      // `appendMessage(event.message)` (see `agent-session.js:_processAgentEvent`).
      // At this moment the assistant entry does not yet exist in the
      // SessionManager — `leafId` still points at the *previous* leaf, which for
      // a plain text turn is the user message that triggered the response.
      // Recording that wrong anchor and using it for `branch()` makes the next
      // turn a sibling of the assistant message, dropping the assistant reply
      // from the LLM's view of history (craft-agents-oss#782).
      //
      // Instead, attach the SDK's message id to the forwarded event so the main
      // process can correlate this turn, then queue a microtask to read the
      // correct leaf AFTER `appendMessage` has run. The microtask drains before
      // any subsequent SDK event is dispatched, so the follow-up
      // `pi_turn_anchor` event is delivered to the main process in the right
      // order (after this `message_end`, before the next event).
      // pi-ai's AssistantMessage has no `id` (1.x): without one no anchor was ever recorded and
      // every branch from an earlier message forked the whole history (KR-109). Any id unique to
      // this message works: it only pairs this event with the anchor event below.
      const sdkMessageId = (msg as { id?: string }).id || randomUUID();
      if (sdkMessageId) {
        forwardedEvent = {
          ...(event as Record<string, unknown>),
          sdkMessageId,
        } as unknown as OutboundAgentEvent;

        const sessionManagerSnapshot = piSession.sessionManager;
        queueMicrotask(() => {
          // Defensive: session may have been disposed between the message_end
          // emit and the microtask drain.
          if (!piSession || piSession.sessionManager !== sessionManagerSnapshot) {
            return;
          }
          const sdkTurnAnchor = sessionManagerSnapshot.getLeafId();
          if (!sdkTurnAnchor) return;
          send({
            type: 'event',
            event: {
              type: 'pi_turn_anchor',
              sdkMessageId,
              sdkTurnAnchor,
            } as unknown as OutboundAgentEvent,
          });
        });
      }

      // Speculative prefetch: if the assistant message contains 2+ prefetchable tool calls,
      // fire all requests to the main process in parallel NOW, before executeToolCalls
      // iterates sequentially. Each proxy tool's execute() will hit the cache.
      const content = (msg as { content?: Array<{ type: string; id?: string; name?: string; arguments?: unknown }> }).content;
      if (Array.isArray(content)) {
        const prefetchableToolCalls = content.filter(
          (c) => c.type === 'toolCall' && c.name && isPrefetchableTool(c.name),
        );
        if (prefetchableToolCalls.length >= 2) {
          debugLog(`Prefetching ${prefetchableToolCalls.length} parallel ${prefetchableToolCalls[0].name} calls`);
          for (const tc of prefetchableToolCalls) {
            const requestId = `prefetch-${tc.id}`;
            const promise = new Promise<ProxyToolExecResult>((resolve) => {
              pendingToolExecutions.set(requestId, { resolve });
            });
            send({
              type: 'tool_execute_request',
              requestId,
              toolName: tc.name!,
              toolCallId: tc.id,
              args: (tc.arguments ?? {}) as Record<string, unknown>,
            });
            prefetchCache.set(tc.id!, promise);
          }
        }
      }
    }
  }

  // Detect session MCP tool completions + enrich tool starts with canonical metadata
  if (event.type === 'tool_execution_start') {
    const toolName = event.toolName;
    if (toolName.startsWith('session__') || toolName.startsWith('mcp__session__')) {
      const mcpToolName = toolName.replace(/^(mcp__session__|session__)/, '');
      pendingSessionToolCalls.set(event.toolCallId, {
        toolName: mcpToolName,
        arguments: (event.args ?? {}) as Record<string, unknown>,
      });
    }

    const toolMetadata = extractToolExecutionMetadata((event.args ?? {}) as Record<string, unknown>);
    if (toolMetadata) {
      forwardedEvent = {
        ...event,
        toolMetadata,
      };
    }
  }

  if (event.type === 'turn_start') chatStepGate.note();
  if (event.type === 'tool_execution_end') {
    chatMistakeGate.note(!!event.isError);
    const pending = pendingSessionToolCalls.get(event.toolCallId);
    if (pending) {
      pendingSessionToolCalls.delete(event.toolCallId);
      send({
        type: 'session_tool_completed',
        toolName: pending.toolName,
        args: pending.arguments,
        isError: !!event.isError,
      });
    }
  }

  // These boundaries already have committed SDK history; keep metadata inline
  // so agent_end cannot close the host queue before occupancy reaches it.
  if (piSession && (event.type === 'turn_end' || event.type === 'agent_end' || event.type === 'compaction_end')) {
    forwardedEvent = {
      ...forwardedEvent,
      ...readContextUsage(piSession),
      ...(event.type === 'compaction_end' && afterSummary.takeSaid() ? { isSaidAgain: true } : {}),
    };
  }

  // Forward all events to main process
  send({ type: 'event', event: event.type === 'message_update' ? pieceOnly(event) : forwardedEvent });
}

// ============================================================
// Command Handlers
// ============================================================

/**
 * Tenant-specific endpoints (Azure OpenAI, Cloudflare AI Gateway) reach the Pi SDK
 * through env vars derived from the connection's base URL. Re-applied on runtime
 * config updates so an edited endpoint takes effect without a subprocess restart.
 */
function applyProviderEndpointEnv(config: InitMessage): void {
  const provider = config.piAuth?.provider ?? config.piAuthProvider;
  const env = providerEndpointEnv(provider, config.baseUrl);
  for (const [key, value] of Object.entries(env)) {
    process.env[key] = value;
    debugLog(`Set ${key}=${value}`);
  }
  if (provider === 'cloudflare-ai-gateway' && !env.CLOUDFLARE_GATEWAY_ID) {
    debugLog(`Cloudflare AI Gateway: base URL ${config.baseUrl ?? '(none)'} has no account/gateway id`);
  }
}

/**
 * A regional endpoint of a known provider (OpenAI EU / US) replaces the provider's
 * base URL in the registry, so its models are called there with the stored key.
 * Custom endpoints have their own provider and are left alone.
 */
let baseUrlOverrideProviders: string[] = [];
function applyProviderBaseUrlOverride(registry: PiModelRegistry): void {
  // An edited connection: drop the previous overrides first (restores the built-in provider)
  for (const provider of baseUrlOverrideProviders) registry.unregisterProvider(provider);
  baseUrlOverrideProviders = [];
  if (!initConfig || initConfig.customEndpoint) return;
  // Regional base URLs, Bedrock VPC endpoint, Codestral base URL (PRV-02); ChatGPT over SSE behind the key proxy (RUN-23)
  const keyProxied = !!process.env.NEXGILE_KEY_PROXY_URL?.trim();
  for (const override of providerEndpointOverrides(initConfig.piAuth?.provider, initConfig.baseUrl, initConfig.providerOptions, { keyProxied })) {
    registry.registerProvider(override.provider, override.config);
    baseUrlOverrideProviders.push(override.provider);
    debugLog(`Provider ${override.provider}: ${override.description}`);
  }
}

/** What each provider request is changed from (read per request, see request-body-extras.ts). */
function requestBodyContext(): RequestBodyContext {
  return {
    customEndpoint: initConfig?.customEndpoint,
    provider: initConfig?.piAuth?.provider,
    providerOptions: initConfig?.providerOptions,
  };
}

/** The chat's own requests also get the profile's temperature and verbosity (PRV-04). */
function mainRequestBodyContext(): RequestBodyContext {
  return {
    ...requestBodyContext(),
    modelSettings: initConfig?.modelSettings,
    api: (piSession?.model as { api?: string } | undefined)?.api,
  };
}

/** The profile's rate limit between the chat's requests (PRV-04). */
const chatRateLimiter = createRequestRateLimiter(() => initConfig?.modelSettings?.rateLimitSeconds);
/** The profile's error limit (PRV-04): the next request waits for the host's stop at the limit. */
const chatMistakeGate = createMistakeLimitGate(() => initConfig?.modelSettings?.consecutiveMistakeLimit);
/** The run's limit of steps: the request past it waits for the host's stop and is not sent. */
const chatStepGate = createStepLimitGate();

/** The model with the profile's custom model info (context window, max tokens, images; PRV-04). */
function withProfileModelInfo<T extends { contextWindow: number; maxTokens: number; input?: string[] }>(model: T): T;
function withProfileModelInfo<T extends { contextWindow: number; maxTokens: number; input?: string[] }>(model: T | undefined): T | undefined;
function withProfileModelInfo<T extends { contextWindow: number; maxTokens: number; input?: string[] }>(model: T | undefined): T | undefined {
  return model ? applyCustomModelInfo(model, initConfig?.modelSettings?.customModelInfo) : model;
}

/** Craft wire auth with the provider id the Pi SDK knows (see pi-provider-ids.ts). */
function toPiAuth(piAuth: NonNullable<InitMessage['piAuth']>): NonNullable<InitMessage['piAuth']> {
  return { ...piAuth, provider: toPiProviderId(piAuth.provider) };
}

async function handleInit(msg: Extract<InboundMessage, { type: 'init' }>): Promise<void> {
  // A re-init invalidates every utility query created under the old credentials.
  ephemeralQueries.cancelAll(new EphemeralQueryCancelledError('Pi server reinitialized'));
  // A session still being made has the old config: let it finish, so it is disposed below
  if (sessionStarting) await waitForSessionStart();

  // Clean up any existing session from a previous init
  if (piSession) {
    if (unsubscribeEvents) {
      unsubscribeEvents();
      unsubscribeEvents = null;
    }
    waitingSteers.keepFrom(piSession);
    piSession.dispose();
    piSession = null;
    moduleCredentialStore = null; // Reset so createAuthenticatedRuntime() creates a fresh store
    debugLog('Cleaned up existing session for re-init');
  }

  // Drop the cached runtime on every (re-)init: provider/custom-endpoint config
  // may have changed, and the next createAuthenticatedRuntime() must rebuild
  // from the new initConfig. piModelRegistry points into the same cache.
  moduleRuntimePromise = null;
  assumedOutputLimits.forget();
  piModelRegistry = null;

  // A regional preset's requests, search included, go to the region's API whatever base URL
  // the connection has stored. Not a custom endpoint's, whatever its credential is labelled
  // with: its key goes to the endpoint alone.
  const craftProvider = msg.piAuth?.provider ?? msg.piAuthProvider;
  const regionalBaseUrl = hasCustomEndpoint(msg) ? undefined : regionalProviderBaseUrl(craftProvider);
  pinnedProviderEndpoint = craftProvider && regionalBaseUrl
    ? { provider: toPiProviderId(craftProvider), baseUrl: regionalBaseUrl }
    : null;

  // Craft's stored provider ids → Pi SDK ids, once, so every consumer below
  // (credential store, model resolution, search) sees the SDK's id.
  initConfig = {
    ...msg,
    ...(msg.piAuth ? { piAuth: toPiAuth(msg.piAuth) } : {}),
    ...(msg.piAuthProvider ? { piAuthProvider: toPiProviderId(msg.piAuthProvider) } : {}),
    ...(pinnedProviderEndpoint ? { baseUrl: pinnedProviderEndpoint.baseUrl } : {}),
  };
  applyProviderEndpointEnv(initConfig);
  setCloudDenyList(msg.closedPlaces ?? null);

  send({
    type: 'ready',
    sessionId: null,
  });
}

async function handlePrompt(msg: Extract<InboundMessage, { type: 'prompt' }>): Promise<void> {
  const stopsBefore = stops;
  // A prompt right after a Stop waits for the aborted run to end (#594). Sent while it still ran, the prompt was
  // queued behind it as a follow-up the aborted run never took, and the run's end reached the host as the end of
  // this prompt's turn: the person's message got no answer.
  const aborting = abortInFlight;
  if (aborting) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ended = await Promise.race([
      aborting.then(() => true),
      new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), PROMPT_ABORT_WAIT_MS); }),
    ]);
    clearTimeout(timer);
    if (!ended) {
      debugLog(`The aborted run had not ended after ${PROMPT_ABORT_WAIT_MS} ms: prompting anyway`);
      if (abortInFlight === aborting) abortInFlight = null;
    }
  }
  chatMistakeGate.reset();
  chatStepGate.begin(msg.steps);
  currentUserMessage = msg.message;

  try {
    await pendingModelChange;
    if (sessionStarting) await waitForSessionStart();

    // If proxy tools changed since last session creation, dispose and recreate.
    // This avoids calling _buildRuntime() for dynamic tool updates — instead
    // we create a fresh session via continueRecent() with all tools known upfront.
    // Not while the session still runs something (a compaction or retry after the last run):
    // disposing it would abort that, so the new tools wait for a later prompt.
    if (toolsChanged && piSession) {
      await waitForCompaction(piSession, { timeoutMs: PROMPT_COMPACT_WAIT_MS, log: debugLog });
      if (piSession.isStreaming || piSession.isCompacting) {
        debugLog('Tools changed while the session is busy: recreating it at a later prompt');
      } else {
        debugLog('Recreating session due to tool changes');
        if (unsubscribeEvents) {
          unsubscribeEvents();
          unsubscribeEvents = null;
        }
        // Steers it holds go to the new session
        waitingSteers.keepFrom(piSession);
        piSession.dispose();
        piSession = null;
      }
    }

    const session = await ensureSession();

    // Force the Craft-built system prompt onto the Pi session through the
    // before_agent_start override created with it (see system-prompt-override.ts).
    if (msg.systemPrompt) {
      piSessionPromptOverride?.set(msg.systemPrompt);
    }

    // Wire up event handler
    if (unsubscribeEvents) {
      unsubscribeEvents();
    }
    unsubscribeEvents = session.subscribe(handleSessionEvent);

    // Steers sent before this session existed: read with the prompt (after its subscription, so the
    // host hears the queue change). In the steer chain, so a steer sent meanwhile comes after them.
    if (waitingSteers.size > 0) {
      const delivering = steerChain.then(async () => {
        const count = await waitingSteers.deliverTo(session);
        debugLog(`Steered ${count} message(s) sent before the session was ready`);
      });
      steerChain = delivering.catch(() => undefined);
      await delivering;
    }

    // Wait for any in-flight auto-compaction to avoid race (craft-agents-oss#464)
    const compactionWait = await waitForCompaction(session, { timeoutMs: PROMPT_COMPACT_WAIT_MS, log: debugLog });
    if (compactionWait.timedOut) {
      debugLog('Proceeding with prompt while the compaction flag is still set');
    }

    if (stops !== stopsBefore) {
      debugLog('Stopped while the prompt was prepared: it does not begin');
      return;
    }
    // From here on the run begins without waiting for anything: a Stop finds it
    // Fire prompt — use followUp when session is already streaming so the
    // message is queued instead of throwing "Agent is already processing".
    await session.prompt(msg.message, {
      images: msg.images && msg.images.length > 0 ? msg.images : undefined,
      streamingBehavior: 'followUp',
    });
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);

    // No wrapper-side overflow recovery here. The Pi SDK's _checkCompaction
    // already runs `_runAutoCompaction("overflow", true)` on overflow and
    // calls agent.continue() to retry once. Running our own session.compact()
    // in parallel raced against the SDK and is the documented cause of the
    // AbortController crash in `_runAutoCompaction` (see
    // plans/fix-pi-gpt-compaction.md). PiEventAdapter holds the Craft event
    // queue open across the SDK's recovery flow so the recovered turn
    // reaches the UI.

    debugLog(`Prompt failed: ${errorMsg}`);
    send({ type: 'error', message: errorMsg, code: 'prompt_error' });
    // Send synthetic agent_end so the main process event queue unblocks.
    // willRetry: false — this is the terminal error path, no retry follows.
    send({ type: 'event', event: { type: 'agent_end', messages: [], willRetry: false } });
  }
}

function handleRegisterTools(msg: Extract<InboundMessage, { type: 'register_tools' }>): void {
  // The main process sends the whole set: a tool it leaves out (a source turned off) is dropped
  const nextDisabled = [...(msg.disabledTools ?? [])].sort();
  const changed = JSON.stringify(msg.tools) !== JSON.stringify(proxyToolDefs)
    || JSON.stringify(nextDisabled) !== JSON.stringify(disabledToolNames);
  proxyToolDefs = msg.tools;
  disabledToolNames = nextDisabled;
  debugLog(`Registered ${msg.tools.length} proxy tools${changed ? '' : ' (unchanged)'}: ${msg.tools.map(t => t.name).join(', ')}`);

  // If session exists or is being made, mark for recreation on next prompt.
  // Don't dispose mid-generation — the flag is checked in handlePrompt().
  if ((piSession || sessionStarting) && changed) {
    toolsChanged = true;
    debugLog('Proxy tools changed — session will be recreated on next prompt');
  }
}

function handleToolExecuteResponse(msg: Extract<InboundMessage, { type: 'tool_execute_response' }>): void {
  const pending = pendingToolExecutions.get(msg.requestId);
  if (pending) {
    pendingToolExecutions.delete(msg.requestId);
    pending.resolve(msg.result);
  } else {
    debugLog(`No pending tool execution for requestId: ${msg.requestId}`);
  }
}

function handlePostToolUseResponse(msg: Extract<InboundMessage, { type: 'post_tool_use_response' }>): void {
  const pending = pendingPostToolUse.get(msg.requestId);
  if (pending) {
    pendingPostToolUse.delete(msg.requestId);
    pending.resolve(msg.context);
  } else {
    debugLog(`No pending post_tool_use for requestId: ${msg.requestId}`);
  }
}

function handleLookAtResultResponse({ requestId, value, error }: Extract<InboundMessage, { type: 'look_at_result_response' }>): void {
  const pending = pendingLooks.get(requestId);
  pendingLooks.delete(requestId);
  if (error !== undefined) pending?.reject(new Error(error));
  else pending?.resolve(value);
}

function handlePreToolUseResponse(msg: Extract<InboundMessage, { type: 'pre_tool_use_response' }>): void {
  const pending = pendingPreToolUse.get(msg.requestId);
  if (pending) {
    pendingPreToolUse.delete(msg.requestId);
    pending.resolve({ action: msg.action, input: msg.input, reason: msg.reason, ignoreFilter: msg.ignoreFilter, hookContext: msg.hookContext, postToolHooks: msg.postToolHooks, looksAtResults: msg.looksAtResults, showsIn: msg.showsIn, writesInEditor: msg.writesInEditor });
  } else {
    debugLog(`No pending pre_tool_use for requestId: ${msg.requestId}`);
  }
}

function handleCancelEphemeralQuery(
  msg: Extract<InboundMessage, { type: 'cancel_ephemeral_query' }>,
): void {
  const cancelled = ephemeralQueries.cancel(
    msg.id,
    new EphemeralQueryCancelledError(`Ephemeral query cancelled by host: ${msg.id}`),
  );
  debugLog(`${cancelled ? 'Cancelled' : 'No active'} ephemeral query: ${msg.id}`);
}

async function handleAbort(): Promise<void> {
  stops++;
  // Set before the abort starts, so no event of the aborted run goes out
  let ended!: () => void;
  const ending = new Promise<void>(resolve => { ended = resolve; });
  abortInFlight = ending;
  try {
    await endAbortedRun();
  } finally {
    if (abortInFlight === ending) abortInFlight = null;
    ended();
  }
}

async function endAbortedRun(): Promise<void> {
  compactionEpoch++;

  // What the run waits for from the main process is answered now: the SDK's abort waits until the run ends, and a
  // tool the main process still runs (a browser takeover waits for the person) held it, and the next prompt, until
  // that tool returned (#594). An answer the main process sends later finds nothing pending and is dropped.
  for (const [, pending] of pendingPreToolUse) {
    pending.resolve({ action: 'block', reason: 'Aborted' });
  }
  pendingPreToolUse.clear();
  for (const [, pending] of pendingPostToolUse) pending.resolve(undefined);
  pendingPostToolUse.clear();
  // nobody looks at them any more
  for (const [, pending] of pendingLooks) pending.reject(new Error('The turn was stopped before the answer of this tool was looked at.'));
  pendingLooks.clear();
  // and the tool must not write as well what the editor may be writing now
  for (const [, pending] of pendingEditorWrites) pending.reject(new Error('The turn was stopped while the editor wrote this file.'));
  pendingEditorWrites.clear();
  for (const [, pending] of pendingToolExecutions) pending.resolve({ content: 'Aborted', isError: true });
  pendingToolExecutions.clear();
  chatStepGate.letGo();

  // Clear speculative prefetch cache — in-flight prefetches will resolve but never be consumed
  prefetchCache.clear();

  if (piSession) {
    try {
      await piSession.abort();
    } catch (error) {
      debugLog(`Abort failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

async function handleMiniCompletion(msg: Extract<InboundMessage, { type: 'mini_completion' }>): Promise<void> {
  // Call queryLlm directly (not runMiniCompletion) so auth errors propagate
  // as 'error' messages instead of being swallowed and returned as null.
  // runMiniCompletion is kept for the summarize callback where null is acceptable.
  try {
    const result = await runEphemeralLlmQuery(msg.id, { prompt: msg.prompt });
    send({ type: 'mini_completion_result', id: msg.id, text: result.text || null });
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    debugLog(`[handleMiniCompletion] Error: ${errorMsg}`);
    if (isEphemeralQueryCancellation(error)) {
      // Mini completions are best-effort; preserve their null-on-timeout contract.
      send({ type: 'mini_completion_result', id: msg.id, text: null });
    } else {
      send({ type: 'error', id: msg.id, message: errorMsg, code: 'mini_completion_error' });
    }
  }
}

// INVARIANT: the full LLMQueryRequest shape must pass through this RPC unchanged.
// Adding a field to LLMQueryRequest? Nothing to do here — we pass `msg.request`
// to queryLlm() verbatim. But verify queryLlm() actually honors the new field;
// request-propagation + request-honoring are independent (see #596).
async function handleLlmQuery(msg: Extract<InboundMessage, { type: 'llm_query' }>): Promise<void> {
  try {
    const onTextDelta = msg.stream
      ? (delta: string) => send({ type: 'llm_query_delta', id: msg.id, delta })
      : undefined;
    const result = await runEphemeralLlmQuery(msg.id, msg.request, onTextDelta, msg.deadlineMs);
    send({ type: 'llm_query_result', id: msg.id, result });
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    debugLog(`[handleLlmQuery] Error: ${errorMsg}`);
    // Dual-emit: the generic `error` channel drives main-process OAuth
    // auth-refresh detection (centralized in PiAgent), while the targeted
    // `llm_query_result` rejects only this pending call.
    send({ type: 'error', id: msg.id, message: errorMsg, code: 'llm_query_error' });
    send({ type: 'llm_query_result', id: msg.id, result: null, errorMessage: errorMsg, errorCode: 'llm_query_error' });
  }
}

async function handleEnsureSessionReady(msg: Extract<InboundMessage, { type: 'ensure_session_ready' }>): Promise<void> {
  const session = await ensureSession();
  send({
    type: 'ensure_session_ready_result',
    id: msg.id,
    sessionId: session.sessionId || null,
  });
}

async function handleCompact(msg: Extract<InboundMessage, { type: 'compact' }>): Promise<void> {
  const epoch = compactionEpoch;
  const startedAt = Date.now();
  try {
    const session = await ensureSession();
    // Serialize manual /compact behind an in-flight auto-compaction. Public
    // session.compact() calls agent.abort() and uses its own controller; if
    // it runs while _runAutoCompaction is suspended, agent state churns and
    // the SDK's race surface widens. The wait is capped well under the host's
    // 300 s RPC deadline: a stuck compaction used to eat the whole budget
    // before compact() even started (craft-agents-oss#1060). Proceeding after
    // the cap is deliberate, since compact() begins with abort() and thereby
    // cancels the stale compaction.
    const wait = await waitForCompaction(session, { timeoutMs: MANUAL_COMPACT_WAIT_MS, log: debugLog });
    if (piSession !== session || epoch !== compactionEpoch) throw new Error('Compaction aborted or session replaced');
    debugLog(
      `[compact] Starting manual compaction after ${wait.waitedMs}ms wait` +
        (wait.timedOut ? ' (prior compaction still flagged; compact() aborts it)' : ''),
    );
    // Summarizes all but the latest reply, as Claude Code's /compact does
    const result = await withManualCompactionSettings(session.settingsManager, () => session.compact(msg.customInstructions));
    if (piSession !== session || epoch !== compactionEpoch) throw new Error('Compaction aborted or session replaced');
    debugLog(`[compact] Done in ${Date.now() - startedAt}ms: ${result.tokensBefore} -> ~${result.estimatedTokensAfter} tokens`);
    send({
      type: 'compact_result',
      id: msg.id,
      success: true,
      result: {
        summary: result.summary,
        firstKeptEntryId: result.firstKeptEntryId,
        tokensBefore: result.tokensBefore,
        estimatedTokensAfter: result.estimatedTokensAfter,
        ...readContextUsage(session),
      },
    });
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    debugLog(`[compact] Failed after ${Date.now() - startedAt}ms: ${errorMsg}`);
    send({
      type: 'compact_result',
      id: msg.id,
      success: false,
      errorMessage: errorMsg,
    });
  }
}

async function handleSetAutoCompaction(msg: Extract<InboundMessage, { type: 'set_auto_compaction' }>): Promise<void> {
  try {
    const session = await ensureSession();
    session.setAutoCompactionEnabled(msg.enabled);
    send({
      type: 'set_auto_compaction_result',
      id: msg.id,
      success: true,
      enabled: session.autoCompactionEnabled,
    });
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    debugLog(`[set_auto_compaction] Failed: ${errorMsg}`);
    send({
      type: 'set_auto_compaction_result',
      id: msg.id,
      success: false,
      enabled: msg.enabled,
      errorMessage: errorMsg,
    });
  }
}

async function handleUpdateRuntimeConfig(msg: RuntimeConfigUpdateMessage): Promise<void> {
  try {
    if (!initConfig) {
      throw new Error('Runtime config update received before init');
    }
    if (sessionStarting) await waitForSessionStart();

    initConfig = {
      ...initConfig,
      model: msg.model,
      providerType: msg.providerType ?? initConfig.providerType,
      authType: msg.authType ?? initConfig.authType,
      baseUrl: pinnedProviderEndpoint?.baseUrl ?? msg.baseUrl,
      customEndpoint: msg.customEndpoint,
      customModels: msg.customModels,
    };
    applyProviderEndpointEnv(initConfig);
    if (piModelRegistry) applyProviderBaseUrlOverride(piModelRegistry);
    // The base URL and protocol change in place, so whether the credential may sit in
    // the Pi store can too.
    if (moduleCredentialStore) {
      await syncPiCredentialStore(moduleCredentialStore, initConfig, debugLog);
    }

    if (piModelRegistry && initConfig.baseUrl?.trim() && initConfig.customEndpoint) {
      const modelEntries: CustomEndpointModelEntry[] = (initConfig.customModels?.length
        ? initConfig.customModels
        : [initConfig.model || 'default']
      ).map(normalizeCustomEndpointModelEntry);

      customEndpointModelIds = new Set();
      customModelOverrides.clear();
      assumedOutputLimits.forget();
      registerCustomEndpointModels(piModelRegistry, initConfig.customEndpoint.api, initConfig.baseUrl.trim(), modelEntries);
    }

    if (piSession && piModelRegistry) {
      const customEndpointOnly = hasCustomEndpoint(initConfig);
      let piModel = resolvePiModel(piModelRegistry, msg.model, connectionPiProvider(initConfig), customEndpointOnly);
      if (!piModel && customEndpointOnly) {
        piModel = registerCustomEndpointModel(piModelRegistry, msg.model);
        debugLog(`[runtime_config] Dynamically registered custom endpoint model: ${stripPiPrefix(msg.model)}`);
      }

      if (!piModel) {
        throw new Error(`Could not resolve model after runtime update: ${msg.model}`);
      }

      await piSession.setModel(withProfileModelInfo(piModel));
      setInterceptorApiHints(piModel as { api?: string; provider?: string; baseUrl?: string });
      debugLog(`[runtime_config] Updated runtime config and active model: ${piModel.provider}/${piModel.id}`);
    } else {
      debugLog('[runtime_config] Stored update; no active session/model registry yet');
    }

    send({ type: 'update_runtime_config_result', id: msg.id, success: true, updated: true });
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    debugLog(`[runtime_config] Failed: ${errorMsg}`);
    send({ type: 'update_runtime_config_result', id: msg.id, success: false, updated: false, errorMessage: errorMsg });
  }
}

/**
 * The latest model change. A prompt waits for it, so a model set just before a prompt (the "Auto"
 * model choice sets one before every turn) applies to that prompt: messages are handled
 * concurrently and setting a model awaits an auth check before it takes effect.
 */
let pendingModelChange: Promise<void> = Promise.resolve();

async function handleSetModel(msg: Extract<InboundMessage, { type: 'set_model' }>): Promise<void> {
  debugLog(`[set_model] Received: ${msg.model}`);
  if (sessionStarting) await waitForSessionStart();
  if (!piSession || !piModelRegistry) {
    // No session yet (or it is being recreated): the next one is created with this model.
    if (initConfig) initConfig.model = msg.model;
    debugLog(`[set_model] No active session yet: the next session starts on ${msg.model}`);
    return;
  }
  const customEndpointOnly = hasCustomEndpoint(initConfig);
  let piModel = resolvePiModel(piModelRegistry, msg.model, connectionPiProvider(initConfig), customEndpointOnly);

  // For custom endpoints, dynamically register unknown models so mid-session switching works.
  // Uses registerCustomEndpointModels which accumulates into the existing model set
  // (registerProvider replaces, so we track all IDs and re-register the full set).
  if (!piModel && customEndpointOnly) {
    piModel = registerCustomEndpointModel(piModelRegistry, msg.model);
    debugLog(`[set_model] Dynamically registered custom endpoint model: ${stripPiPrefix(msg.model)}`);
  }

  if (!piModel) {
    debugLog(`[set_model] Could not resolve model: ${msg.model}`);
    setInterceptorApiHints(undefined);
    return;
  }
  try {
    await piSession.setModel(withProfileModelInfo(piModel));
    setInterceptorApiHints(piModel as { api?: string; provider?: string; baseUrl?: string });
    // Keep initConfig.model current so downstream consumers that read it (e.g. the web-search
    // provider's model derivation, #1023) reflect the switch — setModel alone didn't update it.
    if (initConfig) initConfig.model = msg.model;
    debugLog(`[set_model] Model changed to: ${msg.model} (resolved: ${piModel.provider}/${piModel.id})`);
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    debugLog(`[set_model] Failed to set model: ${errorMsg}`);
  }
}

async function handleSetThinkingLevel(msg: Extract<InboundMessage, { type: 'set_thinking_level' }>): Promise<void> {
  debugLog(`[set_thinking_level] Received: ${msg.level}`);
  if (sessionStarting) await waitForSessionStart();

  if (!piSession) {
    debugLog('[set_thinking_level] No active session, ignoring');
    return;
  }

  const piLevel = THINKING_TO_PI[msg.level as keyof typeof THINKING_TO_PI];
  if (!piLevel) {
    debugLog(`[set_thinking_level] No Pi mapping for level: ${msg.level}`);
    return;
  }

  try {
    piSession.setThinkingLevel(piLevel);
    debugLog(`[set_thinking_level] Thinking level changed to: ${msg.level} (mapped: ${piLevel})`);
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    debugLog(`[set_thinking_level] Failed to set thinking level: ${errorMsg}`);
  }
}

function handleShutdown(): void {
  debugLog('Shutdown requested');

  // Abort utility sessions independently from the main chat session.
  ephemeralQueries.cancelAll(new EphemeralQueryCancelledError('Pi server shutting down'));

  // Unsubscribe events
  if (unsubscribeEvents) {
    unsubscribeEvents();
    unsubscribeEvents = null;
  }

  // Dispose session
  if (piSession) {
    piSession.dispose();
    piSession = null;
  }

  void sessionSandbox?.dispose();
  sessionSandbox = null;

  // Reject pending promises
  for (const [, pending] of pendingPreToolUse) {
    pending.resolve({ action: 'block', reason: 'Server shutting down' });
  }
  pendingPreToolUse.clear();
  for (const [, pending] of pendingPostToolUse) pending.resolve(undefined);
  pendingPostToolUse.clear();
  // nobody looks at them any more
  for (const [, pending] of pendingLooks) pending.reject(new Error('The turn was stopped before the answer of this tool was looked at.'));
  pendingLooks.clear();
  // and the tool must not write as well what the editor may be writing now
  for (const [, pending] of pendingEditorWrites) pending.reject(new Error('The turn was stopped while the editor wrote this file.'));
  pendingEditorWrites.clear();

  for (const [, pending] of pendingToolExecutions) {
    pending.resolve({ content: 'Server shutting down', isError: true });
  }
  pendingToolExecutions.clear();

  process.exit(0);
}

// ============================================================
// Main JSONL Reader Loop
// ============================================================

async function processMessage(msg: InboundMessage): Promise<void> {
  switch (msg.type) {
    case 'init':
      await handleInit(msg);
      break;

    case 'prompt':
      await handlePrompt(msg);
      break;

    case 'register_tools':
      handleRegisterTools(msg);
      break;

    case 'tool_execute_response':
      handleToolExecuteResponse(msg);
      break;

    case 'pre_tool_use_response':
      handlePreToolUseResponse(msg);
      break;

    case 'post_tool_use_response':
      handlePostToolUseResponse(msg);
      break;

    case 'look_at_result_response':
      handleLookAtResultResponse(msg);
      break;

    case 'write_in_editor_response':
      pendingEditorWrites.get(msg.requestId)?.resolve(msg.isWritten);
      pendingEditorWrites.delete(msg.requestId);
      break;

    case 'large_result_gate_response':
      largeResultGate.handleResponse(msg.requestId, msg.excerpt);
      break;

    case 'after_summary_response':
      afterSummary.handleResponse(msg.requestId, msg.text);
      break;

    case 'abort':
      await handleAbort();
      break;

    case 'mini_completion':
      await handleMiniCompletion(msg);
      break;

    case 'llm_query':
      await handleLlmQuery(msg);
      break;

    case 'cancel_ephemeral_query':
      handleCancelEphemeralQuery(msg);
      break;

    case 'ensure_session_ready':
      await handleEnsureSessionReady(msg);
      break;

    case 'set_model': {
      const change = pendingModelChange.then(() => handleSetModel(msg));
      pendingModelChange = change.catch(() => undefined);
      await change;
      break;
    }

    case 'set_thinking_level':
      await handleSetThinkingLevel(msg);
      break;

    case 'set_additional_directories':
      if (initConfig) initConfig.additionalDirectories = Array.isArray(msg.dirs) ? msg.dirs.filter(d => typeof d === 'string') : [];
      break;

    case 'set_rules':
      setChatRules(msg.rules);
      break;

    case 'compact':
      await handleCompact(msg);
      break;

    case 'set_auto_compaction':
      await handleSetAutoCompaction(msg);
      break;

    case 'update_runtime_config':
      await handleUpdateRuntimeConfig(msg);
      break;

    case 'steer': {
      // Chained, so a later drop_steers sees this steer in the queue (messages are handled
      // concurrently, and the SDK's steer() queues after an await). The session is read when its
      // turn comes, so a session disposed meanwhile (new tools) is never steered.
      const steered = steerChain.then(async () => {
        const session = piSession;
        if (session) {
          debugLog(`Steering with: "${msg.message.slice(0, 100)}"`);
          await session.steer(msg.message);
        } else {
          // Still starting, or being made again: the next prompt's session reads it
          debugLog('Steer kept until the session is ready');
          waitingSteers.add(msg.message);
        }
      });
      steerChain = steered.catch(() => undefined);
      await steered;
      break;
    }

    case 'drop_steers': {
      const dropping = steerChain.then(async () => {
        if (!Array.isArray(msg.texts) || msg.texts.length === 0) return;
        const texts = waitingSteers.drop(msg.texts.filter((text): text is string => typeof text === 'string'));
        if (!piSession || texts.length === 0) return;
        const removed = await dropSteers(piSession, texts);
        debugLog(`Dropped ${removed} steered message(s) the host took back`);
      });
      steerChain = dropping.catch(() => undefined);
      await dropping;
      break;
    }

    case 'token_update':
      if (moduleCredentialStore) {
        const piAuth = toPiAuth(msg.piAuth);
        if (initConfig) {
          initConfig.piAuth = piAuth;
        }
        // Same rules as at runtime creation: only the connection's provider authenticates,
        // and a custom endpoint's key stays out of the store.
        await syncPiCredentialStore(moduleCredentialStore, initConfig, debugLog);
        debugLog(`Updated ${piAuth.credential.type} credential for provider: ${piAuth.provider}`);
      } else {
        debugLog('token_update received but no credential store initialized');
      }
      break;

    case 'shutdown':
      handleShutdown();
      break;

    default:
      debugLog(`Unknown message type: ${(msg as any).type}`);
  }
}

function main(): void {
  debugLog('Pi agent server starting');

  const onLine = (line: string) => {
    if (!line.trim()) return;
    try {
      const msg = JSON.parse(line) as InboundMessage;
      processMessage(msg).catch((error) => {
        const errorMsg = error instanceof Error ? error.message : String(error);
        debugLog(`Error processing message: ${errorMsg}`);
        send({ type: 'error', message: errorMsg });
      });
    } catch (parseError) {
      debugLog(`Failed to parse JSONL: ${parseError}`);
    }
  };

  readLines(process.stdin, onLine, () => {
    debugLog('stdin closed, shutting down');
    handleShutdown();
  });

  // The app ends this process with a `shutdown` message and SIGTERM right after it. Without a handler the signal came
  // first, and the sandbox's folder in /tmp stayed: in a cloud workspace that is memory, which nothing gave back.
  process.on('SIGTERM', handleShutdown);

  // Handle unexpected errors — process state is unreliable after these,
  // so we attempt to report and then exit immediately.
  // send() is wrapped in try/catch because stdout itself may be broken
  // (e.g. EFAULT from a closed pipe), and we must not let the error
  // report trigger another uncaughtException (which would loop).
  process.on('uncaughtException', (error) => {
    debugLog(`Uncaught exception: ${error.message}`);
    try {
      send({ type: 'error', message: `Uncaught exception: ${error.message}`, code: 'uncaught' });
    } catch {
      // stdout may be broken — swallow to avoid re-triggering
    }
    process.exit(1);
  });

  process.on('unhandledRejection', (reason) => {
    const msg = reason instanceof Error ? reason.message : String(reason);
    debugLog(`Unhandled rejection: ${msg}`);
    try {
      send({ type: 'error', message: `Unhandled rejection: ${msg}`, code: 'unhandled_rejection' });
    } catch {
      // stdout may be broken — swallow to avoid re-triggering
    }
    process.exit(1);
  });
}

main();
