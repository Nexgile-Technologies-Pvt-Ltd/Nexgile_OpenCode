/**
 * Steering, tool handoff, interrupting and stopping turns.
 *
 * Part of ClaudeAgent, split out of claude-agent.ts (issue #90). Functions that take
 * `this: ClaudeAgent` are the bodies of ClaudeAgent methods; the class delegates to them.
 */

import { stat } from 'node:fs/promises'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { estimateTokensDensityAware, guardLargeResult, resultTokenLimit } from '../../utils/large-response.ts'
import type { RedirectMetadata } from '../backend/types.ts'
import type { SdkAutomationCallback, SdkAutomationInput } from '../../automations/index.ts'
import { blockWithReason } from '../mode-manager.ts'
import { getSessionPath } from '../../sessions/storage.ts'
import { AbortReason } from '../core/index.ts'
import { HANDOFF_RESULT_WAIT_MS, IMAGE_READ_EXTENSIONS, STOPPED_TURN_RESULT_WAIT_MS } from './constants.ts'
import { filterClaudeSearchToolResponse } from '../core/ignore-guard.ts'
import { searchedOwnFiles } from '../core/read-scope.ts'
import { getSessionReadScope } from '../session-scoped-tool-callback-registry.ts'
import { getAgentIgnoreChecker } from '../../ignore/loader.ts'
import { expandPath } from '../../utils/paths.ts'
import { openedPath } from '../../utils/file-place.ts'
import { IMAGE_LIMITS } from '../../utils/files.ts'
import type { ClaudeAgent } from '../claude-agent.ts'
import { getTerminalCommandTimeoutSeconds } from '../../config/storage.ts'
import { commandTimeoutNote, isCommandTimeoutMessage } from '../core/command-timeout.ts'
import { connectionSecretMask, keyVariablesOf } from './connection-secrets.ts'
import { commandWithVariables, withoutVariables } from '../extra-env.ts'
import { maskTexts, sessionSecretMask, showsSecrets, together } from '../secret-output.ts'
import { withoutUnseenWords } from '../unseen-words.ts'
import { withBothEnds } from './long-output.ts'
import { callWithValues, messageRulesOf, resultUnderRules } from '../../message-rules/index.ts'
import { afterCallInEditor, commandBeforeEditor, commandThatShows, type EditorCall, endedInEditor, readFromEditor, shownInEditor } from '../editor/index.ts'

export function clearHistory(this: ClaudeAgent): void {
  this.pendingSteers.pause();
  // Clear session to start fresh conversation
  this.sessionId = null;
  // Clear pinned state so next chat() will capture fresh values
  this.pinnedPreferencesPrompt = null;
  this.pinnedIncludeCoAuthoredBy = null;
  this.pinnedProjectContext = null;
  this.preferencesDriftNotified = false;
}

/**
 * Redirect mid-stream via additionalContext injection.
 * Stores the message; the next PreToolUse hook injects it into the conversation.
 * If no tool call fires before the turn ends, yields steer_undelivered so the
 * session layer can re-queue the message.
 */
export function redirect(this: ClaudeAgent, message: string, metadata?: RedirectMetadata): boolean {
  if (!this.currentQuery || !this.currentQueryAbortController) {
    // Not actively streaming — fall back to abort + queue
    this.forceAbort(AbortReason.Redirect);
    return false;
  }
  this.debug(`Steering mid-stream: ${message.length} characters`);
  if (this.pendingSteers.enqueue({ message, ...metadata })) return true;
  this.forceAbort(AbortReason.Redirect);
  return false;
}

/**
 * PostToolUse, Coding mode: pin the PR a Bash `gh pr create` printed (`BaseAgent.pinCreatedPr`)
 * and tell the model through `additionalContext`, so it doesn't pin it again with pr_bind.
 */
export async function pinCreatedPrHook(this: ClaudeAgent, input: SdkAutomationInput): Promise<{
  continue: boolean;
  hookSpecificOutput?: { hookEventName: 'PostToolUse'; additionalContext: string };
}> {
  if (input.hook_event_name !== 'PostToolUse' || input.tool_name !== 'Bash') return { continue: true };
  // Typed as a string for automations; for Bash the SDK passes { stdout, stderr, interrupted }.
  const response: unknown = input.tool_response;
  const output = typeof response === 'string'
    ? response
    : [(response as { stdout?: unknown } | null)?.stdout, (response as { stderr?: unknown } | null)?.stderr]
        .filter((part): part is string => typeof part === 'string')
        .join('\n');
  const note = await this.pinCreatedPr(input.tool_input?.command, output);
  return note ? { continue: true, hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: note } } : { continue: true };
}

/**
 * PostToolUse, Bash: enforce the terminal command timeout (KR-44, `agent/core/command-timeout.ts`).
 * The PreToolUse pipeline caps the call's `timeout`; when it runs out the CLI either kills the
 * command or, for one it may auto-background, moves it to the background and says so
 * (`timedOutAfterMs` + `backgroundTaskId`). The setting promises the command is stopped, so stop
 * that background task here, and tell the model why either way. Commands the agent itself
 * started with `run_in_background`, and ones the user moved to the background, are left alone.
 */
export async function enforceCommandTimeoutHook(this: ClaudeAgent, input: SdkAutomationInput): Promise<{
  continue: boolean;
  hookSpecificOutput?: { hookEventName: 'PostToolUse'; additionalContext: string };
}> {
  if (input.hook_event_name !== 'PostToolUse' || input.tool_name !== 'Bash') return { continue: true };
  const limitSeconds = getTerminalCommandTimeoutSeconds();
  if (limitSeconds === null || input.tool_input?.run_in_background === true) return { continue: true };
  // Typed as a string for automations; for Bash the SDK passes its BashOutput object.
  const raw: unknown = input.tool_response;
  const response = (typeof raw === 'object' && raw !== null ? raw : {}) as {
    stdout?: unknown; stderr?: unknown; backgroundTaskId?: unknown; backgroundedByUser?: unknown; timedOutAfterMs?: unknown;
  };

  let note: string | undefined;
  if (typeof response.timedOutAfterMs === 'number' && typeof response.backgroundTaskId === 'string' && response.backgroundedByUser !== true) {
    // Only when the setting's limit is what ran out. A shorter timeout the agent chose itself,
    // then auto-backgrounded, is the CLI's "start it, keep it running" pattern, which is left
    // alone like run_in_background.
    if (response.timedOutAfterMs < limitSeconds * 1000) return { continue: true };
    const taskId = response.backgroundTaskId;
    // Not awaited: the CLI is waiting for this hook, and stopTask is answered on the same channel.
    this.stopBackgroundTask(taskId).then(
      stopped => this.onDebug?.(`Command timeout: ${stopped ? 'stopped' : 'could not stop'} auto-backgrounded Bash task ${taskId}`),
      error => this.onDebug?.(`Command timeout: stopping Bash task ${taskId} failed: ${error}`),
    );
    note = commandTimeoutNote(limitSeconds, { stoppedBackgroundTaskId: taskId, canRunInBackground: true });
  } else {
    const output = typeof raw === 'string'
      ? raw
      : [response.stdout, response.stderr].filter((part): part is string => typeof part === 'string').join('\n');
    // The CLI's own message already says it timed out; name the setting only when it was the cause.
    const requested = input.tool_input?.timeout;
    const hitLimit = typeof requested !== 'number' || requested >= limitSeconds * 1000;
    if (hitLimit && isCommandTimeoutMessage(output)) note = commandTimeoutNote(limitSeconds, { canRunInBackground: true });
  }
  return note ? { continue: true, hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: note } } : { continue: true };
}

/**
 * PostToolUse: what the model and the chat get of a tool's output. The values of the workspace's and the project's
 * secrets are replaced by their names (`secret-output.ts`), and a large MCP output by its saved-file form. One hook,
 * because the SDK runs hooks in parallel on the original output and two replacements would not add up.
 * Words in signs that no program shows are left out with a note (`unseen-words.ts`). Of a long output of a command both ends are shown (`long-output.ts`).
 * Where the organisation has rules for messages (CTL-13), they hold here too, after the ignore files and before a summary.
 * A file that the person has in an editor is read with what they typed there, before any of these (CLI-3).
 * The output of a failed command cannot be replaced here; the chat's copy is masked when it is stored.
 */
export async function replaceToolOutput(this: ClaudeAgent, input: SdkAutomationInput, signal?: AbortSignal): Promise<{
  continue: boolean;
  hookSpecificOutput?: { hookEventName: 'PostToolUse'; updatedToolOutput?: unknown; additionalContext?: string };
}> {
  if (input.hook_event_name !== 'PostToolUse') return { continue: true };
  const cwd = this.config.session?.workingDirectory ? expandPath(this.config.session.workingDirectory) : this.workspaceRootPath;
  const mask = showsSecrets(input.tool_name, input.tool_input, cwd) ? null : together(connectionSecretMask(this.connectionEnv), sessionSecretMask(this.config.envOverrides));
  const editor = await readFromEditor(editorCall.call(this, input), input.tool_response);
  const response: unknown = editor?.response ?? input.tool_response;
  const chat = this.config.session?.id;
  let masked = mask ? maskTexts(response, mask) : response;
  if (input.tool_name === 'Bash' && chat) masked = await withBothEnds(masked, { mask, sessionPath: getSessionPath(this.workspaceRootPath, chat) });
  masked = withoutUnseenWords(masked);
  const rules = messageRulesOf(chat);
  if (rules && chat) {
    const shown = (await withoutIgnoredPaths.call(this, input)).hookSpecificOutput;
    const call = { tool: input.tool_name ?? '', id: input.tool_use_id ?? '', input: input.tool_input as Record<string, unknown> | undefined };
    masked = await resultUnderRules(chat, call, shown ? shown.updatedToolOutput : masked, { asks: true, signal });
    signal?.throwIfAborted();
    rules.isDoneWith(chat, call.id);
  }
  const isSame = masked === input.tool_response;
  const guarded = await this.guardLargeMcpToolOutput(isSame ? input : { ...input, tool_response: masked } as SdkAutomationInput);
  if (guarded.hookSpecificOutput || (isSame && !editor)) return guarded;
  return { continue: true, hookSpecificOutput: { hookEventName: 'PostToolUse', ...(isSame ? {} : { updatedToolOutput: masked }), ...(editor?.note ? { additionalContext: editor.note } : {}) } };
}

/** The call as the editor that the chat is used from is asked about it (CLI-3). */
function editorCall(this: ClaudeAgent, input: SdkAutomationInput): EditorCall {
  const { tool_name: toolName = '', tool_use_id: callId, tool_input: toolInput } = input as { tool_name?: string; tool_use_id?: string; tool_input?: unknown };
  const folder = this.config.session?.workingDirectory;
  return {
    sessionId: this.config.session?.id,
    toolName,
    callId,
    input: toolInput && typeof toolInput === 'object' ? toolInput as Record<string, unknown> : undefined,
    cwd: folder ? expandPath(folder) : this.workspaceRootPath,
  };
}

/** The tools of the Claude program that give a command to a shell. */
const RUNS_A_COMMAND: ReadonlySet<string> = new Set(['Bash', 'Monitor']);

const doesRun = (result: unknown): boolean => {
  const { continue: goesOn, decision } = (result ?? {}) as { continue?: boolean; decision?: string };
  return goesOn === true && decision !== 'block';
};
/**
 * PreToolUse, around all else: a changed file gets its own values in the place of the signs that the model has for them (CTL-13). Hooks, cards and records see the
 * signs.
 */
export function withOwnValues(chat: string | undefined, cwd: string, inner: SdkAutomationCallback): SdkAutomationCallback {
  return async (input, toolUseId, options) => {
    const result = await inner(input, toolUseId, options);
    if (input.hook_event_name !== 'PreToolUse' || !input.tool_name || !doesRun(result)) return result;
    const specific = (result as { hookSpecificOutput?: { updatedInput?: Record<string, unknown> } }).hookSpecificOutput;
    const own = await callWithValues(chat, input.tool_name, specific?.updatedInput ?? (input.tool_input as Record<string, unknown> | undefined) ?? {}, cwd);
    if (!own) return result;
    if ('refusal' in own) return blockWithReason(own.refusal);
    return { ...result, hookSpecificOutput: { ...specific, hookEventName: 'PreToolUse' as const, updatedInput: own.input } } as Awaited<ReturnType<SdkAutomationCallback>>;
  };
}

/**
 * PreToolUse, after every check: an allowed `Read` of a picture that is too large for the model reads a smaller copy. A large picture in the history would
 * end the chat: each later request is refused.
 */
export function withPictureThatFits(this: ClaudeAgent, cwd: string, inner: SdkAutomationCallback): SdkAutomationCallback {
  return async (input, toolUseId, options) => {
    const result = await inner(input, toolUseId, options);
    if (input.hook_event_name !== 'PreToolUse' || input.tool_name !== 'Read' || !doesRun(result)) return result;
    const specific = (result as { hookSpecificOutput?: { updatedInput?: Record<string, unknown> } }).hookSpecificOutput;
    const toolInput = specific?.updatedInput ?? (input.tool_input as Record<string, unknown> | undefined) ?? {};
    const path = typeof toolInput.file_path === 'string' ? openedPath(toolInput.file_path, cwd) : '';
    if (!IMAGE_READ_EXTENSIONS.has(path.toLowerCase().split('.').pop() ?? '')) return result;
    try {
      const { size } = await stat(path);
      if (size <= IMAGE_LIMITS.MAX_RAW_SIZE) return result;
      const sizeMB = (size / (1024 * 1024)).toFixed(1);
      this.onDebug?.(`Image ${path} is ${sizeMB}MB, attempting resize...`);
      const smaller = await this.config.onImageResize?.(path, IMAGE_LIMITS.MAX_RAW_SIZE);
      if (!smaller) return blockWithReason(`Image too large (${sizeMB}MB). The API limit is 5MB base64 (~3.5MB raw). Use a smaller or compressed version.`);
      this.onDebug?.(`Image resized, redirecting Read to: ${smaller}`);
      return { ...result, hookSpecificOutput: { ...specific, hookEventName: 'PreToolUse' as const, updatedInput: { ...toolInput, file_path: smaller } } } as Awaited<ReturnType<SdkAutomationCallback>>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.onDebug?.(`Image size check failed for ${path}: ${error}`);
      return result;
    }
  };
}

/** PreToolUse, last of all: what an allowed command writes is shown in a terminal of the editor that the chat is used from, while it runs (CLI-3). */
export function withEditorTerminal(this: ClaudeAgent, inner: SdkAutomationCallback): SdkAutomationCallback {
  return async (input, toolUseId, options) => {
    const result = await inner(input, toolUseId, options);
    if (input.hook_event_name !== 'PreToolUse' || input.tool_name !== 'Bash' || !doesRun(result)) return result;
    const specific = (result as { hookSpecificOutput?: { updatedInput?: Record<string, unknown> } }).hookSpecificOutput;
    const toolInput = specific?.updatedInput ?? (input.tool_input as Record<string, unknown> | undefined) ?? {};
    const folder = shownInEditor({ ...editorCall.call(this, input), input: toolInput }, sessionSecretMask(this.config.envOverrides, true) !== null);
    if (folder === null) return result;
    return { ...result, hookSpecificOutput: { ...specific, hookEventName: 'PreToolUse' as const, updatedInput: { ...toolInput, command: commandThatShows(folder, toolInput.command as string) } } } as Awaited<ReturnType<SdkAutomationCallback>>;
  };
}

/** PreToolUse, after everything else: an allowed command begins without the key of the connection, which it would inherit (`connection-secrets.ts`). */
export function withoutConnectionKey(this: ClaudeAgent, inner: SdkAutomationCallback): SdkAutomationCallback {
  return async (input, toolUseId, options) => {
    const result = await inner(input, toolUseId, options);
    const names = keyVariablesOf(this.connectionEnv);
    if (input.hook_event_name !== 'PreToolUse' || !RUNS_A_COMMAND.has(input.tool_name ?? '') || names.length === 0 || !doesRun(result)) return result;
    const specific = (result as { hookSpecificOutput?: { updatedInput?: Record<string, unknown> } }).hookSpecificOutput;
    const toolInput = specific?.updatedInput ?? (input.tool_input as Record<string, unknown> | undefined) ?? {};
    if (typeof toolInput.command !== 'string') return result;
    return { ...result, hookSpecificOutput: { ...specific, hookEventName: 'PreToolUse' as const, updatedInput: { ...toolInput, command: withoutVariables(toolInput.command, names) } } } as Awaited<ReturnType<SdkAutomationCallback>>;
  };
}

/** PostToolUse and PostToolUseFailure: everybody sees the command as the model wrote it, and not as the two above gave it to the shell. */
export function withModelsCommand(sessionId: string | undefined, hooks: SdkAutomationCallback[], keyVariables: () => readonly string[] = () => []): SdkAutomationCallback[] {
  return hooks.map((hook) => (input, toolUseId, options) => {
    const given = (input.tool_input as { command?: unknown } | undefined)?.command;
    const command = commandBeforeEditor(sessionId, input.tool_use_id)
      ?? (RUNS_A_COMMAND.has(input.tool_name ?? '') && typeof given === 'string' ? commandWithVariables(given, keyVariables()) : undefined);
    return hook(command === undefined ? input : { ...input, tool_input: { ...input.tool_input as Record<string, unknown>, command } } as typeof input, toolUseId, options);
  });
}

/**
 * PostToolUseFailure: the engine lets nobody change what a failed call printed. Under the rules for messages (CTL-13) it is looked at here, with a question where
 * one asks, and what came out goes to the model in its place.
 */
export async function lookAtFailure(this: ClaudeAgent, input: SdkAutomationInput, signal?: AbortSignal): Promise<{ continue: boolean }> {
  const chat = this.config.session?.id;
  const rules = messageRulesOf(chat);
  const { error } = input as { error?: unknown };
  if (input.hook_event_name !== 'PostToolUseFailure' || !rules || !chat || typeof error !== 'string') return { continue: true };
  const call = { tool: input.tool_name ?? '', id: input.tool_use_id ?? '', input: input.tool_input as Record<string, unknown> | undefined };
  const next = await resultUnderRules(chat, call, error, { asks: true, signal });
  if (next !== error) rules.standsFor(chat, error, next);
  return { continue: true };
}

/**
 * PostToolUse: replace a large MCP tool output with the saved-file form (summary or preview)
 * via `updatedToolOutput` (SDK 0.3.280+). The replacement keeps the SDK's shape, an array of
 * content blocks (an object makes the SDK fail the call), with non-text blocks kept as they are.
 * Only outputs over the size limit change for the model; media in small outputs is still only
 * extracted for the session's copy.
 */
export async function guardLargeMcpToolOutput(this: ClaudeAgent, input: SdkAutomationInput): Promise<{
  continue: boolean;
  hookSpecificOutput?: { hookEventName: 'PostToolUse'; updatedToolOutput: unknown };
}> {
  if (input.hook_event_name !== 'PostToolUse' || !input.tool_name?.startsWith('mcp__')) return { continue: true };
  const sessionId = this.config.session?.id;
  if (!sessionId) return { continue: true };
  // Typed as a string for automations; for MCP tools the SDK passes the content-block array.
  const response: unknown = input.tool_response;
  const blocks = Array.isArray(response) ? response as Array<{ type?: unknown; text?: unknown }> : null;
  const isText = (block: { type?: unknown; text?: unknown }) => block?.type === 'text' && typeof block.text === 'string';
  const text = typeof response === 'string' ? response : blocks ? blocks.filter(isText).map(block => block.text as string).join('\n') : '';
  const contextWindow = this.usageTracker.getContextWindow();
  const toolInput = (input.tool_input ?? {}) as Record<string, unknown>;
  // The app's own guides get a larger cap: a summary of one drops the rules it was read for.
  if (!text || estimateTokensDensityAware(text) <= resultTokenLimit(contextWindow, input.tool_name, toolInput)) return { continue: true };
  const guarded = await guardLargeResult(text, {
    sessionPath: getSessionPath(this.workspaceRootPath, sessionId),
    toolName: input.tool_name,
    input: toolInput,
    intent: typeof toolInput._intent === 'string' ? toolInput._intent : undefined,
    summarize: this.getSummarizeCallback(),
    contextWindow,
  });
  if (!guarded) return { continue: true };
  const updatedToolOutput = blocks ? [{ type: 'text', text: guarded }, ...blocks.filter(block => !isText(block))] : guarded;
  return { continue: true, hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput } };
}

/**
 * PostToolUse: drop paths excluded by the agent ignore files (E6-4) from the
 * built-in Glob / Grep results via `updatedToolOutput` (same shape, counts
 * updated). Direct access to an ignored path is blocked earlier, in PreToolUse.
 */
export async function filterIgnoredSearchOutput(this: ClaudeAgent, input: SdkAutomationInput): ReturnType<typeof withoutIgnoredPaths> {
  // with rules for messages `replaceToolOutput` does both
  return messageRulesOf(this.config.session?.id) ? { continue: true } : withoutIgnoredPaths.call(this, input);
}

async function withoutIgnoredPaths(this: ClaudeAgent, input: SdkAutomationInput): Promise<{
  continue: boolean;
  hookSpecificOutput?: { hookEventName: 'PostToolUse'; updatedToolOutput: unknown };
}> {
  if (input.hook_event_name !== 'PostToolUse' || (input.tool_name !== 'Glob' && input.tool_name !== 'Grep')) return { continue: true };
  const only = getSessionReadScope(this.config.session?.id);
  try {
    const workingDirectory = this.config.session?.workingDirectory ? expandPath(this.config.session.workingDirectory) : undefined;
    const checker = getAgentIgnoreChecker({ workspaceRootPath: this.workspaceRootPath, workingDirectory, only });
    const updatedToolOutput = filterClaudeSearchToolResponse(
      input.tool_name,
      input.tool_response as unknown,
      checker,
      workingDirectory ?? this.workspaceRootPath,
      only !== undefined && searchedOwnFiles(only, input.tool_input as Record<string, unknown>, workingDirectory ?? this.workspaceRootPath),
    );
    if (!updatedToolOutput) return { continue: true };
    return { continue: true, hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput } };
  } catch {
    // RPO-7.2: what could not be checked is not shown to a session that is kept to some places
    return only ? { continue: true, hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { filenames: [], numFiles: 0, content: '' } } } : { continue: true };
  }
}

/**
 * Interrupt the current query because control is being handed to the UI.
 *
 * For Claude, handoff boundaries (auth requests, plan submission) should use
 * the SDK's cooperative interrupt path instead of aborting the underlying
 * AbortController mid-control-write.
 */
export function interruptForHandoff(this: ClaudeAgent, reason: AbortReason): void {
  this.lastAbortReason = reason;
  this.pendingSteers.pause(); // Retain accepted messages for host recovery.

  if (!this.currentQuery) {
    return;
  }

  // Asked from inside the handing-off tool (SubmitPlan, an auth tool): interrupting before it
  // returns makes the SDK store the call as rejected ("The user doesn't want to proceed with
  // this tool use…"), which the model then takes for the user's refusal. Wait for its result.
  if (this.toolHandoff) {
    this.toolHandoff.interrupt = true;
    this.toolHandoff.timer ??= setTimeout(() => this.releaseToolHandoff(), this.handoffResultWaitMs ?? HANDOFF_RESULT_WAIT_MS);
    return;
  }

  this.interruptCurrentQuery();
}

/**
 * Stop the running turn but keep the persistent query, and with it the session's background
 * agents, Workflows and shells, alive, like Esc in Claude Code. A Stop used to hard-abort the
 * query, killing the background agents of a task step the user only meant to steer, so their
 * work had to be redone (found 2026-10-11).
 *
 * The turn ends for the host at once. The CLI is interrupted cooperatively and still finishes
 * the turn with a `result`, which the consumer drops. If that never comes, or the interrupt
 * fails, the query is hard-stopped after all. Returns false without a live keep-alive turn: the
 * caller then uses forceAbort.
 */
export function stopTurn(this: ClaudeAgent, reason: AbortReason = AbortReason.UserStop): boolean {
  const query = this.currentQuery;
  if (!query || !this.persistentInput || !this.activeTurnChannel) return false;
  this.lastAbortReason = reason;
  if (this.activeTurnState) this.activeTurnState.aborted = true;
  this.activeTurnChannel.end();
  this.activeTurnChannel = null;
  this.activeTurnState = null;
  const prompt = this.turnPrompt;
  this.turnPrompt = null;
  this.pendingSteers.pause(); // Retain accepted messages for host recovery.
  if (this.toolHandoff?.timer) clearTimeout(this.toolHandoff.timer);
  this.toolHandoff = null;

  if (this.stoppedTurn) clearTimeout(this.stoppedTurn.fallback);
  const stopped = {
    prompt,
    fallback: setTimeout(() => {
      if (this.stoppedTurn !== stopped) return;
      this.debug('[bg-lifecycle] stopped turn did not end; hard-stopping the query');
      this.teardownPersistentQuery('stopped-turn-unresponsive');
    }, this.stoppedTurnResultWaitMs ?? STOPPED_TURN_RESULT_WAIT_MS),
  };
  this.stoppedTurn = stopped;
  void query.interrupt().catch((error) => {
    if (this.stoppedTurn !== stopped) return;
    this.debug(`[bg-lifecycle] stop interrupt failed, hard-stopping the query: ${error instanceof Error ? error.message : String(error)}`);
    this.teardownPersistentQuery('stop-interrupt-failed');
  });
  return true;
}

/**
 * PreToolUse answer for a call to a source the session has not enabled. The call is refused with
 * `continue: true`, so the turn goes on: `continue: false` ended the whole turn, with no reply and
 * nothing re-sent (craft-agents-oss#1102). After a successful activation the turn restarts with the
 * source's tools, as for source_test: the drain fires `source_activated` once the refused call's
 * result is in, and the host re-sends the request.
 */
export async function answerInactiveSourceCall(this: ClaudeAgent, sourceSlug: string, sourceExists: boolean) {
  if (!sourceExists) {
    return blockWithReason(`Source "${sourceSlug}" could not be connected. It may need re-authentication, or the server may be unreachable. Check the source in the sidebar for details.`);
  }
  if (!this.onSourceActivationRequest) {
    return blockWithReason(`Source "${sourceSlug}" is available but not enabled for this session. Please enable it in the sources panel.`);
  }
  this.onDebug?.(`Source "${sourceSlug}" not active, attempting auto-enable...`);
  try {
    if (!await this.onSourceActivationRequest(sourceSlug)) {
      return blockWithReason(`Source "${sourceSlug}" could not be activated. It may require authentication. Please check the source status and authenticate if needed.`);
    }
  } catch (error) {
    return blockWithReason(`Failed to activate source "${sourceSlug}": ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
  const userMessage = this.getCurrentTurnUserMessage();
  if (!userMessage) {
    this.onDebug?.(`Source "${sourceSlug}" auto-enabled; no request to re-send, its tools arrive next turn`);
    return blockWithReason(`Source "${sourceSlug}" has been activated. Its tools are available from the next turn.`);
  }
  this.onDebug?.(`Source "${sourceSlug}" auto-enabled, restarting the turn with its tools`);
  this.setPendingSourceActivationRestart({ sourceSlug, userMessage });
  return blockWithReason(`Source "${sourceSlug}" has been activated. This request restarts with its tools in a moment; do not try other tool names meanwhile.`);
}

/**
 * Force-abort the current query using the SDK's AbortController.
 * This immediately stops processing (SIGTERM/SIGKILL) without waiting for graceful shutdown.
 * Use this when you need instant termination (e.g., queuing a new message).
 *
 * @param reason - Why the abort is happening (affects UI feedback)
 */
export function forceAbort(this: ClaudeAgent, reason: AbortReason = AbortReason.UserStop): void {
  this.stops++;
  this.lastAbortReason = reason;
  if (this.activeTurnState) this.activeTurnState.aborted = true;
  // Keep-alive: end the stopped turn now, not when the killed CLI finally exits (seconds later).
  if (this.activeTurnChannel) {
    this.activeTurnChannel.end();
    this.activeTurnChannel = null;
    this.activeTurnState = null;
  }
  this.pendingSteers.pause(); // Retain accepted messages for host recovery.
  if (this.toolHandoff?.timer) clearTimeout(this.toolHandoff.timer);
  this.toolHandoff = null; // the hard abort supersedes a deferred handoff interrupt
  if (this.currentQueryAbortController) {
    this.currentQueryAbortController.abort(reason);
    this.currentQueryAbortController = null;
  }
  this.currentQuery = null;
}

/**
 * PostToolUse / PostToolUseFailure: the user's Post Tool Use hooks (E7-2, KR-85). Their output,
 * and what a failing check asks the agent to fix, reach the model with the tool's result, as do
 * the skills a file the call worked on brings (SKL-06).
 */
export async function agentPostToolUseHook(this: ClaudeAgent, input: SdkAutomationInput): Promise<{
  continue: boolean;
  hookSpecificOutput?: { hookEventName: 'PostToolUse' | 'PostToolUseFailure'; additionalContext: string };
}> {
  const event = input.hook_event_name;
  if ((event !== 'PostToolUse' && event !== 'PostToolUseFailure') || !input.tool_name) return { continue: true };
  const response: unknown = event === 'PostToolUse' ? input.tool_response : input.error;
  let output: string;
  if (typeof response === 'string') output = response;
  else {
    try {
      output = JSON.stringify(response) ?? '';
    } catch {
      output = '';
    }
  }
  const toolInput = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input as Record<string, unknown> : undefined;
  const toolUseId = typeof (input as { tool_use_id?: unknown }).tool_use_id === 'string' ? (input as { tool_use_id: string }).tool_use_id : undefined;
  const hooks = await this.runPostToolUseHooks(input.tool_name, toolInput, output, event === 'PostToolUseFailure', undefined, toolUseId);
  // After the hooks, which may have put the file into its form: the editor shows what stands there now (CLI-3)
  await afterCallInEditor(editorCall.call(this, input));
  // A command that took too long, or that the person sent there, runs on in the background
  endedInEditor(this.config.session?.id, toolUseId, typeof (response as { backgroundTaskId?: unknown } | null)?.backgroundTaskId === 'string');
  // Skills that apply only to some files (SKL-06), offered once the agent works on one
  const skillOffer = event === 'PostToolUse' ? this.fileSkillOfferFor(toolInput) : null;
  const context = [hooks, skillOffer].filter(Boolean).join('\n') || null;
  return context ? { continue: true, hookSpecificOutput: { hookEventName: event, additionalContext: context } } : { continue: true };
}
