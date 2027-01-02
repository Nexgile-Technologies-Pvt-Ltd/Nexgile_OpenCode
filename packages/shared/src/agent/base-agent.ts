/**
 * BaseAgent Abstract Class
 *
 * Shared base class for all AI agent backends (ClaudeAgent, PiAgent).
 * Extracts common functionality including:
 * - Model/thinking configuration
 * - Permission mode management (via PermissionManager)
 * - Source management (via SourceManager)
 * - Planning heuristics (via PlanningAdvisor)
 * - Config watching (via ConfigWatcherManager)
 * - Usage tracking (via UsageTracker)
 *
 * Provider-specific behavior (chat, abort, capabilities) is implemented in subclasses.
 */

import type { ArtifactsPromptContext } from '../prompts/artifacts-section.ts';
import { getRuntimeManagedSettings } from '../managed-settings/runtime.ts';
import { isModelAllowed, modelNotAllowedMessage } from '../managed-settings/match.ts';
import { forChat, saidBySets } from '../rule-sets/in-force.ts';
import { noteRefusedWork } from '../rule-sets/refused-work.ts';
import { ruledOutSecrets } from './extra-env.ts';
import { SupervisedReviewGate } from './core/supervised-review.ts';
import { getDefaultTerminalProfile } from '../terminal/default-profile.ts';
import type { TerminalProfile } from '../terminal/profiles.ts';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve as resolvePath, sep as pathSep } from 'node:path';
import { homedir } from 'node:os';

import { unseenNoted } from '@nexgile/spec-model/untrusted';
import type { AgentEvent, SkillCommandsRan } from '@nexgile/core/types';
import type { FileAttachment } from '../utils/files.ts';
import { expandPath } from '../utils/paths.ts';
import { callUnderRules } from '../message-rules/index.ts';
import { buildTransferredSessionContext } from './conversation-summary.ts';
import { createdPrUrl } from '../pr-watch/rules.ts';
import { getSessionReadScope, getSessionScopedToolCallbacks, isPromptOnlySession, isSessionKeptApart, isSpecsAgentSession, isVerbatimSession, noteDelegatedModelTurn } from './session-scoped-tool-callback-registry.ts';
import type { ThinkingLevel } from './thinking-levels.ts';
import type { AgentProfile } from '@nexgile/session-tools-core';
import { DEFAULT_THINKING_LEVEL, normalizeThinkingLevel } from './thinking-levels.ts';
import type { PermissionMode } from './mode-manager.ts';
import type { LoadedSource } from '../sources/types.ts';
import { buildCallLlmRequest, SIDE_REQUEST_MAX_TOKENS, type LLMQueryOptions, type LLMQueryRequest, type LLMQueryResult } from './llm-tool.ts';
import { getLlmConnections, getDefaultLlmConnection, getHookModel } from '../config/storage.ts';
import { getHookProfileAsker, hookAsksFastModel, resolveHookProfile } from '../hooks/profile-asker.ts';
import { createPoolMcpToolCaller } from '../hooks/mcp-tool-caller.ts';
import { loadAllSources } from '../sources/storage.ts';
import type { ApiServerConfig } from '../mcp/mcp-pool.ts';

import type {
  AgentBackend,
  ChatOptions,
  PermissionCallback,
  PlanCallback,
  AuthCallback,
  SourceChangeCallback,
  SourceActivationCallback,
  SdkMcpServerConfig,
  BackendConfig,
  PostInitResult,
  RecoveryMessage,
} from './backend/types.ts';
import { AbortReason } from './backend/types.ts';
import type { AuthRequest } from './session-scoped-tools.ts';
import type { Workspace } from '../config/storage.ts';

// Core modules
import { PermissionManager } from './core/permission-manager.ts';
import { isAttended, type GuardedModeCheck } from './core/guarded-mode.ts';
import type { SubagentModelPicker } from './core/subagent-model.ts';
import { SourceManager } from './core/source-manager.ts';
import { PromptBuilder } from './core/prompt-builder.ts';
import { PathProcessor } from './core/path-processor.ts';
import { ConfigWatcherManager, type ConfigWatcherManagerCallbacks } from './core/config-watcher-manager.ts';
import { UsageTracker, type UsageUpdate } from './core/usage-tracker.ts';
import { PrerequisiteManager, getBashReadPaths } from './core/prerequisite-manager.ts';
import { SeenSettings } from './core/seen-settings.ts';
import { AFTER_SUMMARY_INTRO } from './core/after-summary.ts';

// Automation system for agent events
import type { AutomationSystem } from '../automations/automation-system.ts';
import type { AgentEvent as AutomationAgentEvent, SdkAutomationInput } from '../automations/types.ts';
import { getSessionPlansPath, getSessionDataPath, getSessionPath } from '../sessions/storage.ts';
import { hookEnvDir } from '../hooks/env-file.ts';
import { getMiniAgentSystemPrompt } from '../prompts/system.ts';
import { buildTitlePrompt, buildRegenerateTitlePrompt, validateTitle } from '../utils/title-generator.ts';
import { buildPromptSuggestionPrompt, cleanPromptSuggestion } from '../utils/prompt-suggestion.ts';

// Skill extraction for Codex/Copilot backends (Claude uses native SDK Skill tool)
import { parseMentions, resolveSkillMentions, resolveSourceMentions, resolveFileMentions } from '../mentions/index.ts';
import { loadAllSkills, loadNestedSkills } from '../skills/storage.ts';
import type { LoadedSkill } from '../skills/types.ts';
import { buildSkillList, fileSkillsToOffer } from '../skills/skill-list-builder.ts';
import { renderFileSkillOffer, renderSkillGuidance, renderSkillGuidanceUpdate } from '../skills/skill-list.ts';
import { isShellSwitchedOffIn, maskShellCommands, runShellCommands, skillShellActive, unmaskAsWritten, unmaskShellCommands, type SkillShellEntry, type SkillShellHost, type SkillShellSource } from '../skills/skill-shell.ts';
import type { CommandShellPlan } from '../slash-commands/commands.ts';
import { createSkillShellHost } from './core/skill-shell-host.ts';
import { recordSkillUse } from '../skills/usage.ts';
import { SessionSkillMcp } from '../skills/skill-mcp.ts';
import { claimedSkillMcpServers, hiddenSkillMcpServers } from '../skills/skill-mcp-claims.ts';
import { isLocalMcpEnabled } from '../workspaces/storage.ts';
import { getModelContextWindow } from '../config/models.ts';
// Agent ignore files (E6-4)
import { buildAgentIgnoreReminder, getAgentIgnoreChecker } from '../ignore/loader.ts';
import type { AgentIgnoreChecker } from '../ignore/checker.ts';
import { resolveSpecMentions } from '../specs/mentions.ts';
import { resolveNexgileProjectRoot } from '../nexgile-project/paths.ts';
import { normalizeAgentId, RESERVED_AGENT_IDS } from '../agents/builtin.ts';

// Steering files (E6-1): per-turn context shared by every backend
import {
  buildSteeringContext,
  claudeMdForSubAgent,
  extractMentionedFilePaths,
  extractToolInputFilePaths,
  resolveSteeringMentions,
} from '../steering/inclusion.ts';
import { getCustomAgent } from '../custom-agents/storage.ts';
import { formatCustomAgentContext } from '../custom-agents/context.ts';
import { setSessionAgentToolPolicy, toolPolicyFromAgent } from '../custom-agents/tool-policy.ts';
import { normalizeSessionModeSlug, resolveSessionMode } from '../modes/builtin.ts';
import { setSessionMode } from '../modes/policy.ts';
import { loadSessionModes } from '../modes/custom-modes-store.ts';
import { modeHasGroup, type ModeConfig } from '../modes/types.ts';
import { browserCheckFor } from '../modes/prompts/browser-check.ts';
import { ScreenCheckRecorder } from './screen-recheck.ts';
import { TRY_OUT_MODE_SLUG } from '../threads/try-out.ts';
import { currentSessionBrowserContext, type SessionBrowserContext } from '../modes/session-prompt.ts';
import { getLlmConnection } from '../config/storage.ts';
import { catalogModelSupportsImages, modelSupportsImages } from '../config/llm-connections.ts';
import type { ComputerUseModelSupport } from '../computer-use/tool.ts';
import type { BrowserModelVision } from './browser-screenshot-result.ts';
import type { CustomAgentDefinition } from '../custom-agents/types.ts';
import { hookMatchesEvent, runAgentHooks, type AgentHookEvent, type AgentHookOutcome, type AgentHookTrigger } from '../agent-hooks/runtime.ts';
import { createAgentHookShellRunner, loadSessionAgentHooks, recordAgentHookRuns } from '../agent-hooks/sources.ts';
import { GoalTurnRecorder, isUnrecoverableTurnError, runGoalCheck, type SessionGoalHandler } from './goal-check.ts';
import { buildGoalDirective, goalConditionOf, goalConditionTooLong } from '../slash-commands/goal.ts';
import { AgentHooksRuntime, type HooksJsonPreToolUseResult } from './core/hooks-json-runtime.ts';
import type { HookEventName } from '../hooks/events.ts';
import type { HookEmitInput } from '../hooks/session.ts';
import type { LoadedHooksJsonHook } from '../hooks/hooks-file.ts';
import type { HookEventOutcomeWithExtras } from '../hooks/engine.ts';
import { classifyStopFailure } from '../hooks/payload-helpers.ts';
import { canHookApproveToolCall } from '../hooks/trust.ts';
import { runToolScript, scriptToolsFromPool, type ScriptTool } from './tool-script/run-tool-script.ts';
import { checkScriptedToolCall, type ScriptCallCheckDeps } from './tool-script/check-call.ts';
import { isMcpServerAllowedInMode } from '../modes/tool-groups.ts';
import { mcpServerNamesLookup } from '../sources/server-names.ts';
import { extractWorkspaceSlug } from '../utils/workspace.ts';
import type { PermissionRemember } from './core/permission-remember.ts';
import { readProjectText } from './core/project-files.ts';

/** Follow-up turns Agent Stop hooks may start after one user message. */
const MAX_AGENT_STOP_FOLLOW_UPS = 3;
/** A hook's reason as the agent reads it: markup escaped, so it never reads as the user's words. */
function escapeHookReason(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
}

/** A Notification hook runs once a permission card has waited this long (ms). */
const NOTIFICATION_DELAY_MS = 2_000;
/** SessionEnd hooks get this long in all when a chat ends inside the app (ms). */
const SESSION_END_BUDGET_MS = 1_500;

/**
 * Why a chat ended, as SessionEnd's `sessionEnd.reason` says it: `other` when the chat was
 * deleted or its agent let go of, `app_quit` when the app quit with the chat open.
 */
export type SessionEndReason = 'other' | 'app_quit';

// ============================================================
// Mini Agent Configuration
// ============================================================

/**
 * Mini agent configuration - shared across all backends.
 * Centralized here to avoid duplication between Claude/Codex agents.
 */
export interface MiniAgentConfig {
  /** Whether mini agent mode is enabled */
  enabled: boolean;
  /** Allowed tools for mini agent mode */
  tools: readonly string[];
  /** MCP server keys to include (others filtered out) */
  mcpServerKeys: readonly string[];
  /** Thinking/reasoning should be minimized */
  minimizeThinking: boolean;
}

// ============================================================
// Spawn Session Types
// ============================================================

export interface SpawnSessionRequest {
  prompt: string;
  name?: string;
  llmConnection?: string;
  model?: string;
  enabledSourceSlugs?: string[];
  permissionMode?: PermissionMode;
  thinkingLevel?: ThinkingLevel;
  labels?: string[];
  workingDirectory?: string;
  /** Workspace project id to bind the spawned session to */
  projectId?: string;
  /** Mode the spawned session works in (MSH-02: an orchestrator delegates to Tester, Reviewer, …) */
  modeSlug?: string;
  /** Overrides the inherited Coding mode */
  codingMode?: boolean;
  /** Existing git worktree to work in; implies Coding mode */
  worktreePath?: string;
  attachments?: Array<{ path: string; name?: string }>;
}

export interface SpawnSessionResult {
  sessionId: string;
  name: string;
  status: 'started';
  connection?: string;
  model?: string;
  workingDirectory?: string;
  codingMode?: boolean;
}

export interface SpawnSessionHelpResult {
  connections: Array<{
    slug: string;
    name: string;
    isDefault: boolean;
    providerType: string;
    models: string[];
    defaultModel?: string;
  }>;
  sources: Array<{
    slug: string;
    name: string;
    type: string;
    enabled: boolean;
  }>;
  defaults: {
    defaultConnection: string | null;
    permissionMode: string;
  };
}

/** Tool list for mini agents - quick config edits only */
export const MINI_AGENT_TOOLS = ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash'] as const;

/** MCP servers for mini agents - minimal set (docs tools are now bundled in session) */
export const MINI_AGENT_MCP_KEYS = ['session'] as const;

/** How long the post-tool hook waits to pin a PR after `gh pr create` (it verifies the PR on GitHub). */
const PIN_CREATED_PR_TIMEOUT_MS = 8_000;
/** The file with a description that a person approved as it is (`specialist-modes.ts`). */
const APPROVED_PR_BODY_FILE = '.nexgile-gh-pr-body.md';

// ============================================================
// BaseAgent Abstract Class
// ============================================================

/** How long a PostCompact hook waits for a summary the backend reports apart from the "Compacted" line. */
export const COMPACT_SUMMARY_WAIT_MS = 3_000;

/** The refusal the agent reads when a PermissionRequest hook denied the call (hooks finding 7). */
export function hookPermissionDenyReason(hookId: string | undefined, reason: string | undefined): string {
  const who = hookId ? `the PermissionRequest hook "${hookId}"` : 'a PermissionRequest hook';
  const why = reason?.trim();
  return why ? `Permission denied by ${who}: ${why}` : `Permission denied by ${who}.`;
}

/**
 * Abstract base class for agent backends.
 *
 * Provides:
 * - Common state management (model, thinking, workspace, session)
 * - Core module delegation (PermissionManager, SourceManager, etc.)
 * - Callback declarations for UI integration
 *
 * Subclasses must implement:
 * - backendName: Display name for error messages ('Claude', 'Codex', etc.)
 * - chat(): Provider-specific agentic loop
 * - abort(): Provider-specific abort handling
 * - capabilities(): Provider-specific capabilities
 * - respondToPermission(): Provider-specific permission resolution
 * - destroy(): Provider-specific cleanup
 * - runMiniCompletion(): Simple text completion using backend's auth
 */
export abstract class BaseAgent implements AgentBackend {
  // ============================================================
  // Backend Identity
  // ============================================================
  protected abstract backendName: string;

  /** Whether this backend supports session branching. Subclasses can override. */
  protected _supportsBranching = true;
  get supportsBranching(): boolean { return this._supportsBranching; }

  // ============================================================
  // Configuration (protected for subclass access)
  // ============================================================
  protected config: BackendConfig;
  protected workingDirectory: string;
  protected _sessionId: string;

  // ============================================================
  // Steering (per-turn context, see buildSteeringTurnContext)
  // ============================================================
  /** Steering blocks already in the conversation (path → content hash); cleared on compaction. */
  private steeringShown = new Map<string, string>();
  /** What `contextAfterSummary` told, until it is known whether it stands in the chat. */
  private toldAfterSummary: { steering: Map<string, string>; skillList: string | null; fileSkills: Set<string> } | null = null;
  /** Files the agent read or edited in this session (absolute paths), most recent last. */
  private steeringTouchedFiles = new Set<string>();

  // ============================================================
  // Skill list (SKL-05, see buildSkillListTurnContext)
  // ============================================================
  /** The skill list last sent in this conversation, or null; cleared on compaction and recovery. */
  private skillListSent: string | null = null;
  /** Each loaded skill's SKILL.md (absolute path) → its slug, so a read of one counts as a use. */
  private skillFilesBySlug = new Map<string, string>();
  /** Skills that wait for a file (`paths`, a subfolder's: SKL-06) already offered in this conversation. */
  private fileSkillsOffered = new Set<string>();
  /** Skills already counted as used for the current message (one use per skill per message). */
  private skillsUsedThisMessage = new Set<string>();

  // ============================================================
  // Model Configuration (protected for subclass access)
  // ============================================================
  protected _model: string;
  protected _thinkingLevel: ThinkingLevel;
  protected _agentProfile: AgentProfile;
  protected _agentId: string | undefined;
  /** The session's mode (MSH-01): role prompt, offered tools and the PreToolUse mode check */
  protected _modeSlug: string = 'code';
  /** Hook output waiting for the next message (Agent Stop, compaction hooks; E7-2). */
  private pendingHookContext: string[] = [];
  /** Session Start hooks run once, on the first message of a new session. */
  private sessionStartHooksDone = false;
  /** Set by abort/forceAbort: an interrupted turn does not run Agent Stop hooks. */
  private turnInterrupted = false;
  /** Why the current turn was stopped (the first stop of the turn counts). */
  private turnAbortReason: AbortReason | null = null;
  /** hooks.json (MSH-12): the session's hooks, read once when it starts. */
  private _hooksJson: AgentHooksRuntime | null = null;
  /** TaskStart ran (and let the session start). */
  private taskStartDone = false;
  /** Notices from hooks.json hooks waiting to be shown in the chat. */
  /** The last context occupancy a turn reported (PreCompact / PostCompact payloads). */
  protected lastContextUsage: import('@nexgile/core/types').ContextUsageSnapshot | null = null;
  private pendingHookNotices: string[] = [];

  // ============================================================
  // Core Modules (protected for subclass access)
  // ============================================================
  protected permissionManager: PermissionManager;
  protected sourceManager: SourceManager;
  protected promptBuilder: PromptBuilder;
  protected pathProcessor: PathProcessor;
  protected configWatcherManager: ConfigWatcherManager | null = null;
  protected usageTracker: UsageTracker;
  protected prerequisiteManager: PrerequisiteManager;
  protected automationSystem?: AutomationSystem;

  // ============================================================
  // Additional State (protected for subclass access)
  // ============================================================
  protected temporaryClarifications: string | null = null;

  // ============================================================
  // Source activation auto-retry (routed through the existing source_activated
  // + forceAbort + auto_retry pipeline used for tool-call errors).
  //
  // When a session-scoped tool (source_test) successfully activates a new source
  // mid-turn, the Claude SDK's mcpServers is already frozen for the current query
  // (and Pi's tool registry is only refreshed between turns). The only way to
  // expose the new tools is to end the current turn and auto-resend the user's
  // original message with a "[{slug} activated]" suffix — same as what happens
  // when a model directly calls an unknown tool on an inactive source.
  //
  // activateSourceInSessionFn in SessionManager sets this; the per-backend event
  // loop consumes it after yielding the source_test tool_result.
  // ============================================================
  protected _pendingSourceActivationRestart: { sourceSlug: string; userMessage: string } | null = null;
  protected _currentTurnUserMessage: string | null = null;

  /** What goes to the model beside the message of this turn, and what of an earlier one it was not told yet, as that message was never sent. */
  notesOfTurn: string | null = null;
  unsaidNotes: string | null = null;

  setPendingSourceActivationRestart(pending: { sourceSlug: string; userMessage: string }): void {
    // First-writer-wins under parallel `mcp__session__source_test` calls. The
    // overwrite race itself is harmless (each activation runs independently and
    // succeeds), but the surviving slug is what the renderer displays in the
    // "[{slug} activated]" suffix on the auto-resend. Keeping the first writer
    // gives a stable user-facing label without forcing all source_tests to
    // serialize. See #790.
    if (this._pendingSourceActivationRestart) {
      this.debug(
        `source-activation restart already pending (${this._pendingSourceActivationRestart.sourceSlug}); ignoring overlapping activation of "${pending.sourceSlug}"`,
      );
      return;
    }
    this._pendingSourceActivationRestart = pending;
  }

  consumePendingSourceActivationRestart(): { sourceSlug: string; userMessage: string } | null {
    const pending = this._pendingSourceActivationRestart;
    this._pendingSourceActivationRestart = null;
    return pending;
  }

  getCurrentTurnUserMessage(): string | null {
    return this._currentTurnUserMessage;
  }

  protected setCurrentTurnUserMessage(message: string | null): void {
    this._currentTurnUserMessage = message;
  }

  // ============================================================
  // Callbacks (public for facade wiring)
  // ============================================================
  onPermissionRequest: PermissionCallback | null = null;
  /** Guarded-mode risk check (decision model): may turn an allowed call into a prompt, never the reverse. */
  guardedModeCheck: GuardedModeCheck | null = null;
  /** Supervised mode (#35): pause after each step that edits files until the user reviews. */
  readonly supervisedReview = new SupervisedReviewGate();
  /**
   * Default terminal profile (#32) the agent's shell commands run in; null = Automatic (bash, Git
   * Bash on Windows). Read once per agent, so a Settings change applies to new chats.
   */
  readonly shellProfile: TerminalProfile | null = resolveShellProfileSafely();
  /** Subagent model choice (decision model, Claude only): picks a cheaper model for an Agent call. */
  subagentModelPicker: SubagentModelPicker | null = null;
  onPlanSubmitted: PlanCallback | null = null;
  /**
   * A browser screenshot was kept from this session's model because it cannot see images (BRW-15).
   * The session manager says "Screens are checked as text only" once.
   */
  onBrowserTextOnly: ((model: string) => void) | null = null;
  /**
   * A skill's or command's `!` commands ran, or some did not (SKL-07): the session manager adds
   * the chat's "Ran 2 commands for git-context" row, which opens to each command and its output.
   */
  onSkillCommandsRan: ((ran: SkillCommandsRan) => void) | null = null;
  onAuthRequest: AuthCallback | null = null;
  onSourceChange: SourceChangeCallback | null = null;
  onSourcesListChange: ((sources: LoadedSource[]) => void) | null = null;
  onConfigValidationError: ((file: string, errors: string[]) => void) | null = null;
  onPermissionModeChange: ((mode: PermissionMode) => void) | null = null;
  onDebug: ((message: string) => void) | null = null;
  onSourceActivationRequest: SourceActivationCallback | null = null;
  onUsageUpdate: ((update: UsageUpdate) => void) | null = null;
  onBackendAuthRequired: ((reason: string) => void) | null = null;
  onSpawnSession: ((request: SpawnSessionRequest) => Promise<SpawnSessionResult>) | null = null;
  /**
   * Starts a new chat for a hooks.json agent hook with `newChat` (OpenCode
   * extension, MSH-20), as the older file hooks' agent action did. Set by the host.
   */
  onHookStartChat: ((request: { hookId: string; scope: string; name: string; event: string; prompt: string; filePath?: string }) => Promise<{ sessionId?: string }>) | null = null;

  // ============================================================
  // Constructor
  // ============================================================

  constructor(config: BackendConfig, defaultModel: string, contextWindow?: number) {
    this.config = config;
    // Use session's workingDirectory if set (user-changeable), fallback to workspace root
    // A session kept apart starts in its own folder: the workspace's holds the others', and commands may write where they start
    const sessionId = config.session?.id;
    const ownFolder = sessionId && isSessionKeptApart(sessionId) ? getSessionPath(config.workspace.rootPath, sessionId) : undefined;
    this.workingDirectory = config.session?.workingDirectory ?? ownFolder ?? config.workspace.rootPath ?? process.cwd();
    this._sessionId = config.session?.id || `agent-${Date.now()}`;
    this._model = config.model || defaultModel;
    // Managed settings (issue #79): never keep a utility model the organization does not allow.
    const managedSettings = getRuntimeManagedSettings(sessionId);
    if (managedSettings.allowedModels && config.miniModel && !isModelAllowed(managedSettings, config.miniModel)) {
      config.miniModel = isModelAllowed(managedSettings, this._model) ? this._model : undefined;
    }
    this._thinkingLevel = normalizeThinkingLevel(config.thinkingLevel) ?? DEFAULT_THINKING_LEVEL;
    this._agentProfile = config.agentProfile ?? 'default';
    this._agentId = normalizeAgentId(config.agentId);
    this._modeSlug = normalizeSessionModeSlug(config.modeSlug);

    // Initialize core modules
    // PermissionManager: handles permission evaluation, mode management, and command whitelisting
    this.permissionManager = new PermissionManager({
      workspaceId: config.workspace.id,
      sessionId: this._sessionId,
      workingDirectory: this.workingDirectory,
      plansFolderPath: getSessionPlansPath(config.workspace.rootPath, this._sessionId),
      dataFolderPath: getSessionDataPath(config.workspace.rootPath, this._sessionId),
    });

    // SourceManager: tracks active/inactive sources and formats state for context injection
    this.sourceManager = new SourceManager({
      onDebug: (msg) => this.debug(msg),
      getSourceFeatures: (slug) => this.config.mcpPool?.getSourceFeatures(slug),
    });

    // PromptBuilder: builds context blocks for user messages
    this.promptBuilder = new PromptBuilder({
      workspace: config.workspace,
      session: config.session,
      debugMode: config.debugMode,
      systemPromptPreset: config.systemPromptPreset,
      isHeadless: config.isHeadless,
      agentProfile: config.agentProfile,
      bashFollowsFolder: config.provider === 'pi',
    });
    this.promptBuilder.setCustomAgentContextProvider(() => this.getCustomAgentContext());
    this.promptBuilder.setCurrentModeProvider(() => {
      const mode = this.getMode();
      return { slug: mode.slug, name: mode.name, model: this._model, groups: mode.groups };
    });
    this.resolveCustomAgent();
    setSessionMode(this._sessionId, this.getMode());

    // PathProcessor: expands ~ and normalizes paths
    this.pathProcessor = new PathProcessor();

    // UsageTracker: token usage and context window tracking
    this.usageTracker = new UsageTracker({
      contextWindow,
      onUsageUpdate: (update) => this.onUsageUpdate?.(update),
      onDebug: (msg) => this.debug(msg),
    });

    // PrerequisiteManager: blocks source tool calls until guide.md is read
    this.prerequisiteManager = new PrerequisiteManager({
      workspaceRootPath: config.workspace.rootPath,
      browserGuideInInstructions: () => this._modeSlug === TRY_OUT_MODE_SLUG,
      settings: new SeenSettings(config.workspace.rootPath),
      onDebug: (msg) => this.debug(msg),
    });

    // AutomationSystem: workspace-level automations from automations.json
    this.automationSystem = config.automationSystem;
  }

  // ============================================================
  // Config Watcher Management
  // ============================================================

  /**
   * Start the config file watcher for hot-reloading changes.
   * Called by subclass constructor in non-headless mode.
   */
  protected startConfigWatcher(): void {
    if (this.configWatcherManager) {
      return; // Already running
    }
    if (this.config.skipConfigWatcher) {
      this.debug('Config watching skipped (managed by server)');
      return;
    }

    const callbacks: ConfigWatcherManagerCallbacks = {
      onSourceChange: (slug, source) => {
        this.debug(`Source changed: ${slug} ${source ? 'updated' : 'deleted'}`);
        this.onSourceChange?.(slug, source);
      },
      onSourcesListChange: (sources) => {
        this.debug(`Sources list changed: ${sources.length} sources`);
        this.onSourcesListChange?.(sources);
      },
      onValidationError: (file, errors) => {
        this.debug(`Config validation error: ${file}`);
        this.onConfigValidationError?.(file, errors);
      },
    };

    this.configWatcherManager = new ConfigWatcherManager(
      {
        workspaceRootPath: this.config.workspace.rootPath,
        isHeadless: this.config.isHeadless,
        onDebug: (msg) => this.debug(msg),
      },
      callbacks
    );
    this.configWatcherManager.start();
    this.debug('Config watcher started');
  }

  /**
   * Stop the config file watcher.
   */
  protected stopConfigWatcher(): void {
    if (this.configWatcherManager) {
      this.configWatcherManager.stop();
      this.configWatcherManager = null;
      this.debug('Config watcher stopped');
    }
  }

  // ============================================================
  // Debug Logging (protected for subclass override)
  // ============================================================

  /**
   * Log a debug message. Override in subclass to add prefix.
   */
  protected debug(message: string): void {
    this.onDebug?.(message);
  }

  /**
   * Report an agent event (PreToolUse, Stop, …) to the AutomationSystem, which
   * only matches it: agent events don't run automation actions (#1117).
   * Catches all errors — automations must never break the agent flow.
   *
   * Non-Claude backends call this directly; ClaudeAgent would use buildSdkHooks().
   *
   * @param signal - Optional AbortSignal, passed through to executeAgentEvent
   */
  protected async emitAutomationEvent(event: AutomationAgentEvent, input: SdkAutomationInput, signal?: AbortSignal): Promise<void> {
    try {
      await this.automationSystem?.executeAgentEvent(event, input, signal);
    } catch (err) {
      this.debug(`Automation event ${event} failed: ${err}`);
    }
  }

  // ============================================================
  // Model & Thinking Configuration (AgentBackend interface)
  // ============================================================

  getModel(): string {
    return this._model;
  }

  /**
   * Whether the session's model sees images (BRW-15): the profile's "Supports images" wins, then a
   * built-in provider's catalog (DeepSeek V4 Pro is text-only), then a custom endpoint's model
   * setting; any other model is taken to see them. Browser screenshots and the artifact render
   * check read this, so a text-only model is told it was not shown the pictures instead of being
   * told they are attached (the Pi SDK drops them for such a model).
   */
  modelSeesImages(): boolean {
    try {
      const connection = this.config.connectionSlug ? getLlmConnection(this.config.connectionSlug) : null;
      if (!connection) return true;
      const id = this._model;
      const profile = connection.modelSettings?.customModelInfo?.supportsImages;
      if (typeof profile === 'boolean') return profile;
      if (catalogModelSupportsImages(connection, id) === false) return false;
      const bare = id.startsWith('pi/') ? id.slice(3) : id;
      const listed = (model: string) => connection.models?.some(entry => (typeof entry === 'string' ? entry : entry.id) === model);
      return modelSupportsImages(connection, listed(id) ? id : bare);
    } catch {
      return true;
    }
  }

  /**
   * Whether the session's model can do computer use: it must see the screenshots (the profile's
   * "Supports images" wins over the app's model metadata), and the profile's "Supports Computer
   * Use" must not be unchecked.
   */
  computerUseModelSupport(): ComputerUseModelSupport {
    const id = this._model;
    const model = id.startsWith('pi/') ? id.slice(3) : id;
    let info: { supportsComputerUse?: boolean } | undefined;
    try {
      const connection = this.config.connectionSlug ? getLlmConnection(this.config.connectionSlug) : null;
      info = connection?.modelSettings?.customModelInfo;
    } catch {
      info = undefined;
    }
    if (info?.supportsComputerUse === false) return { supported: false, model, reason: 'profile-off' };
    return this.modelSeesImages() ? { supported: true, model } : { supported: false, model, reason: 'no-images' };
  }

  /** The model, as a browser screenshot's result sees it (BRW-15). */
  browserModelVision(): BrowserModelVision {
    const id = this._model;
    const seesImages = this.modelSeesImages();
    return { seesImages, model: id.startsWith('pi/') ? id.slice(3) : id, ...(seesImages && this.screenCheckInForce() ? { checksScreens: true } : {}) };
  }

  private pinnedArtifactsPrompt: ArtifactsPromptContext | undefined;

  /**
   * The `## Artifacts` section's policy and place (ART-14), asked of the host once and pinned for
   * the session like the rest of the system prompt. Undefined: the app's policy, as a chat.
   */
  artifactsPromptContext(): ArtifactsPromptContext | undefined {
    if (!this.pinnedArtifactsPrompt) {
      try {
        this.pinnedArtifactsPrompt = this.config.artifactsPrompt?.();
      } catch {
        return undefined;
      }
    }
    return this.pinnedArtifactsPrompt;
  }

  /** The session's browser, for the mode's "Check UI changes in the browser" section (BRW-15). */
  modeBrowserContext(): SessionBrowserContext | undefined {
    try {
      return currentSessionBrowserContext(this._agentProfile, this.modelSeesImages());
    } catch {
      return undefined;
    }
  }

  /**
   * Whether the mode's "Check UI changes in the browser" section is in force for a model that sees
   * images (BRW-15): the case where the agent looks at screenshots and must look again after a fix.
   */
  screenCheckInForce(): boolean {
    try {
      const browser = this.modeBrowserContext();
      if (!browser) return false;
      const mode = this.getMode();
      const check = browserCheckFor({
        setting: browser.checkUiChanges,
        browserAvailable: browser.browserAvailable,
        mode: mode.slug,
        modeUsesBrowser: modeHasGroup(mode, 'mcp'),
        customMode: !!mode.source,
        seesImages: browser.seesImages,
      });
      return check?.seesImages === true;
    } catch {
      return false;
    }
  }

  setModel(model: string): void {
    this._model = model;
  }

  getThinkingLevel(): ThinkingLevel {
    return this._thinkingLevel;
  }

  setThinkingLevel(level: ThinkingLevel): void {
    this._thinkingLevel = level;
    this.debug(`Thinking level set to: ${level}`);
  }

  getAgentProfile(): AgentProfile {
    return this._agentProfile;
  }

  setAgentProfile(profile: AgentProfile): void {
    this._agentProfile = profile;
    this.promptBuilder.setAgentProfile(profile);
    this.debug(`Agent profile set to: ${profile}`);
  }

  getAgentId(): string | undefined {
    return this._agentId;
  }

  setAgentId(agentId: string | undefined): void {
    this._agentId = normalizeAgentId(agentId);
    this.resolveCustomAgent();
    this.debug(`Agent set to: ${this._agentId ?? 'default'}`);
  }

  // ============================================================
  // Modes (MSH-01)
  // ============================================================

  getModeSlug(): string {
    return this._modeSlug;
  }

  setModeSlug(modeSlug: string | undefined): void {
    this._modeSlug = normalizeSessionModeSlug(modeSlug);
    setSessionMode(this._sessionId, this.getMode());
    this.debug(`Mode set to: ${this._modeSlug}`);
  }

  /** The session's mode (Code when its slug names no mode). */
  getMode(): ModeConfig {
    // Custom modes and changed built-in texts (MSH-05), re-read when their files change
    let projectRoot: string | undefined;
    try {
      projectRoot = this.getNexgileProjectRoot();
    } catch {
      // No workspace folder (tests, headless helpers): global modes only
    }
    return resolveSessionMode(this._modeSlug, loadSessionModes({ projectRoot }));
  }

  // ============================================================
  // Custom agents (E9-7)
  // ============================================================

  /** The custom agent the session runs as (E9-7): its `agentId` when that is not a built-in id. */
  getCustomAgentId(): string | null {
    const id = this._agentId;
    return id && !RESERVED_AGENT_IDS.includes(id) ? id : null;
  }

  /** The folder `.nexgile/` is read from for this session. */
  protected getNexgileProjectRoot(): string {
    return resolveNexgileProjectRoot({
      workspaceRootPath: this.config.workspace.rootPath,
      workingDirectory: this.config.session?.workingDirectory,
    });
  }

  /**
   * The selected agent's definition, read from disk (so edits apply on the next
   * turn), with its tool policy refreshed for the PreToolUse pipeline.
   */
  protected resolveCustomAgent(): CustomAgentDefinition | null {
    const customAgentId = this.getCustomAgentId();
    const agent = customAgentId
      ? getCustomAgent({ projectRoot: this.getNexgileProjectRoot() }, customAgentId)
      : null;
    if (customAgentId && !agent) {
      this.debug(`Custom agent "${customAgentId}" not found; running as the default agent`);
    }
    setSessionAgentToolPolicy(this._sessionId, toolPolicyFromAgent(agent));
    return agent;
  }

  // ============================================================
  // Agent-event hooks (E7-2)
  // ============================================================

  /** Record that the current turn was stopped (backends call this from abort/forceAbort/stopTurn). */
  protected markTurnInterrupted(reason: AbortReason = AbortReason.UserStop): void {
    if (!this.turnInterrupted) this.turnAbortReason = reason;
    this.turnInterrupted = true;
  }

  /**
   * hooks.json TaskAbort (MSH-12) for a turn that was stopped: the user's Stop, a timeout or an
   * internal error. A turn handed to the UI (plan, sign-in) or restarted (a redirect, a source
   * turned on) is not aborted, so it fires none.
   */
  private async emitTaskAbortForStoppedTurn(): Promise<void> {
    const reason = this.turnAbortReason ?? AbortReason.UserStop;
    if (reason !== AbortReason.UserStop && reason !== AbortReason.Timeout && reason !== AbortReason.InternalError) return;
    await this.emitHookEvent('TaskAbort', { fields: { abort: { reason } } });
  }

  /**
   * Run the hooks for one agent event: the project's and user's hook files plus
   * the selected custom agent's hooks. Returns null when no hook matches.
   */
  async runAgentHookEvent(
    trigger: AgentHookTrigger,
    fields: Omit<AgentHookEvent, 'trigger' | 'sessionId' | 'projectRoot'> = {},
    signal?: AbortSignal,
  ): Promise<AgentHookOutcome | null> {
    const projectRoot = this.getNexgileProjectRoot();
    const agent = this.getCustomAgentId() ? this.resolveCustomAgent() : null;
    const hooks = loadSessionAgentHooks(projectRoot, agent).filter(hook => hook.trigger === trigger && hook.enabled !== false);
    if (hooks.length === 0) return null;
    const workspaceRootPath = this.config.workspace.rootPath;
    const runShell = createAgentHookShellRunner({ workspaceId: this.config.workspace.id, workspaceRootPath });
    const outcome = await runAgentHooks(hooks, { trigger, sessionId: this._sessionId, projectRoot, ...fields }, runShell, signal);
    recordAgentHookRuns(workspaceRootPath, trigger, outcome.runs, { sessionId: this._sessionId, ...(fields.toolName ? { toolName: fields.toolName } : {}) });
    for (const run of outcome.runs) {
      this.debug(`[hooks] ${trigger} "${run.hook.name}" ${run.ok ? 'ok' : `failed (exit ${run.exitCode ?? 'none'}${run.timedOut ? ', timed out' : ''})`} in ${run.durationMs}ms`);
    }
    return outcome;
  }

  /** True when an enabled hook of `trigger` matches the tool (cheap: no command runs). */
  hasAgentHooksFor(trigger: 'preToolUse' | 'postToolUse', toolName: string): boolean {
    if (trigger === 'postToolUse' && this.hooksJson.hasPostToolHooks(toolName)) return true;
    try {
      const agent = this.getCustomAgentId() ? this.resolveCustomAgent() : null;
      return loadSessionAgentHooks(this.getNexgileProjectRoot(), agent)
        .some(hook => hookMatchesEvent(hook, { trigger, toolName, sessionId: this._sessionId, projectRoot: '' }));
    } catch {
      return false;
    }
  }

  // ============================================================
  // hooks.json hooks (MSH-12)
  // ============================================================

  /**
   * A model response starts (Pi `turn_start`, Claude `message_start`): the hooks'
   * per-turn budgets for the tool and file events start again (MSH-12 limits).
   * Cheap: nothing is read when the session never used hooks.
   */
  noteModelTurnStart(): void {
    this._hooksJson?.getSession().resetTurnBudgets();
    // A delegated sub-task's mode may cap its requests (maxTurns, Coding Agent G6)
    noteDelegatedModelTurn(this._sessionId);
  }

  /** The session's hooks.json hooks (global and project, read once per session). */
  protected get hooksJson(): AgentHooksRuntime {
    if (!this._hooksJson) {
      this._hooksJson = new AgentHooksRuntime({
        getProjectRoot: () => this.getNexgileProjectRoot(),
        getWorkspaceRoot: () => this.config.workspace?.rootPath,
        getSessionId: () => this._sessionId,
        getMode: () => this._modeSlug,
        getCwd: () => this.config.session?.workingDirectory ?? this.workingDirectory,
        ...(this.config.session?.parentSessionId ? { parentSessionId: this.config.session.parentSessionId, isSubtask: true } : {}),
        debug: (message) => this.debug(message),
        onNotice: (notice) => this.debug(`[hooks.json] ${notice}`),
        getEnvFileDir: () => {
          const sessionPath = this.getSessionStoragePath();
          return sessionPath ? hookEnvDir(sessionPath) : undefined;
        },
        // prompt and verifier hooks (MSH-13): one plain completion of the session's connection
        askModel: async ({ systemPrompt, prompt, model, signal }) => {
          // Settings → Hooks → Model for prompt hooks (MSH-17): another profile, or a global hook's apiConfigId naming one
          const profile = resolveHookProfile(model, this.config.connectionSlug);
          if (profile) {
            const ask = getHookProfileAsker();
            if (!ask) throw new Error(`the profile "${profile}" cannot be asked here`);
            return ask({
              profile,
              systemPrompt,
              prompt,
              fast: hookAsksFastModel(),
              maxTokens: SIDE_REQUEST_MAX_TOKENS,
              ...(signal ? { signal } : {}),
              ...(this.config.workspace?.rootPath ? { workspaceRootPath: this.config.workspace.rootPath } : {}),
            });
          }
          const ownModel = model && getLlmConnection(model) ? undefined : model;
          const result = await this.queryLlm({ prompt, systemPrompt, ...(ownModel ? { model: ownModel } : {}), maxTokens: SIDE_REQUEST_MAX_TOKENS }, { signal });
          return result.text;
        },
        // Settings → AI → Model for prompt hooks: the connection's fast model (the default) or the session's
        getHookModel: () => (getHookModel() === 'session' ? this._model : undefined),
        // mcp_tool hooks (MSH-13): a tool of a source connected in this session
        callMcpTool: createPoolMcpToolCaller(() => this.config.mcpPool),
        // OpenCode's agent hooks with `newChat` (MSH-20): the host starts the chat
        startChat: async ({ loaded, event, prompt, filePath }) => {
          if (!this.onHookStartChat) throw new Error('this session cannot start chats');
          return this.onHookStartChat({ hookId: loaded.hook.id, scope: loaded.scope, name: loaded.hook.name ?? loaded.hook.id, event, prompt, ...(filePath ? { filePath } : {}) });
        },
      });
    }
    return this._hooksJson;
  }

  /** Run a hooks.json event (any of the 39, or an OpenCode extension). Never throws. */
  async emitHookEvent(event: HookEventName, input: HookEmitInput = {}): Promise<HookEventOutcomeWithExtras> {
    const outcome = await this.hooksJson.emit(event, input);
    this.queueHookNotices(outcome.notices);
    return outcome;
  }

  /** The context occupancy a PreCompact payload reports, when the backend has told us. */
  protected contextUsageFields(): { contextTokens?: number; contextWindow?: number } {
    const usage = this.lastContextUsage;
    return {
      ...(typeof usage?.usedTokens === 'number' ? { contextTokens: usage.usedTokens } : {}),
      ...(typeof usage?.limitTokens === 'number' ? { contextWindow: usage.limitTokens } : {}),
    };
  }

  /**
   * True when the backend runs an automatic condense's PreCompact hooks itself
   * (Claude: the SDK asks before it summarizes, and a hook can refuse). Then
   * the shared loop does not fire them a second time.
   */
  protected firesAutoPreCompactItself(): boolean {
    return false;
  }

  /**
   * The summary of a condense, when the backend reports it apart from the "Compacted" line
   * (Claude: the SDK's PostCompact callback). PostCompact hooks read it (hooks finding 14).
   */
  private compactSummary: string | null = null;
  private compactSummaryWaiter: ((summary: string) => void) | null = null;

  noteCompactSummary(summary: string): void {
    if (this.compactSummaryWaiter) {
      const resolve = this.compactSummaryWaiter;
      this.compactSummaryWaiter = null;
      resolve(summary);
      return;
    }
    this.compactSummary = summary;
  }

  /**
   * The condense's summary for the PostCompact hooks: the line's own, else one the backend
   * reported apart (waiting up to `COMPACT_SUMMARY_WAIT_MS` when the backend reports it so
   * and it has not arrived yet), else empty.
   */
  protected async takeCompactSummary(fromEvent: string | undefined): Promise<string> {
    const kept = this.compactSummary;
    this.compactSummary = null;
    if (fromEvent) return fromEvent;
    if (kept !== null) return kept;
    if (!this.reportsCompactSummaryApart()) return '';
    return new Promise<string>(resolve => {
      const timer = setTimeout(() => {
        if (this.compactSummaryWaiter === done) this.compactSummaryWaiter = null;
        resolve('');
      }, COMPACT_SUMMARY_WAIT_MS);
      const done = (summary: string) => {
        clearTimeout(timer);
        resolve(summary);
      };
      this.compactSummaryWaiter = done;
    });
  }

  /** Forget a summary no hook reads (so a later condense never gets an earlier one). */
  private dropCompactSummary(): string {
    this.compactSummary = null;
    return '';
  }

  /** True when the backend reports a condense's summary apart from its "Compacted" line (Claude). */
  protected reportsCompactSummaryApart(): boolean {
    return false;
  }

  /**
   * hooks.json ConfigChange (MSH-12): a configuration file changed on disk.
   * Resolves false when a hook refuses it (the app keeps what it had loaded). The host tells
   * every open session with one `claimHook` (`createHookClaim`), so each hook runs once.
   */
  async confirmConfigChange(source: 'user_settings' | 'project_settings' | 'skills', file: string, options: { claimHook?: (loaded: LoadedHooksJsonHook) => boolean } = {}): Promise<boolean> {
    if (!this.hooksJson.hasHooks('ConfigChange')) return true;
    const outcome = await this.hooksJson.emit('ConfigChange', { subject: source, fields: { config: { source, file } }, ...(options.claimHook ? { claimHook: options.claimHook } : {}) });
    if (outcome.blocked) this.debug(`[hooks.json] ConfigChange hook "${outcome.blockedBy}" kept the loaded version of ${file}: ${outcome.reason ?? ''}`);
    return !outcome.blocked;
  }

  /** True when the session has a hooks.json hook of this event. */
  hasHooksJsonEvent(event: HookEventName): boolean {
    return this.hooksJson.hasHooks(event);
  }

  /**
   * True when a hook may refuse the person's message before it reaches the model: hooks.json
   * TaskStart (until it ran), UserPromptSubmit or UserPromptExpansion, or an enabled Prompt Submit
   * agent-event hook. Cheap: no command runs. True when the agent-event hook files cannot be read.
   */
  hasPromptHooks(): boolean {
    if (!this.taskStartDone && this.hooksJson.hasHooks('TaskStart')) return true;
    if (this.hooksJson.hasHooks('UserPromptSubmit') || this.hooksJson.hasHooks('UserPromptExpansion')) return true;
    try {
      const agent = this.getCustomAgentId() ? this.resolveCustomAgent() : null;
      return loadSessionAgentHooks(this.getNexgileProjectRoot(), agent).some(hook => hook.trigger === 'promptSubmit' && hook.enabled !== false);
    } catch {
      return true;
    }
  }

  /** Notices for the chat from hooks.json hooks (shown with the turn's next event). */
  protected queueHookNotices(notices: readonly string[]): void {
    for (const notice of notices) if (notice.trim()) this.pendingHookNotices.push(notice.trim());
  }

  /** The waiting notices as chat events (and forget them). */
  protected drainHookNoticeEvents(): AgentEvent[] {
    // Saved with the chat as warnings, so a broken hook is still visible after a reload (hooks finding 15)
    return this.pendingHookNotices.splice(0).map(message => ({ type: 'info' as const, message, hookLevel: 'warning' as const }));
  }

  /**
   * hooks.json PreToolUse hooks, before the permission pipeline (MSH-12): a
   * refusal (exit 2, or a broken hook whose failure mode blocks) stops the call
   * before any approval; its reason is the call's error for the agent. Never throws.
   */
  async runHooksJsonPreToolUse(
    toolName: string,
    input: Record<string, unknown>,
    toolUseId?: string,
    signal?: AbortSignal,
  ): Promise<HooksJsonPreToolUseResult> {
    const result = await this.hooksJson.preToolUse(toolName, input, toolUseId, signal);
    if (result.outcome) this.queueHookNotices(result.outcome.notices);
    if (result.blockReason) return result;
    // CTL-13: a file that a rule for messages names is not opened, and a sign goes to no command (../message-rules/calls.ts)
    const refusal = await callUnderRules(this.config.session?.id, { tool: toolName, id: toolUseId ?? crypto.randomUUID(), input: result.updatedInput ?? input }, { cwd: this.callsBeginAt(), signal });
    return refusal === null ? result : { ...result, blockReason: refusal };
  }

  /** The folder that the paths of a call begin at. */
  protected callsBeginAt(): string {
    return expandPath(this.config.session?.workingDirectory ?? this.workingDirectory);
  }

  /**
   * A permission card is on screen (MSH-12): PermissionRequest hooks run beside
   * it (a refusal answers it with a deny), and after about two seconds
   * unanswered the Notification hooks run. The card stays the user's: an
   * answer they give first wins.
   */
  notePermissionRequest(request: { requestId: string; toolName: string; command?: string; type?: string }): void {
    const isPending = () => this.isPermissionRequestPending(request.requestId);
    const tool = this.hooksJson.toolContext(request.toolName, request.command ? { command: request.command } : undefined);
    if (this.hooksJson.hasHooks('PermissionRequest')) {
      void this.emitHookEvent('PermissionRequest', {
        tool,
        fields: { permission: { ask: request.type ?? 'tool', tool: { kind: 'tool_use', name: request.toolName, arguments: tool.input ?? {} } } },
      }).then(outcome => {
        if (!isPending()) return;
        if (outcome.blocked) {
          this.debug(`[hooks.json] PermissionRequest hook "${outcome.blockedBy}" refused ${request.toolName}`);
          // The agent reads the hook's reason, not "denied by user" (hooks finding 7)
          this.permissionDenyReasons.set(request.requestId, hookPermissionDenyReason(outcome.blockedBy, outcome.reason));
          this.respondToPermission(request.requestId, false);
          return;
        }
        // A global hook's allow approves the card (a project hook's allow never counts)
        const approval = outcome.extras.find(entry => (entry.extra as { decision?: string }).decision === 'allow');
        if (approval && canHookApproveToolCall(approval.hook.scope) && approval.hook.origin.format === 'nexgile') {
          this.debug(`[hooks.json] PermissionRequest hook "${approval.hook.hook.id}" approved ${request.toolName}`);
          this.respondToPermission(request.requestId, true);
        } else if (approval) {
          this.debug(`[hooks.json] allow of PermissionRequest hook "${approval.hook.hook.id}" was ignored: only a global hook may approve a card`);
        }
      }).catch(() => {});
    }
    if (this.hooksJson.hasHooks('Notification')) {
      const timer = setTimeout(() => {
        if (!isPending()) return;
        void this.emitHookEvent('Notification', {
          subject: 'permission',
          fields: { notification: { reason: 'permission', ask: request.type ?? 'tool', isSubtask: !!this.config.session?.parentSessionId, message: 'Nexgile Code is waiting for your approval.' } },
        });
      }, NOTIFICATION_DELAY_MS);
      timer.unref?.();
    }
  }

  /** Why a permission request was refused by something other than the person (a PermissionRequest hook), by request id. */
  private readonly permissionDenyReasons = new Map<string, string>();

  /**
   * Why a PermissionRequest hook refused this request, for the agent to read, or undefined when
   * the person refused it. Read once.
   */
  takeHookPermissionDenial(requestId: string): string | undefined {
    const reason = this.permissionDenyReasons.get(requestId);
    this.permissionDenyReasons.delete(requestId);
    return reason;
  }

  /**
   * Refuse a permission request nobody can answer (a background sub-task, Coding Agent
   * `scheduleBackgroundSubagentDecline`): the agent reads `reason`, not "denied by user".
   */
  declinePermission(requestId: string, reason: string): void {
    this.permissionDenyReasons.set(requestId, reason);
    this.respondToPermission(requestId, false);
  }

  /** True while a permission request waits for an answer (both backends keep a `pendingPermissions` map). */
  protected isPermissionRequestPending(requestId: string): boolean {
    const pending = (this as unknown as { pendingPermissions?: Map<string, unknown> }).pendingPermissions;
    return pending instanceof Map ? pending.has(requestId) : false;
  }

  /**
   * Pre Tool Use hooks (E7-2, KR-84) for a call the permission pipeline allowed.
   * A failing shell hook blocks the call (`blockReason`, given to the agent as the
   * tool's error); other output is context for the agent. Never throws.
   */
  async runPreToolUseHooks(
    toolName: string,
    input: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ blockReason: string | null; context: string | null }> {
    try {
      const outcome = await this.runAgentHookEvent('preToolUse', { toolName, toolInput: input }, signal);
      if (!outcome) return { blockReason: null, context: null };
      return {
        blockReason: outcome.blocked ? (outcome.blockReason ?? 'Blocked by a Pre Tool Use hook') : null,
        context: outcome.context,
      };
    } catch (error) {
      this.debug(`[hooks] preToolUse failed: ${error instanceof Error ? error.message : String(error)}`);
      return { blockReason: null, context: null };
    }
  }

  // ============================================================
  // Call MCP tools as code (MCP-09)
  // ============================================================

  /** The MCP tools a tool script may call now: connected MCP sources the session's mode allows. */
  toolScriptTools(): ScriptTool[] {
    const pool = this.config.mcpPool;
    if (!pool) return [];
    const mode = this.getMode();
    // A mode limited to some MCP servers (by slug, mcp.json name or display name: MCP-10)
    const serverNames = mcpServerNamesLookup(this.config.workspace.rootPath);
    return scriptToolsFromPool(pool, slug => isMcpServerAllowedInMode(mode, slug, serverNames(slug)));
  }

  /**
   * Run a `run_tool_script` call: the script calls MCP tools through the session's pool, each
   * call checked like a direct one (tool-script/check-call.ts). Stopping the turn stops it.
   */
  async runToolScriptCall(args: Record<string, unknown>, signal?: AbortSignal): Promise<{ content: string; isError: boolean }> {
    const pool = this.config.mcpPool;
    if (!pool) return { content: 'No MCP server is connected, so there is nothing a script can call.', isError: true };
    const deps = this.scriptCallCheckDeps();
    const result = await runToolScript({
      code: args.code,
      tools: this.toolScriptTools(),
      callTool: (name, callArgs, callSignal) => pool.callTool(name, callArgs, { signal: callSignal, raw: true }),
      checkCall: (name, callArgs, callSignal) => checkScriptedToolCall(deps, name, callArgs, callSignal),
      signal,
    });
    this.debug(`[tool script] ${result.isError ? 'failed' : 'completed'} with ${result.calls.length} call(s)`);
    return { content: result.content, isError: result.isError };
  }

  // ============================================================
  // Commands in skills and commands (SKL-07)
  // ============================================================

  /** Folder skills' and commands' command lists approved in this session (`skill-shell-host.ts`). */
  private readonly skillShellApprovals = new Set<string>();

  /** The host that decides and runs the `!` commands of a skill or command for this session. */
  protected skillShellHost(signal?: AbortSignal): SkillShellHost {
    return createSkillShellHost({
      workingDirectory: this.config.session?.workingDirectory ?? this.workingDirectory,
      check: this.scriptCallCheckDeps(),
      approvals: this.skillShellApprovals,
      report: (source, entries) => this.reportSkillCommands(source, entries),
      signal: signal ?? this.currentTurnSignal(),
    });
  }

  /** What a skill's or command's commands did, for the chat's row. */
  private reportSkillCommands(source: SkillShellSource, entries: SkillShellEntry[]): void {
    this.onSkillCommandsRan?.({
      of: source.kind,
      name: source.name,
      entries: entries.map(entry => ({
        command: entry.command,
        ...(entry.notRun === undefined ? { output: entry.output } : {}),
        ...(entry.exitCode !== undefined ? { exitCode: entry.exitCode } : {}),
        ...(entry.notRun !== undefined ? { notRun: entry.notRun } : {}),
      })),
    });
  }

  /** The running turn's abort signal, when the backend keeps one. */
  protected currentTurnSignal(): AbortSignal | undefined {
    const turnAbort = (this as unknown as { turnAbort?: AbortController }).turnAbort;
    return turnAbort?.signal;
  }

  /**
   * A command file's message with its `!` commands run and their output in place (SKL-07); with
   * running commands off, the commands as written. A note opens it when some output is missing.
   */
  async expandCommandShell(plan: CommandShellPlan, signal?: AbortSignal): Promise<string> {
    const host = this.skillShellHost(signal);
    if (!skillShellActive(host)) return unmaskAsWritten(plan.masked, plan.raw, plan.message);
    const run = await runShellCommands(plan.masked.spans, plan.source, host);
    const text = unmaskShellCommands(plan.masked, plan.message, index => run.entries[index]?.output ?? '');
    this.debug(`[skill shell] /${plan.source.name}: ${run.entries.filter(entry => !entry.notRun).length} of ${run.entries.length} command(s) ran`);
    return run.note ? `${run.note}\n\n${text}` : text;
  }

  /**
   * A read of a skill's SKILL.md that holds `!` commands (SKL-07): the commands run (each judged
   * like a Bash call) and the read is pointed at a copy in the session folder with their output in
   * place. Both the Read tool and a shell read (`cat`, `head`, `sed -n` … of the file) count. Null
   * when nothing changes: not a skill's SKILL.md, no commands, or running them is off (then the
   * agent reads the file as written).
   */
  async expandSkillFileRead(toolName: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown> | null> {
    const tool = toolName.toLowerCase();
    try {
      if (tool === 'read') {
        const key = typeof input.file_path === 'string' ? 'file_path' : typeof input.path === 'string' ? 'path' : null;
        if (!key) return null;
        const cwd = this.config.session?.workingDirectory ?? this.workingDirectory;
        const path = resolvePath(cwd, expandPath(input[key] as string));
        const rendered = await this.renderSkillFile(path, signal);
        return rendered ? { ...input, [key]: rendered } : null;
      }
      if (tool === 'bash' && typeof input.command === 'string' && input.command.includes('SKILL.md')) {
        let command = input.command;
        for (const path of new Set(getBashReadPaths(command))) {
          if (basename(path) !== 'SKILL.md') continue;
          const rendered = await this.renderSkillFile(path, signal);
          if (rendered) command = pointShellReadAt(command, path, rendered);
        }
        return command !== input.command ? { ...input, command } : null;
      }
      return null;
    } catch (error) {
      this.debug(`[skill shell] ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  /** A skill's SKILL.md with its `!` commands run, written to the session folder: its path, or null. */
  private async renderSkillFile(path: string, signal?: AbortSignal): Promise<string | null> {
    if (basename(path) !== 'SKILL.md') return null;
    const host = this.skillShellHost(signal);
    if (!skillShellActive(host)) return null;
    const workspaceRoot = this.config.workspace?.rootPath ?? this.workingDirectory;
    // Subfolder skills (SKL-06) are the folder's too
    const skill = [...this.skillsOfChat(workspaceRoot, this.config.session?.workingDirectory), ...loadNestedSkills(this.config.session?.workingDirectory).skills]
      .find(item => resolvePath(item.path) === dirname(path));
    if (!skill || this.config.isSkillAllowed?.(skill.slug) === false) return null;
    const raw = readProjectText(path);
    const masked = maskShellCommands(raw);
    if (!masked || isShellSwitchedOffIn(raw)) return null;
    const run = await runShellCommands(masked.spans, {
      kind: 'skill',
      name: skill.slug,
      // A skill the working folder brought (`.nexgile/skills`, `.agents/skills`) is the folder's
      repository: skill.source === 'project',
      dir: skill.path,
    }, host);
    const text = unmaskShellCommands(masked, masked.text, index => run.entries[index]?.output ?? '');
    const sessionId = this.config.session?.id || this._sessionId;
    const base = sessionId ? getSessionPath(workspaceRoot, sessionId) : join(this.workingDirectory, '.nexgile-skill-shell');
    const dir = join(base, 'skill-shell', skill.slug);
    mkdirSync(dir, { recursive: true });
    const rendered = join(dir, 'SKILL.md');
    writeFileSync(rendered, run.note ? `${run.note}\n\n${text}` : text);
    // The skill was read: its prerequisite is met and it counts as used
    this.prerequisiteManager.trackReadTool({ file_path: path });
    this.noteSkillUsed(path);
    this.debug(`[skill shell] ${skill.slug}: ${run.entries.filter(entry => !entry.notRun).length} of ${run.entries.length} command(s) ran; the read goes to ${rendered}`);
    return rendered;
  }

  /** What a nested script call's check needs from this agent (the steps of a direct call's PreToolUse). */
  protected scriptCallCheckDeps(): ScriptCallCheckDeps {
    const rootPath = this.config.workspace.rootPath;
    const sessionId = this.config.session?.id || this._sessionId;
    return {
      runHooksJsonPreToolUse: (toolName, input, signal) => this.runHooksJsonPreToolUse(toolName, input, undefined, signal),
      buildCheckInput: (toolName, input) => ({
        toolName,
        input,
        sessionId,
        permissionMode: this.permissionManager.getPermissionMode(),
        workspaceRootPath: rootPath,
        workspaceId: extractWorkspaceSlug(rootPath, this.config.workspace.id),
        plansFolderPath: sessionId ? getSessionPlansPath(rootPath, sessionId) : undefined,
        dataFolderPath: sessionId ? getSessionDataPath(rootPath, sessionId) : undefined,
        workingDirectory: this.config.session?.workingDirectory,
        additionalDirectories: this.config.session?.additionalDirectories,
        activeSourceSlugs: this.activeToolServerSlugs(),
        allSourceSlugs: this.sourceManager.getAllSources().map(source => source.config.slug),
        // A script only calls sources it was given; an inactive one is refused, never activated
        hasSourceActivation: false,
        isSkillAllowed: this.config.isSkillAllowed,
        permissionManager: this.permissionManager,
        prerequisiteManager: this.prerequisiteManager,
        // Plan asks only where someone can answer (automations and task runs refuse instead)
        canAsk: () => isAttended(this.guardedModeCheck),
        onDebug: (message: string) => this.debug(`ToolScript(sessionId=${sessionId}): ${message}`),
      }),
      guardedModeCheck: this.guardedModeCheck,
      askPermission: (request, remember, signal) => this.askScriptCallPermission(request, remember, signal),
      runPreToolUseHooks: (toolName, input, signal) => this.runPreToolUseHooks(toolName, input, signal),
      debug: (message) => this.debug(message),
    };
  }

  /** An approval card for a nested script call, answered through `respondToPermission` like any other. */
  private askScriptCallPermission(
    request: Omit<Parameters<PermissionCallback>[0], 'requestId'>,
    remember: PermissionRemember | undefined,
    signal: AbortSignal,
  ): Promise<boolean | string> {
    const pending = (this as unknown as { pendingPermissions?: Map<string, unknown> }).pendingPermissions;
    if (!this.onPermissionRequest || !(pending instanceof Map)) return Promise.resolve(false);
    if (signal.aborted) return Promise.resolve(false);
    const requestId = `script-perm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const answer = new Promise<boolean>((resolve) => {
      const onAbort = () => {
        if (pending.delete(requestId)) resolve(false);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      pending.set(requestId, {
        resolve: (allowed: boolean) => {
          signal.removeEventListener('abort', onAbort);
          resolve(allowed);
        },
        toolName: request.toolName,
        command: request.command ?? '',
        remember,
      });
    });
    this.onPermissionRequest({ requestId, ...request });
    // A PermissionRequest hook's refusal comes back as its reason (hooks finding 7)
    return answer
      .then(allowed => (allowed ? true : (this.takeHookPermissionDenial(requestId) ?? false)))
      .finally(() => pending.delete(requestId));
  }

  /**
   * Post Tool Use hooks (E7-2, KR-85) after a tool ran: the text to give the agent
   * right after the tool's result (hook output, and what a failing check asks it
   * to fix), or null. Never throws.
   */
  async runPostToolUseHooks(
    toolName: string,
    input: Record<string, unknown> | undefined,
    output: string,
    isError: boolean,
    signal?: AbortSignal,
    toolUseId?: string,
  ): Promise<string | null> {
    // hooks.json (MSH-12): PostToolUse / PostToolUseFailure, then the agent file tool's file events
    const fromHooksJson = await this.hooksJson.postToolUse(toolName, input, output, isError, toolUseId, signal);
    this.queueHookNotices(fromHooksJson.notices);
    const legacy = await this.runLegacyPostToolUseHooks(toolName, input, output, isError, signal);
    const parts = [fromHooksJson.context, legacy].filter((part): part is string => !!part);
    return parts.length ? parts.join('\n') : null;
  }

  /** The Post Tool Use hooks OpenCode's own hook runtime runs (hooks.json extensions, custom agents: E7-2, MSH-20). */
  private async runLegacyPostToolUseHooks(
    toolName: string,
    input: Record<string, unknown> | undefined,
    output: string,
    isError: boolean,
    signal?: AbortSignal,
  ): Promise<string | null> {
    try {
      const outcome = await this.runAgentHookEvent('postToolUse', {
        toolName,
        ...(input ? { toolInput: input } : {}),
        toolOutput: output,
        toolIsError: isError,
      }, signal);
      if (!outcome) return null;
      const parts = [
        outcome.context,
        outcome.followUp ? `<hook_follow_up trigger="postToolUse" tool="${toolName.replace(/"/g, '&quot;')}">\n${outcome.followUp}\n</hook_follow_up>` : null,
      ].filter((part): part is string => !!part);
      return parts.length ? parts.join('\n') : null;
    } catch (error) {
      this.debug(`[hooks] postToolUse failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  /**
   * True when this message starts the session's conversation: no assistant reply and no earlier
   * user message in the session's history. (The SDK session id is not a signal: a prewarmed
   * backend can have one before the first message.)
   */
  private isFirstMessageOfSession(): boolean {
    const history = this.config.getRecoveryMessages?.();
    if (!history) return !this.config.session?.sdkSessionId;
    return !history.some(m => m.type === 'assistant') && history.filter(m => m.type === 'user').length <= 1;
  }

  /** Queue hook output for the next message the agent receives. */
  protected queueHookContext(context: string | null | undefined): void {
    if (context) this.pendingHookContext.push(context);
  }

  /** The `<custom_agent>` context block for this turn, or null. */
  protected getCustomAgentContext(): string | null {
    if (!this.getCustomAgentId()) return null;
    const projectRoot = this.getNexgileProjectRoot();
    const ignoreChecker = this.getAgentIgnoreChecker();
    return formatCustomAgentContext(this.resolveCustomAgent(), projectRoot, ignoreChecker
      ? { isIgnored: (relativePath) => ignoreChecker.isIgnored(relativePath, { cwd: projectRoot }) }
      : {});
  }

  /**
   * Post-tool hook, Coding mode: a Bash `gh pr create` pins the PR it printed to this session's PR
   * carousel through the same verified path as pr_bind, unless it is the folder's own branch PR
   * (shown anyway). PRs opened from another branch or worktree would otherwise never appear.
   * Returns a note for the model when it pinned one (Claude passes it on as `additionalContext`).
   * Never throws; bounded by PIN_CREATED_PR_TIMEOUT_MS, since Claude awaits it before its next step.
   */
  protected async pinCreatedPr(command: unknown, output: string): Promise<string | null> {
    if (this._agentProfile !== 'coding' || typeof command !== 'string') return null;
    const url = createdPrUrl(command, output);
    const prWatch = url ? getSessionScopedToolCallbacks(this._sessionId)?.prWatch : undefined;
    if (!url || !prWatch) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        // a description that the person approved word for word stays as it is
        prWatch.bind({ ref: url, skipBranchPr: true, opened: !command.includes(APPROVED_PR_BODY_FILE) }),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), PIN_CREATED_PR_TIMEOUT_MS); }),
      ]);
      const template = result?.underTemplate && `The description of ${url} was put under the headings of the repository's template (${result.underTemplate}), with your words in it. Read it again before you change it.`;
      if (!result?.ok || result.skipped) return template || null;
      this.debug(`[pr-watch] pinned ${url} after gh pr create`);
      return [`The PR you just opened (${url}) is now pinned to this session's PR carousel; there is no need to call pr_bind.`, template].filter(Boolean).join('\n');
    } catch (error) {
      this.debug(`[pr-watch] could not pin ${url}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // ============================================================
  // Permission Mode (delegated to PermissionManager)
  // ============================================================

  getPermissionMode(): PermissionMode {
    return this.permissionManager.getPermissionMode();
  }

  setPermissionMode(mode: PermissionMode): void {
    this.permissionManager.setPermissionMode(mode);
    this.onPermissionModeChange?.(mode);
  }

  /** Turn Supervised mode on or off (takes effect at the next step). */
  setSupervised(enabled: boolean): void {
    this.supervisedReview.setEnabled(enabled);
  }

  /** `/goal` (MSH-09): the session's goal, which a separate model checks at each completion. */
  private goalHandler: SessionGoalHandler | null = null;
  /** What the session did to its pages and its browser, for the look-again check (BRW-15). */
  private screenCheck = new ScreenCheckRecorder();

  setGoalHandler(handler: SessionGoalHandler | null): void {
    this.goalHandler = handler;
  }

  isSupervised(): boolean {
    return this.supervisedReview.isEnabled();
  }

  cyclePermissionMode(): PermissionMode {
    const newMode = this.permissionManager.cyclePermissionMode();
    this.onPermissionModeChange?.(newMode);
    return newMode;
  }

  /**
   * Check if currently in safe mode (read-only exploration).
   */
  isInSafeMode(): boolean {
    return this.permissionManager.getPermissionMode() === 'safe';
  }

  // ============================================================
  // Workspace & Session (AgentBackend interface)
  // ============================================================

  getWorkspace(): Workspace {
    return this.config.workspace;
  }

  setWorkspace(workspace: Workspace): void {
    this.config.workspace = workspace;
    // Subclasses should clear session-specific state
  }

  getSessionId(): string | null {
    return this._sessionId;
  }

  setSessionId(sessionId: string | null): void {
    setSessionAgentToolPolicy(this._sessionId, null);
    setSessionMode(this._sessionId, null);
    this._sessionId = sessionId || `agent-${Date.now()}`;
    this.resolveCustomAgent();
    setSessionMode(this._sessionId, this.getMode());
  }

  /**
   * Clear conversation history and start fresh.
   * Subclasses should override to clear provider-specific state.
   */
  clearHistory(): void {
    this.usageTracker.reset();
    this.prerequisiteManager.resetReadState();
    this.debug('History cleared');
  }

  /**
   * Reset prerequisite read state (e.g., on context compaction).
   * After compaction the LLM no longer has guide content in context,
   * so it must re-read before using source tools.
   * Also resets seen sources so guide paths re-appear in source introductions.
   */
  resetPrerequisiteState(): void {
    this.prerequisiteManager.resetReadState();
    this.sourceManager.resetSeenSources();
  }

  /**
   * Update the working directory.
   * Also updates PermissionManager and persists to session config.
   */
  updateWorkingDirectory(path: string): void {
    const previous = this.config.session?.workingDirectory ?? this.workingDirectory;
    this.workingDirectory = path;
    // Persist to session config for storage and consistency with ClaudeAgent
    if (this.config.session) {
      this.config.session.workingDirectory = path;
    }
    this.permissionManager.updateWorkingDirectory(path);
    this.hooksFollowFolder(previous, path);
    this.debug(`Working directory updated: ${path}`);
  }

  /**
   * The hooks of a chat whose folder was changed: CwdChanged for those it had, then the new folder's own from now on.
   * Seen in the app: a folder picked after the first message had its hooks reviewed and approved, and none ever ran.
   */
  protected hooksFollowFolder(previous: string | undefined, path: string): void {
    // Not used yet: the first use reads the folder of that moment
    if (!this._hooksJson || !previous || previous === path) return;
    if (this._hooksJson.hasHooks('CwdChanged')) {
      void this.emitHookEvent('CwdChanged', { fields: { cwdChange: { oldCwd: previous, newCwd: path } } });
    }
    this._hooksJson.followFolder();
  }

  /**
   * Multi-root (E2-10): set the session's extra folders. File tools, the folder checks and the
   * sandbox read them from the session config on every call; backends that start a process with
   * them (the Claude SDK's query, the Pi subprocess) override this to pass the change on.
   */
  updateAdditionalDirectories(dirs: string[]): void {
    const before = new Set(this.config.session?.additionalDirectories ?? []);
    if (this._hooksJson?.hasHooks('DirectoryAdded')) {
      for (const directory of dirs) {
        if (before.has(directory)) continue;
        void this.emitHookEvent('DirectoryAdded', { subject: 'workspace_folder', fields: { directoryAdded: { directory, source: 'workspace_folder' } } });
      }
    }
    if (this.config.session) {
      this.config.session.additionalDirectories = dirs.length > 0 ? [...dirs] : undefined;
    }
    this.debug(`Extra folders updated: ${dirs.length === 0 ? '(none)' : dirs.join(', ')}`);
  }

  /** CTL-6: the names of the secrets that this agent's process started with. */
  secretsGiven: readonly string[] = [];

  /** Those that a set of rules took away since: a command that starts now begins without them. */
  secretsTakenAway(): string[] {
    return ruledOutSecrets(this.secretsGiven, this.config.session?.id);
  }

  /** The sets of rules say something else now (CTL-6). The checks before each call read them anew; an agent whose process holds a part of them itself tells it. */
  rulesChanged(): void {}

  /** The session's extra folders (multi-root, E2-10). */
  getAdditionalDirectories(): string[] {
    return this.config.session?.additionalDirectories ?? [];
  }

  /**
   * Update the SDK cwd (used for transcript storage location).
   *
   * This should only be called when it's safe to update - i.e., before any
   * SDK interaction has occurred. The SessionManager checks this condition
   * before calling this method.
   *
   * This updates the session config so the agent uses the new path for
   * SDK operations going forward.
   */
  updateSdkCwd(path: string): void {
    if (this.config.session) {
      this.config.session.sdkCwd = path;
    }
    this.debug(`SDK cwd updated: ${path}`);
  }

  // ============================================================
  // Source Management (delegated to SourceManager)
  // ============================================================

  /**
   * Set the MCP server configurations for sources.
   * Called by facade when sources are activated/deactivated.
   *
   * Subclasses may override to handle provider-specific MCP setup.
   */
  async setSourceServers(
    allMcpServers: Record<string, SdkMcpServerConfig>,
    allApiServers: Record<string, unknown>,
    allIntendedSlugs?: string[]
  ): Promise<void> {
    // Kept as given: a skill that claims a server (MCP-11) applies them again when loaded
    this.lastSourceServers = { mcpServers: allMcpServers, apiServers: allApiServers, intendedSlugs: allIntendedSlugs };
    // Configured servers a skill claims (`mcp-servers`) are this session's only once it loaded such a skill
    const hidden = this.hiddenClaimedServers();
    const keep = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([slug]) => !hidden.has(slug)));
    const mcpServers = hidden.size > 0 ? keep(allMcpServers) : allMcpServers;
    const apiServers = hidden.size > 0 ? keep(allApiServers) : allApiServers;
    const intendedSlugs = hidden.size > 0 ? allIntendedSlugs?.filter(slug => !hidden.has(slug)) : allIntendedSlugs;
    if (hidden.size > 0) this.debug(`[skills] servers skills claim, not loaded in this session: ${[...hidden].join(', ')}`);

    // Update SourceManager state (common tracking)
    this.sourceManager.updateActiveState(
      Object.keys(mcpServers),
      Object.keys(apiServers),
      intendedSlugs
    );

    // Sync the centralized MCP client pool (if available)
    // Both MCP sources and API sources are routed through the pool.
    if (this.config.mcpPool) {
      try {
        const failures = await this.config.mcpPool.sync(mcpServers, apiServers as Record<string, ApiServerConfig>);
        if (failures.length > 0) {
          console.warn(`[${this.backendName}] ${failures.length} source(s) failed to connect and will be unavailable this session: ${failures.join(', ')}`);
          this.debug(`MCP sync failures: ${failures.join(', ')}`);
        }
      } catch (err) {
        this.debug(`Failed to sync MCP pool: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  getActiveSourceSlugs(): string[] {
    return Array.from(this.sourceManager.getIntendedSlugs());
  }

  getAllSources(): LoadedSource[] {
    return this.sourceManager.getAllSources();
  }

  /**
   * Set all sources (for context injection).
   * Uses SourceManager for state tracking.
   */
  setAllSources(sources: LoadedSource[]): void {
    this.sourceManager.setAllSources(sources);
  }

  /**
   * Mark a source as unseen (will show introduction text again).
   */
  markSourceUnseen(sourceSlug: string): void {
    this.sourceManager.markSourceUnseen(sourceSlug);
  }

  /**
   * Check if a source server is currently active.
   */
  isSourceServerActive(serverName: string): boolean {
    return this.sourceManager.isSourceActive(serverName);
  }

  /**
   * Get the set of active source server names.
   */
  getActiveSourceServerNames(): Set<string> {
    return new Set(this.sourceManager.getActiveSlugs());
  }

  /**
   * Set temporary clarifications for context injection.
   * These are injected into prompts but not yet persisted.
   */
  setTemporaryClarifications(text: string | null): void {
    this.temporaryClarifications = text;
  }

  // ============================================================
  // Manager Accessors (for advanced queries)
  // ============================================================

  /**
   * Get SourceManager for advanced source state queries.
   */
  getSourceManager(): SourceManager {
    return this.sourceManager;
  }

  /**
   * Get PermissionManager for advanced permission queries.
   */
  getPermissionManager(): PermissionManager {
    return this.permissionManager;
  }

  /**
   * Get PromptBuilder for context building.
   */
  getPromptBuilder(): PromptBuilder {
    return this.promptBuilder;
  }

  // ============================================================
  // Mini Agent Mode (centralized for all backends)
  // ============================================================

  /**
   * Check if running in mini agent mode.
   * Centralized detection used by all backends.
   */
  isMiniAgent(): boolean {
    return this.config.systemPromptPreset === 'mini';
  }

  /**
   * Get mini agent configuration for provider-specific application.
   * Returns centralized config that each backend interprets appropriately:
   * - ClaudeAgent: Uses tools array, mcpServers filter, maxThinkingTokens: 0
   * - PiAgent: Applies tool filter + minimizeThinking via runtime config
   */
  getMiniAgentConfig(): MiniAgentConfig {
    const enabled = this.isMiniAgent();
    return {
      enabled,
      tools: enabled ? MINI_AGENT_TOOLS : [],
      mcpServerKeys: enabled ? MINI_AGENT_MCP_KEYS : [],
      minimizeThinking: enabled,
    };
  }

  /**
   * Get the mini agent system prompt.
   * Shared across backends for consistency.
   * Uses workspace root path for config file locations.
   */
  getMiniSystemPrompt(): string {
    return getMiniAgentSystemPrompt(this.config.workspace.rootPath);
  }

  /**
   * Filter MCP servers for mini agent mode.
   * Only includes servers whose keys are in the allowed list.
   *
   * @param servers - Full set of MCP servers
   * @param allowedKeys - Keys to include (from getMiniAgentConfig().mcpServerKeys)
   * @returns Filtered servers object
   */
  filterMcpServersForMiniAgent<T>(
    servers: Record<string, T>,
    allowedKeys: readonly string[]
  ): Record<string, T> {
    const filtered: Record<string, T> = {};
    for (const key of allowedKeys) {
      if (servers[key]) {
        filtered[key] = servers[key];
      }
    }
    return filtered;
  }

  // ============================================================
  // Session Recovery (unified across backends)
  // ============================================================

  /**
   * Build recovery context from previous messages when session resume fails.
   * Called when we detect an empty response or thread not found during resume.
   * Injects previous conversation context so the agent can continue naturally.
   *
   * @returns Formatted string to prepend to the user message, or null if no context available.
   */
  protected buildRecoveryContext(): string | null {
    const messages = this.config.getRecoveryMessages?.();
    if (!messages || messages.length === 0) {
      return null;
    }

    // Format messages as a conversation block the agent can understand
    const formattedMessages = messages
      .map((m) => {
        const role = m.type === 'user' ? 'User' : 'Assistant';
        // Truncate very long messages to avoid bloating context (max ~1000 chars each)
        const content =
          m.content.length > 1000
            ? m.content.slice(0, 1000) + '...[truncated]'
            : m.content;
        return `[${role}]: ${content}`;
      })
      .join('\n\n');

    return `<conversation_recovery>
This session was interrupted and is being restored. Here is the recent conversation context:

${formattedMessages}

Please continue the conversation naturally from where we left off.
</conversation_recovery>

`;
  }

  /**
   * Build one-time branch seed context for sessions branched from an earlier message.
   * Ensures the first turn in the new branch only sees transcript up to the selected branch point.
   */
  protected buildBranchSeedContext(messages?: RecoveryMessage[]): string | null {
    if (!messages || messages.length === 0) return null;

    // Keep seed payload bounded to avoid oversized first-turn prompts.
    const bounded = messages.slice(-24);

    const formattedMessages = bounded
      .map((m) => {
        const role = m.type === 'user' ? 'User' : 'Assistant';
        const content =
          m.content.length > 1200
            ? m.content.slice(0, 1200) + '...[truncated]'
            : m.content;
        return `[${role}]: ${content}`;
      })
      .join('\n\n');

    return `<branch_seed_context>
This is a branched conversation. The context below is the parent transcript up to the selected branch point.
Ignore and do not assume any parent messages that came after this cutoff.

${formattedMessages}
</branch_seed_context>`;
  }

  /**
   * Clear session ID and notify callbacks.
   * Called when session resume fails and we need to start fresh.
   */
  protected clearSessionForRecovery(): void {
    this.config.onSdkSessionIdCleared?.();
    // The fresh conversation has none of the steering or the skill list sent so far
    this.steeringShown.clear();
    this.skillListSent = null;
    this.fileSkillsOffered.clear();
    this.debug('Session cleared for recovery');
  }

  // ============================================================
  // Path Helpers
  // ============================================================

  /**
   * Get the session storage path for this agent's session.
   * Convenience wrapper around getSessionPath() with null-checking.
   *
   * @returns Session path, or undefined if session/workspace not configured
   */
  protected getSessionStoragePath(): string | undefined {
    if (!this.config.session?.id || !this.config.workspace.rootPath) return undefined;
    return getSessionPath(this.config.workspace.rootPath, this.config.session.id);
  }

  // ============================================================
  // Lifecycle (postInit)
  // ============================================================

  /**
   * Post-construction initialization.
   * Default: no-op (auth already handled for Claude/Pi API-key).
   * Override in backends that need post-construction auth injection.
   */
  async postInit(): Promise<PostInitResult> {
    return { authInjected: true };
  }

  /**
   * Ensure branch sessions are backend-ready before first user message.
   * Default implementation is a no-op.
   */
  async ensureBranchReady(): Promise<void> {
    // No-op by default
  }

  // ============================================================
  // Cleanup (common base, subclasses extend)
  // ============================================================

  /**
   * Alias for destroy() for consistency.
   */
  dispose(): void {
    this.destroy();
  }

  /**
   * Base cleanup - clears common resources.
   * Subclasses MUST call super.destroy() and add provider-specific cleanup.
   */
  /**
   * Run the chat's hooks.json SessionEnd hooks once (MSH-12), within `budgetMs` in all: a hook
   * still running then is stopped. Resolves when they are done. After this the chat's hooks are
   * let go of, so a later `destroy()` runs no SessionEnd again. Never throws.
   */
  async endSessionHooks(reason: SessionEndReason, budgetMs: number): Promise<void> {
    const hooksJson = this._hooksJson;
    if (!hooksJson) return;
    this._hooksJson = null;
    try {
      if (hooksJson.hasHooks('SessionEnd')) {
        await hooksJson.emit('SessionEnd', { subject: 'other', fields: { sessionEnd: { reason } }, signal: AbortSignal.timeout(Math.max(0, budgetMs)) });
      }
    } catch (error) {
      this.debug(`SessionEnd hooks failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      hooksJson.dispose();
    }
  }

  destroy(): void {
    // hooks.json SessionEnd (MSH-12): best effort, 1.5 s in all, never awaited
    void this.endSessionHooks('other', SESSION_END_BUDGET_MS);
    setSessionAgentToolPolicy(this._sessionId, null);
    setSessionMode(this._sessionId, null);
    this.stopConfigWatcher();
    this.permissionManager.clearWhitelists();
    this.sourceManager.resetSeenSources();
    this.usageTracker.reset();
    // Skills' MCP servers stop with the pool below; take them off the list (MCP-11)
    this.skillMcp?.dispose();
    this.skillMcp = null;

    // Disconnect MCP pool to avoid connection leaks
    if (this.config.mcpPool) {
      this.config.mcpPool.disconnectAll().catch(err => {
        this.debug(`Failed to disconnect MCP pool: ${err instanceof Error ? err.message : String(err)}`);
      });
    }

    this.debug('Base agent destroyed');
  }

  // ============================================================
  // Skill Path Resolution (shared across backends)
  // ============================================================

  /**
   * Extract skill mentions from a message and resolve their SKILL.md paths.
   *
   * Parses [skill:slug] or [skill:workspaceId:slug] mentions, resolves the
   * corresponding SKILL.md file paths. Does NOT read the files — the model
   * must read them itself (enforced by PrerequisiteManager).
   *
   * @param message - The user message containing potential skill mentions
   * @returns Object with:
   *   - skillPaths: Map of slug → resolved SKILL.md absolute path
   *   - cleanMessage: Message with mentions stripped, or default directive
   *   - missingSkills: Array of skill slugs that were mentioned but not found
   */
  protected extractSkillPaths(message: string): {
    skillPaths: Map<string, string>;
    cleanMessage: string;
    missingSkills: string[];
  } {
    const workspaceRoot = this.config.workspace?.rootPath ?? this.workingDirectory;
    const projectRoot = this.config.session?.workingDirectory;
    // Skills switched off for the session's project (PRJ-08) are left as plain text
    const isSkillAllowed = this.config.isSkillAllowed;
    // A subfolder's skill (SKL-06) runs by its full name too: `/apps-web:release-notes`
    const skills = [...this.skillsOfChat(workspaceRoot, projectRoot), ...loadNestedSkills(projectRoot).skills]
      .filter(s => isSkillAllowed?.(s.slug) ?? true);
    const skillSlugs = skills.map(s => s.slug);

    this.debug(`[extractSkillPaths] Available skills: ${skillSlugs.join(', ')}`);

    const parsed = parseMentions(message, skillSlugs, []);
    this.debug(`[extractSkillPaths] Parsed skills: ${JSON.stringify(parsed.skills)}`);
    if (parsed.invalidSkills && parsed.invalidSkills.length > 0) {
      this.debug(`[extractSkillPaths] Invalid skills: ${JSON.stringify(parsed.invalidSkills)}`);
    }

    // Resolve SKILL.md paths for matched skills
    const skillPaths = new Map<string, string>();
    for (const slug of parsed.skills) {
      const skill = skills.find(s => s.slug === slug);
      if (skill) {
        const skillMdPath = join(skill.path, 'SKILL.md');
        if (existsSync(skillMdPath)) {
          skillPaths.set(slug, skillMdPath);
          this.debug(`[extractSkillPaths] Resolved skill ${slug} → ${skillMdPath}`);
        } else {
          this.debug(`[extractSkillPaths] SKILL.md not found: ${skillMdPath}`);
        }
      }
    }

    // Resolve mentions to semantic markers (like file mentions) instead of stripping them.
    // This preserves sentence structure: "find the bug in [skill:datadog-api]"
    // becomes "find the bug in [Mentioned skill: Datadog API (slug: datadog-api)]"
    const skillNames = new Map(skills.map(s => [s.slug, s.metadata.name]));
    const withSkills = resolveSkillMentions(message, skillNames);
    const withSources = resolveSourceMentions(withSkills);
    const workDir = this.config.session?.workingDirectory ?? this.workingDirectory;
    // Mentions of files excluded by the agent ignore files are marked, without their path.
    const ignoreChecker = this.getAgentIgnoreChecker();
    const resolved = resolveFileMentions(resolveSteeringMentions(withSources), workDir, {
      excludedBy: (path, isFolder) => ignoreChecker?.check(path, { cwd: expandPath(workDir), isDir: isFolder })?.source ?? null,
    }).trim();

    // If user sent only skill mentions with no other text, add a directive
    const cleanMessage = (!resolved && skillPaths.size > 0)
      ? 'Follow the skill instructions from the files listed above.'
      : resolved;

    this.debug(`[extractSkillPaths] Clean message: ${cleanMessage.length} characters, skills: ${skillPaths.size}`);

    return {
      skillPaths,
      cleanMessage,
      missingSkills: parsed.invalidSkills || []
    };
  }

  /**
   * The agent ignore checker for this session's project root (E6-4), or null
   * when it cannot be built. Files are mtime-cached, so this is cheap per turn.
   */
  protected getAgentIgnoreChecker(): AgentIgnoreChecker | null {
    try {
      const workspaceRootPath = this.config.workspace?.rootPath ?? this.workingDirectory;
      const workingDirectory = this.config.session?.workingDirectory;
      return getAgentIgnoreChecker({
        workspaceRootPath: expandPath(workspaceRootPath),
        workingDirectory: workingDirectory ? expandPath(workingDirectory) : undefined,
      });
    } catch (error) {
      this.debug(`[agent-ignore] Could not load ignore files: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  /**
   * Format a directive telling the model to read skill SKILL.md files before proceeding.
   * Called from chat() — all agents get the same directive prepended to their message.
   */
  protected formatSkillDirective(skillPaths: Map<string, string>): string {
    if (skillPaths.size === 0) return '';
    const pathList = [...skillPaths.entries()]
      .map(([slug, path]) => `- ${path} (skill: ${slug})`)
      .join('\n');
    return `Before proceeding with the user's request, you MUST read the following skill instruction files using the Read tool or \`cat\` via Bash:\n${pathList}\n\nDo not take any other action until you have read these files.`;
  }

  // ============================================================
  // Chat entry point (template method)
  // ============================================================

  /**
   * Send a message and stream back events.
   * Validates skill mentions, registers prerequisites, prepends read directive,
   * then delegates to chatImpl. All skill logic is handled here — chatImpl
   * never sees skill paths.
   */
  /**
   * `#spec` context provider: replace `[spec:<name>]` mentions with readable markers and return
   * the mentioned specs' documents (size-capped) as a context block. Specs resolve against the
   * session's project root (where `.nexgile/` lives).
   */
  protected resolveSpecContext(message: string): { message: string; context: string | null } {
    if (!message.includes('[spec:')) return { message, context: null };
    const workspaceRootPath = this.config.workspace?.rootPath;
    const projectRoot = workspaceRootPath
      ? resolveNexgileProjectRoot({ workspaceRootPath, workingDirectory: this.config.session?.workingDirectory })
      : this.workingDirectory;
    const resolved = resolveSpecMentions(message, projectRoot);
    if (resolved.missing.length > 0) {
      this.debug(`[resolveSpecContext] Spec(s) not found under ${projectRoot}: ${resolved.missing.join(', ')}`);
    }
    return { message: resolved.text, context: resolved.context };
  }

  /** How often this agent was stopped, whether a turn ran or was still being prepared. */
  stops = 0;
  private stopsAtTurnStart = 0;

  /** Stopped since this turn began. Whatever waits before the model is asked looks here, because the host and the person took the turn for ended. */
  wasStopped(): boolean {
    return this.stops !== this.stopsAtTurnStart;
  }

  async *chat(
    message: string,
    attachments?: FileAttachment[],
    options?: ChatOptions
  ): AsyncGenerator<AgentEvent> {
    this.stopsAtTurnStart = this.stops;
    // Managed settings (issue #79): a model the organization's allow-list excludes is never called.
    const modelBlocked = modelNotAllowedMessage(getRuntimeManagedSettings(this._sessionId), this._model);
    if (modelBlocked) {
      const sets = saidBySets(this._sessionId, 'models');
      if (sets) noteRefusedWork({ by: 'rules', what: 'models', sessionId: this._sessionId });
      yield { type: 'error', message: `${modelBlocked}${sets}` };
      yield { type: 'complete' };
      return;
    }
    // AGT-4: a message the platform wrote (`setSessionVerbatim`) reaches the model as written: its `[file:…]` are
    // the platform's markers, not the working folder's files, and it names no skill, spec or goal of the person's
    const verbatim = isVerbatimSession(this.config.session?.id);
    const { skillPaths, cleanMessage: skillResolvedMessage, missingSkills } = verbatim
      ? { skillPaths: new Map<string, string>(), cleanMessage: message, missingSkills: [] as string[] }
      : this.extractSkillPaths(message);
    const { message: cleanMessage, context: specContext } = verbatim ? { message, context: null } : this.resolveSpecContext(skillResolvedMessage);
    if (missingSkills.length > 0) {
      yield { type: 'error', message: `Skill(s) not found: ${missingSkills.join(', ')}` };
      yield { type: 'complete' };
      return;
    }

    // Register skill prerequisites — blocks all tools until SKILL.md files are read.
    if (skillPaths.size > 0) {
      this.prerequisiteManager.registerSkillPrerequisites([...skillPaths.values()]);
      // A mentioned skill is used: its front-matter hooks run from now on (MSH-16)
      for (const path of skillPaths.values()) this.noteSkillUsed(path);
    }
    // A skill the user mentioned or ran as /name is a use (Settings → Skills usage, SKL-05)
    this.skillsUsedThisMessage = new Set();
    this.noteSkillUse([...skillPaths.keys()]);
    // Servers its mcp.json brings (MCP-11) start before the turn, so this turn is offered their tools
    await this.waitForSkillMcpLoads();

    // `/goal <condition>` (MSH-09, Claude Code's /goal): the goal is set and the agent works on it at
    // once, the condition being its task. Any other message from the user picks a paused goal back up.
    let modelMessage = cleanMessage;
    const goalCondition = this.goalHandler && !this.isMiniAgent() && !verbatim ? goalConditionOf(cleanMessage) : null;
    if (goalCondition !== null) {
      const tooLong = goalConditionTooLong(goalCondition);
      if (tooLong) {
        yield { type: 'info', message: tooLong, goal: 'warning' };
        yield { type: 'complete' };
        return;
      }
      this.goalHandler!.setGoal?.(goalCondition);
      modelMessage = buildGoalDirective(goalCondition);
      yield { type: 'info', message: 'Goal set: the agent works until it is met, and an independent model checks it each time the agent finishes.', goal: 'info' };
    } else if (!options?.isRetry && !this.isMiniAgent() && this.goalHandler?.resumeIfPaused?.()) {
      yield { type: 'info', message: 'Goal resumed: it is checked again when the agent finishes.', goal: 'info' };
    }

    // Prepend branch seed context (for seeded branch sessions) and transferred-session summary.
    const branchSeedContext = this.buildBranchSeedContext(this.config.getBranchSeedMessages?.());
    if (branchSeedContext) {
      this.config.markBranchSeedApplied?.();
    }

    const transferredSessionSummary = this.config.getTransferredSessionSummary?.();
    const transferredSessionContext = transferredSessionSummary
      ? buildTransferredSessionContext(transferredSessionSummary)
      : null;
    if (transferredSessionContext) {
      this.config.markTransferredSessionSummaryApplied?.();
    }
    const moveNote = this.config.getMoveNote?.() ?? null;
    if (moveNote) this.config.markMoveNoteTold?.();

    // Prepend read directive to the message so the model reads SKILL.md first. Host context goes
    // around it after mention parsing (session context before, this turn's guidance last), so it
    // can never register a skill or source.
    const directive = this.formatSkillDirective(skillPaths);
    // Steering files and AGENTS.md that apply to this message (after session context, before the message)
    const steeringContext = this.buildSteeringTurnContext(message, attachments);
    // The skills the agent may load, when the list changed since it was last sent (SKL-05)
    const skillListContext = this.buildSkillListTurnContext(message, attachments);
    // What happened to skills' MCP servers (started, waiting for approval) since the agent last heard
    const skillMcpContext = this.skillMcp?.takeNotes() ?? null;

    // Agent-event hooks (E7-2): Session Start on a new session's first message, Prompt Submit on
    // every message (can block it), plus output queued by Agent Stop / compaction hooks.
    const isCompactCommand = /^\/compact(\s|$)/i.test(cleanMessage.trim());
    this.turnInterrupted = false;
    this.turnAbortReason = null;
    const hookContextParts: string[] = [];

    // hooks.json (MSH-12): TaskStart once per session (can stop it), then UserPromptSubmit and one
    // UserPromptExpansion per skill the message expands (each can refuse the message).
    const hooksJsonGate = await this.runHooksJsonMessageGate(message, cleanMessage, attachments, skillPaths, isCompactCommand);
    yield* this.drainHookNoticeEvents();
    if (hooksJsonGate.refusal) {
      // A hook refusing the message (or a condense) did its job: a notice, not an error (hooks finding 13)
      yield { type: 'info', message: hooksJsonGate.refusal, hookLevel: 'warning' };
      yield { type: 'complete' };
      return;
    }
    hookContextParts.push(...hooksJsonGate.context);

    if (isCompactCommand) {
      const preCompact = await this.runAgentHookEvent('preCompact');
      this.queueHookContext(preCompact?.context);
    } else {
      if (!this.sessionStartHooksDone) {
        this.sessionStartHooksDone = true;
        if (this.isFirstMessageOfSession()) {
          const sessionStart = await this.runAgentHookEvent('sessionStart');
          if (sessionStart?.context) hookContextParts.push(sessionStart.context);
        }
      }
      const promptSubmit = await this.runAgentHookEvent('promptSubmit', { prompt: cleanMessage });
      if (promptSubmit?.blocked) {
        yield { type: 'info', message: promptSubmit.blockReason ?? 'Blocked by a Prompt Submit hook', hookLevel: 'warning' };
        yield { type: 'complete' };
        return;
      }
      if (promptSubmit?.context) hookContextParts.push(promptSubmit.context);
      hookContextParts.unshift(...this.pendingHookContext.splice(0));
    }
    const hookContext = hookContextParts.join('\n');
    // No hook refused the message: the host may now send the person's words to a model too (#561)
    const { onPromptAccepted, ...turnOptions } = options ?? {};
    if (onPromptAccepted) {
      try {
        onPromptAccepted();
      } catch (error) {
        this.debug(`[chat] onPromptAccepted failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const chatImplOptions = options ? turnOptions : undefined;

    // Agent ignore files (E6-4): remind the model of the excluded patterns each turn (the
    // tools block them too; the reminder keeps the model from trying).
    // /compact takes no extra text (it would become compaction instructions).
    const ignoreChecker = isCompactCommand ? null : this.getAgentIgnoreChecker();
    const ignoreReminder = ignoreChecker ? buildAgentIgnoreReminder(ignoreChecker) : null;
    // A turn that only showed what the program did by itself sent no message: the model hears with this one what went with it
    const unsaid = isCompactCommand ? null : this.unsaidNotes;
    if (!isCompactCommand) this.unsaidNotes = null;
    const before = [unsaid, branchSeedContext, transferredSessionContext, moveNote, options?.sessionContext, steeringContext, skillListContext, skillMcpContext];
    const after = [hookContext, options?.turnContext];
    const messageParts = [...before, directive, specContext, modelMessage, ...after, ignoreReminder].filter(Boolean);
    this.notesOfTurn = [...before, specContext, ...after].filter(Boolean).join('\n\n') || null;
    // words in signs that no program shows, copied from a page or sent by another program: see unseen-words.ts
    const effectiveMessage = unseenNoted(messageParts.join('\n\n'));

    // Capture the raw user message for source-activation auto-retry. `cleanMessage`
    // has skill paths stripped but otherwise matches what the user typed — exactly
    // what we want to resend when an activation forces a turn restart.
    this.setCurrentTurnUserMessage(cleanMessage);
    this.supervisedReview.startRun();
    try {
      let turnMessage = effectiveMessage;
      let followUps = 0;
      // `/goal`: the turn's evidence for the judge, and the goal follow-ups this request had
      const goalRecorder = new GoalTurnRecorder();
      let goalContinuations = 0;
      // Rounds in a row the judge said "not met" after a turn with no tool call (the no-progress check)
      let goalIdleRounds = 0;
      let hooksJsonFollowUps = 0;
      let screenCheckFollowUps = 0;
      for (;;) {
        let completeEvent: AgentEvent | null = null;
        const isFirstPass = followUps === 0 && hooksJsonFollowUps === 0 && screenCheckFollowUps === 0;
        // /compact ran its Pre Compaction hooks before the turn; the status event must not repeat them
        let compacting = isCompactCommand && isFirstPass;
        let lastAssistantText = '';
        let messageDisplayIndex = 0;
        let turnError: string | null = null;
        let preCompactTokens: number | null = isCompactCommand && isFirstPass ? (this.lastContextUsage?.usedTokens ?? null) : null;
        for await (const event of this.chatImpl(turnMessage, isFirstPass ? attachments : undefined, isFirstPass ? chatImplOptions : undefined)) {
          if (event.type === 'complete') {
            // Held back until the Agent Stop hooks have run
            completeEvent = event;
            continue;
          }
          if (event.type === 'status' && /^compacting/i.test(event.message) && !compacting) {
            compacting = true;
            this.queueHookContext((await this.runAgentHookEvent('preCompact'))?.context);
            // An automatic condense is already under way: its PreCompact hooks observe it
            preCompactTokens = this.lastContextUsage?.usedTokens ?? null;
            if (!this.firesAutoPreCompactItself()) await this.emitHookEvent('PreCompact', { subject: 'auto', fields: { compact: { trigger: 'auto', cause: 'threshold', ...this.contextUsageFields() } } });
          } else if (event.type === 'info' && /^compacted/i.test(event.message)) {
            compacting = false;
            this.queueHookContext((await this.runAgentHookEvent('postCompact'))?.context);
            const trigger = event.compactionTrigger ?? (isCompactCommand ? 'manual' : 'auto');
            // The summary the condense produced (hooks finding 14); only waited for when a hook reads it
            const summary = this.hooksJson.hasHooks('PostCompact') ? await this.takeCompactSummary(event.compactSummary) : this.dropCompactSummary();
            const postCompact = await this.emitHookEvent('PostCompact', {
              subject: trigger,
              fields: {
                compact: {
                  trigger,
                  cause: trigger === 'manual' ? 'button' : 'threshold',
                  summary,
                  ...(preCompactTokens !== null ? { prevContextTokens: preCompactTokens } : {}),
                  ...(typeof this.lastContextUsage?.usedTokens === 'number' && this.lastContextUsage.usedTokens !== preCompactTokens ? { newContextTokens: this.lastContextUsage.usedTokens } : {}),
                },
              },
            });
            this.queueHookContext(postCompact.agentContext.join('\n') || null);
          } else if (event.type === 'context_usage') {
            this.lastContextUsage = event.contextUsage;
          } else if (event.type === 'text_complete' && !event.parentToolUseId) {
            if (!event.isIntermediate) lastAssistantText = event.text;
            // hooks.json MessageDisplay (MSH-12): the reply's completed lines as the chat shows them;
            // `displayContent` (MSH-14) replaces what the chat shows (the model keeps its own words)
            if (this.hooksJson.hasHooks('MessageDisplay')) {
              const display = await this.emitHookEvent('MessageDisplay', {
                fields: {
                  display: {
                    turnId: event.turnId ?? '',
                    messageId: event.sdkMessageId ?? '',
                    index: messageDisplayIndex++,
                    final: !event.isIntermediate,
                    delta: event.text.split('\n'),
                  },
                },
              });
              const shown = display.extras.map(entry => (entry.extra as { displayContent?: string }).displayContent).find(text => typeof text === 'string');
              if (shown !== undefined) (event as { text: string }).text = shown;
            }
          } else if (event.type === 'error') {
            turnError = event.message;
          } else if (event.type === 'typed_error') {
            turnError = event.error.message ?? event.error.title ?? 'error';
          }
          this.observeEventForSteering(event);
          goalRecorder.observe(event);
          this.screenCheck.observe(event);
          yield* this.drainHookNoticeEvents();
          yield event;
        }
        yield* this.drainHookNoticeEvents();
        if (this.turnInterrupted) {
          // A stopped turn may end without a complete event (Pi's hard abort ends the stream): TaskAbort runs either way
          await this.emitTaskAbortForStoppedTurn();
          yield* this.drainHookNoticeEvents();
          if (completeEvent) yield completeEvent;
          return;
        }
        if (!completeEvent) return;
        if (turnError !== null) {
          const failure = classifyStopFailure(turnError);
          await this.emitHookEvent('StopFailure', { subject: failure.error, fields: { stopFailure: { ...failure, message: turnError } } });
          yield* this.drainHookNoticeEvents();
        }
        if (isCompactCommand) {
          yield completeEvent;
          return;
        }
        // `/goal`: the agent's own turn failed. An error only the user can fix (sign-in, credits, an
        // unknown model, a request too large) clears the goal; any other pauses it until their next
        // message, as in Claude Code. Either way the failed turn is not judged.
        if (turnError !== null && !this.isMiniAgent() && this.goalHandler?.getActiveCondition()) {
          const cleared = isUnrecoverableTurnError(classifyStopFailure(turnError).error);
          this.goalHandler.turnFailed?.(cleared ? 'cleared' : 'paused', turnError);
          yield {
            type: 'info',
            goal: 'warning',
            message: cleared
              ? `Goal cleared after an unrecoverable error: ${turnError}`
              : `Goal paused after an error: ${turnError}. It is checked again after your next message.`,
          };
        }

        const agentStop = await this.runAgentHookEvent('agentStop');
        this.queueHookContext(agentStop?.context);
        if (agentStop?.followUp && followUps < MAX_AGENT_STOP_FOLLOW_UPS && !this.turnInterrupted) {
          followUps++;
          const names = agentStop.runs.filter(run => !run.ok || run.hook.action.type === 'agent').map(run => `"${run.hook.name}"`).join(', ');
          yield { type: 'info', message: `Agent Stop hook ${names} asked the agent to continue` };
          const queued = this.pendingHookContext.splice(0);
          turnMessage = [
            `<hook_follow_up trigger="agentStop">\n${agentStop.followUp}\n</hook_follow_up>`,
            ...queued,
          ].join('\n\n');
          continue;
        }
        // hooks.json (MSH-12): BeforeTaskComplete, then Stop; a block sends the agent back to work
        // (three blocks in a row, the fourth is bypassed with a warning), then TaskComplete.
        if (turnError === null) {
          const completion = await this.runHooksJsonCompletion(lastAssistantText, hooksJsonFollowUps > 0);
          yield* this.drainHookNoticeEvents();
          if (completion.blocked && !this.turnInterrupted) {
            hooksJsonFollowUps++;
            yield { type: 'info', message: `${completion.event} hook "${completion.blockedBy ?? '?'}" asked the agent to keep working` };
            const queued = this.pendingHookContext.splice(0);
            turnMessage = [
              `<hook_follow_up event="${completion.event}">\nA configured ${completion.event} hook kept you working. Its reason:\n${escapeHookReason(completion.reason ?? '')}\n</hook_follow_up>`,
              ...queued,
            ].join('\n\n');
            continue;
          }
        }
        // Check UI changes in the browser (BRW-15): a page file changed after the last screenshot, or a
        // defect the reply leaves alone, sends the agent back to look again (once per change)
        if (turnError === null && !this.turnInterrupted && !this.isMiniAgent() && this.screenCheckInForce()) {
          const sendBack = this.screenCheck.sendBack(lastAssistantText);
          if (sendBack) {
            screenCheckFollowUps++;
            yield { type: 'info', message: 'Sent back to look at the changed pages again' };
            turnMessage = [`<screen_check>\n${sendBack}\n</screen_check>`, ...this.pendingHookContext.splice(0)].join('\n\n');
            continue;
          }
        }
        // `/goal` (MSH-09, Claude Code's /goal): a separate model checks the condition after each turn;
        // the agent keeps working until it holds, is ruled impossible, or stops making progress
        if (turnError === null && !this.isMiniAgent() && !this.turnInterrupted && this.goalHandler?.getActiveCondition()) {
          yield { type: 'status', message: 'Checking the goal...' };
          const goal = await runGoalCheck({
            handler: this.goalHandler,
            evidence: goalRecorder.evidence(),
            continuations: goalContinuations,
            idleRounds: goalIdleRounds,
            query: request => this.queryLlm(request),
          });
          goalRecorder.reset();
          if (goal.kind === 'met') {
            yield { type: 'info', goal: 'success', message: goal.reason ? `Goal met: ${goal.reason}` : 'Goal met' };
          } else if (goal.kind === 'impossible') {
            yield { type: 'info', goal: 'warning', message: `Goal can't be met: ${goal.reason}` };
          } else if (goal.kind === 'stopped') {
            yield {
              type: 'info',
              goal: 'warning',
              message: goal.stop === 'stalled'
                ? `Goal still set, but the agent stopped making progress (${goal.rounds} rounds in a row without using a tool). It is checked again after your next message. Last check: ${goal.reason}`
                : `Goal still set, but stopped after ${goal.rounds} follow-ups. It is checked again after your next message. Last check: ${goal.reason}`,
            };
          } else if (goal.kind === 'judge_error') {
            yield {
              type: 'info',
              goal: 'warning',
              message: goal.action === 'paused'
                ? `Goal paused: the check could not run (${goal.error}). It is checked again after your next message.`
                : `Goal cleared: the check failed (${goal.error}). Set it again with /goal once that is fixed.`,
            };
          } else if (goal.kind === 'continue' && !this.turnInterrupted) {
            goalContinuations++;
            goalIdleRounds = goal.idleRounds;
            yield { type: 'info', goal: 'info', message: `Goal not met yet (${goal.attempt}): ${goal.reason}` };
            turnMessage = [goal.followUp, ...this.pendingHookContext.splice(0)].join('\n\n');
            continue;
          }
        }
        // Agent Stop hooks that ask first (E7-5): a card after the turn; the user's choice runs them
        for (const confirm of agentStop?.confirms ?? []) {
          const file = confirm.hook.file;
          if (!file) continue;
          yield {
            type: 'hook_confirm',
            request: {
              hookId: file.id,
              scope: file.scope,
              hookName: confirm.hook.name,
              actionType: confirm.hook.action.type,
              message: confirm.message,
              options: confirm.options,
            },
          };
        }
        yield completeEvent;
        return;
      }
    } finally {
      this.setCurrentTurnUserMessage(null);
    }
  }

  /**
   * hooks.json before a message goes out (MSH-12): TaskStart on the session's
   * first message (subject `new`, or `resume` for a reopened session),
   * UserPromptSubmit, and UserPromptExpansion for each skill the message
   * expands. Returns the refusal to show, or the context for the agent.
   */
  private async runHooksJsonMessageGate(
    rawMessage: string,
    cleanMessage: string,
    attachments: FileAttachment[] | undefined,
    skillPaths: Map<string, string>,
    isCompactCommand: boolean,
  ): Promise<{ refusal: string | null; context: string[] }> {
    const context: string[] = [];
    if (!this.taskStartDone) {
      const reason = this.isFirstMessageOfSession() ? 'new' : 'resume';
      const start = await this.emitHookEvent('TaskStart', { subject: reason, fields: { start: { reason } } });
      if (start.blocked) {
        return { refusal: `A TaskStart hook ("${start.blockedBy}") stopped this session from starting: ${start.reason}`, context };
      }
      this.taskStartDone = true;
      context.push(...start.agentContext);
    }
    this.hooksJson.getSession().resetCompletionBudget();
    this.hooksJson.getSession().resetTurnBudgets();
    this.hooksJson.getSession().resetMessageBudgets();
    if (isCompactCommand) {
      const preCompact = await this.emitHookEvent('PreCompact', { subject: 'manual', fields: { compact: { trigger: 'manual', cause: 'button', ...this.contextUsageFields() } } });
      if (preCompact.blocked) return { refusal: `A PreCompact hook ("${preCompact.blockedBy}") cancelled the condense: ${preCompact.reason}`, context };
      return { refusal: null, context };
    }
    const submit = await this.emitHookEvent('UserPromptSubmit', {
      fields: { prompt: { text: cleanMessage, images: (attachments ?? []).filter(a => a.type === 'image').length } },
    });
    if (submit.blocked) return { refusal: `A UserPromptSubmit hook ("${submit.blockedBy}") blocked this message: ${submit.reason}`, context };
    context.push(...submit.agentContext);
    for (const name of skillPaths.keys()) {
      const expansion = await this.emitHookEvent('UserPromptExpansion', {
        subject: name,
        fields: { expansion: { name, args: '', kind: 'skill', source: 'project', file: skillPaths.get(name), prompt: rawMessage } },
      });
      if (expansion.blocked) return { refusal: `A UserPromptExpansion hook blocked /${name} in this message: ${expansion.reason}`, context };
      context.push(...expansion.agentContext);
    }
    return { refusal: null, context };
  }

  /**
   * hooks.json at the end of a turn (MSH-12): BeforeTaskComplete, then Stop
   * (subject `completion`), then TaskComplete. Returns the block that sends the
   * agent back to work, if any.
   */
  private async runHooksJsonCompletion(result: string, stopHookActive: boolean): Promise<{ blocked: boolean; event?: HookEventName; reason?: string; blockedBy?: string }> {
    // Stop follows in the same attempt: the blocks in a row are counted across both (MSH-12)
    const before = await this.emitHookEvent('BeforeTaskComplete', { fields: { completion: { result, stopHookActive } }, completionContinues: true });
    if (before.blocked) return { blocked: true, event: 'BeforeTaskComplete', reason: before.reason, blockedBy: before.blockedBy };
    this.queueHookContext(before.agentContext.join('\n') || null);
    const stop = await this.emitHookEvent('Stop', {
      subject: 'completion',
      fields: { stop: { reason: 'completion', lastAssistantMessage: result, stopHookActive } },
    });
    if (stop.blocked) return { blocked: true, event: 'Stop', reason: stop.reason, blockedBy: stop.blockedBy };
    this.queueHookContext(stop.agentContext.join('\n') || null);
    await this.emitHookEvent('TaskComplete', { fields: { completion: { result } } });
    return { blocked: false };
  }

  // ============================================================
  // Steering (shared across backends)
  // ============================================================

  /** Most files remembered for fileMatch steering. */
  private static readonly STEERING_TOUCHED_FILES_MAX = 200;

  /**
   * Steering context for one user message: always files, fileMatch files for the
   * files involved (mentioned with [file:…], attached, or read/edited earlier in
   * the session), manual files referenced as #name / [steering:name], auto files
   * whose description matches, the AGENTS.md files, and the steering listing.
   * Blocks already sent in this conversation are not repeated. Never throws.
   */
  protected buildSteeringTurnContext(message: string, attachments?: FileAttachment[], atMost?: number): string | null {
    if (this.isMiniAgent()) return null;
    // A /compact turn takes no context (text around it would become compaction instructions)
    if (/^\/compact(\s|$)/i.test(message.trim())) return null;
    // RPO-7.2: a session kept to some places gets no text of files outside them, such as the AGENTS.md of a folder above
    if (getSessionReadScope(this.config.session?.id)) return null;
    try {
      const workspaceRootPath = this.config.workspace?.rootPath;
      if (!workspaceRootPath) return null;
      const workingDirectory = this.config.session?.workingDirectory;
      const projectRoot = resolveNexgileProjectRoot({ workspaceRootPath, workingDirectory });
      const mentionBase = workingDirectory ?? this.workingDirectory;
      const involvedFiles = [
        ...extractMentionedFilePaths(message, mentionBase, homedir()),
        ...(attachments ?? []).map(a => a.path).filter((p): p is string => typeof p === 'string' && p.length > 0),
        ...this.steeringTouchedFiles,
      ];
      const ignoreChecker = this.getAgentIgnoreChecker();
      const result = buildSteeringContext({
        projectRoot,
        message,
        involvedFiles,
        shown: this.steeringShown,
        ...(atMost === undefined ? {} : { atMost }),
        claudeMd: this.givesClaudeMd(),
        // #[[file:]] / #[[folder:]] references never bring in files the agent ignore files exclude
        ...(ignoreChecker ? { isIgnored: (relativePath: string) => ignoreChecker.isIgnored(relativePath, { cwd: projectRoot }) } : {}),
      });
      if (result.included.length > 0) {
        this.debug(`[steering] ${result.included.map(i => `${i.name}(${i.reason.kind}${i.sent ? '' : ', unchanged'})`).join(', ')}`);
      }
      this.emitInstructionsLoaded(result.included.filter(i => i.sent), projectRoot, atMost !== undefined);
      return result.text;
    } catch (error) {
      this.debug(`[steering] Failed to build steering context: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  /** Whether a chat gets what a repository wrote for the Claude program (`CLAUDE.md`, `.claude/rules`): only the engine that is that program. */
  protected givesClaudeMd(): boolean {
    return false;
  }

  /** The same for a sub-agent, which begins without a word of the conversation. */
  claudeMdForSubAgent(): string | null {
    const workspaceRootPath = this.config.workspace?.rootPath;
    if (!workspaceRootPath || getSessionReadScope(this.config.session?.id)) return null;
    const projectRoot = resolveNexgileProjectRoot({ workspaceRootPath, workingDirectory: this.config.session?.workingDirectory });
    const ignoreChecker = this.getAgentIgnoreChecker();
    return claudeMdForSubAgent({ projectRoot, ...(ignoreChecker ? { isIgnored: (relativePath: string) => ignoreChecker.isIgnored(relativePath, { cwd: projectRoot }) } : {}) });
  }

  /**
   * The skill list (SKL-05): the skills the agent may load, by name, description and SKILL.md,
   * fitted to the "Skill list size". Name only skills come without their description, Slash only
   * and Off skills not at all. Sent with the first message, and again only when it changed (as
   * an update that supersedes the earlier list) or after a compaction. Never throws.
   */
  protected buildSkillListTurnContext(message: string, attachments?: FileAttachment[]): string | null {
    if (this.isMiniAgent()) return null;
    if (/^\/compact(\s|$)/i.test(message.trim())) return null;
    // it has no tool to read a skill with, and all it needs is in its prompt
    if (isPromptOnlySession(this.config.session?.id)) return null;
    try {
      const workspaceRoot = this.config.workspace?.rootPath;
      if (!workspaceRoot) return null;
      const workingDirectory = this.config.session?.workingDirectory;
      const list = buildSkillList({
        workspaceRoot,
        projectRoot: workingDirectory,
        skills: this.skillsOfChat(workspaceRoot, workingDirectory),
        isSkillAllowed: this.config.isSkillAllowed,
        contextWindow: getModelContextWindow(this._model) ?? this.lastContextUsage?.limitTokens,
        // Skills that wait for a file (SKL-06) are listed once the agent works on one they apply to
        involvedFiles: this.involvedFilesFor(message, attachments),
      });
      for (const entry of list.entries) this.fileSkillsOffered.add(entry.name);
      this.skillFilesBySlug = new Map([...list.skillFiles].map(([path, slug]) => [resolvePath(path), slug]));
      // No skills and none sent before: nothing to say
      if (list.entries.length === 0 && this.skillListSent === null) return null;
      const modeName = this.getMode().name;
      const text = renderSkillGuidance(list.entries, modeName);
      if (text === this.skillListSent) return null;
      const first = this.skillListSent === null;
      this.skillListSent = text;
      this.debug(`[skills] Skill list: ${list.summary.full} in full, ${list.summary.nameOnly} by name, ${list.summary.notListed} not listed (budget ${list.summary.budget})`);
      return first ? text : renderSkillGuidanceUpdate(list.entries, modeName);
    } catch (error) {
      this.debug(`[skills] Failed to build the skill list: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  /** The files a message involves: mentioned with [file:], attached, or read or edited earlier in the session. */
  private involvedFilesFor(message: string, attachments?: FileAttachment[]): string[] {
    const mentionBase = this.config.session?.workingDirectory ?? this.workingDirectory;
    return [
      ...extractMentionedFilePaths(message, mentionBase, homedir()),
      ...(attachments ?? []).map(a => a.path).filter((p): p is string => typeof p === 'string' && p.length > 0),
      ...this.steeringTouchedFiles,
    ];
  }

  /**
   * Mid-turn (SKL-06): when a tool call reads or edits a file that skills waiting for a file
   * (`paths`, a subfolder's) apply to, they are offered after the tool's result, once per
   * conversation. Both backends add the text to the tool's result. The Specs agent is offered none: it changes
   * no file, and what stands behind a file's text it takes for a part of the file. Never throws.
   */
  fileSkillOfferFor(input: Record<string, unknown> | undefined): string | null {
    // Pi asks before the call's tool_start reaches the agent: a SKILL.md it reads loads its skill's servers now
    this.loadSkillMcpForSkillFiles(input);
    const offer = this.fileSkillOfferText(input);
    // Skills' MCP servers (MCP-11) that started, or wait for approval, since the agent last heard
    const skillMcp = this.skillMcp?.takeNotes() ?? null;
    return [offer, skillMcp].filter(Boolean).join('\n') || null;
  }

  private fileSkillOfferText(input: Record<string, unknown> | undefined): string | null {
    if (this.isMiniAgent() || !input || isSpecsAgentSession(this.config.session?.id)) return null;
    try {
      const workspaceRoot = this.config.workspace?.rootPath;
      const projectRoot = this.config.session?.workingDirectory;
      if (!workspaceRoot || !projectRoot) return null;
      const files = extractToolInputFilePaths(input, projectRoot);
      if (files.length === 0) return null;
      const offers = forChat(this._sessionId, () => fileSkillsToOffer({ workspaceRoot, projectRoot, isSkillAllowed: this.config.isSkillAllowed, files, alreadyOffered: this.fileSkillsOffered }));
      if (offers.length === 0) return null;
      for (const offer of offers) {
        this.fileSkillsOffered.add(offer.name);
        this.skillFilesBySlug.set(resolvePath(offer.path), offer.name);
      }
      this.debug(`[skills] Offered for ${files[0]}: ${offers.map(offer => offer.name).join(', ')}`);
      return renderFileSkillOffer(offers, [...new Set(offers.flatMap(offer => offer.files))]);
    } catch (error) {
      this.debug(`[skills] Failed to offer file skills: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  /** Count skills as used, once per message each. */
  private noteSkillUse(slugs: readonly string[]): void {
    const fresh = slugs.filter(slug => slug && !this.skillsUsedThisMessage.has(slug));
    if (fresh.length === 0 || this.isMiniAgent()) return;
    for (const slug of fresh) this.skillsUsedThisMessage.add(slug);
    recordSkillUse(fresh);
  }

  /** A read of a skill's SKILL.md, or a Skill tool call, is a use of that skill. */
  private observeToolForSkillUse(event: Extract<AgentEvent, { type: 'tool_start' }>): void {
    try {
      const input = (event.input ?? {}) as Record<string, unknown>;
      if (event.toolName === 'Skill' && typeof input.skill === 'string') {
        const slug = input.skill.includes(':') ? input.skill.split(':').pop()! : input.skill;
        this.noteSkillUse([slug]);
        // The Skill tool loads it: its MCP servers (MCP-11) start too
        const workspaceRoot = this.config.workspace?.rootPath ?? this.workingDirectory;
        const skill = this.skillsOfChat(workspaceRoot, this.config.session?.workingDirectory)
          .find(s => s.slug === slug && (this.config.isSkillAllowed?.(s.slug) ?? true));
        if (skill) this.loadSkillMcp(skill);
        return;
      }
      if (this.skillFilesBySlug.size === 0) return;
      const base = this.config.session?.workingDirectory ?? this.workingDirectory;
      const used = extractToolInputFilePaths(event.input, base)
        .map(path => this.skillFilesBySlug.get(resolvePath(path)))
        .filter((slug): slug is string => typeof slug === 'string');
      this.noteSkillUse(used);
    } catch {
      // Usage is a hint
    }
  }

  /** True from a condense until the steering it dropped has been sent again (InstructionsLoaded `compact`). */
  private steeringResentAfterCompact = false;

  /**
   * hooks.json InstructionsLoaded (MSH-12): once for each instruction file that
   * newly reached the agent (a steering file, AGENTS.md). Observational.
   */
  private emitInstructionsLoaded(sent: Array<{ path: string; reason: { kind: string; files?: string[] } }>, projectRoot: string, isAfterSummary = false): void {
    const afterCompact = isAfterSummary || this.steeringResentAfterCompact;
    this.steeringResentAfterCompact = false;
    if (sent.length === 0 || !this.hooksJson.hasHooks('InstructionsLoaded')) return;
    const root = resolvePath(projectRoot);
    for (const item of sent) {
      const file = resolvePath(item.path);
      const inProject = file === root || file.startsWith(root + pathSep);
      const memoryType = /\.local\.md$/i.test(file) ? 'Local' : inProject ? 'Project' : 'User';
      const triggerFile = item.reason.files?.[0];
      const loadReason = afterCompact
        ? 'compact'
        : item.reason.kind === 'fileMatch'
          ? 'path_glob_match'
          : item.reason.kind === 'agents-md' && item.reason.files?.length
            ? 'nested_traversal'
            : 'session_start';
      void this.emitHookEvent('InstructionsLoaded', {
        subject: loadReason,
        fields: { instructions: { file, memoryType, loadReason, ...(triggerFile ? { triggerFile } : {}) } },
      });
    }
  }

  /**
   * A skill's SKILL.md was mentioned or read: register the skill's front-matter
   * hooks for the rest of the session (MSH-16). Paths that are no skill's do nothing.
   */
  noteSkillUsed(skillMdPath: string): void {
    if (basename(skillMdPath) !== 'SKILL.md') return;
    try {
      const workspaceRoot = this.config.workspace?.rootPath ?? this.workingDirectory;
      const skillDir = resolvePath(dirname(skillMdPath));
      const isSkillAllowed = this.config.isSkillAllowed;
      const skill = this.skillInFolder(workspaceRoot, skillDir, isSkillAllowed);
      if (skill?.metadata.hooks) this.hooksJson.useSkill(skill);
      if (skill) this.loadSkillMcp(skill);
    } catch (error) {
      this.debug(`[hooks.json] skill hooks: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** With the skills of the plugins that the rules of this chat let it have (CTL-14). */
  private skillsOfChat(workspaceRoot: string, projectRoot: string | undefined): LoadedSkill[] {
    return forChat(this._sessionId, () => loadAllSkills(workspaceRoot, projectRoot));
  }

  /** The allowed skill whose folder is `skillDir` (subfolders' skills included), if any. */
  private skillInFolder(workspaceRoot: string, skillDir: string, isSkillAllowed?: (slug: string) => boolean): LoadedSkill | undefined {
    const projectRoot = this.config.session?.workingDirectory;
    const candidates = [...this.skillsOfChat(workspaceRoot, projectRoot), ...(projectRoot ? loadNestedSkills(projectRoot).skills : [])];
    return candidates.find(s => resolvePath(s.path) === skillDir && (isSkillAllowed?.(s.slug) ?? true));
  }

  /** The skills whose SKILL.md a tool call reads: their MCP servers load (once per skill). */
  private loadSkillMcpForSkillFiles(input: Record<string, unknown> | undefined): void {
    if (!input || this.isMiniAgent() || !this.config.mcpPool) return;
    try {
      const base = this.config.session?.workingDirectory ?? this.workingDirectory;
      const workspaceRoot = this.config.workspace?.rootPath ?? this.workingDirectory;
      for (const path of extractToolInputFilePaths(input, base)) {
        if (basename(path) !== 'SKILL.md') continue;
        const skill = this.skillInFolder(workspaceRoot, resolvePath(dirname(path)), this.config.isSkillAllowed);
        if (skill) this.loadSkillMcp(skill);
      }
    } catch (error) {
      this.debug(`[skills] MCP servers: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * The MCP servers whose tools this session may call: its active sources, and the servers
   * skills it loaded (MCP-11) or the person's editor (CLI-3) brought to its pool or the app connected by itself (CWK-1), which are no sources.
   */
  activeToolServerSlugs(): string[] {
    const pool = this.config.mcpPool;
    const others = pool && typeof pool.isBroughtServer === 'function'
      ? pool.getConnectedSlugs().filter(slug => pool.isBroughtServer(slug) || pool.isOwnServer?.(slug))
      : [];
    return [...this.sourceManager.getActiveSlugs(), ...others];
  }

  /** The sources last given to setSourceServers, before claimed servers were left out (MCP-11). */
  private lastSourceServers: { mcpServers: Record<string, SdkMcpServerConfig>; apiServers: Record<string, unknown>; intendedSlugs?: string[] } | null = null;
  /** Configured servers that skills this session loaded claim (`mcp-servers`, MCP-11). */
  private loadedClaimedServers = new Set<string>();

  /** The configured servers some skill claims that no skill this session loaded claims. Never throws. */
  private hiddenClaimedServers(): Set<string> {
    if (this.isMiniAgent()) return new Set();
    try {
      const workspaceRoot = this.config.workspace?.rootPath ?? this.workingDirectory;
      const projectRoot = this.config.session?.workingDirectory;
      const skills = [...this.skillsOfChat(workspaceRoot, projectRoot), ...loadNestedSkills(projectRoot).skills];
      return hiddenSkillMcpServers(claimedSkillMcpServers(skills), this.loadedClaimedServers);
    } catch (error) {
      this.debug(`[skills] claimed MCP servers: ${error instanceof Error ? error.message : String(error)}`);
      return new Set();
    }
  }

  /** A loaded skill claims configured servers: offer them from now on (the turn waits for it). */
  private useClaimedServers(skill: LoadedSkill): void {
    const names = claimedSkillMcpServers([skill]);
    const added = [...names].filter(name => !this.loadedClaimedServers.has(name));
    if (added.length === 0) return;
    for (const name of added) this.loadedClaimedServers.add(name);
    this.debug(`[skills] ${skill.slug} claims ${added.join(', ')}: offered from now on`);
    const last = this.lastSourceServers;
    if (!last) return;
    this.skillMcpLoads.push(this.setSourceServers(last.mcpServers, last.apiServers, last.intendedSlugs).catch((error) => {
      this.debug(`[skills] claimed MCP servers of ${skill.slug}: ${error instanceof Error ? error.message : String(error)}`);
    }));
  }

  /** Servers skills loaded in this session brought (MCP-11): created with the first load. */
  private skillMcp: SessionSkillMcp | null = null;
  private skillMcpLoads: Promise<void>[] = [];
  /** How long a message waits for a mentioned skill's servers before its turn starts. */
  private static readonly SKILL_MCP_LOAD_WAIT_MS = 30_000;

  /**
   * A skill was loaded in this session: start the MCP servers its mcp.json declares in this
   * session's own pool (the approved ones; a notification asks for the others). Never throws.
   */
  protected loadSkillMcp(skill: LoadedSkill): void {
    if (this.isMiniAgent()) return;
    if (skill.metadata.mcpServers?.length) this.useClaimedServers(skill);
    const pool = this.config.mcpPool;
    const workspaceRootPath = this.config.workspace?.rootPath;
    if (!pool || !workspaceRootPath) return;
    this.skillMcp ??= new SessionSkillMcp({
      sessionId: this._sessionId,
      workspaceRootPath,
      workingDirectory: this.config.session?.workingDirectory,
      pool,
      debug: (message) => this.debug(message),
      localMcpAllowed: () => isLocalMcpEnabled(workspaceRootPath),
    });
    this.skillMcpLoads.push(this.skillMcp.load(skill).catch((error) => {
      this.debug(`[skills] MCP servers of ${skill.slug}: ${error instanceof Error ? error.message : String(error)}`);
    }));
  }

  /** Waits (at most 30 s) for the skill loads made so far to start their approved servers. */
  private async waitForSkillMcpLoads(): Promise<void> {
    if (this.skillMcpLoads.length === 0) return;
    const loads = this.skillMcpLoads;
    this.skillMcpLoads = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(loads),
      new Promise<void>(resolve => { timer = setTimeout(resolve, BaseAgent.SKILL_MCP_LOAD_WAIT_MS); }),
    ]);
    if (timer) clearTimeout(timer);
  }

  /** Track files the agent touches (fileMatch steering) and forget sent steering after a compaction. */
  protected observeEventForSteering(event: AgentEvent): void {
    if (event.type === 'tool_start') {
      this.observeToolForSkillUse(event);
      const base = this.config.session?.workingDirectory ?? this.workingDirectory;
      for (const path of extractToolInputFilePaths(event.input, base)) {
        if (path.endsWith('SKILL.md')) this.noteSkillUsed(path);
        this.steeringTouchedFiles.delete(path);
        this.steeringTouchedFiles.add(path);
      }
      while (this.steeringTouchedFiles.size > BaseAgent.STEERING_TOUCHED_FILES_MAX) {
        const oldest = this.steeringTouchedFiles.values().next().value;
        if (oldest === undefined) break;
        this.steeringTouchedFiles.delete(oldest);
      }
    } else if (event.type === 'info' && event.compactionTrigger) {
      // The summary may have dropped steering (and the skill list) sent earlier: send it again on the next message, unless
      // it stands behind the summary already
      const told = event.isSaidAgain ? this.toldAfterSummary : null;
      this.steeringShown = told?.steering ?? new Map();
      this.skillListSent = told?.skillList ?? null;
      this.fileSkillsOffered = told?.fileSkills ?? new Set();
      this.toldAfterSummary = null;
      this.steeringResentAfterCompact = !told;
    }
  }

  /**
   * What holds for the work and is told only once: the folder's rules, the list of skills, the sources, the session's state
   * and what the host has to add. For a chat that is shortened in the middle of a run: the next message, which would bring
   * it, may be hours away. At most `room` characters; what does not fit comes with the next message, as before. Never throws.
   */
  async contextAfterSummary(room: number): Promise<string | null> {
    const maxChars = room - AFTER_SUMMARY_INTRO.length - 200; // the signs around and between the parts
    if (this.isMiniAgent() || isVerbatimSession(this.config.session?.id) || isPromptOnlySession(this.config.session?.id)) return null;
    // After /compact the person writes next, and their message brings it all along
    const message = this.getCurrentTurnUserMessage() ?? '';
    if (/^\/compact(\s|$)/i.test(message.trim())) return null;
    let fromHost: string | null = null;
    try {
      fromHost = (await this.config.getStandingContext?.(maxChars)) ?? null;
    } catch (error) {
      this.debug(`[after summary] The host's part failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    // The chat that goes on has heard of nothing yet
    const { steeringShown, skillListSent, fileSkillsOffered } = this;
    this.steeringShown = new Map();
    this.skillListSent = null;
    this.fileSkillsOffered = new Set();
    try {
      const parts = [fromHost];
      const left = () => maxChars - parts.reduce((sum, part) => sum + (part?.length ?? 0), 0);
      const takeIfItFits = (part: string | null): boolean => {
        const fits = part !== null && part.length <= left();
        if (fits) parts.push(part);
        return fits;
      };
      parts.push(this.buildSteeringTurnContext(message, undefined, Math.max(0, left())));
      if (!takeIfItFits(this.buildSkillListTurnContext(message))) {
        this.skillListSent = null;
        this.fileSkillsOffered = new Set();
      }
      takeIfItFits(this.sourceManager.formatSourceStateAnew({ activeOnly: true }) || null);
      const ignoreChecker = this.getAgentIgnoreChecker();
      takeIfItFits(ignoreChecker ? buildAgentIgnoreReminder(ignoreChecker) : null);
      takeIfItFits(this.promptBuilder.sessionStateAgain());
      const said = parts.filter(Boolean);
      if (said.length === 0) return null;
      this.toldAfterSummary = { steering: this.steeringShown, skillList: this.skillListSent, fileSkills: this.fileSkillsOffered };
      return unseenNoted(`<after_summary>\n${AFTER_SUMMARY_INTRO}\n\n${said.join('\n\n')}\n</after_summary>`);
    } catch (error) {
      this.debug(`[after summary] ${error instanceof Error ? error.message : String(error)}`);
      return null;
    } finally {
      this.steeringShown = steeringShown;
      this.skillListSent = skillListSent;
      this.fileSkillsOffered = fileSkillsOffered;
    }
  }

  // ============================================================
  // Abstract Methods (provider-specific, must be implemented)
  // ============================================================

  /**
   * Provider-specific chat implementation.
   * Called by chat() after skill validation, prerequisite registration,
   * and directive injection. The message already contains any skill
   * read directives — subclasses don't handle skills at all.
   *
   * @param message - User message (may have skill read directive prepended)
   * @param attachments - File attachments
   * @param options - Chat options (resume, retry, etc.)
   */
  protected abstract chatImpl(
    message: string,
    attachments?: FileAttachment[],
    options?: ChatOptions
  ): AsyncGenerator<AgentEvent>;

  /**
   * Abort current query (user stop or internal abort).
   */
  abstract abort(reason?: string): Promise<void>;

  /**
   * Force abort with specific reason.
   * Used for true hard-stop semantics (user stop, redirect fallback, teardown).
   */
  abstract forceAbort(reason: AbortReason): void;

  /**
   * Interrupt the current turn because control is being handed to the UI.
   *
   * Default implementation delegates to forceAbort(); backends can override
   * when handoff semantics differ from hard abort semantics.
   */
  interruptForHandoff(reason: AbortReason): void {
    this.forceAbort(reason);
  }

  /**
   * Redirect the agent mid-stream. Default: abort and let session layer re-send.
   * Override in backends that support native steering (e.g., Pi's steer()).
   */
  redirect(_message: string): boolean {
    this.forceAbort(AbortReason.Redirect);
    return false;
  }

  /**
   * Whether a manual compaction owns the current turn. Default: never.
   * Backends that run /compact as an RPC (Pi) override this so the session
   * layer queues mid-stream messages instead of steering into a turn that has
   * no agent loop to consume them (OSS #1058).
   */
  isCompactionInFlight(): boolean {
    return false;
  }

  /** Whether redirect() would steer into a live turn now instead of aborting. Default: never. */
  canSteerNow(): boolean {
    return false;
  }

  /**
   * Check if currently processing a query.
   */
  abstract isProcessing(): boolean;

  /**
   * Respond to a pending permission request.
   */
  abstract respondToPermission(requestId: string, allowed: boolean, alwaysAllow?: boolean): string[] | void;

  forgetAllowedCalls(): void {
    this.permissionManager.clearWhitelists();
  }

  /**
   * Run a simple text completion using the agent's auth infrastructure.
   * No tools, no system prompt - just text in → text out.
   * Each backend implements using its own SDK (Claude SDK query() or Codex app-server).
   *
   * @param prompt - The prompt to send
   * @returns The model's response text, or null if completion fails
   */
  abstract runMiniCompletion(prompt: string): Promise<string | null>;

  /**
   * Execute an LLM query using the agent's auth infrastructure.
   * Used by call_llm tool (via queryFn callback) and potentially by runMiniCompletion.
   *
   * Each backend implements this using its own SDK/session mechanism:
   * - ClaudeAgent: SDK query() with OAuth
   * - PiAgent: One-shot completion via Pi SDK in the subprocess
   *
   * @param request - The query request (prompt, model, systemPrompt, etc.)
   * @returns The model's response text and optional token usage
   */
  abstract queryLlm(request: LLMQueryRequest, options?: LLMQueryOptions): Promise<LLMQueryResult>;

  /**
   * Managed settings (issue #79): the request with a model the organization
   * allows. A requested model it does not allow is refused; without one, the
   * utility model or the session's model is used when allowed.
   */
  protected applyManagedQueryModel(request: LLMQueryRequest): LLMQueryRequest {
    const managed = getRuntimeManagedSettings(this._sessionId);
    if (!managed.allowedModels) return request;
    if (request.model) {
      if (isModelAllowed(managed, request.model)) return request;
      throw new Error(modelNotAllowedMessage(managed, request.model)!);
    }
    const model = [this.config.miniModel, this._model].find((m): m is string => !!m && isModelAllowed(managed, m));
    if (!model) throw new Error(modelNotAllowedMessage(managed, this.config.miniModel ?? this._model)!);
    return { ...request, model };
  }

  /** Managed settings (issue #79): false when no allowed model is left for utility completions. */
  protected hasAllowedUtilityModel(): boolean {
    const managed = getRuntimeManagedSettings(this._sessionId);
    if (!managed.allowedModels) return true;
    return [this.config.miniModel, this._model].some(m => !!m && isModelAllowed(managed, m));
  }

  /**
   * Pre-execute a call_llm request: resolve attachments, validate model, run query.
   * Shared across all backends. Codex overrides validateCallLlmModel() for provider filtering.
   */
  protected async preExecuteCallLlm(input: Record<string, unknown>): Promise<LLMQueryResult> {
    const sessionPath = getSessionPath(this.config.workspace.rootPath, this._sessionId);
    const request = await buildCallLlmRequest(input, {
      backendName: this.backendName,
      sessionPath,
      validateModel: this.validateCallLlmModel?.bind(this),
    });
    return this.queryLlm(request);
  }

  /**
   * Optional model validation hook for call_llm.
   * Override in subclasses to filter models (e.g., Codex rejects non-OpenAI models).
   * Return undefined to fall back to miniModel.
   */
  protected validateCallLlmModel?(modelId: string): string | undefined;

  /**
   * Pre-execute a spawn_session request: handle help mode or delegate to onSpawnSession.
   * Shared across all backends.
   */
  protected async preExecuteSpawnSession(
    input: Record<string, unknown>
  ): Promise<SpawnSessionResult | SpawnSessionHelpResult> {
    // Help mode — return available config info
    if (input.help) {
      return this.getSpawnSessionHelp();
    }

    // Spawn mode — validate and delegate
    const prompt = input.prompt as string | undefined;
    if (!prompt?.trim()) {
      throw new Error('prompt is required when not in help mode. Call with help=true to see available options.');
    }

    if (!this.onSpawnSession) {
      throw new Error('spawn_session is not available in this context.');
    }

    const request: SpawnSessionRequest = {
      prompt,
      name: input.name as string | undefined,
      llmConnection: input.llmConnection as string | undefined,
      model: input.model as string | undefined,
      enabledSourceSlugs: input.enabledSourceSlugs as string[] | undefined,
      permissionMode: input.permissionMode as SpawnSessionRequest['permissionMode'],
      thinkingLevel: input.thinkingLevel as SpawnSessionRequest['thinkingLevel'],
      labels: input.labels as string[] | undefined,
      workingDirectory: typeof input.workingDirectory === 'string' && input.workingDirectory
        ? expandPath(input.workingDirectory)
        : undefined,
      projectId: input.projectId as string | undefined,
      modeSlug: typeof input.mode === 'string' && input.mode.trim() ? input.mode.trim() : undefined,
      codingMode: typeof input.codingMode === 'boolean' ? input.codingMode : undefined,
      worktreePath: typeof input.worktreePath === 'string' && input.worktreePath
        ? expandPath(input.worktreePath)
        : undefined,
      attachments: input.attachments as SpawnSessionRequest['attachments'],
    };

    return this.onSpawnSession(request);
  }

  /**
   * Get available connections, models, and sources for spawn_session help mode.
   */
  protected getSpawnSessionHelp(): SpawnSessionHelpResult {
    const connections = getLlmConnections();
    const defaultConnectionSlug = getDefaultLlmConnection();
    const allSources = loadAllSources(this.config.workspace.rootPath);
    const activeSlugs = this.sourceManager.getActiveSlugs();

    return {
      connections: connections.map(c => ({
        slug: c.slug,
        name: c.name,
        isDefault: c.slug === defaultConnectionSlug,
        providerType: c.providerType,
        models: (c.models || []).map(m => typeof m === 'string' ? m : m.id),
        defaultModel: c.defaultModel,
      })),
      sources: allSources.map(s => ({
        slug: s.config.slug,
        name: s.config.name,
        type: s.config.type,
        enabled: activeSlugs.has(s.config.slug),
      })),
      defaults: {
        defaultConnection: defaultConnectionSlug,
        permissionMode: this.permissionManager.getPermissionMode(),
      },
    };
  }

  // ============================================================
  // Title Generation (shared implementation using runMiniCompletion)
  // ============================================================

  /**
   * Generate a session title from a user message.
   * Uses runMiniCompletion with the same auth as the main agent.
   *
   * @param message - The user's message to generate a title from
   * @param options.language - Preferred language for the title
   * @returns Generated title (2-5 words), or null if generation fails
   */
  async generateTitle(message: string, options?: { language?: string }): Promise<string | null> {
    try {
      const prompt = buildTitlePrompt(message, options);
      const result = await this.runMiniCompletion(prompt);
      return validateTitle(result);
    } catch (error) {
      this.debug(`[generateTitle] Failed: ${error}`);
      return null;
    }
  }

  /**
   * Regenerate a session title based on recent conversation context.
   * Uses a spread of messages (first, middle, last) to capture the session's purpose.
   *
   * @param recentUserMessages - Spread of user messages
   * @param lastAssistantResponse - The most recent assistant response
   * @param options.language - Preferred language for the title
   * @returns Generated title (2-5 words), or null if generation fails
   */
  async regenerateTitle(recentUserMessages: string[], lastAssistantResponse: string, options?: { language?: string }): Promise<string | null> {
    try {
      const prompt = buildRegenerateTitlePrompt(recentUserMessages, lastAssistantResponse, options);
      const result = await this.runMiniCompletion(prompt);
      return validateTitle(result);
    } catch (error) {
      this.debug(`[regenerateTitle] Failed: ${error}`);
      return null;
    }
  }

  /**
   * Guess the person's next message after a reply (the grey text in the empty message box).
   * Uses runMiniCompletion with the same auth as the main agent.
   *
   * @param recentUserMessages - The person's latest messages, oldest first
   * @param lastAssistantResponse - The reply that just finished
   * @returns The guess, or null when there is no clear one or the call fails
   */
  async suggestNextPrompt(recentUserMessages: string[], lastAssistantResponse: string): Promise<string | null> {
    try {
      const prompt = buildPromptSuggestionPrompt(recentUserMessages, lastAssistantResponse);
      const result = await this.runMiniCompletion(prompt);
      return cleanPromptSuggestion(result);
    } catch (error) {
      this.debug(`[suggestNextPrompt] Failed: ${error}`);
      return null;
    }
  }

  /**
   * Get a bound summarize callback for passing to API tool builders.
   * This allows MCP servers to summarize using the agent's auth infrastructure.
   */
  getSummarizeCallback(): (prompt: string) => Promise<string | null> {
    return this.runMiniCompletion.bind(this);
  }
}

// Re-export for convenience
export { AbortReason };

function resolveShellProfileSafely(): TerminalProfile | null {
  try {
    return getDefaultTerminalProfile();
  } catch {
    return null;
  }
}

/**
 * `command` with its reads of `path` (as written: absolute, or from `~`/`$HOME`) pointed at
 * `rendered` (SKL-07: a `cat` of a skill's SKILL.md shows its commands' output, as Read does).
 */
export function pointShellReadAt(command: string, path: string, rendered: string): string {
  // Bash on Windows is Git Bash: C:\x is also written C:/x, /c/x and, under the home folder, ~/x
  const windows = process.platform === 'win32';
  const slashed = (text: string) => (windows ? text.replace(/\\/g, '/') : text);
  const at = slashed(path);
  const home = slashed(homedir());
  const spellings = new Set([path, at]);
  const drive = windows ? /^([a-zA-Z]):\//.exec(at) : null;
  if (drive) for (const letter of [drive[1]!.toLowerCase(), drive[1]!.toUpperCase()]) spellings.add(`/${letter}/${at.slice(3)}`);
  if (home && (at === home || at.startsWith(`${home}/`))) {
    const rest = at.slice(home.length);
    for (const prefix of ['~', '$HOME', '${HOME}']) spellings.add(`${prefix}${rest}`);
  }
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(^|[\\s'"<=])(${[...spellings].sort((a, b) => b.length - a.length).map(escape).join('|')})(?=$|[\\s'";|&)>])`, 'g');
  const safe = /^[\w@%+=:,./-]+$/.test(rendered);
  return command.replace(pattern, (_match, before: string) => {
    const quoted = before === "'" || before === '"';
    return `${before}${quoted || safe ? rendered : `'${rendered.replace(/'/g, `'\\''`)}'`}`;
  });
}
