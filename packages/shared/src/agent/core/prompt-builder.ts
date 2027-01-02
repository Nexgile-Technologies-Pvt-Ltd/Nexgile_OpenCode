/**
 * PromptBuilder - System Prompt and Context Building
 *
 * Provides utilities for building system prompts and context blocks that both
 * ClaudeAgent and PiAgent can use. Handles workspace capabilities, recovery
 * context, and user preferences formatting.
 *
 * Key responsibilities:
 * - Build workspace capabilities context
 * - Format recovery context for session resume failures
 * - Build session state context blocks
 * - Format user preferences for prompt injection
 */

import { isLocalMcpEnabled } from '../../workspaces/storage.ts';
import { formatPreferencesForPrompt } from '../../config/preferences.ts';
import { formatSessionState } from '../mode-manager.ts';
import { formatSpecWorkflowSection } from '../../modes/spec-workflow-setting.ts';
import { TESTER_MODE_SLUG, testAccountsSection } from '../../modes/test-accounts-section.ts';
import { MERGE_RESOLVER_TURN_CONTEXT } from '../../modes/merge-resolver-context.ts';
import { sessionFolderEditOptions, type GroupEntry } from '../../modes/types.ts';
import { DOCS_EXTRACTOR_TURN_CONTEXT } from '../../modes/docs-extractor-context.ts';
import { ISSUE_INVESTIGATOR_TURN_CONTEXT } from '../../modes/issue-investigator-context.ts';
import { resolveNexgileProjectRoot } from '../../nexgile-project/paths.ts';
import { getSpecDefaultWorkflow } from '../../config/storage/preferences.ts';
import { sanitizePromptLine } from '../../prompts/prompt-sanitize.ts';
import { getDateContext, getDateTimeContext, getWorkingDirectoryContext } from '../../prompts/system.ts';
import {
  askGitAhead,
  type GitAnswers,
  formatStableGitDeveloperContext,
  formatVolatileGitDeveloperContext,
} from '../../prompts/developer-context.ts';
import { getAgentIgnoreChecker } from '../../ignore/loader.ts';
import { getSessionPlansPath, getSessionDataPath, getSessionPath } from '../../sessions/storage.ts';
import { isPromptOnlySession } from '../session-scoped-tool-callback-registry.ts';
import type {
  PromptBuilderConfig,
  ContextBlockOptions,
  RecoveryMessage,
} from './types.ts';

/**
 * PromptBuilder provides utilities for building prompts and context blocks.
 *
 * Usage:
 * ```typescript
 * const promptBuilder = new PromptBuilder({
 *   workspace,
 *   session,
 *   debugMode: { enabled: true },
 * });
 *
 * // Build context blocks for a user message
 * const contextParts = promptBuilder.buildContextParts({
 *   permissionMode: 'explore',
 *   plansFolderPath: '/path/to/plans',
 * });
 * ```
 */
export class PromptBuilder {
  private config: PromptBuilderConfig;
  private workspaceRootPath: string;
  private pinnedPreferencesPrompt: string | null = null;
  private gitAnswers: GitAnswers | undefined;
  private stableDeveloperContextCache: { workingDirectory: string | undefined; value: string | null } | null = null;
  /** The selected custom agent's context block (E9-7), provided by the agent. */
  private customAgentContextProvider: (() => string | null) | null = null;
  private currentModeProvider: (() => CurrentModeInfo | null) | null = null;

  constructor(config: PromptBuilderConfig) {
    this.config = config;
    this.workspaceRootPath = config.workspace?.rootPath ?? '';
  }

  // ============================================================
  // Context Building
  // ============================================================

  /**
   * Build all context parts for a user message (volatile blocks first, then
   * stable blocks). Returns an array of strings that should be prepended to the
   * user message.
   *
   * This is the Claude path: it composes {@link buildVolatileContextParts} and
   * {@link buildStableContextParts} so the output is byte-identical to the
   * pre-split behavior while adding git developer context in the correct stable
   * vs volatile half. The one-shot mode-change signal is consumed exactly once
   * per turn (only the volatile builder consumes
   * it). Callers that place volatile vs stable context in different locations
   * (e.g. the Pi adapter, to preserve prompt caching — issue #862) should call
   * the two halves directly instead of this method.
   *
   * @param options - Context building options
   * @param sourceStateBlock - Pre-formatted source state (from SourceManager)
   * @returns Array of context strings
   */
  buildContextParts(
    options: ContextBlockOptions,
    sourceStateBlock?: string
  ): string[] {
    return [
      ...this.buildVolatileContextParts(options, sourceStateBlock),
      ...this.buildStableContextParts(),
    ];
  }

  /** Where the session stands (its mode, its folders), once more in the middle of a turn: no signal to the model is used up. */
  sessionStateAgain(): string {
    const sessionId = this.config.session?.id ?? '';
    return formatSessionState(sessionId, {
      plansFolderPath: getSessionPlansPath(this.workspaceRootPath, sessionId),
      dataFolderPath: getSessionDataPath(this.workspaceRootPath, sessionId),
    });
  }

  /**
   * Volatile context blocks — content that can change every turn, so it must
   * ride the user-message tail rather than the cached system prefix (issue
   * #862). Folding these into the system prompt re-stamps the cache prefix each
   * turn and kills prompt-cache reuse for all downstream history.
   *
   * Blocks (in order):
   *  1. date/time (minute precision)
   *  2. session_state (permission mode + plans/data paths; carries
   *     modeChangedAt/modeVersion and **consumes** the one-shot mode-change user
   *     signal — see {@link formatSessionState})
   *  3. source state (auth/connection status), when provided
   *  4. volatile git developer context, when the selected working directory is in a repo
   *
   * MUST be called exactly once per turn, because it consumes one-shot mode
   * state. Never call it a second time to compute a cache-debug hash — hash the
   * already-produced string instead.
   *
   * @param options - Context building options
   * @param sourceStateBlock - Pre-formatted source state (from SourceManager)
   */
  buildVolatileContextParts(
    options: ContextBlockOptions,
    sourceStateBlock?: string
  ): string[] {
    // All it needs is in its prompt: no tool, folder, skill or source of the session is of use to it, and the names in them are new in each session
    if (isPromptOnlySession(this.config.session?.id)) return [getDateContext()];
    const parts: string[] = [];

    // Date/time first (kept on the user tail to preserve prompt caching)
    parts.push(getDateTimeContext());

    // Session state (permission mode, plans folder path, data folder path).
    // Only this volatile builder may consume the one-shot mode-change signal.
    const sessionId = this.config.session?.id ?? `temp-${Date.now()}`;
    const plansFolderPath = options.plansFolderPath ??
      getSessionPlansPath(this.workspaceRootPath, sessionId);
    const dataFolderPath = options.dataFolderPath ??
      getSessionDataPath(this.workspaceRootPath, sessionId);
    parts.push(formatSessionState(sessionId, {
      plansFolderPath,
      dataFolderPath,
      consumeModeChangeUserSignal: true,
    }));

    // The mode this turn runs in, and its model (the Coding Agent's per-turn "# Current Mode")
    const currentMode = this.currentModeProvider?.();
    if (currentMode) parts.push(formatCurrentMode(currentMode));
    // A mode that writes only in the session's own folder (UI Designer) is told where that is
    if (currentMode?.groups && sessionFolderEditOptions({ groups: currentMode.groups })) {
      parts.push(formatSessionFolder(getSessionPath(this.workspaceRootPath, sessionId)));
    }
    if (currentMode?.slug === 'merge-resolver') parts.push(MERGE_RESOLVER_TURN_CONTEXT);
    if (currentMode?.slug === 'docs-extractor') parts.push(DOCS_EXTRACTOR_TURN_CONTEXT);
    if (currentMode?.slug === 'issue-investigator') parts.push(ISSUE_INVESTIGATOR_TURN_CONTEXT);
    // Spec mode's default workflow from the settings (the Coding Agent's per-turn "# Spec Workflow")
    const specWorkflow = currentMode ? formatSpecWorkflowSection(currentMode.slug, getSpecDefaultWorkflow()) : '';
    if (specWorkflow) parts.push(`<spec_workflow>\n${specWorkflow}\n</spec_workflow>`);
    // Tester mode: the project's test accounts by the names it types (the Coding Agent's per-turn "# Test Accounts")
    if (currentMode?.slug === TESTER_MODE_SLUG) {
      try {
        const folder = resolveNexgileProjectRoot({ workspaceRootPath: this.workspaceRootPath, workingDirectory: this.config.session?.workingDirectory });
        const accounts = testAccountsSection(folder);
        if (accounts) parts.push(`<test_accounts>\n${accounts}\n</test_accounts>`);
      } catch {
        // The accounts list is an enhancement; never fail a turn over it
      }
    }

    // Source state if provided
    if (sourceStateBlock) {
      parts.push(sourceStateBlock);
    }

    const volatileDeveloperContext = this.getVolatileDeveloperContext();
    if (volatileDeveloperContext) {
      parts.push(volatileDeveloperContext);
    }

    return parts;
  }

  /**
   * Stable context blocks — content that is invariant across a session, so it
   * can safely live in the cached system prefix (issue #862).
   *
   * Blocks (in order):
   *  1. workspace capabilities (not in coding mode: local MCP support is irrelevant to coding)
   *  2. working directory, when available
   *  3. stable git developer context, when the selected working directory is in a repo
   *  4. the selected custom agent's instructions and resources (E9-7)
   *
   * Pure and idempotent: holds no one-shot state, so it is safe to call any
   * number of times per turn.
   */
  buildStableContextParts(): string[] {
    if (isPromptOnlySession(this.config.session?.id)) return [];
    const parts: string[] = [];

    // Workspace capabilities
    if (this.config.agentProfile !== 'coding') {
      parts.push(this.formatWorkspaceCapabilities());
    }

    // Working directory context
    const workingDirContext = this.getWorkingDirectoryContext();
    if (workingDirContext) {
      parts.push(workingDirContext);
    }

    const stableDeveloperContext = this.getStableDeveloperContext();
    if (stableDeveloperContext) {
      parts.push(stableDeveloperContext);
    }

    // Selected custom agent: instructions and resources (changes only when the user switches agents)
    const customAgentContext = this.customAgentContextProvider?.();
    if (customAgentContext) {
      parts.push(customAgentContext);
    }

    return parts;
  }

  /** Set the provider of the selected custom agent's context block. */
  /** The session's mode and model, for the per-turn Current Mode block (MSH-01). */
  setCurrentModeProvider(provider: (() => CurrentModeInfo | null) | null): void {
    this.currentModeProvider = provider;
  }

  setCustomAgentContextProvider(provider: (() => string | null) | null): void {
    this.customAgentContextProvider = provider;
  }

  /**
   * Format workspace capabilities for prompt injection.
   * Informs the agent about what features are available in this workspace.
   */
  formatWorkspaceCapabilities(): string {
    const capabilities: string[] = [];

    // Check local MCP server capability
    const localMcpEnabled = isLocalMcpEnabled(this.workspaceRootPath);
    if (localMcpEnabled) {
      capabilities.push('local-mcp: enabled (stdio subprocess servers supported)');
    } else {
      capabilities.push('local-mcp: disabled (only HTTP/SSE servers)');
    }

    return `<workspace_capabilities>\n${capabilities.join('\n')}\n</workspace_capabilities>`;
  }

  /**
   * Get working directory context for prompt injection.
   */
  getWorkingDirectoryContext(): string | null {
    const sessionId = this.config.session?.id;
    const effectiveWorkingDir = this.config.session?.workingDirectory ??
      (sessionId ? getSessionPath(this.workspaceRootPath, sessionId) : undefined);
    const isSessionRoot = !this.config.session?.workingDirectory && !!sessionId;

    return getWorkingDirectoryContext(
      effectiveWorkingDir,
      isSessionRoot,
      this.config.bashFollowsFolder ? undefined : this.config.session?.sdkCwd,
      this.config.session?.additionalDirectories,
    );
  }

  private getSelectedWorkingDirectory(): string | undefined {
    // Developer context is only for an explicitly selected CWD. The default
    // session folder can contain attachments/plans but should not be treated as
    // a code repository even if it happens to live under git-controlled storage.
    return this.config.session?.workingDirectory;
  }

  /** What Git says of the folder, asked beside whatever else the turn waits for. Give it to {@link withGit}. */
  askGit(): Promise<GitAnswers> {
    return askGitAhead(this.getSelectedWorkingDirectory());
  }

  /** Builds with these answers: Git is not asked again, which would stop the whole process. Only for this turn: the next one asks anew. */
  withGit<T>(answers: GitAnswers | undefined, build: () => T): T {
    this.gitAnswers = answers;
    try {
      return build();
    } finally {
      this.gitAnswers = undefined;
    }
  }

  getStableDeveloperContext(): string | null {
    const workingDirectory = this.getSelectedWorkingDirectory();
    const cached = this.stableDeveloperContextCache;
    if (cached && cached.workingDirectory === workingDirectory) {
      return cached.value;
    }

    const value = formatStableGitDeveloperContext(workingDirectory, this.gitAnswers);
    this.stableDeveloperContextCache = { workingDirectory, value };
    return value;
  }

  getVolatileDeveloperContext(): string | null {
    const workingDirectory = this.getSelectedWorkingDirectory();
    // Changed files the agent ignore files exclude are left out of the sample (E6-4).
    let isIgnored: ((path: string) => boolean) | undefined;
    if (workingDirectory) {
      try {
        const checker = getAgentIgnoreChecker({
          ...(this.workspaceRootPath ? { workspaceRootPath: this.workspaceRootPath } : {}),
          workingDirectory,
          ...(this.workspaceRootPath ? {} : { projectRoot: workingDirectory }),
        });
        if (checker.hasRules) isIgnored = (path) => checker.isIgnored(path, { isDir: false });
      } catch {
        // No ignore files could be read: the sample is unfiltered, as before
      }
    }
    return formatVolatileGitDeveloperContext(workingDirectory, isIgnored, this.gitAnswers);
  }

  // ============================================================
  // Recovery Context
  // ============================================================

  /**
   * Build recovery context from previous messages when SDK resume fails.
   * Called when we detect an empty response during resume.
   *
   * @param messages - Previous messages to include in recovery context
   * @returns Formatted recovery context string, or null if no messages
   */
  buildRecoveryContext(messages?: RecoveryMessage[]): string | null {
    if (!messages || messages.length === 0) {
      return null;
    }

    // Format messages as a conversation block
    const formattedMessages = messages.map((m) => {
      const role = m.type === 'user' ? 'User' : 'Assistant';
      // Truncate very long messages to avoid bloating context
      const content = m.content.length > 1000
        ? m.content.slice(0, 1000) + '...[truncated]'
        : m.content;
      return `[${role}]: ${content}`;
    }).join('\n\n');

    return `<conversation_recovery>
This session was interrupted and is being restored. Here is the recent conversation context:

${formattedMessages}

Please continue the conversation naturally from where we left off.
</conversation_recovery>

`;
  }

  // ============================================================
  // User Preferences
  // ============================================================

  /**
   * Format user preferences for prompt injection.
   * Preferences are pinned on first call to ensure consistency within a session.
   *
   * @param forceRefresh - Force refresh of cached preferences
   * @returns Formatted preferences string
   */
  formatPreferences(forceRefresh = false): string {
    // Return pinned preferences if available (ensures session consistency)
    if (this.pinnedPreferencesPrompt && !forceRefresh) {
      return this.pinnedPreferencesPrompt;
    }

    // Load and format preferences (function loads internally)
    this.pinnedPreferencesPrompt = formatPreferencesForPrompt();
    return this.pinnedPreferencesPrompt;
  }

  /**
   * Clear pinned preferences (called on session clear).
   */
  clearPinnedPreferences(): void {
    this.pinnedPreferencesPrompt = null;
  }

  clearDeveloperContextCache(): void {
    this.stableDeveloperContextCache = null;
  }

  // ============================================================
  // Configuration Accessors
  // ============================================================

  /**
   * Update the workspace configuration.
   */
  setWorkspace(workspace: PromptBuilderConfig['workspace']): void {
    this.config.workspace = workspace;
    this.workspaceRootPath = workspace?.rootPath ?? '';
    this.clearDeveloperContextCache();
  }

  /**
   * Update the agent profile (coding mode trims the per-message context).
   */
  setAgentProfile(profile: NonNullable<PromptBuilderConfig['agentProfile']>): void {
    this.config.agentProfile = profile;
  }

  /**
   * Update the session configuration.
   */
  setSession(session: PromptBuilderConfig['session']): void {
    this.config.session = session;
    this.clearDeveloperContextCache();
  }

  /**
   * Get the workspace root path.
   */
  getWorkspaceRootPath(): string {
    return this.workspaceRootPath;
  }

  /**
   * Check if debug mode is enabled.
   */
  isDebugMode(): boolean {
    return this.config.debugMode?.enabled ?? false;
  }

  /**
   * Get the system prompt preset.
   */
  getSystemPromptPreset(): string {
    return this.config.systemPromptPreset ?? 'default';
  }
}

const CURRENT_MODE_TAGS = ['current_mode', 'slug', 'name', 'model'] as const;

/**
 * The per-turn block naming the session's mode (Coding Agent `getEnvironmentDetails`:
 * `# Current Mode` with `<slug>`, `<name>` and `<model>`), so the model always knows which mode's
 * role, tools and instructions apply, also after a switch.
 */
/** What the prompt builder knows of the turn's mode. */
export interface CurrentModeInfo {
  slug: string;
  name: string;
  model?: string;
  /** The mode's tool groups, for a mode whose edits go in the session's own folder. */
  groups?: GroupEntry[];
}

/**
 * The per-turn `<session_folder>` block of a mode that writes only in the session's own folder
 * (`folder: 'session'`): its absolute path, with forward slashes, so the agent writes full paths
 * there and never in the person's folder.
 */
export function formatSessionFolder(sessionFolderPath: string): string {
  const folder = sessionFolderPath.replace(/\\/g, '/').replace(/\/+$/, '');
  return [
    '<session_folder>',
    `${sanitizePromptLine(folder, SESSION_FOLDER_TAGS)}/`,
    "This session's own folder, in the app's data and outside the person's folder. This mode writes files only here, always as full paths starting with this folder (relative paths land in the person's folder and are refused).",
    '</session_folder>',
  ].join('\n');
}

const SESSION_FOLDER_TAGS = ['session_folder'] as const;

export function formatCurrentMode(mode: { slug: string; name: string; model?: string }): string {
  const lines = [
    '<current_mode>',
    '# Current Mode',
    `<slug>${sanitizePromptLine(mode.slug, CURRENT_MODE_TAGS)}</slug>`,
    `<name>${sanitizePromptLine(mode.name, CURRENT_MODE_TAGS)}</name>`,
  ];
  if (mode.model) lines.push(`<model>${sanitizePromptLine(mode.model, CURRENT_MODE_TAGS)}</model>`);
  lines.push('</current_mode>');
  return lines.join('\n');
}
