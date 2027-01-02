/**
 * One chat turn against the Claude Agent SDK (chatTurn).
 *
 * Part of ClaudeAgent, split out of claude-agent.ts (issue #90). Functions that take
 * `this: ClaudeAgent` are the bodies of ClaudeAgent methods; the class delegates to them.
 */

import { query, AbortError, type SDKMessage, type SDKUserMessage, type Options } from '@anthropic-ai/claude-agent-sdk'
import { CLI_CONNECTION_ENV_KEYS, getDefaultOptions, resetClaudeConfigCheck } from '../options.ts'
import { getSystemPrompt } from '../../prompts/system.ts'
import { parseError } from '../errors.ts'
import { authFailureError } from '../backend/claude/auth-failure.ts'
import { runErrorDiagnostics } from '../diagnostics.ts'
import { type AuthType, getDefaultLlmConnection, getLlmConnection } from '../../config/storage.ts'
import { applyContext1MEnv, context1MModelId, isContext1MModelId, offersContext1M, withoutContext1M } from '../../config/context-1m.ts'
import { formatPreferencesForPrompt, getCoAuthorPreference } from '../../config/preferences.ts'
import type { FileAttachment } from '../../utils/files.ts'
import { debug } from '../../utils/debug.ts'
import { guardLargeResult } from '../../utils/large-response.ts'
import { SourceActivationDrainController } from '../source-activation-drain.ts'
import { getSessionScopedTools } from '../session-scoped-tools.ts'
import { endDelegatedTurnsWhenSpent, getSessionAsHelper, getSessionHelpers, isPromptOnlySession, isSpecsAgentSession, isThreadSession, isUnwatchedSession, sessionTriesOut, threadHasRunSteps, threadLooksIntoAlarm, threadMeasures, threadTriesOut } from '../session-scoped-tool-callback-registry.ts'
import { teamToolsOffered } from '../../modes/agent-teams/offer.ts'
import type { SdkAutomationCallback, SdkAutomationCallbackMatcher } from '../../automations/index.ts'
import { getPermissionMode, getPermissionModeDiagnostics, blockWithReason } from '../mode-manager.ts'
import { getSessionDataPath, getSessionPlansPath, getSessionPath } from '../../sessions/storage.ts'
import { planClaudeSdkSandbox } from '../../sandbox/claude-sdk.ts'
import { deniedEnvNames } from '../../sandbox/command-env.ts'
import { isSandboxForced } from '../../sandbox/settings.ts'
import { cliEnvOverrides } from './cli-env.ts'
import { extractWorkspaceSlug } from '../../utils/workspace.ts'
import { withPlainPaths } from '../../utils/file-place.ts'
import { asJudged, beforeToolChecks, forceHookPermissionPrompt, refusedMeanwhile, runPreToolUseChecks, type PreToolUseInput } from '../core/pre-tool-use.ts'
import { permissionArguments } from '../core/permission-arguments.ts'
import { claudeDisallowedToolsForMode, isMcpServerAllowedInMode, isToolOfferedInMode } from '../../modes/tool-groups.ts'
import { CLAUDE_TOOLS_NOT_FOR_HELPERS } from '../core/helper-tools.ts'
import { SESSION_TOOL_NAMES } from '@nexgile/session-tools-core'
import type { ToolServer } from '../backend/claude/live-mcp-servers.ts'
import { mcpServerNamesLookup } from '../../sources/server-names.ts'
import { captureFileBaselineForTool } from '../../review/file-baselines.ts'
import { runSupervisedReview } from '../core/supervised-review.ts'
import { captureCheckpointForToolUse } from '../../checkpoints/capture.ts'
import { beforeCallInEditor } from '../editor/index.ts'
import { memoryWriteBlockedForSubagent } from '../../memory/subagent.ts'
import { applyGuardedModeCheck, isAttended, needsGuardedModeCheck } from '../core/guarded-mode.ts'
import { throughPullRequestGate } from '../core/pull-request-gate.ts'
import { fileChangePreview } from '../core/file-change-preview.ts'
import { getRtkPath } from '../core/rtk-detector.ts'
import { getPromptSuggestionsEnabled, getRtkEnabled, getRtkExcludeCommands, getSubagentModel, getTerminalCommandTimeoutSeconds } from '../../config/storage.ts'
import { chooseSubagentModel } from '../core/subagent-model.ts'
import { getRuntimeManagedSettings } from '../../managed-settings/runtime.ts'
import { isModelAllowed } from '../../managed-settings/match.ts'
import { forChat } from '../../rule-sets/in-force.ts'
import { getSecretCommandEnv } from '../extra-env.ts'
import { afterSummaryCharacters } from '../core/after-summary.ts'
import { commandTimeoutContext } from '../core/command-timeout.ts'
import type { RtkContext } from '../core/rtk-rewrite.ts'
import type { ChatOptions } from '../backend/types.ts'
import { existsSync } from 'node:fs'
import {
  isExistingDirectory,
  extractSdkReportedBinaryPath,
  isSpawnEnoent as detectSpawnEnoent,
} from '../spawn-helpers.ts'
import type { AgentEvent } from '@nexgile/core/types'
import { parseWorkflowIdFromTranscriptPath } from '../tool-matching.ts'
import { isCanonicalBrowserToolName } from '../browser-tool-names.ts'
import { keepPasswordEntryLines } from '../browser-tool-redaction.ts'
import { AbortReason } from '../core/index.ts'
import { claudeBuiltInTools } from './mini-agent.ts'
import { CONVERTIBLE_FILE_HINTS, buildWindowsSkillsDirError } from './constants.ts'
import { resolveClaudeThinkingOptions } from './thinking-options.ts'
import { createSourceProxyServers, createToolScriptServer } from './source-proxy-servers.ts'
import { getMcpToolSettings } from '../../mcp-config/tool-settings.ts'
import { RUN_TOOL_SCRIPT_TOOL_NAME, TOOL_SCRIPT_SERVER } from '../tool-script/names.ts'
import { describeRunToolScript } from '../tool-script/run-tool-script.ts'
import { agentsOfRepository, instructionsForSubAgents } from './own-files.ts'
import { loadPluginAgentDefinitions } from '../../plugins/agents.ts'
import type { ClaudeAgent } from '../claude-agent.ts'
import { buildHooksJsonSdkHooks, claudeFlagSettings } from './hooks-json-sdk.ts'
import { saidByHooks } from './said-by-hooks.ts'
import { ASKED_FOR_SECONDS, messageRulesOf } from '../../message-rules/index.ts'
import { throughAgentView } from '../../sandbox/agent-view.ts'
import { setByTheClaudeProgram } from '../../sandbox/own-system.ts'
import { keyVariablesOf } from './connection-secrets.ts'
import { lookAtFailure, withEditorTerminal, withModelsCommand, withoutConnectionKey, withOwnValues, withPictureThatFits } from './turn-control.ts'

export async function* chatTurn(
  this: ClaudeAgent,
  userMessage: string,
  attachments?: FileAttachment[],
  options?: ChatOptions,
): AsyncGenerator<AgentEvent> {
  // Extract options (ChatOptions interface from AgentBackend). Read here: the SDK query
  // options declared further down shadow the `options` parameter.
  const _isRetry = options?.isRetry ?? false;
  const thinkingOverride = options?.thinkingOverride;
  const goesOnWithOwnTurn = options?.goesOnWithOwnTurn;
  // A handoff deferred in an earlier turn must never interrupt this one.
  if (this.toolHandoff?.timer) clearTimeout(this.toolHandoff.timer);
  this.toolHandoff = null;

  try {
    // Never start the CLI without this connection's credentials (see recheckAuthFailure).
    const authFailure = await this.recheckAuthFailure();
    if (authFailure) {
      yield { type: 'typed_error', error: authFailureError(authFailure) };
      yield { type: 'complete' };
      return;
    }

    const sessionId = this.config.session?.id || `temp-${Date.now()}`;

    // Pin system prompt components on first chat() call for consistency after compaction
    // The SDK's resume mechanism expects system prompt consistency within a session
    // The memory policy decides what memory the prompt carries and which memory tools exist.
    // It is pinned with the prompt; a later change is announced per turn (memoryPolicyNotice)
    // and applied to the tool list right away.
    const currentMemoryPolicy = this.currentMemoryPolicy();
    const currentCoAuthorPref = getCoAuthorPreference();

    if (this.pinnedPreferencesPrompt === null) {
      // First chat in this session - pin current values
      this.pinnedMemoryPolicy = currentMemoryPolicy;
      this.pinnedPreferencesPrompt = formatPreferencesForPrompt({ includeAccountMemory: currentMemoryPolicy.accountMemory });
      this.pinnedIncludeCoAuthoredBy = currentCoAuthorPref;
      this.pinnedProjectContext = this.resolveProjectContext(currentMemoryPolicy);
      debug('[chat] Pinned system prompt components for session consistency');
    } else {
      // Detect drift: warn user if context has changed since session started
      const currentPreferencesPrompt = formatPreferencesForPrompt({ includeAccountMemory: this.pinnedMemoryPolicy?.accountMemory ?? true });
      const preferencesDrifted = currentPreferencesPrompt !== this.pinnedPreferencesPrompt;

      if (preferencesDrifted && !this.preferencesDriftNotified) {
        yield {
          type: 'info',
          message: `Note: Your preferences changed since this session started. Start a new session to apply changes.`,
        };
        this.preferencesDriftNotified = true;
        debug(`[chat] Detected drift in: preferences`);
      }
    }

    // Check if we have binary attachments that need the AsyncIterable interface
    const hasBinaryAttachments = attachments?.some(a => a.type === 'image' || a.type === 'pdf');
    this.lastTurnHadAttachments = !!hasBinaryAttachments;

    // Validate we have something to send
    if (!userMessage.trim() && (!attachments || attachments.length === 0)) {
      yield { type: 'error', message: 'Cannot send empty message' };
      yield { type: 'complete' };
      return;
    }

    // Pre-spawn detection: a stale `branchFromSdkCwd` carried across machines
    // (via "Send to Workspace") points at a directory that doesn't exist
    // locally. Feeding that into spawn() returns ENOENT, which the SDK
    // wraps as "Claude Code native binary not found at …" — sending users
    // hunting for a bundling bug. Catch it here and route through the same
    // branch fallback recovery the post-failure path uses.
    if (
      !_isRetry &&
      this.branchFromSdkCwd &&
      this.branchFromSdkSessionId &&
      !isExistingDirectory(this.branchFromSdkCwd)
    ) {
      yield* this.recoverFromStaleBranchFork(userMessage, attachments, /* isPreSpawn */ true);
      return;
    }

    // Get centralized mini agent configuration (from BaseAgent)
    // This ensures Claude and Codex agents use the same detection and constants
    const miniConfig = this.getMiniAgentConfig();

    // Block SDK tools that require UI we don't have:
    // - EnterPlanMode/ExitPlanMode: We use safe mode instead (user-controlled via UI)
    // - AskUserQuestion: the app's own ask_followup_question / ask_questions session tools ask the user
    // Note: Mini agents use a minimal tool list directly, so no additional blocking needed
    // - The program's own timers: they end with the program, which nobody sees and which the app ends where a chat is idle.
    //   A command in the background that sleeps shows in the chat, keeps the program, and wakes the agent.
    // - PushNotification: it reaches a person only through the vendor's own app
    const disallowedTools: string[] = ['EnterPlanMode', 'ExitPlanMode', 'AskUserQuestion', 'Skill', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'PushNotification'];
    // The session's mode (MSH-01) offers only its groups' tools: the others are left out of the
    // query (the PreToolUse mode check refuses a call the model makes anyway).
    const sessionMode = this.getMode();
    if (!miniConfig.enabled) {
      for (const name of claudeDisallowedToolsForMode(sessionMode, SESSION_TOOL_NAMES)) {
        if (!disallowedTools.includes(name)) disallowedTools.push(name);
      }
    }
    // The Specs agent searches the web with the Specs tools, which keep the organisation's switch and its limits
    if (isSpecsAgentSession(sessionId)) disallowedTools.push('WebSearch', 'WebFetch');
    // LIV-3: a helper of its answer only reads
    const isHelper = getSessionAsHelper(sessionId) !== undefined;
    if (isHelper) disallowedTools.push(...CLAUDE_TOOLS_NOT_FOR_HELPERS.filter(name => !disallowedTools.includes(name)));

    // Build MCP servers config
    // Mini agents: only session tools (config_validate) to minimize token usage
    // Regular agents: full set including preferences, docs, and user sources

    // Build per-source proxy servers from centralized MCP pool (if available)
    // A mode without the mcp group gets no source servers; one with `allowedMcpServers` only those
    // (by slug, mcp.json name or display name: MCP-10).
    // Call MCP tools as code (MCP-09): the MCP sources' tools are replaced by one run_tool_script
    // tool, read per turn so a change reaches the session at its next turn.
    const toolScripting = !miniConfig.enabled && getMcpToolSettings().toolScripting;
    const serverNames = mcpServerNamesLookup(this.workspaceRootPath);
    const sourceProxies: Record<string, ToolServer> = Object.fromEntries(
      Object.entries(this.config.mcpPool ? createSourceProxyServers(this.config.mcpPool, { skipMcpSources: toolScripting, seesImages: () => this.modelSeesImages() }) : {})
        .filter(([slug]) => isMcpServerAllowedInMode(sessionMode, slug, serverNames(slug))),
    );
    if (toolScripting && isToolOfferedInMode(sessionMode, RUN_TOOL_SCRIPT_TOOL_NAME)) {
      const scriptTools = this.toolScriptTools();
      if (scriptTools.length > 0) {
        sourceProxies[TOOL_SCRIPT_SERVER] = createToolScriptServer(describeRunToolScript(scriptTools), (args, signal) => {
          const signals = [signal, this.currentQueryAbortController?.signal].filter((item): item is AbortSignal => !!item);
          return this.runToolScriptCall(args, signals.length > 1 ? AbortSignal.any(signals) : signals[0]);
        });
      }
    }
    const sourceProxyCount = Object.keys(sourceProxies).length;
    if (sourceProxyCount > 0) {
      debug('[chat] Source proxy servers created for', sourceProxyCount, 'sources');
    }

    // Build full MCP servers set first, then filter for mini agents
    const fullMcpServers: Options['mcpServers'] = {
      // Session-scoped tools (SubmitPlan, source_test, update_user_preferences, transform_data, etc.)
      session: getSessionScopedTools(sessionId, this.workspaceRootPath, undefined, {
        profile: this._agentProfile,
        hasEnabledSources: this.sourceManager.getIntendedSlugs().size > 0,
        hasProject: !!this.config.session?.projectId,
        memory: currentMemoryPolicy,
        // A project's thread reports with report_to_project (THR-04)
        includeThreadReport: isThreadSession(sessionId),
        // CWK-2: its cloud run has steps
        includeRunSteps: threadHasRunSteps(sessionId),
        // AUT-6: it looks into an alarm
        includeIncident: threadLooksIntoAlarm(sessionId),
        includeMeasure: threadMeasures(sessionId),
        // CWK-4: its change can be tried out here; or this is the agent that tries one
        includeTryItOut: threadTriesOut(sessionId),
        includeTryOut: sessionTriesOut(sessionId),
        // #346: no one watches a thread: it asks the person with a blocked report, not mid-turn (nor an Ask the agent
        // turn, GRN-2, which asks with the Specs tool ask_questions)
        forThread: isUnwatchedSession(sessionId),
        // Agent Teams' team_message / team_tasks: a team's members, and chats that can start one
        includeTeamTools: teamToolsOffered(sessionId, sessionMode),
        forSpecsAgent: isSpecsAgentSession(sessionId),
        forSpecsHelper: isHelper,
        includeHelpers: getSessionHelpers(sessionId) !== undefined,
      }),
      // Per-source proxy servers from centralized MCP pool (MCP + API sources)
      // Each source gets its own SDK server keyed by slug (e.g., 'linear', 'github', 'gmail')
      // so the SDK produces correct tool names: mcp__{slug}__{toolName}
      ...sourceProxies,
    };

    // Mini agents: filter to minimal set using centralized keys
    // Regular agents: use full set including docs and user sources
    // A session that works from its prompt alone: none
    const promptOnly = isPromptOnlySession(sessionId);
    const mcpServers: Options['mcpServers'] = promptOnly
      ? {}
      : miniConfig.enabled
        ? this.filterMcpServersForMiniAgent(fullMcpServers, miniConfig.mcpServerKeys)
        : fullMcpServers;
    
    // Configure SDK options
    // Model is always set by caller via connection config. The picker's 1M entry
    // (`<model>[1m]`, COW-04) is the same model run with the 1M context window.
    const model = withoutContext1M(this._model);
    const wants1M = isContext1MModelId(this._model);

    // Log provider context for diagnostics (custom base URL = third-party provider)
    const connSlug = this.config.connectionSlug ?? getDefaultLlmConnection();
    const activeBaseUrl = connSlug ? getLlmConnection(connSlug)?.baseUrl : undefined;
    if (activeBaseUrl) {
      debug(`[chat] Custom provider: baseUrl=${activeBaseUrl}, model=${model}, hasApiKey=${!!this.connectionEnv?.ANTHROPIC_API_KEY}`);
    }

    // A per-turn override (adaptive thinking) applies to this turn only.
    const turnThinkingLevel = thinkingOverride ?? this._thinkingLevel;
    const thinkingOptions = resolveClaudeThinkingOptions({
      thinkingLevel: turnThinkingLevel,
      model,
      providerType: this.config.providerType,
      minimizeThinking: miniConfig.minimizeThinking,
    });
    if ('effort' in thinkingOptions && thinkingOptions.effort) {
      debug(`[chat] Thinking: level=${turnThinkingLevel}, effort=${thinkingOptions.effort}`);
    } else if ('maxThinkingTokens' in thinkingOptions) {
      debug(`[chat] Thinking: level=${turnThinkingLevel}, tokens=${thinkingOptions.maxThinkingTokens}`);
    } else {
      debug(`[chat] Thinking: level=${turnThinkingLevel}, disabled`);
    }

    // NOTE: Parent-child tracking for subagents is documented below (search for
    // "PARENT-CHILD TOOL TRACKING"). The SDK's parent_tool_use_id is authoritative.

    // Clear stderr buffer at start of each query
    this.lastStderrOutput = [];

    // Log mini agent mode details (using centralized config)
    if (miniConfig.enabled) {
      debug('[ClaudeAgent] 🤖 MINI AGENT mode - optimized for quick config edits');
      debug('[ClaudeAgent] Mini agent optimizations:', {
        model,
        tools: miniConfig.tools,
        mcpServers: miniConfig.mcpServerKeys,
        thinking: 'disabled',
        systemPrompt: 'lean (no Claude Code preset)',
      });
    }

    // The 1M context window (COW-04): only the picker's 1M entry asks for it, and only where the
    // connection offers it (Settings → AI → Extended Context (1M) for Claude models with a 1M window;
    // Claude on Vertex AI: the connection's "Enable 1M context window (Beta)"). The `[1m]` model
    // suffix works for API key and OAuth sign-in alike (anthropics/claude-agent-sdk-typescript#238).
    // Every other entry runs with 1M turned off (CLAUDE_CODE_DISABLE_1M_CONTEXT below): the CLI
    // would otherwise run first-party Opus with 1M by itself.
    const connectionFor1M = this.config.connectionSlug ? getLlmConnection(this.config.connectionSlug) : null;
    const use1M = wants1M && offersContext1M(
      connectionFor1M ?? { providerType: 'anthropic' },
      model,
      this.config.enable1MContext !== false,
    );
    const effectiveModel = use1M ? context1MModelId(model) : model;

    // Capture the resolved spawn cwd here (rather than via an instance
    // field) so the catch handler reads the value passed to *this*
    // chatImpl invocation, not state left over from an earlier call.
    const resolvedCwd = this.resolveSpawnCwd({ isRetry: _isRetry, sessionId });

    // Run Bash in the SDK sandbox under Settings > Sandbox (issue #11). While the sandbox is on,
    // Bash never runs outside it: where the SDK cannot sandbox here, the session gets no Bash tool.
    // Multi-root (E2-10): the session's extra folders are writable in the sandbox like its working directory.
    const additionalDirectories = this.getAdditionalDirectories();
    // RUN-16: in the cloud the CLI's commands never see its connection's credentials or the runner's variables
    const sandboxPlan = await planClaudeSdkSandbox(
      this.getSessionSandbox(sessionId),
      [resolvedCwd, this.config.session?.workingDirectory ?? '', ...additionalDirectories],
      undefined,
      undefined,
      isSandboxForced() ? { deniedEnv: deniedEnvNames(process.env, [...CLI_CONNECTION_ENV_KEYS]) } : {},
    ).catch((error) => {
      const reason = error instanceof Error ? error.message : String(error);
      debug(`[ClaudeAgent] Sandbox setup failed, Bash is off for this turn: ${reason}`);
      return { disableBash: true, reason, sandbox: undefined };
    });
    const sdkSandbox = sandboxPlan.sandbox;
    if (sandboxPlan.disableBash) {
      debug(`[ClaudeAgent] Sandbox is on but the SDK cannot sandbox Bash here; Bash is disabled: ${sandboxPlan.reason ?? ''}`);
      disallowedTools.push('Bash', 'BashOutput', 'KillShell');
    }

    // Pre Tool Use hooks (E7-2, KR-84): after the permission pipeline allows a call, the
    // user's hooks run on the final input; a failing shell hook blocks the call, other
    // output reaches the model as the call's additional context.
    const withAgentPreToolUseHooks = (inner: SdkAutomationCallback): SdkAutomationCallback =>
      async (hookInput, toolUseId, hookOptions) => {
        const result = await inner(hookInput, toolUseId, hookOptions);
        if (hookInput.hook_event_name !== 'PreToolUse' || !hookInput.tool_name || (result as { continue?: boolean })?.continue !== true) {
          return result;
        }
        const specific = (result as { hookSpecificOutput?: { updatedInput?: Record<string, unknown>; additionalContext?: string } }).hookSpecificOutput;
        const finalInput = specific?.updatedInput ?? (hookInput.tool_input as Record<string, unknown> | undefined) ?? {};
        const { blockReason, context } = await this.runPreToolUseHooks(hookInput.tool_name, finalInput, hookOptions?.signal);
        if (blockReason) return blockWithReason(blockReason);
        // SKL-07: a skill's SKILL.md with `!` commands is read from a copy with their output in place
        const skillRead = await this.expandSkillFileRead(hookInput.tool_name, finalInput, hookOptions?.signal);
        if (!context && !skillRead) return result;
        const withContext = {
          ...result,
          hookSpecificOutput: {
            ...(specific ?? {}),
            hookEventName: 'PreToolUse' as const,
            ...(skillRead ? { updatedInput: skillRead } : {}),
            ...(context ? { additionalContext: [specific?.additionalContext, context].filter(Boolean).join('\n') } : {}),
          },
        };
        return withContext;
      };

    // hooks.json PreToolUse (MSH-12): runs BEFORE the permission pipeline, so a refusal stops
    // the call before any approval card; its context joins the call's additional context.
    // MSH-14: a hook's `updatedInput` replaces the arguments and the pipeline judges the rewritten
    // call (mode, guards, approval card); `ask` shows the card whatever the permission mode.
    const withHooksJsonPreToolUse = (inner: SdkAutomationCallback): SdkAutomationCallback =>
      async (hookInput, toolUseId, hookOptions) => {
        if (hookInput.hook_event_name !== 'PreToolUse' || !hookInput.tool_name) return inner(hookInput, toolUseId, hookOptions);
        const callId = (hookInput as { tool_use_id?: string }).tool_use_id;
        const hooksJson = await this.runHooksJsonPreToolUse(
          hookInput.tool_name,
          (hookInput.tool_input as Record<string, unknown> | undefined) ?? {},
          callId,
          hookOptions?.signal,
        );
        if (hooksJson.blockReason) return blockWithReason(hooksJson.blockReason);
        if (hooksJson.ask && callId) this.hooksJsonAsks.set(callId, hooksJson.ask.reason);
        const judged = hooksJson.updatedInput ? ({ ...hookInput, tool_input: hooksJson.updatedInput } as typeof hookInput) : hookInput;
        let result: Awaited<ReturnType<SdkAutomationCallback>>;
        try {
          result = await inner(judged, toolUseId, hookOptions);
        } finally {
          if (callId) this.hooksJsonAsks.delete(callId);
        }
        if ((result as { continue?: boolean })?.continue !== true) return result;
        const specific = (result as { hookSpecificOutput?: Record<string, unknown> & { additionalContext?: string; updatedInput?: Record<string, unknown> } }).hookSpecificOutput;
        if (!hooksJson.context && !(hooksJson.updatedInput && !specific?.updatedInput)) return result;
        return {
          ...result,
          hookSpecificOutput: {
            ...(specific ?? {}),
            hookEventName: 'PreToolUse' as const,
            // The SDK still holds the model's arguments: the rewrite goes back unless the pipeline changed it further
            ...(hooksJson.updatedInput && !specific?.updatedInput ? { updatedInput: hooksJson.updatedInput } : {}),
            ...(hooksJson.context ? { additionalContext: [specific?.additionalContext, hooksJson.context].filter(Boolean).join('\n') } : {}),
          },
        } as Awaited<ReturnType<SdkAutomationCallback>>;
      };

    this.secretsGiven = forChat(sessionId, () => Object.keys(getSecretCommandEnv()))
    const defaults = forChat(sessionId, () => getDefaultOptions(cliEnvOverrides(sessionId, resolvedCwd, this.config.envOverrides), this.connectionEnv ?? undefined, this.workspaceRootPath, resolvedCwd))
    const options: Options = {
      ...defaults,
      model: effectiveModel,
      // Compact earlier than the SDK default (the model's full window, 1M on first-party Opus even
      // without the [1m] suffix): every call re-reads the whole context. Subagents inherit it.
      settings: { ...claudeFlagSettings(this.config.autoCompactWindow), ...(typeof defaults.settings === 'object' && defaults.settings) },
      // Capture stderr from SDK subprocess for error diagnostics
      // This helps identify why sessions fail with "process exited with code 1"
      stderr: (data: string) => {
        // The SDK dumps its ENTIRE minified source whenever a hook callback
        // throws. The common (benign) case is a background sub-agent whose
        // PreToolUse hook fires *after* the turn's input stream has closed at
        // turn-end teardown — "Error in hook callback hook_N: … Stream closed"
        // (a can_use_tool control request on a closed stream). That is the
        // WS2 background-agent-dies-at-turn-end race: expected until keep-alive
        // lands, and not actionable. Collapse it to a one-line warning instead
        // of flooding the log/console with kilobytes of minified bundle.
        const isHookStreamClosedNoise =
          data.includes('Error in hook callback') &&
          (data.includes('Stream closed') ||
            data.includes('stream closed before response'));
        if (isHookStreamClosedNoise) {
          const concise =
            '[SDK stderr] hook callback raced turn-end teardown (stream closed): a background tool call was cut off when the turn ended. Expected until background keep-alive lands.';
          debug(concise);
          console.error(concise);
          this.lastStderrOutput.push('hook callback: Stream closed (turn-end teardown)');
          if (this.lastStderrOutput.length > 20) {
            this.lastStderrOutput.shift();
          }
          return;
        }
        // Log to both debug file AND console for visibility
        debug('[SDK stderr]', data);
        console.error('[SDK stderr]', data);
        // Keep last 20 lines to avoid unbounded memory growth
        this.lastStderrOutput.push(data);
        if (this.lastStderrOutput.length > 20) {
          this.lastStderrOutput.shift();
        }
      },
      // Thinking config is provider-aware:
      // - true Anthropic backends use adaptive thinking + effort
      // - anthropic_compat/custom endpoints fall back to token budgets
      // - non-Claude models disable thinking entirely
      ...thinkingOptions,
      // System prompt configuration:
      // - Mini agents: Use custom (lean) system prompt without Claude Code preset
      // - Normal agents: Append to Claude Code's system prompt (recommended by docs)
      systemPrompt: miniConfig.enabled
        ? this.getMiniSystemPrompt()
        : {
            type: 'preset' as const,
            preset: 'claude_code' as const,
            // Record the rendered system prompt once per SDK session and reuse it on
            // every later request and on resume (SDK ≥0.3.267 default, pinned here on
            // purpose). Craft already pins the append's inputs per session (see the
            // pinnedPreferencesPrompt drift notice) — a prompt that changes
            // mid-conversation invalidates the cache prefix and, on Opus 5.5 / Fable,
            // can invalidate earlier thinking blocks. Per-turn context travels on the
            // user-message tail, never in this append.
            snapshot: true,
            // Working directory included for monorepo context file discovery
            append: forChat(sessionId, () => getSystemPrompt(
              this.pinnedPreferencesPrompt ?? undefined,
              this.config.debugMode,
              this.workspaceRootPath,
              this.config.session?.workingDirectory,
              undefined, // preset
              undefined, // backendName
              this.pinnedIncludeCoAuthoredBy ?? undefined,
              this.pinnedProjectContext ?? undefined,
              this._agentProfile,
              this.pinnedMemoryPolicy ?? undefined,
              this._agentId,
              this.shellProfile,
              this._modeSlug,
              this.modeBrowserContext(),
              !!this.config.session?.parentSessionId,
              this.artifactsPromptContext(),
            )),
          },
      // Use sdkCwd for SDK session storage - this is set once at session creation and never changes.
      // This ensures SDK can always find session transcripts regardless of workingDirectory changes.
      // Note: workingDirectory is still used for context injection and shown to the agent.
      // For fork attempts: use the parent's sdkCwd so the SDK subprocess can find the parent's
      // session file (stored under ~/.claude/projects/{cwd-hash}/). Without this, cross-CWD
      // branches (e.g., worktree ↔ main repo) fail with "No conversation found".
      cwd: resolvedCwd,
      // Multi-root (E2-10): the session's other folders (as `--add-dir`). Our PreToolUse hook is
      // what allows or asks for file access; this tells the CLI the folders belong to the session.
      ...(additionalDirectories.length > 0 ? { additionalDirectories } : {}),
      includePartialMessages: true,
      // Suggest next message (Settings → Input): after each reply the engine sends a
      // `prompt_suggestion` (a guess at the person's next message, on the turn's prompt cache),
      // shown grey in the empty message box. It arrives after the turn's `result`.
      ...(!miniConfig.enabled && getPromptSuggestionsEnabled() ? { promptSuggestions: true } : {}),
      // Tools configuration:
      // - Mini agents: minimal set for quick config edits (reduces token count ~70%)
      // - Regular agents: full Claude Code toolset
      // - A session that works from its prompt alone: no tool
      tools: (() => {
        const toolsValue = claudeBuiltInTools(miniConfig, promptOnly);
        debug('[ClaudeAgent] 🔧 Tools configuration:', JSON.stringify(toolsValue));
        return toolsValue;
      })(),
      // Bypass SDK's built-in permission system - we handle all permissions via PreToolUse hook
      // This allows Safe Mode to properly allow read-only bash commands without SDK interference
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
      // Internal hooks, merged with automation hooks from buildSdkHooks() — always
      // empty today: agent events don't run automation actions (#1117)
      hooks: (() => {
        const userHooks: Partial<Record<string, SdkAutomationCallbackMatcher[]>> = this.automationSystem?.buildSdkHooks() ?? {};
        if (Object.keys(userHooks).length > 0) {
          debug('[CraftAgent] User SDK hooks loaded:', Object.keys(userHooks).join(', '));
        }

        // Internal hooks for permission handling and logging
        const internalHooks: Record<string, SdkAutomationCallbackMatcher[]> = {
        PreToolUse: [{
          // a rule may ask somebody first (CTL-13), and a call whose hook ran out of time would run
          ...(messageRulesOf(this.config.session?.id) && { timeout: 86_400 }),
          hooks: [this.pendingSteers.wrapHook(withoutConnectionKey.call(this, withEditorTerminal.call(this, withOwnValues(sessionId, resolvedCwd, withPictureThatFits.call(this, resolvedCwd, withHooksJsonPreToolUse(withAgentPreToolUseHooks(async (_hookInput, _toolUseId, hookOptions) => {
            // Only handle PreToolUse events
            if (_hookInput.hook_event_name !== 'PreToolUse') {
              return { continue: true };
            }
            // Validate the fields we depend on are actually present
            if (!_hookInput.tool_name || !_hookInput.tool_use_id) {
              return { continue: true };
            }
            const input = _hookInput as Required<Pick<typeof _hookInput, 'tool_name' | 'tool_use_id'>> & typeof _hookInput;

            // Sub-agents (the SDK's Agent tool workers) read the parent's memory but never change
            // it (KR-106): they share this session's tools, so memory writes are refused here.
            const subagentMemoryBlock = memoryWriteBlockedForSubagent(input.tool_name, (_hookInput as { agent_id?: string }).agent_id);
            if (subagentMemoryBlock) {
              return blockWithReason(subagentMemoryBlock);
            }

            // Track Read tool calls for prerequisite checking
            if (input.tool_name === 'Read') {
              this.prerequisiteManager.trackReadTool(input.tool_input as Record<string, unknown>);
            }

            // Get current permission mode (single source of truth)
            const permissionMode = getPermissionMode(sessionId);
            this.onDebug?.(`PreToolUse hook: ${input.tool_name} (sessionId=${sessionId}, permissionMode=${permissionMode})`);

            // Everybody from here on reads the path that the tool opens
            const givenInput = input.tool_input as Record<string, unknown>;
            const toolInput = withPlainPaths(input.tool_name, givenInput, resolvedCwd);

            // Supervised mode (#35): before a later step runs any tool, the user reviews the
            // earlier steps' file edits. Sub-agent calls run inside the parent's step.
            const isSubagentCall = !!(_hookInput as { agent_id?: string }).agent_id;
            const step = isSubagentCall || !this.supervisedReview.isEnabled()
              ? this.supervisedLatestStep
              : await this.supervisedStepFor(input.tool_use_id);
            if (!isSubagentCall) {
              const supervised = await runSupervisedReview({
                gate: this.supervisedReview,
                step,
                sessionPath: sessionId ? getSessionPath(this.workspaceRootPath, sessionId) : undefined,
                ask: (prompt) => this.askSupervisedReview(prompt),
                onDebug: (msg) => this.onDebug?.(msg),
              });
              if (supervised.type === 'block') return blockWithReason(supervised.reason);
            }

            // Snapshot the file a Write/Edit is about to change, for per-hunk review (#34).
            const captureBaseline = (finalInput: Record<string, unknown>, isAgain = false) => captureFileBaselineForTool({
              workspaceRootPath: this.workspaceRootPath,
              sessionId,
              toolName: input.tool_name,
              toolCallId: input.tool_use_id,
              input: finalInput,
              workingDirectory: resolvedCwd,
              isAgain,
              onDebug: (msg) => this.onDebug?.(msg),
            });
            const baseline = await captureBaseline(toolInput);

            // Build RTK context fresh per call so toggling the preference
            // takes effect without restart. `getRtkPath()` is cached per
            // process; only the storage read happens each time.
            const rtkContext: RtkContext | undefined = getRtkEnabled()
              ? { enabled: true, path: getRtkPath(), exclude: getRtkExcludeCommands() }
              : undefined;

            // Run centralized PreToolUse checks (plus the Guarded-mode risk check, when installed)
            const preToolUseInput: PreToolUseInput = {
              toolName: input.tool_name,
              input: toolInput,
              sessionId,
              permissionMode,
              workspaceRootPath: this.workspaceRootPath,
              workspaceId: extractWorkspaceSlug(this.workspaceRootPath, this.config.workspace.id),
              plansFolderPath: sessionId ? getSessionPlansPath(this.workspaceRootPath, sessionId) : undefined,
              dataFolderPath: sessionId ? getSessionDataPath(this.workspaceRootPath, sessionId) : undefined,
              workingDirectory: this.config.session?.workingDirectory,
              additionalDirectories: this.config.session?.additionalDirectories,
              activeSourceSlugs: this.activeToolServerSlugs(),
              allSourceSlugs: this.sourceManager.getAllSources().map(s => s.config.slug),
              hasSourceActivation: !!this.onSourceActivationRequest,
              isSkillAllowed: this.config.isSkillAllowed,
              skillRefusal: this.config.skillRefusal,
              permissionManager: this.permissionManager,
              prerequisiteManager: this.prerequisiteManager,
              keepSourceToolIntent: true,
              rtkContext,
              // Read per call, like rtk, so a Settings change reaches running sessions. Claude's Bash takes ms.
              commandTimeout: commandTimeoutContext(getTerminalCommandTimeoutSeconds(), 'ms'),
              // Default terminal profile (#32): Bash runs in the profile's shell.
              shellProfile: this.shellProfile ? { profile: this.shellProfile, wrapBash: true } : undefined,
              // Variables hooks keep for the agent's commands (CLAUDE_ENV_FILE)
              hookEnvDir: this.hooksJson.envFileDir(),
              variablesTakenAway: [...this.secretsTakenAway(), ...setByTheClaudeProgram()],
              fileToolsWriteUtf8: true,
              // Plan asks only where someone can answer (automations and task runs refuse instead)
              canAsk: () => isAttended(this.guardedModeCheck),
              onDebug: (msg) => this.onDebug?.(msg),
            };
            const rights = beforeToolChecks(preToolUseInput.sessionId, preToolUseInput.toolName, preToolUseInput.input);
            if (rights) await rights;
            let baseResult = asJudged(runPreToolUseChecks(preToolUseInput), toolInput === givenInput ? null : toolInput);
            // A hooks.json PreToolUse hook answered `ask` (MSH-14): the call shows the approval card
            const hookAsk = this.hooksJsonAsks.get(input.tool_use_id);
            if (hookAsk) baseResult = forceHookPermissionPrompt(baseResult, input.tool_name, toolInput, hookAsk);
            // Guarded-mode risk check (decision model): skipped without any await outside Guarded mode.
            let checkResult = baseResult;
            if (needsGuardedModeCheck(baseResult, preToolUseInput, this.guardedModeCheck)) {
              const turnSignal = this.currentQueryAbortController?.signal;
              const signals = [hookOptions?.signal, turnSignal].filter((signal): signal is AbortSignal => !!signal);
              checkResult = await applyGuardedModeCheck(baseResult, preToolUseInput, this.guardedModeCheck, {
                signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0],
              });
            }
            // SCN-7: the new lines of a pull request are looked at before it is opened; any other call waits for nothing
            const gated = throughPullRequestGate(checkResult, { toolName: input.tool_name, input: toolInput, sessionId, workingDirectory: this.config.session?.workingDirectory, signal: hookOptions?.signal });
            if (gated !== checkResult) checkResult = await gated;

            // Agent calls that name no model get the decision model's pick or the Settings default,
            // when cheaper than the session's model (first-party Claude only: aliases may not resolve elsewhere).
            // With an organization model allow-list (managed settings, issue #79) subagents run on the
            // session's (allowed) model: no model is filled in, and one the call names that the list does
            // not allow (aliases such as "haiku" included) is removed.
            const managedModels = getRuntimeManagedSettings(sessionId)
            const isAgentCall = input.tool_name === 'Agent' || input.tool_name === 'Task'
            const agentCallInput = checkResult.type === 'modify' ? checkResult.input : toolInput
            const stripSubagentModel = isAgentCall && !!managedModels.allowedModels
              && typeof agentCallInput?.model === 'string' && !isModelAllowed(managedModels, agentCallInput.model)
            const subagentModel = (checkResult.type === 'allow' || checkResult.type === 'modify')
              && isAgentCall && !managedModels.allowedModels && this.usesFirstPartyClaude()
              ? await chooseSubagentModel(checkResult.type === 'modify' ? checkResult.input : toolInput, this._model, {
                  configured: getSubagentModel(),
                  picker: this.subagentModelPicker,
                })
              : undefined;

            // Called for every allowed call, before the SDK runs the tool; a text: it must not run.
            // - An editor that the chat is used from saves what the person typed in the file (CLI-3).
            // - Supervised mode's next review knows the edit.
            // - Checkpoint (KR-107/108): snapshot the files an allowed edit is about to change.
            const beforeItRuns = async (finalInput: Record<string, unknown>): Promise<string | null> => {
              const editor = await beforeCallInEditor({ sessionId, toolName: input.tool_name, callId: input.tool_use_id, input: finalInput, cwd: resolvedCwd });
              if (editor.refusal !== undefined) return editor.refusal;
              if (editor.isSaved) await captureBaseline(finalInput, true);
              if (baseline) this.supervisedReview.recordEdit(input.tool_use_id, step);
              await captureCheckpointForToolUse(sessionId, input.tool_name, finalInput, (msg) => this.onDebug?.(msg));
              return null;
            };

            // Translate result to SDK format. The wrapper drains steers only
            // after this hook returns an emitting allow/modify result.
            switch (checkResult.type) {
              case 'allow': {
                const refusal = await beforeItRuns(toolInput);
                if (refusal !== null) return blockWithReason(refusal);
                if (stripSubagentModel) {
                  const { model: _blockedModel, ...withoutModel } = toolInput;
                  return {
                    continue: true,
                    hookSpecificOutput: {
                      hookEventName: 'PreToolUse' as const,
                      updatedInput: withoutModel,
                    },
                  };
                }
                if (subagentModel) {
                  return {
                    continue: true,
                    hookSpecificOutput: {
                      hookEventName: 'PreToolUse' as const,
                      updatedInput: { ...toolInput, model: subagentModel },
                    },
                  };
                }
                return { continue: true };
              }

              case 'modify': {
                const refusal = await beforeItRuns(checkResult.input);
                if (refusal !== null) return blockWithReason(refusal);
                return {
                  continue: true,
                  hookSpecificOutput: {
                    hookEventName: 'PreToolUse' as const,
                    updatedInput: stripSubagentModel
                      ? (({ model: _blockedModel, ...withoutModel }) => withoutModel)(checkResult.input)
                      : subagentModel ? { ...checkResult.input, model: subagentModel } : checkResult.input,
                  },
                };
              }

              case 'block': {
                const diagnostics = getPermissionModeDiagnostics(sessionId);
                this.onDebug?.(`__PERMISSION_BLOCK__${JSON.stringify({
                  sessionId,
                  toolName: input.tool_name,
                  effectiveMode: diagnostics.permissionMode,
                  modeVersion: diagnostics.modeVersion,
                  changedBy: diagnostics.lastChangedBy,
                  changedAt: diagnostics.lastChangedAt,
                  reason: checkResult.reason,
                })}`);
                return blockWithReason(checkResult.reason);
              }

              case 'source_activation_needed':
                return this.answerInactiveSourceCall(checkResult.sourceSlug, checkResult.sourceExists);

              case 'call_llm_intercept':
              case 'spawn_session_intercept':
                // Claude's session tools run in-process via SDK — just allow
                return { continue: true };

              case 'prompt': {
                const requestId = `perm-${input.tool_use_id}`;
                const command = checkResult.command || '';

                debug(`[PreToolUse] Requesting permission for ${input.tool_name}: ${command}`);

                const permissionPromise = new Promise<boolean>((resolve) => {
                  this.pendingPermissions.set(requestId, {
                    resolve,
                    toolName: input.tool_name,
                    command,
                    remember: checkResult.remember,
                  });
                });

                if (this.onPermissionRequest) {
                  this.onPermissionRequest({
                    requestId,
                    toolName: input.tool_name,
                    command,
                    description: checkResult.description,
                    arguments: permissionArguments(input.tool_name, checkResult.promptType, checkResult.modifiedInput ?? input.tool_input),
                    change: fileChangePreview(input.tool_name, checkResult.modifiedInput ?? toolInput, this.config.session?.workingDirectory),
                    type: checkResult.promptType,
                    appName: checkResult.appName,
                    reason: checkResult.reason,
                    impact: checkResult.impact,
                    requiresSystemPrompt: checkResult.requiresSystemPrompt,
                    // "Yes, and don't ask again" has something to remember: a key for the session, or a rule to save.
                    canRemember: checkResult.promptType === 'admin_approval' ? undefined : !!checkResult.remember || !!checkResult.allowRule,
                    alwaysAsk: checkResult.alwaysAsk,
                    denyRule: checkResult.denyRule,
                    allowRule: checkResult.allowRule,
                    offerAcceptEdits: checkResult.offerAcceptEdits,
                    offerAutoMode: checkResult.offerAutoMode,
                    autoModeRisk: checkResult.autoModeRisk,
                    rememberForMinutes: checkResult.rememberForMinutes,
                    commandHash: checkResult.commandHash,
                    approvalTtlSeconds: checkResult.approvalTtlSeconds,
                  });
                } else {
                  this.pendingPermissions.delete(requestId);
                  return {
                    continue: false,
                    decision: 'block' as const,
                    reason: 'No permission handler available',
                  };
                }

                const allowed = await permissionPromise;
                if (!allowed) {
                  // A PermissionRequest hook's refusal: the agent reads its reason and carries on,
                  // as on Pi (hooks finding 7). The person's own No still ends the turn.
                  const hookDenial = this.takeHookPermissionDenial(requestId);
                  if (hookDenial) return blockWithReason(hookDenial);
                  return {
                    continue: false,
                    decision: 'block' as const,
                    reason: 'User denied permission',
                  };
                }

                const meanwhile = await refusedMeanwhile(preToolUseInput);
                if (meanwhile) return blockWithReason(meanwhile);

                // User approved — return with modified input if transforms were applied
                const refusal = await beforeItRuns(checkResult.modifiedInput ?? toolInput);
                if (refusal !== null) return blockWithReason(refusal);
                if (checkResult.modifiedInput) {
                  return {
                    continue: true,
                    hookSpecificOutput: {
                      hookEventName: 'PreToolUse' as const,
                      updatedInput: checkResult.modifiedInput,
                    },
                  };
                }
                return { continue: true };
              }
            }
          })))))))],
        }],
        // The values of secrets are replaced by their names (replaceToolOutput), and large MCP tool
        // results (external servers, session tools) are saved to a file and summarized or previewed,
        // BEFORE the model sees them. API tools (api_*) are guarded in
        // api-tools.ts already and come through unchanged.
        // No matcher on purpose: a PostToolUse hook that matches a tool also stops the CLI
        // (>=0.3.287) from detaching that call to the background when the user sends a message
        // mid-turn. Craft never sees a detached call's late result (it reaches the model as a
        // queued task notification), so keep every tool attached. The event adapter still
        // renders a detached placeholder sensibly (`isDetachedToolCallResult`).
        // Coding mode: a Bash `gh pr create` pins the PR it opened (pinCreatedPrHook). A Bash
        // command that ran past the terminal command timeout is stopped if the CLI moved it to the
        // background, and the model is told (enforceCommandTimeoutHook). Glob / Grep results drop
        // paths excluded by the agent ignore files (filterIgnoredSearchOutput). Hooks run in
        // parallel on the original output; they act on different tools.
        PostToolUse: [{
          // a person may be asked about it (CTL-13)
          ...(messageRulesOf(this.config.session?.id) && { timeout: ASKED_FOR_SECONDS }),
          hooks: withModelsCommand(sessionId, [
            // Secrets by their names, large MCP outputs by a summary or preview
            async (input, _toolUseId, hookOptions) => this.replaceToolOutput(input, hookOptions?.signal),
            async (input) => this.pinCreatedPrHook(input),
            async (input) => this.enforceCommandTimeoutHook(input),
            // Agent ignore files (E6-4): Glob / Grep results without excluded paths
            async (input) => this.filterIgnoredSearchOutput(input),
            // Post Tool Use hooks (E7-2): their output reaches the model with the result
            async (input) => this.agentPostToolUseHook(input),
            // The profile's rate limit (PRV-04): the next request waits for its slot
            async () => this.waitForRequestSlot(),
          ], () => keyVariablesOf(this.connectionEnv)),
        }],
        PostToolUseFailure: [{
          ...(messageRulesOf(this.config.session?.id) && { timeout: ASKED_FOR_SECONDS }),
          hooks: withModelsCommand(sessionId, [
            async (input, _toolUseId, hookOptions) => lookAtFailure.call(this, input, hookOptions?.signal),
            async (input) => this.agentPostToolUseHook(input),
            async () => this.waitForRequestSlot(),
          ], () => keyVariablesOf(this.connectionEnv)),
        }],
        // The run's limit of steps (a sub-task's `maxTurns`, `nexgile -p --max-steps`): the last one's tools are done, and no
        // further request goes out. The steps of a sub-agent are not counted
        PostToolBatch: [{
          hooks: [async (input) => (input as { agent_id?: string }).agent_id || !endDelegatedTurnsWhenSpent(this.config.session?.id)
            ? { continue: true }
            : { continue: false, stopReason: 'The limit of steps is reached.' }],
        }],
        // The program shortened the chat, also in the middle of a turn: what the agent was told once goes behind its summary
        SessionStart: [{
          matcher: 'compact',
          hooks: saidByHooks(async input => {
            // A sub-agent's own chat was shortened: it has not heard of any of this
            if ('agent_id' in input && input.agent_id) return null;
            const text = await this.contextAfterSummary(afterSummaryCharacters(Math.min(this.usageTracker.getContextWindow() ?? 200_000, this.config.autoCompactWindow ?? Infinity)));
            this.isSaidAgain = text !== null;
            return text;
          }),
        }],
        // The profile's rate limit (PRV-04) for a turn's first request
        UserPromptSubmit: [{
          hooks: [
            async () => this.waitForRequestSlot(),
            // What the engine writes down for itself is looked at when it rests (CTL-13)
            async (input) => {
              const chat = this.config.session?.id;
              const { transcript_path: place } = input as { transcript_path?: unknown };
              if (chat && typeof place === 'string') messageRulesOf(chat)?.writesTo(chat, place);
              return { continue: true };
            },
          ],
        }],

        // ═══════════════════════════════════════════════════════════════════════════
        // SUBAGENT HOOKS: the project's instructions - parent tracking uses SDK's parent_tool_use_id
        // ═══════════════════════════════════════════════════════════════════════════
        SubagentStart: [{
          hooks: [async (input, _hookToolUseID) => {
            const typedInput = input as { agent_id?: string; agent_type?: string };
            debug(`[ClaudeAgent] SubagentStart: agent_id=${typedInput.agent_id}, type=${typedInput.agent_type}`);
            return { continue: true };
          }, ...instructionsForSubAgents(() => this.claudeMdForSubAgent())],
        }],
        SubagentStop: [{
          hooks: [async (input, _toolUseID) => {
            const typedInput = input as { agent_id?: string; agent_transcript_path?: string };
            debug(`[ClaudeAgent] SubagentStop: agent_id=${typedInput.agent_id}, transcript=${typedInput.agent_transcript_path ?? 'none'}`);
            // If this sub-agent belongs to a running Workflow (its transcript
            // lives under .../workflows/wf_XXX/), attribute its completion to the
            // owning workflow chip so the user sees live fan-out progress. The
            // transcript path is the only place the wf_ id is exposed to us;
            // ordinary sub-agents live under .../subagents/agent-* and return null.
            const workflowId = parseWorkflowIdFromTranscriptPath(typedInput.agent_transcript_path);
            if (workflowId && this.onBackgroundEvent) {
              this.onBackgroundEvent({
                type: 'workflow_agent_completed',
                workflowId,
                agentId: typedInput.agent_id ?? '',
              });
            }
            return { continue: true };
          }],
        }],
        };

        // hooks.json events the SDK reports itself (MSH-12): sub-agents, tool batches, teams,
        // MCP elicitation, an automatic condense, worktrees. Only events with hooks register.
        const hooksJsonSdkHooks = buildHooksJsonSdkHooks({
          emitHookEvent: (event, hookInput) => this.emitHookEvent(event, hookInput),
          hasHookEvent: event => this.hasHooksJsonEvent(event),
          sessionId: this.config.session?.id ?? '',
          noteCompactSummary: summary => this.noteCompactSummary(summary),
        });

        // Merge internal hooks with user hooks from automations.json
        // Internal hooks run first (permissions), then user hooks
        const mergedHooks: Record<string, SdkAutomationCallbackMatcher[]> = { ...internalHooks };
        for (const [event, matchers] of [...Object.entries(hooksJsonSdkHooks), ...Object.entries(userHooks)] as [string, SdkAutomationCallbackMatcher[]][]) {
          if (!matchers) continue;
          if (mergedHooks[event]) {
            // Append user hooks after internal hooks
            mergedHooks[event] = [...mergedHooks[event]!, ...matchers];
          } else {
            // Add new event hooks
            mergedHooks[event] = matchers;
          }
        }

        return mergedHooks;
      })(),
      // Continue from previous session if we have one (enables conversation history & auto compaction)
      // Skip resume on retry (after session expiry) to start fresh
      // For branched sessions: fork the parent session so the agent has full conversation context
      ...(!_isRetry && this.sessionId
        ? { resume: this.sessionId }
        : !_isRetry && this.branchFromSdkSessionId
          ? {
              resume: this.branchFromSdkSessionId,
              forkSession: true,
              // Trim the forked conversation at the branch point so the model
              // only sees messages up to where the user branched, not the full parent.
              ...(this.branchFromSdkTurnId ? { resumeSessionAt: this.branchFromSdkTurnId } : {}),
            }
          : {}),
      mcpServers,
      // With an organization MCP allow-list (managed settings, issue #79) the CLI starts only the servers
      // the app passes (already checked), never ones from .mcp.json or ~/.claude.json.
      ...(getRuntimeManagedSettings(sessionId).allowedMcpServers ? { strictMcpConfig: true } : {}),
      ...(sdkSandbox ? { sandbox: sdkSandbox } : {}),
      // No `canUseTool`: `permissionMode: 'bypassPermissions'` shadows it (SDK never calls it,
      // and since SDK 0.3.198 the combination triggers a runtime warning on every query).
      // All permission logic is handled via the PreToolUse hook instead (see hooks.PreToolUse above).
      // Bash permission logic is in PreToolUse where it actually executes.
      // Selectively disable tools - file tools are disabled (use MCP), web/code controlled by settings
      disallowedTools,
      // No plugins — skills are handled by BaseAgent.chat() via read-before-execute
      // (the model reads SKILL.md files directly, enforced by PrerequisiteManager)
      plugins: [],
      // Sub-agents bundled in installed Nexgile plugins (#62), as `{plugin}:{agent}`, and those of a trusted repository
      ...(() => {
        try {
          const agents = { ...agentsOfRepository(resolvedCwd), ...forChat(sessionId, () => loadPluginAgentDefinitions(this.workspaceRootPath)) };
          return Object.keys(agents).length > 0 ? { agents } : {};
        } catch (e) {
          debug('[chat] Failed to load plugin agents:', e);
          return {};
        }
      })(),
    };

    // Only the 1M entry runs with the 1M window (COW-04): every other entry turns it off in the CLI.
    // Read when the CLI process starts, so a switch between the two starts a new query (persistent-query.ts).
    options.env = applyContext1MEnv(options.env, effectiveModel);

    // Capture the binary path the SDK will actually use (Electron-bundled custom
    // path, CLI/dev-runtime path from getDefaultOptions, or undefined for SDK
    // auto-discovery via node_modules). Used by the ENOENT classifier to tell
    // "binary missing" apart from "cwd missing" — both surface as ENOENT from spawn().
    const resolvedBinaryPath = options.pathToClaudeCodeExecutable;

    // In a cloud workspace the program, whose file tools open what was asked about a moment before, does not see what the runner keeps for others (#2305)
    const seen = throughAgentView(resolvedBinaryPath, sessionId);
    if (seen) {
      options.pathToClaudeCodeExecutable = seen.program;
      options.env = { ...options.env, ...seen.env };
    }

    // Track whether we're trying to resume a session (for error handling)
    // Also covers branch fork attempts where sessionId is null but branchFromSdkSessionId is set
    const wasResuming = !_isRetry && (!!this.sessionId || !!this.branchFromSdkSessionId);
    // Track whether this turn attempted branch-point cutoff via resumeSessionAt.
    // Needed for targeted fallback when the parent message UUID no longer exists server-side.
    const attemptedBranchCutoff = !_isRetry && !!this.branchFromSdkSessionId && !!this.branchFromSdkTurnId;

    // Log resume attempt for debugging session failures
    if (wasResuming) {
      debug(`[ClaudeAgent] Attempting to resume SDK session: ${this.sessionId}`);
      if (this.branchFromSdkSessionId) {
        debug(`[ClaudeAgent] Branch fork: parentSdkSessionId=${this.branchFromSdkSessionId}, branchFromSdkCwd=${this.branchFromSdkCwd}, resumeSessionAt=${this.branchFromSdkTurnId}, childSdkCwd=${this.config.session?.sdkCwd}`);
      }
    } else {
      debug(`[ClaudeAgent] Starting fresh SDK session (no resume)`);
    }

    // Create AbortController for this query - allows force-stopping via forceAbort()
    this.currentQueryAbortController = new AbortController();
    const optionsWithAbort = {
      ...options,
      abortController: this.currentQueryAbortController,
    };

    // Known SDK slash commands that bypass context wrapping.
    // These are sent directly to the SDK without date/session/source context.
    // Currently only 'compact' is supported - add more here as needed.
    const SDK_SLASH_COMMANDS = ['compact'] as const;

    // Detect SDK slash commands - must be sent directly without context wrapping.
    // Pattern: /command or /command <instructions>
    const trimmedMessage = userMessage.trim();
    const commandMatch = trimmedMessage.match(/^\/([a-z]+)(\s|$)/i);
    const commandName = commandMatch?.[1]?.toLowerCase();
    const isSlashCommand = commandName &&
      SDK_SLASH_COMMANDS.includes(commandName as typeof SDK_SLASH_COMMANDS[number]) &&
      !attachments?.length;

    // For SDK-fork branches: prepend a one-time context hint so the model treats
    // the parent conversation history (already in the SDK's messages via --fork-session)
    // as part of this conversation. Without this, the model sees new session metadata
    // and treats prior messages as "not this session."
    // branchFromSdkSessionId is non-null only on the first message (cleared after fork/recovery).
    let effectiveUserMessage = userMessage;
    if (!_isRetry && this.branchFromSdkSessionId) {
      const branchHint = `<branch_context>
This is a branched conversation. All prior messages in this conversation are part of your shared context with the user. When the user refers to "this conversation" or asks what you discussed, include the full conversation history — not just messages after the branch point.
</branch_context>`;
      effectiveUserMessage = `${branchHint}\n\n${userMessage}`;
      debug('[chat] Injected SDK-fork branch context hint into first message');
    }

    // The message says how the folder's repository stands. A command goes as it is, without that
    const git = isSlashCommand ? undefined : await this.promptBuilder.askGit();

    // Stopped while the turn was prepared, perhaps before there was anything that could be aborted
    if (this.wasStopped()) throw new AbortError('The turn was stopped before it began');

    // Create the query - handle slash commands, binary attachments, or regular messages.
    //
    // WS2 keep-alive: ride ONE persistent streaming-input query for both normal
    // turns and /compact. The installed SDK accepts raw SDKUserMessage content
    // '/compact' on the live input; using a second query here leaves the old
    // persistent iterator alive and resumes the uncompacted history afterwards.
    let turnMessageSource: AsyncIterable<SDKMessage>;
    let persistentTurn: { aborted: boolean } | null = null;
    if (this.keepBackgroundTasksAlive && isSlashCommand) {
      debug(`[chat] Detected SDK slash command on persistent input: ${trimmedMessage}`);
      const sdkMessage: SDKUserMessage = {
        type: 'user',
        message: { role: 'user', content: trimmedMessage },
        parent_tool_use_id: null,
      };
      turnMessageSource = await this.beginPersistentTurn(sdkMessage, optionsWithAbort, thinkingOptions);
      persistentTurn = this.activeTurnState;
    } else if (this.keepBackgroundTasksAlive && !isSlashCommand) {
      const sdkMessage = this.promptBuilder.withGit(git, () => this.buildSDKUserMessage(effectiveUserMessage, attachments));
      turnMessageSource = await this.beginPersistentTurn(sdkMessage, optionsWithAbort, thinkingOptions, goesOnWithOwnTurn);
      persistentTurn = this.activeTurnState;
    } else if (isSlashCommand) {
      // Send slash commands directly to SDK without context wrapping.
      // The SDK processes these as internal commands (e.g., /compact triggers compaction).
      debug(`[chat] Detected SDK slash command: ${trimmedMessage}`);
      this.currentQuery = query({ prompt: trimmedMessage, options: optionsWithAbort });
      turnMessageSource = this.currentQuery;
    } else if (hasBinaryAttachments) {
      const sdkMessage = this.promptBuilder.withGit(git, () => this.buildSDKUserMessage(effectiveUserMessage, attachments));
      async function* singleMessage(): AsyncIterable<SDKUserMessage> {
        yield sdkMessage;
      }
      this.currentQuery = query({ prompt: singleMessage(), options: optionsWithAbort });
      turnMessageSource = this.currentQuery;
    } else {
      // Simple string prompt for text-only messages (may include text file contents)
      const prompt = this.promptBuilder.withGit(git, () => this.buildTextPrompt(effectiveUserMessage, attachments));
      this.currentQuery = query({ prompt, options: optionsWithAbort });
      turnMessageSource = this.currentQuery;
    }

    // Initialize event adapter for this turn
    // Session directory prevents race condition when concurrent sessions clobber toolMetadataStore.
    const metadataSessionDir = getSessionPath(this.workspaceRootPath, sessionId);
    this.eventAdapter.updateSessionDir(metadataSessionDir);
    this.eventAdapter.startTurn();
    if (isSlashCommand && commandName === 'compact') {
      this.eventAdapter.expectManualCompaction();
    }

    // Process SDK messages and convert to AgentEvents
    let receivedComplete = false;
    // Track whether we received any assistant content (for empty response detection)
    // When SDK returns empty response (e.g., failed resume), we need to detect and recover
    let receivedAssistantContent = false;
    let suppressedSessionExpiredError = false;
    let suppressedBranchCutoffError = false;
    // Source-activation auto-restart drain controller (#790). Captures the
    // pending restart on the first triggering tool_result and drains sibling
    // tool_results from the same parallel-tool batch before firing
    // `source_activated` + `forceAbort` — otherwise the session journal
    // ends up with orphan `tool_use` IDs that block subsequent sends.
    const sourceActivationDrain = new SourceActivationDrainController('batch-boundary');
    try {
      // Flag-OFF: `turnMessageSource === this.currentQuery` (unchanged). Flag-ON:
      // it's the per-turn channel, so breaking/ending here never closes the query.
      for await (const message of turnMessageSource) {
        // Track if we got any text content from assistant
        if ('type' in message && message.type === 'assistant' && 'message' in message) {
          const assistantMsg = message.message as { id?: string; content?: unknown[] };
          if (assistantMsg.content && Array.isArray(assistantMsg.content) && assistantMsg.content.length > 0) {
            receivedAssistantContent = true;
          }
          // Supervised mode (#35): a step is one model response; remember which one each tool call is in.
          if (!(message as { parent_tool_use_id?: string | null }).parent_tool_use_id) {
            this.noteSupervisedStep(assistantMsg);
          }
        }
        // Also track text_delta events as assistant content (nested in stream_event)
        if ('type' in message && message.type === 'stream_event' && 'event' in message) {
          const event = (message as { event: { type: string } }).event;
          if (event.type === 'content_block_delta' || event.type === 'message_start') {
            receivedAssistantContent = true;
          }
          // A new model response of the main agent: the hooks' per-turn budgets start again (MSH-12)
          if (event.type === 'message_start' && !(message as { parent_tool_use_id?: string | null }).parent_tool_use_id) {
            this.noteModelTurnStart();
            // The profile's rate limit (PRV-04) counts from here
            this.noteRequestStarted();
          }
        }

        // Capture session ID for conversation continuity (only when it changes)
        if ('session_id' in message && message.session_id && message.session_id !== this.sessionId) {
          this.sessionId = message.session_id;
          // Notify caller of new SDK session ID (for immediate persistence)
          this.config.onSdkSessionIdUpdate?.(message.session_id);
          // Retire in-memory branch fork metadata (persistence handled by callback)
          if (this.branchFromSdkSessionId) {
            debug(`[ClaudeAgent] Branch fork established, retiring in-memory fork metadata`);
            this.branchFromSdkSessionId = null;
            this.branchFromSdkCwd = null;
            this.branchFromSdkTurnId = null;
          }
        }

        const events = await this.eventAdapter.adapt(message);
        for (const event of events) {
          this.releaseToolHandoffOn(event);

          // After source_test (or any session-scoped tool) successfully activates a
          // new source, activateSourceInSessionFn stashes a restart descriptor on the
          // agent. The drain controller captures the descriptor on the first
          // triggering tool_result and short-circuits per-event handling for any
          // sibling tool_results / synthetic background events in the same
          // adapted batch. The fire (yield source_activated + end the turn) happens
          // at end-of-batch below, NOT here — see #790 for the symptoms when
          // siblings were dropped.
          if (sourceActivationDrain.observe(event, () => this.consumePendingSourceActivationRestart())) {
            yield event;
            continue;
          }

          // Check for tool-not-found errors on inactive sources and attempt auto-activation
          const inactiveSourceError = this.detectInactiveSourceToolError(event, this.eventAdapter.getToolIndex());

          if (inactiveSourceError && this.onSourceActivationRequest) {
            const { sourceSlug, toolName } = inactiveSourceError;

            this.onDebug?.(`Detected tool call to inactive source "${sourceSlug}", attempting activation...`);

            try {
              const activated = await this.onSourceActivationRequest(sourceSlug);

              if (activated) {
                this.onDebug?.(`Source "${sourceSlug}" activated successfully, interrupting turn for auto-retry`);

                // Yield source_activated event immediately for auto-retry
                yield {
                  type: 'source_activated' as const,
                  sourceSlug,
                  // What the user typed, without this turn's host guidance (turnContext).
                  originalMessage: this.getCurrentTurnUserMessage() ?? userMessage,
                };

                // End the turn - no point letting the model continue without the tools
                this.endTurnForSourceActivation();
                return; // Exit the generator
              } else {
                this.onDebug?.(`Source "${sourceSlug}" activation failed (may need auth)`);
                // Let the original error through, but with more context
                const toolResultEvent = event as Extract<AgentEvent, { type: 'tool_result' }>;
                yield {
                  type: 'tool_result' as const,
                  toolUseId: toolResultEvent.toolUseId,
                  toolName: toolResultEvent.toolName,
                  result: `Source "${sourceSlug}" could not be activated. It may require authentication. Please check the source status in the sources panel.`,
                  isError: true,
                  input: toolResultEvent.input,
                  turnId: toolResultEvent.turnId,
                  parentToolUseId: toolResultEvent.parentToolUseId,
                };
                continue;
              }
            } catch (error) {
              this.onDebug?.(`Source "${sourceSlug}" activation error: ${error}`);
              // Let original error through
            }
          }

          // Reset prerequisite state on compaction (LLM loses guide content)
          if (event.type === 'info' && event.message === 'Compacted Conversation') {
            this.resetPrerequisiteState();
            if (this.isSaidAgain) event.isSaidAgain = true;
            this.isSaidAgain = false;
          }

          // Intercept large/binary/media-rich tool results for the session's copy: save assets
          // to disk and preview oversized text. The model has already seen this result (MCP
          // results were guarded in PostToolUse, built-in tools cap their own output), so no
          // summary is generated here: it would cost a model call for a copy nobody reads.
          if (event.type === 'tool_result' && !event.isError && event.result) {
            const guarded = await guardLargeResult(event.result, {
              sessionPath: metadataSessionDir,
              toolName: event.toolName || 'unknown',
              input: event.input,
              contextWindow: this.usageTracker.getContextWindow(),
            });
            if (guarded) {
              // The summary drops the output text; keep its password-entry lines, which the host
              // needs to redact the stored input.
              const result = isCanonicalBrowserToolName(event.toolName ?? '') ? keepPasswordEntryLines(event.result, guarded) : guarded;
              yield { ...event, result };
              continue;
            }
          }

          // Suggest CLI tools when Read fails on convertible file types
          if (event.type === 'tool_result' && event.toolName === 'Read' && event.isError && event.result) {
            const filePath = typeof event.input?.file_path === 'string' ? event.input.file_path : undefined;
            if (filePath) {
              const ext = filePath.split('.').pop()?.toLowerCase();
              const hint = ext ? CONVERTIBLE_FILE_HINTS[ext] : undefined;
              if (hint) {
                // Split "or" alternatives into separate backtick-wrapped commands
                const commands = hint.split(' or ').map(cmd => `\`${cmd} "${filePath}"\``).join(' or ');
                yield { ...event, result: `${event.result}\n\nTip: Use ${commands} to convert this file to readable text.` };
                continue;
              }
            }
          }

          // Suppress session-expired errors during resume/fork — don't yield
          // them to the caller. The post-loop recovery (wasResuming check)
          // will handle the retry. Without this, the error event reaches the
          // SessionManager which shows it as a toast before recovery runs.
          if (
            wasResuming && !_isRetry &&
            event.type === 'error' &&
            'message' in event && typeof event.message === 'string' &&
            event.message.includes('No conversation found with session ID')
          ) {
            debug('[SESSION_DEBUG] Suppressing session-expired error event for recovery:', event.message);
            suppressedSessionExpiredError = true;
            continue;
          }

          // Suppress resumeSessionAt branch-cutoff failures when the requested
          // parent message UUID no longer exists server-side (e.g., compaction/TTL).
          // We'll retry once without resumeSessionAt.
          if (
            attemptedBranchCutoff && wasResuming && !_isRetry &&
            event.type === 'error' &&
            'message' in event && typeof event.message === 'string' &&
            event.message.includes('No message found with message.uuid')
          ) {
            debug('[SESSION_DEBUG] Suppressing missing-UUID branch cutoff error for fallback:', event.message);
            suppressedBranchCutoffError = true;
            continue;
          }

          // Also suppress the complete event that follows a suppressed error —
          // recovery will produce its own completion flow.
          if ((suppressedSessionExpiredError || suppressedBranchCutoffError) && event.type === 'complete') {
            debug('[SESSION_DEBUG] Suppressing complete event after suppressed resume/fork error');
            receivedComplete = true; // prevent duplicate complete emission
            continue;
          }

          if (event.type === 'complete') {
            receivedComplete = true;
          }
          yield event;
        }

        // End-of-batch fire (#790): if the drain controller captured a
        // pending source-activation restart while iterating this adapted
        // SDK message, all sibling tool_results / interleaved synthetic
        // events have now been yielded. Emit `source_activated` and end the turn.
        const sourceActivationFire = sourceActivationDrain.shouldFireAtBoundary();
        if (sourceActivationFire) {
          this.onDebug?.(`source_test activated "${sourceActivationFire.sourceSlug}", drained sibling tool_results, restarting turn`);
          yield sourceActivationFire;
          this.endTurnForSourceActivation();
          return;
        }
      }

      // Keep-alive: a Stop (forceAbort) tears the persistent query down and only ends this turn's
      // channel, so the loop finishes without the AbortError a per-turn query throws. Take the
      // interruption path below instead of the empty-response recovery, which would clear the
      // SDK session and re-run the message the user just stopped.
      if (persistentTurn?.aborted) throw new AbortError('Request was aborted.');

      // Stream-end fallback (#790): the SDK stream ended without any batch
      // boundary firing — defensive against the SDK closing in the same
      // adapted batch the capture happened in. `return` is critical here —
      // without it we fall through to flushPending + the defensive
      // `complete` emission below, which would corrupt the auto-restart
      // contract (renderer expects `source_activated` to be the final event).
      const sourceActivationFireAtEnd = sourceActivationDrain.shouldFireAtBoundary();
      if (sourceActivationFireAtEnd) {
        this.onDebug?.(`source_test activated "${sourceActivationFireAtEnd.sourceSlug}", stream ended mid-batch, restarting turn`);
        yield sourceActivationFireAtEnd;
        this.endTurnForSourceActivation();
        return;
      }

      // Missing-UUID fallback: branch cutoff failed because resumeSessionAt target
      // no longer exists server-side. Retry once by resuming the child session
      // that was already established (without re-applying resumeSessionAt).
      if (suppressedBranchCutoffError && !_isRetry && this.sessionId) {
        debug('[SESSION_DEBUG] >>> DETECTED MISSING-UUID BRANCH CUTOFF ERROR - retrying on child session without cutoff');
        yield { type: 'info', message: 'Branch point was compacted on server, retrying with nearest available context...' };
        yield* this.chat(userMessage, attachments);
        return;
      }

      // Detect empty response when resuming - SDK silently fails resume if session is invalid
      // In this case, we got a new session ID but no assistant content
      debug('[SESSION_DEBUG] Post-loop check: wasResuming=', wasResuming, 'receivedAssistantContent=', receivedAssistantContent, '_isRetry=', _isRetry);
      if (wasResuming && !receivedAssistantContent && !_isRetry) {
        debug('[SESSION_DEBUG] >>> DETECTED EMPTY RESPONSE - triggering recovery');
        const wasBranchFork = !!this.branchFromSdkSessionId;
        if (wasBranchFork) {
          // Branch-fork failure: route through the shared helper so all four
          // fork fields are persisted atomically (sdkSessionId + branchFromSdk*),
          // and the parent conversation summary is injected into the retry.
          yield* this.recoverFromStaleBranchFork(userMessage, attachments, /* isPreSpawn */ false);
          return;
        }
        // Regular resume failure (no branch fork): clear the session and retry
        // with raw recovery context. onSdkSessionIdCleared persists the
        // cleared sdkSessionId; there are no branch fields to clear here.
        this.sessionId = null;
        this.config.onSdkSessionIdCleared?.();
        this.pinnedPreferencesPrompt = null;
        this.pinnedIncludeCoAuthoredBy = null;
        this.pinnedProjectContext = null;
        this.preferencesDriftNotified = false;

        let retryMessage = userMessage;
        const recoveryContext = this.buildRecoveryContext();
        if (recoveryContext) retryMessage = recoveryContext + userMessage;

        yield { type: 'info', message: 'Restoring conversation context...' };
        yield* this.chat(retryMessage, attachments, { isRetry: true });
        return;
      }

      // Defensive: flush any pending text that wasn't emitted
      // This can happen if the SDK sends an assistant message with text but skips the
      // message_delta event that normally triggers text_complete (rare edge scenarios)
      const flushedEvent = this.eventAdapter.flushPending();
      if (flushedEvent) {
        yield flushedEvent;
      }

      // Defensive: emit complete if SDK didn't send result message
      if (!receivedComplete) {
        yield { type: 'complete' };
      }
    } catch (sdkError) {
      // Debug: log inner catch trigger (stderr to avoid SDK JSON pollution)
      console.error(`[ClaudeAgent] INNER CATCH triggered: ${sdkError instanceof Error ? sdkError.message : String(sdkError)}`);

      // Handle user interruption
      if (sdkError instanceof AbortError) {
        const reason = this.lastAbortReason;
        this.lastAbortReason = null;  // Clear for next time

        // Keep a finished text block that was waiting for its message_delta: without the flush it
        // would be missing after a reload.
        const flushedOnAbort = this.eventAdapter.flushPending();
        if (flushedOnAbort) yield flushedOnAbort;

        // If interrupted before receiving any assistant content AND this was the first message,
        // clear session ID to prevent broken resume state where SDK session file is empty/invalid.
        // For later messages (messageCount > 0), keep the session ID to preserve conversation history.
        // The SDK session file should have valid previous turns we can resume from.
        if (!receivedAssistantContent && this.sessionId) {
          // Check if there are previous messages (completed turns) in this session
          // If yes, keep the session ID to preserve history on resume
          const hasCompletedTurns = this.config.getRecoveryMessages && this.config.getRecoveryMessages().length > 0;

          if (!hasCompletedTurns) {
            // First message was interrupted before any response - SDK session is empty/corrupt
            debug('[SESSION_DEBUG] First message interrupted before assistant content - clearing sdkSessionId:', this.sessionId);
            this.sessionId = null;
            this.config.onSdkSessionIdCleared?.();
          } else {
            // Later message interrupted - SDK session has valid history, keep it for resume
            debug('[SESSION_DEBUG] Later message interrupted - keeping sdkSessionId for history preservation:', this.sessionId);
          }
        }

        // Only emit "Interrupted" status for user-initiated stops
        // Plan submissions and redirects should be silent
        if (reason === AbortReason.UserStop) {
          yield { type: 'status', message: 'Interrupted' };
        }
        yield { type: 'complete' };
        return;
      }

      // Get error message regardless of error type
      // Note: SDK text errors like "API Error: 402..." are primarily handled in useAgent.ts
      // via text_complete event. This is a fallback for errors that don't emit text first.
      // parseError() will detect status codes (402, 401, etc.) in the raw message.
      const rawErrorMsg = sdkError instanceof Error ? sdkError.message : String(sdkError);
      const errorMsg = rawErrorMsg.toLowerCase();

      // Debug logging - always log the actual error and context
      this.onDebug?.(`Error in chat: ${rawErrorMsg}`);
      this.onDebug?.(`Context: wasResuming=${wasResuming}, isRetry=${_isRetry}`);

      // Check for auth errors - these won't be fixed by clearing session
      const isAuthError =
        errorMsg.includes('unauthorized') ||
        errorMsg.includes('401') ||
        errorMsg.includes('authentication failed') ||
        errorMsg.includes('invalid api key') ||
        errorMsg.includes('invalid x-api-key');

      if (isAuthError) {
        // Auth errors surface immediately - session manager handles retry by recreating agent
        const typedError = parseError(new Error(rawErrorMsg));
        yield { type: 'typed_error', error: typedError };
        yield { type: 'complete' };
        return;
      }

      // Rate limit errors - don't retry immediately, surface to user
      const isRateLimitError =
        errorMsg.includes('429') ||
        errorMsg.includes('rate limit') ||
        errorMsg.includes('too many requests');

      if (isRateLimitError) {
        // Parse to typed error using the captured/processed error message
        const typedError = parseError(new Error(rawErrorMsg));
        yield { type: 'typed_error', error: typedError };
        yield { type: 'complete' };
        return;
      }

      // Check for billing/payment errors (402) - don't retry these
      const isBillingError =
        errorMsg.includes('402') ||
        errorMsg.includes('payment required') ||
        errorMsg.includes('billing');

      if (isBillingError) {
        // Parse to typed error using the captured/processed error message, not the original SDK error
        // This ensures parseError sees "402 Payment required" instead of "process exited with code 1"
        const typedError = parseError(new Error(rawErrorMsg));
        yield { type: 'typed_error', error: typedError };
        yield { type: 'complete' };
        return;
      }

      // Check for .claude.json corruption — the SDK subprocess crashes if this file
      // is empty, BOM-encoded, or contains invalid JSON. Two error patterns:
      //   1. "CLI output was not valid JSON" — CLI wrote plain-text error to stdout
      //   2. "process exited with code 1" with stderr mentioning config corruption
      // See: claude-code#14442 (BOM), #2593 (empty file), #18998 (race condition)
      const stderrForConfigCheck = this.lastStderrOutput.join('\n').toLowerCase();
      const isConfigCorruption =
        (errorMsg.includes('not valid json') && (errorMsg.includes('claude') || errorMsg.includes('configuration'))) ||
        (errorMsg.includes('process exited with code') && (
          stderrForConfigCheck.includes('claude.json') ||
          stderrForConfigCheck.includes('configuration file') ||
          stderrForConfigCheck.includes('corrupted')
        ));

      if (isConfigCorruption && !_isRetry) {
        debug('[ClaudeAgent] Detected .claude.json corruption, repairing and retrying...');
        // Reset the once-per-process guard so ensureClaudeConfig() runs again
        // on the retry — it will repair the file before the next subprocess spawn
        resetClaudeConfigCheck();
        yield { type: 'info', message: 'Repairing configuration file...' };
        yield* this.chat(userMessage, attachments, { isRetry: true });
        return;
      }

      // Check for SDK process errors - these often wrap underlying billing/auth issues
      // The SDK's internal Claude Code process exits with code 1 for various API errors
      const isProcessError = errorMsg.includes('process exited with code');

      // Include captured stderr in diagnostics (used by multiple checks below)
      const stderrContext = this.lastStderrOutput.length > 0
        ? this.lastStderrOutput.join('\n')
        : undefined;

      // [SESSION_DEBUG] Comprehensive logging for session recovery investigation
      debug('[SESSION_DEBUG] === ERROR HANDLER ENTRY ===');
      debug('[SESSION_DEBUG] errorMsg:', errorMsg);
      debug('[SESSION_DEBUG] rawErrorMsg:', rawErrorMsg);
      debug('[SESSION_DEBUG] isProcessError:', isProcessError);
      debug('[SESSION_DEBUG] wasResuming:', wasResuming);
      debug('[SESSION_DEBUG] _isRetry:', _isRetry);
      debug('[SESSION_DEBUG] this.sessionId:', this.sessionId);
      debug('[SESSION_DEBUG] lastStderrOutput length:', this.lastStderrOutput.length);
      debug('[SESSION_DEBUG] lastStderrOutput:', this.lastStderrOutput.join('\n'));

      // Check for expired session error - SDK session no longer exists server-side.
      // This happens when sessions expire (TTL) or are cleaned up by Anthropic.
      // Check error message, raw error, AND stderr — the SDK may propagate the error
      // through different paths depending on version/timing.
      const SESSION_EXPIRED_MARKER = 'No conversation found with session ID';
      const isSessionExpired =
        suppressedSessionExpiredError ||  // stream-level suppression already detected this
        errorMsg.includes(SESSION_EXPIRED_MARKER) ||
        (rawErrorMsg || '').includes(SESSION_EXPIRED_MARKER) ||
        (stderrContext || '').includes(SESSION_EXPIRED_MARKER);
      debug('[SESSION_DEBUG] isSessionExpired:', isSessionExpired, 'suppressedSessionExpiredError:', suppressedSessionExpiredError);

      // Missing-UUID fallback may surface as a generic process-exit error in catch,
      // even after we suppressed the underlying stream error event above.
      // If branch cutoff failed but child session is established, retry once without cutoff.
      if (suppressedBranchCutoffError && wasResuming && !_isRetry && this.sessionId) {
        debug('[SESSION_DEBUG] >>> TAKING PATH: missing-UUID branch-cutoff fallback from catch');
        yield { type: 'info', message: 'Branch point was compacted on server, retrying with nearest available context...' };
        yield* this.chat(userMessage, attachments);
        return;
      }

      if (isSessionExpired && wasResuming && !_isRetry) {
        debug('[SESSION_DEBUG] >>> TAKING PATH: Session expired recovery');
        const wasBranchFork = !!this.branchFromSdkSessionId;
        console.error('[ClaudeAgent] SDK session expired server-side, clearing and retrying fresh');
        debug('[ClaudeAgent] SDK session expired server-side, clearing and retrying fresh');

        if (wasBranchFork) {
          // Branch-fork failure: route through the shared helper so the
          // four fork fields are persisted atomically (avoids next launch
          // reloading the dead parent and re-failing).
          yield* this.recoverFromStaleBranchFork(userMessage, attachments, /* isPreSpawn */ false);
          return;
        }

        // Regular resume failure: clear sessionId and retry with raw recovery context.
        this.sessionId = null;
        this.config.onSdkSessionIdCleared?.();
        this.pinnedPreferencesPrompt = null;
        this.pinnedIncludeCoAuthoredBy = null;
        this.pinnedProjectContext = null;
        this.preferencesDriftNotified = false;

        let retryMessage = userMessage;
        const recoveryContext = this.buildRecoveryContext();
        if (recoveryContext) retryMessage = recoveryContext + userMessage;

        yield { type: 'info', message: 'Session expired, restoring context...' };
        yield* this.chat(retryMessage, attachments, { isRetry: true });
        return;
      }

      // ─────────────────────────────────────────────────────────────────
      // ENOENT handling — runs BEFORE the `if (isProcessError)` gate
      // because the SDK throws spawn ENOENT as a `ReferenceError` with
      // message "Claude Code native binary not found at …", which does
      // not contain "process exited with code". Pre-uplift, the
      // detection lived inside `isProcessError` and never fired for the
      // case we actually care about.
      // ─────────────────────────────────────────────────────────────────
      const spawnError = sdkError as NodeJS.ErrnoException;
      const isSpawnEnoent = detectSpawnEnoent({
        errorCode: spawnError.code,
        errorSyscall: spawnError.syscall,
        rawErrorMsg,
        stderr: stderrContext,
      });

      if (isSpawnEnoent) {
        const reportedBinaryPath = extractSdkReportedBinaryPath(rawErrorMsg || '');
        const { getPathToClaudeCodeExecutable } = await import('../options.ts');
        const probedBinary = reportedBinaryPath || resolvedBinaryPath || getPathToClaudeCodeExecutable();
        const probedCwd = resolvedCwd || undefined;
        const binaryExists = probedBinary ? existsSync(probedBinary) : false;
        const cwdExists = probedCwd ? isExistingDirectory(probedCwd) : false;

        debug('[ClaudeAgent] ENOENT detected', {
          probedBinary, probedCwd, binaryExists, cwdExists,
          reportedBinaryPath,
          errorCode: spawnError.code, errorSyscall: spawnError.syscall,
        });

        // Stale cwd plus a branch parent → route to recovery (covers the
        // rare race where the pre-spawn guard didn't catch a cwd that
        // vanished between check and spawn).
        if (!cwdExists && !_isRetry && this.branchFromSdkSessionId) {
          yield* this.recoverFromStaleBranchFork(userMessage, attachments, /* isPreSpawn */ false);
          return;
        }

        // First attempt: retry once after 2s. Covers transient causes
        // (auto-update bundle-swap window, sandbox/quarantine, race)
        // regardless of which path looks missing.
        if (!_isRetry) {
          console.error('[ClaudeAgent] spawn ENOENT, retrying in 2s', {
            sessionId: this.config.session?.id,
            probedBinary, probedCwd,
            errorCode: spawnError.code, errorSyscall: spawnError.syscall,
            stderr: (stderrContext || '').slice(0, 200),
          });
          yield { type: 'info', message: 'Reconnecting after update...' };
          await new Promise(r => setTimeout(r, 2000));
          yield* this.chat(userMessage, attachments, { isRetry: true });
          return;
        }

        // Retry exhausted: surface a typed error pointed at the more-likely
        // cause. Cwd missing is more actionable when the binary is fine
        // (we can recover from a parent summary); otherwise blame the
        // binary (reinstall is the user's fix).
        const isCwdCause = !cwdExists && binaryExists;
        yield {
          type: 'typed_error',
          error: isCwdCause ? {
            code: 'sdk_cwd_missing',
            title: 'Branch source unavailable',
            message:
              "The folder this branched session was forked from doesn't exist here. " +
              'This typically happens after importing a session from another workspace. ' +
              'Retrying will start a fresh fork from a summary of the parent conversation.',
            details: [
              probedCwd ? `Subprocess cwd: ${probedCwd}` : '',
              probedBinary ? `Binary: ${probedBinary} (${binaryExists ? 'exists' : 'missing'})` : '',
            ].filter(Boolean) as string[],
            actions: [{ key: 'r', label: 'Retry', action: 'retry' as const }],
            canRetry: true,
            retryDelayMs: 1000,
            originalError: rawErrorMsg,
          } : {
            code: 'sdk_binary_missing',
            title: 'Claude Code binary missing from app bundle',
            message:
              'The Claude Agent SDK binary expected on disk is not present. ' +
              'This usually means the app bundle is incomplete (interrupted download, partial update, ' +
              'or a security tool removed it). Reinstalling Nexgile Code typically fixes this.',
            details: [
              probedBinary ? `Expected binary: ${probedBinary}` : 'Binary path: unknown',
              probedCwd ? `Subprocess cwd: ${probedCwd} (${cwdExists ? 'exists' : 'missing'})` : '',
            ].filter(Boolean) as string[],
            actions: [{ key: 'r', label: 'Retry', action: 'retry' as const }],
            canRetry: true,
            retryDelayMs: 1000,
            originalError: rawErrorMsg,
          },
        };
        yield { type: 'complete' };
        return;
      }

      if (isProcessError) {
        if (stderrContext) {
          debug('[SDK process error] Captured stderr:', stderrContext);
        }

        // Check for Windows SDK setup error (missing .claude/skills directory)
        const windowsSkillsError = buildWindowsSkillsDirError(stderrContext || rawErrorMsg);
        if (windowsSkillsError) {
          yield windowsSkillsError;
          yield { type: 'complete' };
          return;
        }

        debug('[SESSION_DEBUG] >>> TAKING PATH: Run diagnostics (not session expired)');

        // Run diagnostics to identify specific cause (2s timeout)
        // Derive authType from the default LLM connection
        const { getDefaultLlmConnection, getLlmConnection } = await import('../../config/storage.ts');
        // The session's own connection: its base URL is the endpoint the CLI used (the
        // diagnostics fall back to process.env, which holds no connection's endpoint).
        const connSlug = this.config.connectionSlug ?? getDefaultLlmConnection();
        const connection = connSlug ? getLlmConnection(connSlug) : null;
        // Map connection authType to legacy AuthType format for diagnostics
        let diagnosticAuthType: AuthType | undefined;
        if (connection) {
          if (connection.authType === 'api_key' || connection.authType === 'api_key_with_endpoint' || connection.authType === 'bearer_token') {
            diagnosticAuthType = 'api_key';
          } else if (connection.authType === 'oauth') {
            diagnosticAuthType = 'oauth_token';
          }
        }
        const diagnostics = await runErrorDiagnostics({
          authType: diagnosticAuthType,
          workspaceId: this.config.workspace?.id,
          rawError: stderrContext || rawErrorMsg,
          providerType: this.config.providerType || connection?.providerType,
          baseUrl: connection?.baseUrl,
        });

        debug('[SESSION_DEBUG] diagnostics.code:', diagnostics.code);
        debug('[SESSION_DEBUG] diagnostics.title:', diagnostics.title);
        debug('[SESSION_DEBUG] diagnostics.message:', diagnostics.message);

        // Get recovery actions based on diagnostic code
        const actions = diagnostics.code === 'token_expired' || diagnostics.code === 'mcp_unreachable'
          ? [
              { key: 'w', label: 'Open workspace menu', command: '/workspace' },
              { key: 'r', label: 'Retry', action: 'retry' as const },
            ]
          : diagnostics.code === 'invalid_credentials' || diagnostics.code === 'billing_error'
          ? [
              { key: 's', label: 'Update credentials', command: '/settings', action: 'settings' as const },
            ]
          : [
              { key: 'r', label: 'Retry', action: 'retry' as const },
              { key: 's', label: 'Check settings', command: '/settings', action: 'settings' as const },
            ];

        yield {
          type: 'typed_error',
          error: {
            code: diagnostics.code,
            title: diagnostics.title,
            message: diagnostics.message,
            // Include stderr in details if we captured any useful output
            details: stderrContext
              ? [...(diagnostics.details || []), `SDK stderr: ${stderrContext}`]
              : diagnostics.details,
            actions,
            canRetry: diagnostics.code !== 'billing_error' && diagnostics.code !== 'invalid_credentials',
            retryDelayMs: 1000,
            originalError: stderrContext || rawErrorMsg,
          },
        };
        yield { type: 'complete' };
        return;
      }

      // Session-related retry: only if we were resuming and haven't retried yet
      debug('[SESSION_DEBUG] isProcessError=false, checking wasResuming fallback');
      if (wasResuming && !_isRetry) {
        debug('[SESSION_DEBUG] >>> TAKING PATH: wasResuming fallback retry');
        const wasBranchFork = !!this.branchFromSdkSessionId;

        if (wasBranchFork) {
          // Generic error during a fork attempt: route through the shared
          // helper so all four fork fields are persisted atomically and
          // the parent summary is injected into the retry.
          yield* this.recoverFromStaleBranchFork(userMessage, attachments, /* isPreSpawn */ false);
          return;
        }

        // Regular resume failure (no branch fork): clear sessionId only.
        this.sessionId = null;
        this.config.onSdkSessionIdCleared?.();
        this.pinnedPreferencesPrompt = null;
        this.pinnedIncludeCoAuthoredBy = null;
        this.pinnedProjectContext = null;
        this.preferencesDriftNotified = false;

        let retryMessage = userMessage;
        const recoveryContext = this.buildRecoveryContext();
        if (recoveryContext) retryMessage = recoveryContext + userMessage;

        const statusMessage = errorMsg.includes('session') || errorMsg.includes('resume')
          ? 'Conversation sync failed, restoring context...'
          : 'Request failed, retrying with context...';

        yield { type: 'info', message: statusMessage };
        yield* this.chat(retryMessage, attachments, { isRetry: true });
        return;
      }

      debug('[SESSION_DEBUG] >>> TAKING PATH: Final fallback (show generic error)');
      // Retry also failed, or wasn't resuming - show generic error
      // (Auth, billing, and rate limit errors are handled above)
      const rawMessage = sdkError instanceof Error ? sdkError.message : String(sdkError);

      yield { type: 'error', message: rawMessage };
      yield { type: 'complete' };
      return;
    }

  } catch (error) {
    // Stopped while the turn was being prepared (e.g. during the keep-alive thinking update): an
    // interruption, not an error.
    if (error instanceof AbortError) {
      yield { type: 'complete' };
      return;
    }

    // Debug: log outer catch trigger (stderr to avoid SDK JSON pollution)
    console.error(`[ClaudeAgent] OUTER CATCH triggered: ${error instanceof Error ? error.message : String(error)}`);
    console.error(`[ClaudeAgent] Error stack: ${error instanceof Error ? error.stack : 'no stack'}`);

    const errorMessage = error instanceof Error ? error.message : String(error);

    // Check if this is a recognizable error type
    const typedError = parseError(error);
    if (typedError.code !== 'unknown_error') {
      // Known error type - show user-friendly message with recovery actions
      yield { type: 'typed_error', error: typedError };
    } else {
      // Unknown error - show raw message
      yield { type: 'error', message: errorMessage };
    }
    // emit complete even on error so application knows we're done
    yield { type: 'complete' };
  } finally {
    // [bg-lifecycle] Nulling currentQuery closes the SDK query iterator, which
    // tears down the per-turn subprocess and any background sub-agents it
    // launched. This is the teardown point referenced by WS2-step0: background
    // agents die HERE at turn end, not when a second user message arrives.
    // WS2: in keep-alive mode the persistent query is kept open across turns —
    // the per-turn channel already ended at `result`, and teardown happens only
    // via teardownPersistentQuery() (dispose/auth-fail/recreate/clearHistory).
    // Flag-OFF path is unchanged: null currentQuery → subprocess teardown.
    if (this.keepBackgroundTasksAlive && this.persistentInput) {
      debug(`[bg-lifecycle] chat() turn finished — persistent query kept alive`, { sessionId: this.config.session?.id, sdkSessionId: this.sessionId });
    } else {
      debug(`[bg-lifecycle] chat() finally — currentQuery nulled, subprocess torn down`, { sessionId: this.config.session?.id, sdkSessionId: this.sessionId, keepAlive: this.keepBackgroundTasksAlive });
      this.currentQuery = null;
    }
  }
}
