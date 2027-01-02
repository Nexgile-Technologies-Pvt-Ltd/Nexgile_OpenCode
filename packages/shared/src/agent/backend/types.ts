/**
 * Backend Abstraction Types
 *
 * Defines the core interface that all AI backends (Claude, OpenAI, etc.) must implement.
 * The CraftAgent facade delegates to these backends, enabling provider switching while
 * maintaining a consistent API surface.
 *
 * Key design decisions:
 * - Provider-agnostic events: All backends emit the same AgentEvent types
 * - Capabilities-driven UI: Model/thinking selectors read from capabilities()
 * - Callback pattern: Facade sets callbacks after creating backend
 * - AsyncGenerator for streaming: Consistent with existing CraftAgent API
 */

import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { AgentEvent } from '@nexgile/core/types';
import type { FileAttachment } from '../../utils/files.ts';
import type { ThinkingLevel } from '../thinking-levels.ts';
import type { AgentProfile } from '@nexgile/session-tools-core';
import type { PermissionMode } from '../mode-manager.ts';
import type { LoadedSource } from '../../sources/types.ts';
import type { AuthRequest } from '../session-scoped-tools.ts';
import type { McpClientPool } from '../../mcp/mcp-pool.ts';
import type { Workspace } from '../../config/storage.ts';
import type { SessionConfig as Session } from '../../sessions/storage.ts';
import type { SourceManager } from '../core/source-manager.ts';
import type { GuardedModeCheck } from '../core/guarded-mode.ts';
import type { SubagentModelPicker } from '../core/subagent-model.ts';
import type { SessionGoalHandler } from '../goal-check.ts';
import type { LLMQueryOptions, LLMQueryRequest, LLMQueryResult } from '../llm-tool.ts';

// Import AbortReason and RecoveryMessage from core module (single source of truth)
import { AbortReason, type RecoveryMessage } from '../core/index.ts';
export { AbortReason, type RecoveryMessage };

import type { ModelProvider } from '../../config/models.ts';

// Import LLM connection types for auth
import type { CustomEndpointConfig, CustomEndpointModel, LlmAuthType, LlmProviderType } from '../../config/llm-connections.ts';
export type { LlmAuthType, LlmProviderType } from '../../config/llm-connections.ts';

export interface BackendRuntimeUpdate {
  model: string;
  providerType?: LlmProviderType;
  authType?: LlmAuthType;
  runtime?: {
    baseUrl?: string;
    piAuthProvider?: string;
    customEndpoint?: CustomEndpointConfig;
    customModels?: CustomEndpointModel[];
    [key: string]: unknown;
  };
}
import type { AutomationSystem } from '../../automations/index.ts';
import type { HookEventName } from '../../hooks/events.ts';
import type { CommandShellPlan } from '../../slash-commands/commands.ts';
import type { HookEmitInput } from '../../hooks/session.ts';
import type { HookEventOutcomeWithExtras } from '../../hooks/engine.ts';

/**
 * Provider identifier for AI backends.
 * @deprecated Use ModelProvider from config/models.ts instead
 */
export type AgentProvider = ModelProvider;


// ============================================================
// Callback Types
// ============================================================

/**
 * Permission prompt types for different tool categories.
 */
export type PermissionRequestType = 'bash' | 'file_write' | 'mcp_mutation' | 'api_mutation' | 'admin_approval' | 'supervised_review' | 'skill_commands';

/**
 * Permission request callback signature.
 * Called when a tool requires user permission before execution.
 */
export type PermissionCallback = (request: {
  requestId: string;
  toolName: string;
  command?: string;
  description: string;
  /** What a connector's or an API's tool is called with (`permissionArguments`). */
  arguments?: import('@nexgile/core/types').PermissionArgument[];
  /** A file edit: what it would change (`fileChangePreview`) */
  change?: import('@nexgile/core/types').PermissionFileChange;
  type?: PermissionRequestType;
  appName?: string;
  reason?: string;
  impact?: string;
  requiresSystemPrompt?: boolean;
  rememberForMinutes?: number;
  commandHash?: string;
  approvalTtlSeconds?: number;
  /** `false` when "Always Allow" would remember nothing (e.g. Guarded-mode prompts). */
  canRemember?: boolean;
  /** Always-ask class (issue #12): permanent deletion or a protected path; asks in every mode. */
  alwaysAsk?: 'deletion' | 'protected_path' | 'own_rights' | 'rules';
  /** The rule an "Always Deny" answer saves (issue #13). */
  denyRule?: import('../mode-types.ts').PermissionRule;
  /** "Yes, and don't ask again for: …": the rule it saves (Claude Code's permission prompt). */
  allowRule?: import('../mode-types.ts').PermissionRule;
  /** "Yes, allow all edits during this session": switches the chat to Edit automatically. */
  offerAcceptEdits?: boolean;
  /** "Yes, and switch to auto mode". */
  offerAutoMode?: boolean;
  /** Auto mode left this call with the person (a paused auto mode resumes when it is approved). */
  autoModeRisk?: 'irreversible' | 'outside_workspace' | 'external' | 'unchecked';
  /** Supervised-mode review (#35): the run's Write/Edit tool call ids, the review's scope. */
  reviewToolCallIds?: string[];
  /** Supervised-mode review (#35): files with changes waiting for review. */
  reviewFiles?: string[];
  /** A folder's skill or command asks to run these `!` commands (SKL-07). */
  skillCommands?: string[];
  skillCommandsOf?: 'skill' | 'command';
  skillName?: string;
}) => void;

/**
 * Plan submission callback signature.
 * Called when agent submits a plan for user review.
 */
export type PlanCallback = (planPath: string) => void;

/**
 * Auth request callback signature.
 * Called when a source requires authentication.
 */
export type AuthCallback = (request: AuthRequest) => void;

/**
 * Source change callback signature.
 * Called when a source is activated, deactivated, or modified.
 */
export type SourceChangeCallback = (slug: string, source: LoadedSource | null) => void;

/**
 * Source activation request callback.
 * Returns true if source was successfully activated.
 */
export type SourceActivationCallback = (sourceSlug: string) => Promise<boolean>;

// ============================================================
// Lifecycle Types
// ============================================================

/**
 * Result of backend post-initialization (auth injection, config setup).
 * Returned by postInit() so the session layer can surface warnings.
 */
export interface PostInitResult {
  /** Whether auth credentials were successfully injected */
  authInjected: boolean;
  /** Optional warning message to surface in UI */
  authWarning?: string;
  /** Severity level for the warning */
  authWarningLevel?: 'error' | 'warning' | 'info';
}

/**
 * Host runtime context passed from the application shell (Electron/CLI/etc.).
 * This is intentionally provider-agnostic metadata; backend drivers resolve
 * provider-specific paths from this context internally.
 */
export interface BackendHostRuntimeContext {
  /** App root path (packaged app path or repository root in development) */
  appRootPath: string;
  /** Optional resources path (needed for packaged Windows runtime resolution) */
  resourcesPath?: string;
  /** Whether the host app is running as a packaged build */
  isPackaged: boolean;
  /** Optional runtime override for Node/Bun executable */
  nodeRuntimePath?: string;
  /** Optional interceptor bundle override (CJS bundle loaded via --require) */
  interceptorBundlePath?: string;
}

/**
 * Provider-agnostic backend configuration used by the session layer.
 * Provider-specific runtime details are resolved by backend drivers internally.
 */
export interface CoreBackendConfig {
  /** Workspace configuration */
  workspace: Workspace;

  /** Session configuration (for resume) */
  session?: Session;

  /** Initial model ID */
  model?: string;

  /** Mini/utility model for summarization/title generation/mini-completions */
  miniModel?: string;

  /** Initial thinking level */
  thinkingLevel?: ThinkingLevel;

  /** Headless mode flag (disables interactive tools) */
  isHeadless?: boolean;

  /** Skip agent-level config file watching (server already owns a workspace-level watcher) */
  skipConfigWatcher?: boolean;

  /**
   * Project tools (PRJ-08): false for a skill switched off for the session's project.
   * Such a skill is not resolved from `[skill:slug]` mentions and its Skill tool call is refused.
   */
  isSkillAllowed?: (slug: string) => boolean;

  /**
   * Why a skill is not available to the session, when that is not the project's choice: a skill
   * limited to other modes (SKL-09). Its Skill tool call is refused with this reason.
   */
  skillRefusal?: (slug: string) => string | undefined;

  /** Debug mode configuration */
  debugMode?: {
    enabled: boolean;
    logFilePath?: string;
  };

  /** System prompt preset ('default' | 'mini' | custom string) */
  systemPromptPreset?: 'default' | 'mini' | string;

  /**
   * Agent profile: `coding` = coding mode (lean system prompt, coding per-message context, coding
   * session-tool set). Undefined/`default` keeps the full Craft Agent prompt and tools unchanged.
   */
  agentProfile?: AgentProfile;

  /**
   * The session's agent (agents/builtin.ts): `spec` appends the Spec agent's section to the
   * system prompt. Undefined/`default` adds nothing. Any id that is not
   * reserved names a custom agent (E9-7: `~/.nexgile-opencode/agents`, `.nexgile/agents`, plugins).
   */
  agentId?: string;

  /**
   * The session's mode (MSH-01, modes/builtin.ts): its role section in the system prompt and
   * the tools it is offered. Undefined = Code. Legacy slugs (`ask`) are read as their new name.
   */
  modeSlug?: string;

  /**
   * The `## Artifacts` prompt section's policy and place (ART-14): asked once, when the system
   * prompt is first built, and pinned for the session. Undefined: the app's policy, as a chat.
   */
  artifactsPrompt?: () => import('../../prompts/artifacts-section.ts').ArtifactsPromptContext;

  /** Workspace-level automation system for user-defined automations (automations.json) */
  automationSystem?: AutomationSystem;

  /**
   * Per-session environment variable overrides for the SDK subprocess.
   * Spread after process.env in backend-specific option builders.
   */
  envOverrides?: Record<string, string>;

  /**
   * Claude only: the credentials and endpoint of an agent that never runs postInit (the Settings
   * connection test). Its CLI starts with them and without any Claude auth variable from
   * process.env (`buildClaudeSubprocessEnv`); postInit replaces them with what it resolves, plus
   * the connection's mini model, and never writes them to process.env.
   */
  connectionEnv?: Record<string, string>;

  /**
   * Centralized MCP client pool for source tool execution.
   * Owns all MCP source connections in the main process.
   */
  mcpPool?: McpClientPool;

  /**
   * URL of the McpPoolServer HTTP endpoint for this session.
   * External SDK subprocesses connect here to access pool-managed MCP tools.
   */
  poolServerUrl?: string;

  /** Callback when SDK session ID is captured/updated */
  onSdkSessionIdUpdate?: (sdkSessionId: string) => void;

  /** Callback when SDK session ID is cleared (e.g., after failed resume) */
  onSdkSessionIdCleared?: () => void;

  /**
   * Called when the agent decides the persisted branch-fork metadata
   * (branchFromSdkSessionId / branchFromSdkCwd / branchFromSdkTurnId) is
   * unrecoverable on this machine — typically because the parent's sdk cwd
   * doesn't exist locally (cross-machine session import) or the SDK fork
   * spawn failed before establishing a child session.
   *
   * Implementations MUST clear all four fields (including sdkSessionId)
   * atomically and persist. `onSdkSessionIdCleared` is insufficient because
   * it only clears sdkSessionId — branch fields would reload from disk
   * on next launch and re-trigger the failure.
   */
  onBranchForkInvalidated?: () => void;

  /** What was said in the chat before the message that is being sent, for a chat whose engine lost its record (`recoveryContextOf`) */
  getRecoveryMessages?: () => RecoveryMessage[];

  /** Whether the chat shows a guess at the person's next message. Left out: it does. A thread does not, and its engine is not to ask the model for one. */
  showsPromptSuggestions?: () => boolean;

  /**
   * Get ALL parent messages for branch fork fallback (not limited to 6).
   * Called when SDK-level branch fork fails and we need to summarize
   * the parent conversation for context injection via mini completion.
   * Returns empty array for non-branched sessions.
   */
  getBranchFallbackMessages?: () => RecoveryMessage[];

  /**
   * Callback to get branch seed messages (up to branch cutoff) for first turn in seeded branch mode.
   * When provided and non-empty, BaseAgent injects a hidden context block before the first user turn.
   */
  getBranchSeedMessages?: () => RecoveryMessage[];

  /** Callback invoked after branch seed context has been injected. */
  markBranchSeedApplied?: () => void;

  /** One-shot hidden summary to inject on the first turn of a transferred session. */
  getTransferredSessionSummary?: () => string | null;

  /** Callback invoked after transferred session summary has been injected. */
  markTransferredSessionSummaryApplied?: () => void;

  /** The time zone by whose clock whoever the turn works for lives, when that is known and may be another one than this computer's (RUN-08). */
  getClockZone?: () => string | undefined;

  /** CLI-5: what the agent of a chat that came from another computer has to know, once (`<chat_moved>`). */
  getMoveNote?: () => string | null;

  /**
   * What the host told the agent in this chat and does not say with each message (its task in a project, whose secrets
   * the commands have, where the message came from), as it stands now. A summary may have dropped it.
   */
  getStandingContext?: (maxChars: number) => string | null | Promise<string | null>;

  /** Callback invoked after the note was put in front of a message. */
  markMoveNoteTold?: () => void;

  /**
   * Optional callback to resize an oversized image for API compatibility.
   * Called from PreToolUse when Read targets an image exceeding the base64 size limit.
   * Returns path to the resized temp file, or null if resize not possible.
   * Provided by the host app (Electron uses nativeImage, server could use sharp, etc.).
   */
  onImageResize?: (filePath: string, maxSizeBytes: number) => Promise<string | null>;

  /** Settings → AI → Extended Context (1M): the pickers offer a model's 1M context entry (`<model>[1m]`, COW-04), and only that entry runs with 1M. Default: true. */
  enable1MContext?: boolean;

  /** Auto-compact window in tokens (config.json `autoCompactWindow`), honored by Claude and Pi. Unset: each SDK's default (near the model's full window). */
  autoCompactWindow?: number;

  /**
   * Pre-computed source configurations for initial setup.
   * Passed at construction so backends can set up sources in postInit().
   */
  initialSources?: {
    enabledSources: LoadedSource[];
    mcpServers: Record<string, SdkMcpServerConfig>;
    apiServers: Record<string, unknown>;
    enabledSlugs: string[];
  };
}

// ============================================================
// Backend Interface
// ============================================================

/**
 * Options for the chat method.
 */
export interface ChatOptions {
  /** Retry flag (internal use for session recovery) */
  isRetry?: boolean;
  /** Override thinking level for this message only */
  thinkingOverride?: ThinkingLevel;
  /**
   * Context about the session, on the turns the host picks (a task session's spec: once, and
   * again after it changes). The model sees it before the message; like `turnContext` it is not
   * part of the stored message or of the resend after a source activation.
   */
  sessionContext?: string;
  /**
   * Transient host guidance for this turn only (an interruption notice, a
   * decision-model suggestion). The model sees it after the message; it is not
   * part of the stored message or of the resend after a source activation.
   */
  turnContext?: string;
  /**
   * Called once, when the message has passed every hook that may refuse it (hooks.json TaskStart,
   * UserPromptSubmit and UserPromptExpansion, and the Prompt Submit agent-event hooks), just before
   * it goes on to the model. Not called when one refuses it. The host waits for it before anything
   * else sends the person's words to a model (the agent's emoji reaction, #561): a prompt a hook
   * refused reaches no model.
   */
  onPromptAccepted?: () => void;
  /**
   * Called when the agent's own program has the message in its conversation, where it stays after a stop, and again for each message
   * that was sent into the turn. A backend that cannot say it does not call it: the first thing that the model writes shows it too.
   */
  onPromptHeard?: () => void;
  /** The turn shows the one that the program began by itself. The message is sent only where there is none. */
  goesOnWithOwnTurn?: boolean;
}

/**
 * SDK-compatible MCP server configuration.
 * Supports HTTP/SSE (remote) and stdio (local subprocess) transports.
 */
export type SdkMcpServerConfig =
  | {
      type: 'http' | 'sse';
      url: string;
      headers?: Record<string, string>;
      /** Environment variable name containing bearer token (Codex-specific) */
      bearerTokenEnvVar?: string;
      /** How its requests are sent, where the app does not call the server itself (CTL-7). */
      fetch?: typeof fetch;
      /** What a connection with `fetch` belongs to: with another key it is made anew. */
      key?: string;
      /** Asked before each call of a tool. A sentence for the agent refuses it. */
      mayCall?: (tool: Tool) => string | null;
    }
  | {
      type: 'stdio';
      command: string;
      args?: string[];
      /** Environment variables to set (literal values) */
      env?: Record<string, string>;
      /** Environment variable names to forward from parent process (Codex-specific) */
      envVars?: string[];
      /** Working directory for the server process (Codex-specific) */
      cwd?: string;
    };

/**
 * Core backend interface - all AI providers must implement this.
 *
 * The interface is designed to:
 * 1. Abstract provider differences (Claude SDK vs OpenAI Responses API)
 * 2. Enable the facade pattern in CraftAgent
 * 3. Support streaming via AsyncGenerator
 * 4. Allow capability-based UI adaptation
 */
/** Identity is optional for callers using the legacy text-only redirect path. */
export interface RedirectMetadata {
  messageId?: string;
  /** Who sent it when not the person (coordinator, GitHub, the app): words the model's note */
  sender?: NonNullable<import('@nexgile/core/types').Message['sender']>;
  /** What the model is told beside the words (DOR-1: they came from outside the app) */
  note?: string;
}

export interface PendingSteer extends RedirectMetadata {
  message: string;
}

export interface AgentBackend {
  // ============================================================
  // Chat & Lifecycle
  // ============================================================

  /**
   * Send a message and stream back events.
   * This is the core agentic loop - handles tool execution, permission checks, etc.
   *
   * @param message - User message text
   * @param attachments - Optional file attachments
   * @param options - Optional chat configuration
   * @yields AgentEvent stream
   */
  chat(
    message: string,
    attachments?: FileAttachment[],
    options?: ChatOptions
  ): AsyncGenerator<AgentEvent>;

  /**
   * Abort current query (user stop or internal abort).
   *
   * @param reason - Optional reason for abort (for logging/debugging)
   */
  abort(reason?: string): Promise<void>;

  /**
   * Force abort with specific reason.
   * Used for true hard-stop semantics (user stop, redirect fallback, teardown).
   *
   * @param reason - AbortReason enum value
   */
  forceAbort(reason: AbortReason): void;

  /**
   * Stop the running turn but keep the session's background work (background agents, Workflows,
   * shells) alive, like Esc in Claude Code. Returns false when the backend can't (no live
   * keep-alive turn); the caller then hard-stops with forceAbort.
   */
  stopTurn?(): boolean;

  /**
   * WS2: register a sink for background task events that arrive BETWEEN turns
   * (when no chat() generator is being consumed) under keep-alive mode. Backends
   * without a persistent cross-turn query may leave this unimplemented.
   */
  setBackgroundEventSink?(sink: ((event: AgentEvent) => void) | null): void;

  /** Told between two turns when the backend's program began one by itself, such as when a background command ended. */
  setOwnTurnSink?(sink: (() => void) | null): void;
  /** Whether there is such a turn that no chat shows yet. */
  hasOwnTurn?(): boolean;

  /**
   * Stop one background task (shell, agent or workflow) by its task id. Resolves false when there is
   * no live query to ask, so the task cannot still be running. Backends without background tasks
   * leave it unimplemented.
   */
  stopBackgroundTask?(taskId: string): Promise<boolean>;

  /**
   * A command file's message with its `!` commands run and their output in place (SKL-07); with
   * running commands off, the commands as written.
   */
  expandCommandShell?(plan: CommandShellPlan, signal?: AbortSignal): Promise<string>;

  /**
   * Interrupt the current turn because control is being handed to the UI.
   *
   * Used for pause points like plan submission and auth requests, where the
   * session should stop cleanly without necessarily using the backend's
   * hardest abort primitive.
   *
   * @param reason - AbortReason enum value for the handoff boundary
   */
  interruptForHandoff(reason: AbortReason): void;

  /**
   * Redirect the agent mid-stream with a new user message.
   * Called when the user sends a message while the agent is still processing.
   *
   * Each backend decides its own strategy:
   * - Backends with native steering (e.g., Pi) inject the message into the
   *   current stream and return true — events continue through the existing
   *   generator, no abort needed.
   * - Backends without steering call forceAbort(Redirect) internally and
   *   return false — the session layer queues the message for re-send.
   *
   * @param message - The new user message
   * @returns true if steered (events flow through existing stream),
   *          false if aborted (session layer must queue + re-send)
   */
  redirect(message: string, metadata?: RedirectMetadata): boolean;

  /**
   * Whether a manual context compaction owns the current turn.
   *
   * While true there is no agent loop consuming steers, so a mid-stream text
   * message must be queued for replay after `complete` instead of handed to
   * redirect() (OSS #1058). Optional: backends without the concept report false.
   */
  isCompactionInFlight?(): boolean;

  /**
   * Whether redirect() would deliver into a live turn right now, without its
   * abort fallback. Optional: backends without it are treated as "no".
   */
  canSteerNow?(): boolean;

  /** Transfer undelivered text steers to the host before handoff/teardown. */
  takePendingSteers?(): PendingSteer[];

  /**
   * Run a simple text completion using the backend's auth infrastructure.
   * Used for connection testing, title generation, and summarization.
   */
  runMiniCompletion(prompt: string): Promise<string | null>;

  /**
   * One tool-less model call with a system prompt and an optional model (call_llm, `/btw`,
   * `/goal` and `/batch` planning). Honors `request.model` and `request.systemPrompt`.
   */
  queryLlm(request: LLMQueryRequest, options?: LLMQueryOptions): Promise<LLMQueryResult>;

  /**
   * Run the chat's hooks.json SessionEnd hooks now, within `budgetMs` in all (MSH-12), and
   * resolve when they are done. Used when the app quits with the chat open (`app_quit`); a
   * later `destroy()` then runs none again.
   */
  endSessionHooks?(reason: 'other' | 'app_quit', budgetMs: number): Promise<void>;

  /**
   * Clean up resources (MCP connections, watchers, etc.)
   */
  destroy(): void;

  /**
   * Alias for destroy() for consistency.
   */
  dispose(): void;

  /**
   * Post-construction initialization.
   * Handles auth injection, initial config generation, etc.
   * Called after construction and callback wiring, before first chat().
   */
  postInit(): Promise<PostInitResult>;

  /**
   * Ensure branch sessions are backend-ready before first user message.
   * Called at branch creation time to avoid creating "fake branches" that have
   * copied transcript history but no actual backend branch context.
   *
   * Default behavior can be a no-op for providers that don't need preflight.
   */
  ensureBranchReady(): Promise<void>;

  /** Starts the agent's own program before its first message. A backend that starts it with each message has nothing to do ahead. */
  startAhead?(): Promise<void>;

  /**
   * Check if currently processing a query.
   */
  isProcessing(): boolean;

  // ============================================================
  // Model & Thinking Configuration
  // ============================================================

  /** Get current model ID */
  getModel(): string;

  /** Set model (should validate against capabilities) */
  setModel(model: string): void;

  /**
   * Update runtime-affecting provider config without recreating the backend.
   * Backends return false when the update cannot be applied in-place and the
   * session manager should fall back to an idle restart.
   */
  updateRuntimeConfig?(update: BackendRuntimeUpdate): Promise<boolean>;

  /**
   * Dispose resources before an idle backend restart. Backends with subprocesses
   * can wait for child process exit here to avoid transient process leaks.
   */
  disposeForRestart?(): Promise<void>;

  /**
   * Whether the backend has a process of its own that nothing uses now. `isProcessing()` does not say it: a
   * Claude chat's program stays open for the next turn and counts as processing all along.
   */
  hasIdleProcess?(): boolean;

  /**
   * Ends the process that `hasIdleProcess` speaks of. The agent stays as it is, with what the person allowed for its chat:
   * the next message starts a process again, which goes on with the conversation.
   */
  endIdleProcess?(): Promise<void>;

  /** Get current thinking level */
  getThinkingLevel(): ThinkingLevel;

  /** Set thinking level */
  setThinkingLevel(level: ThinkingLevel): void;

  /** Get the agent profile (`default` or `coding`) */
  getAgentProfile(): AgentProfile;

  /**
   * Set the agent profile. Read when the next query/subprocess is built, so it only takes effect
   * before the conversation starts (SessionManager enforces that).
   */
  setAgentProfile(profile: AgentProfile): void;

  /** Get the session's agent id (undefined = the default agent) */
  getAgentId(): string | undefined;

  /**
   * Set the session's agent. Read when the next system prompt is built; once the conversation
   * started the prompt is pinned, so SessionManager also sends a one-time switch notice.
   */
  setAgentId(agentId: string | undefined): void;

  /** Get the session's mode slug (MSH-01; 'code' unless set) */
  getModeSlug(): string;

  /**
   * Set the session's mode. Tool calls are checked against it at once; the tools offered and the
   * role prompt follow from the next request (SessionManager sends a one-time switch notice once
   * the conversation started, as for agents).
   */
  setModeSlug(modeSlug: string | undefined): void;

  // ============================================================
  // Permission Mode
  // ============================================================

  /** Get current permission mode */
  getPermissionMode(): PermissionMode;

  /** Set permission mode */
  setPermissionMode(mode: PermissionMode): void;

  /** Supervised mode (#35): pause after each step that edits files until the user reviews. */
  setSupervised(enabled: boolean): void;

  /** `/goal` (MSH-09): the session's goal, checked by a separate model at each completion. */
  setGoalHandler(handler: SessionGoalHandler | null): void;

  /** Cycle to next permission mode */
  cyclePermissionMode(): PermissionMode;

  // ============================================================
  // State
  // ============================================================

  /** Get SDK session ID (for resume, null if no session) */
  getSessionId(): string | null;

  /** Whether this backend supports session branching */
  readonly supportsBranching: boolean;

  // ============================================================
  // Source Management
  // ============================================================

  /**
   * Set the MCP server configurations for sources.
   * Called by facade when sources are activated/deactivated.
   *
   * @param mcpServers Pre-built MCP server configs with auth headers
   * @param apiServers In-process MCP servers for REST APIs
   * @param intendedSlugs Source slugs that should be considered active
   */
  setSourceServers(
    mcpServers: Record<string, SdkMcpServerConfig>,
    apiServers: Record<string, unknown>,
    intendedSlugs?: string[]
  ): void | Promise<void>;

  /**
   * Get currently active source slugs.
   */
  getActiveSourceSlugs(): string[];

  /**
   * Get the raw user message for the current turn (cleared between turns).
   * Used by SessionManager.activateSourceInSessionFn to capture the message
   * that should be re-sent after a source_test-triggered auto-restart.
   */
  getCurrentTurnUserMessage(): string | null;

  /**
   * Schedule a source-activation auto-restart. Consumed by the backend's
   * event loop after the next tool_result, which yields `source_activated`
   * and `forceAbort`s the turn. SessionManager's `source_activated` handler
   * then schedules the server-side resend with a "[{slug} activated]" suffix
   * (craft-agents-oss#804). Set by SessionManager after a successful mid-turn
   * activation (source_test auto-enable).
   */
  setPendingSourceActivationRestart(pending: { sourceSlug: string; userMessage: string }): void;

  /**
   * Get all sources (for context injection).
   */
  getAllSources(): LoadedSource[];

  /**
   * Set all sources (for context injection).
   */
  setAllSources(sources: LoadedSource[]): void;

  /**
   * Mark a source as unseen (will show introduction text again).
   */
  markSourceUnseen(sourceSlug: string): void;

  /**
   * Get a bound summarize callback for passing to API tool builders.
   */
  getSummarizeCallback(): (prompt: string) => Promise<string | null>;

  // ============================================================
  // Session & Workspace State
  // ============================================================

  /** Update the working directory */
  updateWorkingDirectory(path: string): void;

  /** Multi-root (E2-10): the session's extra folders besides its working directory */
  updateAdditionalDirectories(dirs: string[]): void;

  /** The sets of rules that hold for the session say something else now (CTL-6). */
  rulesChanged?(): void;

  /** Update the SDK cwd (transcript storage location) */
  updateSdkCwd(path: string): void;

  /** Set workspace configuration */
  setWorkspace(workspace: Workspace): void;

  /** Set session ID */
  setSessionId(sessionId: string | null): void;

  /** Get SourceManager for advanced queries */
  getSourceManager(): SourceManager;

  /** Generate a session title from user message */
  generateTitle(message: string, options?: { language?: string }): Promise<string | null>;

  /** Regenerate a session title from recent conversation */
  regenerateTitle(recentUserMessages: string[], lastAssistantResponse: string, options?: { language?: string }): Promise<string | null>;

  /**
   * Guess the person's next message after a reply, with the utility model (Settings → Input →
   * Suggest next message). Null when there is no clear guess or the call fails.
   */
  suggestNextPrompt?(recentUserMessages: string[], lastAssistantResponse: string): Promise<string | null>;

  /**
   * True when the backend's own engine reports next-message guesses as `prompt_suggestion`
   * events (Claude), so the host does not ask the utility model as well.
   */
  readonly reportsPromptSuggestions?: boolean;

  // ============================================================
  // Permission Resolution
  // ============================================================

  /**
   * Respond to a pending permission request.
   *
   * @param requestId - Permission request ID
   * @param allowed - Whether permission was granted
   * @param alwaysAllow - Whether to remember this permission for session
   * @returns The other waiting requests an "Always Allow" also approved (their cards can close)
   */
  respondToPermission(requestId: string, allowed: boolean, alwaysAllow?: boolean): string[] | void;

  /**
   * Forget what "Always Allow" answers stored in this chat, so it asks again. Rules saved in a
   * permissions.json stay as they are.
   */
  forgetAllowedCalls(): void;

  // ============================================================
  // Callbacks (set by facade after construction)
  // ============================================================

  /** Called when a tool requires permission */
  onPermissionRequest: PermissionCallback | null;

  /** A configuration file changed on disk: runs the session's hooks.json ConfigChange hooks; false holds the change (MSH-12) */
  confirmConfigChange?(source: 'user_settings' | 'project_settings' | 'skills', file: string, options?: { claimHook?: (loaded: import('../../hooks/hooks-file.ts').LoadedHooksJsonHook) => boolean }): Promise<boolean>;

  /** A permission card is shown: runs the session's hooks.json PermissionRequest and Notification hooks (MSH-12) */
  notePermissionRequest?(request: { requestId: string; toolName: string; command?: string; type?: string }): void;

  /** Refuse a permission request nobody can answer, with the reason the agent reads (a background sub-task). */
  declinePermission?(requestId: string, reason: string): void;

  /** Runs the session's hooks.json hooks of one event; never throws (MCP-07 runs Elicitation / ElicitationResult) */
  emitHookEvent?(event: HookEventName, input?: HookEmitInput): Promise<HookEventOutcomeWithExtras>;

  /** True when the session has a hooks.json hook of this event */
  hasHooksJsonEvent?(event: HookEventName): boolean;

  /** True when a hook may refuse the person's message before it reaches the model (no command runs) */
  hasPromptHooks?(): boolean;

  /** Guarded-mode risk check (decision model): may turn an allowed call into a permission prompt, never the reverse */
  guardedModeCheck: GuardedModeCheck | null;

  /** Subagent model choice (decision model): Claude asks it for Agent calls that name no model; other backends ignore it */
  subagentModelPicker: SubagentModelPicker | null;

  /** Called when agent submits a plan */
  onPlanSubmitted: PlanCallback | null;

  /** A browser screenshot was kept from the model because it cannot see images (BRW-15) */
  onBrowserTextOnly?: ((model: string) => void) | null;

  /** A skill's or command's `!` commands ran, or some did not (SKL-07): the chat's "Ran N commands for X" row */
  onSkillCommandsRan?: ((ran: import('@nexgile/core/types').SkillCommandsRan) => void) | null;

  /** Whether the session's model sees images (BRW-15); missing: it does */
  modelSeesImages?(): boolean;

  /** Called when a source requires authentication */
  onAuthRequest: AuthCallback | null;

  /** Called when a source config changes */
  onSourceChange: SourceChangeCallback | null;

  /** Called when permission mode changes */
  onPermissionModeChange: ((mode: PermissionMode) => void) | null;

  /** Called with debug messages */
  onDebug: ((message: string) => void) | null;

  /** Called when a source tool is used but source isn't active */
  onSourceActivationRequest: SourceActivationCallback | null;

  /**
   * Called when backend-specific authentication is required.
   * Replaces per-backend callbacks (onChatGptAuthRequired, onGithubAuthRequired).
   * The session layer wires this to surface auth warnings in the UI.
   */
  onBackendAuthRequired: ((reason: string) => void) | null;

  /** Called when agent requests spawning a new session */
  onSpawnSession: ((request: import('../base-agent.ts').SpawnSessionRequest) => Promise<import('../base-agent.ts').SpawnSessionResult>) | null;
  /** Starts a new chat for a hooks.json agent hook with `newChat` (OpenCode extension, MSH-20). */
  onHookStartChat: ((request: { hookId: string; scope: string; name: string; event: string; prompt: string; filePath?: string }) => Promise<{ sessionId?: string }>) | null;
}

/**
 * Configuration for creating a backend.
 */
export interface BackendConfig extends CoreBackendConfig {
  /**
   * Provider/SDK to use for this backend.
   * Determines which agent class is instantiated:
   * - 'anthropic' → ClaudeAgent (Anthropic SDK)
   * - 'pi' → PiAgent (Pi via @earendil-works/pi-coding-agent)
   */
  provider: AgentProvider;

  /**
   * Full provider type from LLM connection.
   * Includes compat variants and cloud providers.
   * Used for routing validation, credential lookup, etc.
   */
  providerType?: LlmProviderType;

  /**
   * Authentication mechanism from LLM connection.
   * Determines how credentials are retrieved and passed to the backend.
   */
  authType?: LlmAuthType;

  /**
   * @deprecated Use authType instead. Kept for backwards compatibility.
   */
  legacyAuthType?: 'api_key' | 'oauth_token';

  /** MCP token override (for testing) */
  mcpToken?: string;

  /**
   * Connection slug for credential routing.
   * Set by factory when creating from a connection.
   * Used to read/write credentials under the correct key.
   */
  connectionSlug?: string;

  /** Workspace-level automation system for user-defined SDK hooks (automations.json) */
  automationSystem?: AutomationSystem;

  /**
   * Opaque runtime payload resolved by backend drivers.
   * This keeps provider-specific runtime details out of the public config surface.
   */
  runtime?: Record<string, unknown>;
}
