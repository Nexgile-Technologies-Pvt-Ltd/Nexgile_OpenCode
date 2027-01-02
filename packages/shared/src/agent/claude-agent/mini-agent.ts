/**
 * Mini-agent config, mini completions, spawn cwd and branch fallback context.
 *
 * Part of ClaudeAgent, split out of claude-agent.ts (issue #90). Functions that take
 * `this: ClaudeAgent` are the bodies of ClaudeAgent methods; the class delegates to them.
 */

import { query } from '@anthropic-ai/claude-agent-sdk'
import { getTextCompletionOptions } from '../options.ts'
import { type MiniAgentConfig, MINI_AGENT_TOOLS, MINI_AGENT_MCP_KEYS } from '../base-agent.ts'
import { isAdaptiveThinkingAlwaysOnModel, getDefaultSummarizationModel } from '../../config/models.ts'
import type { FileAttachment } from '../../utils/files.ts'
import { LLM_QUERY_TIMEOUT_MS, llmQueryAbortError, type LLMQueryOptions, type LLMQueryRequest, type LLMQueryResult } from '../llm-tool.ts'
import { consumeLlmQueryMessages } from '../claude-llm-query.ts'
import { withSideUsage } from '../side-usage.ts'
import { forChat } from '../../rule-sets/in-force.ts'
import { debug } from '../../utils/debug.ts'
import { generateConversationSummary } from '../conversation-summary.ts'
import type { AgentEvent } from '@nexgile/core/types'
import type { ClaudeAgent } from '../claude-agent.ts'

/**
 * Get mini agent configuration for provider-specific application.
 * Returns centralized config from BaseAgent constants.
 */
export function getMiniAgentConfig(this: ClaudeAgent): MiniAgentConfig {
  const enabled = this.isMiniAgent();
  return {
    enabled,
    tools: enabled ? MINI_AGENT_TOOLS : [],
    mcpServerKeys: enabled ? MINI_AGENT_MCP_KEYS : [],
    minimizeThinking: enabled,
  };
}

/**
 * Tools of the program that no chat of the app gets:
 * - EnterPlanMode/ExitPlanMode: We use safe mode instead (user-controlled via UI)
 * - AskUserQuestion: the app's own ask_followup_question / ask_questions session tools ask the user
 * - The program's own timers: they end with the program, which nobody sees and which the app ends where a chat is idle.
 *   A command in the background that sleeps shows in the chat, keeps the program, and wakes the agent.
 * - PushNotification: it reaches a person only through the vendor's own app
 */
export const CLAUDE_TOOLS_NOT_IN_THE_APP: readonly string[] = ['EnterPlanMode', 'ExitPlanMode', 'AskUserQuestion', 'Skill', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'PushNotification'];

/** The engine's own tools of a turn: none for a session that works from its prompt alone (`setSessionPromptOnly`). */
export function claudeBuiltInTools(mini: MiniAgentConfig, promptOnly: boolean): string[] | { type: 'preset'; preset: 'claude_code' } {
  if (promptOnly) return [];
  // The mini agents' list is kept in one place (base-agent.ts)
  return mini.enabled ? [...mini.tools] : { type: 'preset', preset: 'claude_code' };
}

// ============================================================
// Mini Completion (for title generation and other quick tasks)
// ============================================================

/**
 * Run a simple text completion using Claude SDK.
 * No tools, empty system prompt - just text in → text out.
 * Uses the same auth infrastructure as the main agent.
 */
export async function runMiniCompletion(this: ClaudeAgent, prompt: string): Promise<string | null> {
  if (!this.config.miniModel) {
    throw new Error('ClaudeAgent.runMiniCompletion: config.miniModel is required');
  }
  const authFailure = await this.recheckAuthFailure();
  if (authFailure) throw new Error(authFailure.warning);
  const model = this.config.miniModel;

  const abortController = new AbortController();
  const options = {
    ...forChat(this.config.session?.id, () => getTextCompletionOptions(this.config.envOverrides, this.connectionEnv ?? undefined, this.workspaceRootPath)),
    model,
    maxTurns: 1,
    abortController,
    systemPrompt: 'Reply with ONLY the requested text. No explanation.', // Minimal - no Claude Code preset
    // The mini model can be adaptive-only (Haiku 5.5): those reject `disabled`.
    ...(isAdaptiveThinkingAlwaysOnModel(model)
      ? { thinking: { type: 'adaptive' as const }, effort: 'low' as const }
      : { thinking: { type: 'disabled' as const } }),
  };

  let result = '';
  const timeout = setTimeout(() => abortController.abort(), LLM_QUERY_TIMEOUT_MS);
  try {
    for await (const msg of withSideUsage(query({ prompt, options }), this.config, model)) {
      if (msg.type === 'assistant') {
        for (const block of msg.message.content) {
          if (block.type === 'text') {
            result += block.text;
          }
        }
      }
    }
  } catch (error) {
    if (!abortController.signal.aborted) throw error;
  } finally {
    clearTimeout(timeout);
  }

  return abortController.signal.aborted ? null : result.trim() || null;
}

/**
 * Recover from a branch-fork session whose parent cwd is no longer
 * reachable on this machine, or whose SDK fork spawn failed before
 * establishing a child session.
 *
 * `isPreSpawn` selects the user-facing status text only — the recovery
 * mechanics are identical for pre-spawn (cwd missing on disk before the
 * SDK runs) and post-failure (anything that broke the fork attempt
 * after spawn).
 */
export async function* recoverFromStaleBranchFork(
  this: ClaudeAgent,
  userMessage: string,
  attachments: FileAttachment[] | undefined,
  isPreSpawn: boolean,
): AsyncGenerator<AgentEvent> {
  debug('[ClaudeAgent] Recovering from stale branch fork', {
    isPreSpawn,
    sessionId: this.config.session?.id,
    parent: this.branchFromSdkSessionId,
    parentCwd: this.branchFromSdkCwd,
  });

  // A program that could not open its history still takes a message, and answers none
  this.teardownPersistentQuery('history-gone');
  this.sessionId = null;
  this.branchFromSdkSessionId = null;
  this.branchFromSdkCwd = null;
  this.branchFromSdkTurnId = null;
  this.pinnedPreferencesPrompt = null;
  this.pinnedIncludeCoAuthoredBy = null;
  this.pinnedProjectContext = null;
  this.preferencesDriftNotified = false;
  // Atomic on-disk persistence: clears all four fork fields at once. This
  // supersedes onSdkSessionIdCleared, which only persists sdkSessionId and
  // would leave the branchFromSdk* fields on disk to reload next launch.
  this.config.onBranchForkInvalidated?.();

  let retryMessage = userMessage;
  const summary = await this.generateBranchFallbackContext();
  if (summary) {
    retryMessage = `<branch_context_summary>\nThis is a branched conversation. The SDK-level fork is unavailable on this machine; here is a summary of the parent conversation:\n\n${summary}\n</branch_context_summary>\n\n${userMessage}`;
  } else {
    const recoveryContext = await this.buildRecoveryContext();
    if (recoveryContext) retryMessage = recoveryContext + userMessage;
  }

  const statusMessage = isPreSpawn
    ? 'Branch source unavailable on this machine, restoring context from history...'
    : 'Restoring conversation context...';
  yield { type: 'info', message: statusMessage };
  yield* this.chatTurn(retryMessage, attachments, { isRetry: true });
}

/**
 * The engine cannot go on with its record of this chat: the next query starts a new one. Returns the person's message with what was said before
 * it (`buildRecoveryContext`). Only for a chat that is not a branch; a branch has more to forget (`recoverFromStaleBranchFork`).
 */
export async function beginAnew(this: ClaudeAgent, userMessage: string): Promise<string> {
  this.teardownPersistentQuery('history-gone');
  this.sessionId = null;
  this.clearSessionForRecovery();
  this.pinnedPreferencesPrompt = null;
  this.pinnedIncludeCoAuthoredBy = null;
  this.pinnedProjectContext = null;
  this.preferencesDriftNotified = false;
  return `${(await this.buildRecoveryContext()) ?? ''}${userMessage}`;
}

/**
 * Generate a mini-summarized fallback context from parent conversation messages.
 * Called when SDK-level branch fork fails and we need to inject parent context
 * into the retry without overflowing the context window with raw messages.
 */
export async function generateBranchFallbackContext(this: ClaudeAgent): Promise<string | null> {
  const messages = this.config.getBranchFallbackMessages?.();
  if (!messages || messages.length === 0) return null;

  try {
    return await generateConversationSummary(messages, this.runMiniCompletion.bind(this));
  } catch (error) {
    debug(`[ClaudeAgent] Branch fallback mini summary failed: ${error}`);
    return null;
  }
}

// ============================================================
// queryLlm — Agent-native LLM query for call_llm tool (OAuth path)
// ============================================================

export async function queryLlm(this: ClaudeAgent, request: LLMQueryRequest, queryOptions?: LLMQueryOptions): Promise<LLMQueryResult> {
  const authFailure = await this.recheckAuthFailure();
  if (authFailure) throw new Error(authFailure.warning);
  const model = request.model ?? this.config.miniModel ?? getDefaultSummarizationModel();
  const signal = queryOptions?.signal;
  if (signal?.aborted) throw llmQueryAbortError();
  // Stop the SDK query when the caller aborts
  const abortController = new AbortController();
  const onAbort = () => abortController.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timeoutMs = queryOptions?.timeoutMs ?? LLM_QUERY_TIMEOUT_MS;
  let isTooLate = false;
  const timeout = setTimeout(() => {
    isTooLate = true;
    abortController.abort();
  }, timeoutMs);
  const tooLate = () => new Error(`queryLlm timed out after ${timeoutMs / 1000}s`);

  const options = {
    ...forChat(this.config.session?.id, () => getTextCompletionOptions(this.config.envOverrides, this.connectionEnv ?? undefined, this.workspaceRootPath)),
    model,
    // Reasoning-model outputs (Opus extended thinking) can span multiple SDK-counted
    // turns even with no tools exposed. Tool surface here is empty (only the SDK's own
    // StructuredOutput tool when outputFormat is set), so no tool-use loop risk.
    maxTurns: 10,
    systemPrompt: request.systemPrompt ?? 'Reply with ONLY the requested text. No explanation.',
    ...(request.maxTokens ? { maxTokens: request.maxTokens } : {}),
    ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
    ...(request.outputSchema ? {
      outputFormat: { type: 'json_schema' as const, schema: request.outputSchema },
    } : {}),
    ...(queryOptions?.onTextDelta ? { includePartialMessages: true } : {}),
    abortController,
  };

  try {
    const result = await consumeLlmQueryMessages(
      withSideUsage(query({ prompt: request.prompt, options }), this.config, model),
      (msg) => this.debug(msg),
      { onTextDelta: queryOptions?.onTextDelta },
    );
    if (signal?.aborted) throw llmQueryAbortError();
    if (isTooLate) throw tooLate();
    return result;
  } catch (error) {
    if (signal?.aborted) throw llmQueryAbortError();
    throw isTooLate ? tooLate() : error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onAbort);
  }
}
