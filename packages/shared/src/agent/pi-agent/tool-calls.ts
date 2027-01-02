/**
 * Tool calls from the subprocess: pre-tool-use checks, routing and session tools.
 *
 * Part of PiAgent, split out of pi-agent.ts (issue #90). Functions that take
 * `this: PiAgent` are the bodies of PiAgent methods; the class delegates to them.
 */

import { setLastPlanFilePath, getSessionScopedToolCallbacks } from '../session-scoped-tools.ts'
import { attachSessionSelfManagementBindings } from '../session-self-management-bindings.ts'
import { SESSION_TOOL_NAMES } from '../backend/pi/session-tool-defs.ts'
import { SESSION_TOOL_REGISTRY, type ToolResult as SessionToolResult } from '@nexgile/session-tools-core'
import { createClaudeContext, type SessionToolContext } from '../claude-context.ts'
import { getPermissionModeDiagnostics } from '../mode-manager.ts'
import { getSessionDataPath, getSessionPath, getSessionPlansPath } from '../../sessions/storage.ts'
import { beforeToolChecks, forceHookPermissionPrompt, refusedMeanwhile, runPreToolUseChecks, type PreToolUseInput } from '../core/pre-tool-use.ts'
import { permissionArguments } from '../core/permission-arguments.ts'
import { captureFileBaselineForTool } from '../../review/file-baselines.ts'
import { captureCheckpointForToolUse } from '../../checkpoints/capture.ts'
import { runSupervisedReview, SUPERVISED_REVIEW_PERMISSION_TYPE, SUPERVISED_REVIEW_TOOL_NAME, type SupervisedReviewPrompt } from '../core/supervised-review.ts'
import { applyGuardedModeCheck, isAttended, needsGuardedModeCheck } from '../core/guarded-mode.ts'
import { throughPullRequestGate } from '../core/pull-request-gate.ts'
import { buildPiIgnoreResultFilter } from '../core/ignore-guard.ts'
import { getSessionReadScope } from '../session-scoped-tool-callback-registry.ts'
import { getRtkPath } from '../core/rtk-detector.ts'
import { getRtkEnabled, getRtkExcludeCommands, getTerminalCommandTimeoutSeconds } from '../../config/storage.ts'
import { commandTimeoutContext } from '../core/command-timeout.ts'
import type { RtkContext } from '../core/rtk-rewrite.ts'
import { extractWorkspaceSlug } from '../../utils/workspace.ts'
import { executeBrowserDialogAnswer, executeBrowserTakeoverRequest, executeBrowserToolCommand } from '../browser-tool-runtime.ts'
import { browserScreenshotResult } from '../browser-screenshot-result.ts'
import { runComputerUseTool } from '../../computer-use/tool.ts'
import { runDevServerTool } from '../../dev-servers/tool.ts'
import { mapBrowserToolErrorCode } from './helpers.ts'
import type { PiAgent } from '../pi-agent.ts'
import { AbortReason } from '../backend/types.ts'
import { RUN_TOOL_SCRIPT_TOOL_NAME } from '../tool-script/names.ts'
import { TASK_COMPLETED_ACK } from '../../modes/completion/index.ts'
import { mcpResultImagesFor } from '../../mcp/mcp-pool.ts'
import { fileChangePreview } from '../core/file-change-preview.ts'
import { callWithValues, messageRulesOf, resultUnderRules } from '../../message-rules/index.ts'
import { beforeCallInEditor, copyFromEditor, isForEditor, shownInEditor, writesInEditor } from '../editor/index.ts'

/**
 * Handle a pre_tool_use_request from the subprocess.
 * Runs the centralized permission pipeline and sends the decision back.
 */
/** The hooks.json PreToolUse context of each call already checked, per agent (a proxy tool asks twice). */
const hooksJsonPreToolRuns = new WeakMap<object, Map<string, string | null>>();
/** Calls the person already allowed on a prompt, per agent: a proxy tool's second check must not ask again. */
const promptAllowedCalls = new WeakMap<object, Set<string>>();

function rememberPromptAllowed(agent: object, toolCallId: string): void {
  let calls = promptAllowedCalls.get(agent);
  if (!calls) promptAllowedCalls.set(agent, (calls = new Set()));
  calls.add(toolCallId);
  if (calls.size > 500) {
    const oldest = calls.values().next().value;
    if (oldest !== undefined) calls.delete(oldest);
  }
}

export async function handlePreToolUseRequest(
  this: PiAgent,
  req: {
  requestId: string;
  toolName: string;
  toolCallId?: string;
  input: Record<string, unknown>;
},
): Promise<void> {
  const { requestId, toolName, toolCallId } = req;
  let input = req.input;
  const turnSignal = this.turnAbort.signal;
  const debugSessionId = this.config.session?.id || this._sessionId;
  this.debug(`PreToolUse request from subprocess: ${toolName} (${requestId}, sessionId=${debugSessionId})`);
  this.rulesChanged();

  // A call that comes after the app took the turn over (made beside the plan or the sign-in, in the same reply):
  // nothing runs that nobody sees any more, and the turn ends in the subprocess too
  if (waitsForPerson(this)) {
    this.send({ type: 'pre_tool_use_response', requestId, action: 'block', reason: 'Not run: the turn has ended, and the app waits for the person now.' });
    this.send({ type: 'abort' });
    return;
  }

  // Capture metadata BEFORE centralized checks strip it out.
  // This bridge is deterministic and avoids relying solely on side-channel store lookups.
  const preIntent = typeof input._intent === 'string' ? input._intent : undefined;
  const preDisplayName = typeof input._displayName === 'string' ? input._displayName : undefined;
  if (toolCallId && (preIntent || preDisplayName)) {
    this.preToolMetadataByCallId.set(toolCallId, {
      intent: preIntent,
      displayName: preDisplayName,
      capturedAt: Date.now(),
    });
    this.debug(`Captured pre-tool metadata for ${toolName} (${toolCallId}, sessionId=${debugSessionId}): intent=${!!preIntent}, displayName=${!!preDisplayName}`);
  }

  // Report PreToolUse to the AutomationSystem (matched only — agent events run no actions, #1117)
  await this.emitAutomationEvent('PreToolUse', {
    hook_event_name: 'PreToolUse',
    tool_name: toolName,
    tool_input: input,
  });

  // hooks.json PreToolUse (MSH-12), before the permission pipeline: a refusal stops the call
  // before any approval. A proxy tool's second approval (same call id) does not run them again.
  let hooksJsonContext: string | null = null;
  // MSH-14: a hook's `updatedInput` replaces the arguments, and the pipeline below judges the
  // rewritten call; `ask` shows the approval card in every mode.
  let hooksJsonRewrote = false;
  let hooksJsonAsk: { reason: string } | null = null;
  const hooksJsonEarlier = toolCallId ? hooksJsonPreToolRuns.get(this)?.get(toolCallId) : undefined;
  if (hooksJsonEarlier === undefined) {
    const hooksJson = await this.runHooksJsonPreToolUse(toolName, input, toolCallId, turnSignal);
    if (hooksJson.blockReason) {
      this.send({ type: 'pre_tool_use_response', requestId, action: 'block', reason: hooksJson.blockReason });
      return;
    }
    hooksJsonContext = hooksJson.context;
    hooksJsonAsk = hooksJson.ask;
    if (hooksJson.updatedInput) {
      const given = hooksJson.updatedInput;
      // A change to a file has its name twice, as `path` and as `file_path`. A hook that put another file there may know one of them alone
      const isOld = given.file_path === undefined || (given.file_path === input.file_path && given.path !== input.path);
      input = typeof input.file_path === 'string' && typeof given.path === 'string' && isOld ? { ...given, file_path: given.path } : given;
      hooksJsonRewrote = true;
    }
    if (toolCallId) {
      let runs = hooksJsonPreToolRuns.get(this);
      if (!runs) hooksJsonPreToolRuns.set(this, (runs = new Map()));
      runs.set(toolCallId, hooksJsonContext);
      if (runs.size > 500) {
        const oldest = runs.keys().next().value;
        if (oldest !== undefined) runs.delete(oldest);
      }
    }
  }

  const rootPath = this.config.workspace.rootPath ?? this.workingDirectory;
  const workspaceSlug = extractWorkspaceSlug(rootPath, this.config.workspace.id);
  const sessionId = this.config.session?.id || this._sessionId;

  // Supervised mode (#35): before a later step runs any tool, the user reviews the earlier
  // steps' file edits. Runs first so the snapshot below sees the files as reviewed.
  const step = `pi-${this.supervisedStep}`;
  const sessionPathForReview = sessionId ? getSessionPath(rootPath, sessionId) : undefined;
  const supervised = await runSupervisedReview({
    gate: this.supervisedReview,
    step,
    sessionPath: sessionPathForReview,
    ask: (prompt) => askSupervisedReview(this, prompt),
    onDebug: (msg) => this.debug(msg),
  });
  if (supervised.type === 'block') {
    this.send({ type: 'pre_tool_use_response', requestId, action: 'block', reason: supervised.reason });
    return;
  }

  // Snapshot the file a Write/Edit is about to change, for per-hunk review (#34).
  const captureBaseline = (finalInput: Record<string, unknown>, isAgain = false) => captureFileBaselineForTool({
    workspaceRootPath: rootPath,
    sessionId,
    toolName,
    toolCallId,
    input: finalInput,
    workingDirectory: this.resolvedCwd(),
    isAgain,
    onDebug: (msg) => this.debug(msg),
  });
  const baseline = await captureBaseline(input);
  const plansFolderPath = sessionId
    ? getSessionPlansPath(rootPath, sessionId)
    : undefined;
  const dataFolderPath = sessionId
    ? getSessionDataPath(rootPath, sessionId)
    : undefined;

  // Build RTK context fresh per call so toggling the preference takes
  // effect without restart. `getRtkPath()` is cached per process.
  const rtkContext: RtkContext | undefined = getRtkEnabled()
    ? { enabled: true, path: getRtkPath(), exclude: getRtkExcludeCommands() }
    : undefined;

  // Terminal command timeout, read per call so a Settings change reaches running sessions.
  // Pi's `bash` takes seconds.
  const commandTimeout = commandTimeoutContext(getTerminalCommandTimeoutSeconds(), 'seconds');

  // Recomputed per run: activating a source changes the active slugs.
  const buildCheckInput = (): PreToolUseInput => ({
    toolName,
    input,
    sessionId,
    permissionMode: this.permissionManager.getPermissionMode(),
    workspaceRootPath: rootPath,
    workspaceId: workspaceSlug,
    plansFolderPath,
    dataFolderPath,
    workingDirectory: this.config.session?.workingDirectory,
    additionalDirectories: this.config.session?.additionalDirectories,
    activeSourceSlugs: this.activeToolServerSlugs(),
    allSourceSlugs: this.sourceManager.getAllSources().map(s => s.config.slug),
    hasSourceActivation: !!this.onSourceActivationRequest,
    isSkillAllowed: this.config.isSkillAllowed,
    skillRefusal: this.config.skillRefusal,
    permissionManager: this.permissionManager,
    prerequisiteManager: this.prerequisiteManager,
    rtkContext,
    commandTimeout,
    // Pi runs bash through the profile itself (pi-agent-server/src/profile-shell.ts).
    shellProfile: this.shellProfile ? { profile: this.shellProfile, wrapBash: false } : undefined,
    // Plan asks only where someone can answer (automations and task runs refuse instead)
    canAsk: () => isAttended(this.guardedModeCheck),
    onDebug: (msg: string) => this.debug(`PreToolUse(sessionId=${sessionId}): ${msg}`),
  });

  const rights = beforeToolChecks(sessionId, toolName, input);
  if (rights) await rights;
  let checkResult = runPreToolUseChecks(buildCheckInput());

  // Activate an inactive source first, then run the whole pipeline again so the
  // result (including an Ask-mode prompt) is handled like any other. Previously the
  // re-run only knew allow/modify/block and turned a required prompt into an allow.
  if (checkResult.type === 'source_activation_needed') {
    const { sourceSlug, sourceExists } = checkResult;
    this.debug(`PreToolUse(sessionId=${sessionId}): Source "${sourceSlug}" not active, attempting activation...`);

    if (this.onSourceActivationRequest) {
      try {
        const activated = await this.onSourceActivationRequest(sourceSlug);
        if (!activated) {
          const reason = sourceExists
            ? `Source "${sourceSlug}" is not active. Activate it by @mentioning it in your message or via the source icon at the bottom of the input field.`
            : `Source "${sourceSlug}" is not available yet. It needs to be created and configured first.`;
          this.send({ type: 'pre_tool_use_response', requestId, action: 'block', reason });
          return;
        }
        this.debug(`PreToolUse(sessionId=${sessionId}): Source "${sourceSlug}" activated successfully`);
        this.eventQueue.enqueue({
          type: 'source_activated' as const,
          sourceSlug,
          originalMessage: this.getCurrentTurnUserMessage() ?? '',
        });
      } catch (err) {
        const reason = sourceExists
          ? `Source "${sourceSlug}" could not be activated: ${err}`
          : `Source "${sourceSlug}" is not available yet. It needs to be created and configured first.`;
        this.send({ type: 'pre_tool_use_response', requestId, action: 'block', reason });
        return;
      }
    }

    checkResult = runPreToolUseChecks(buildCheckInput());
    if (checkResult.type === 'source_activation_needed') {
      this.send({
        type: 'pre_tool_use_response',
        requestId,
        action: 'block',
        reason: `Source "${checkResult.sourceSlug}" is still not active.`,
      });
      return;
    }
  }

  // Guarded-mode risk check (decision model) on the final result, after any source activation;
  // skipped without any await outside Guarded mode.
  if (needsGuardedModeCheck(checkResult, { sessionId, toolName }, this.guardedModeCheck)) {
    checkResult = await applyGuardedModeCheck(checkResult, buildCheckInput(), this.guardedModeCheck, { signal: turnSignal });
  }

  // SCN-7: the new lines of a pull request are looked at before it is opened; any other call waits for nothing
  const gated = throughPullRequestGate(checkResult, { toolName, input, sessionId, workingDirectory: this.config.session?.workingDirectory, signal: turnSignal });
  if (gated !== checkResult) checkResult = await gated;

  // Checkpoint (KR-107/108): snapshot the files an allowed edit is about to change. The
  // subprocess waits for this response before running the tool, so the snapshot is the original.
  // Called for every allowed call: also records the edit for Supervised mode's next review. An editor that the
  // chat is used from saves what the person typed in the file first (CLI-3). False: refused, and answered so.
  const isReadyToRun = async (finalInput: Record<string, unknown>): Promise<boolean> => {
    const editor = await beforeCallInEditor({ sessionId, toolName, callId: toolCallId, input: finalInput, cwd: this.resolvedCwd() });
    if (editor.refusal !== undefined) {
      this.send({ type: 'pre_tool_use_response', requestId, action: 'block', reason: editor.refusal });
      return false;
    }
    if (editor.isSaved) await captureBaseline(finalInput, true);
    if (baseline && toolCallId) this.supervisedReview.recordEdit(toolCallId, step);
    await captureCheckpointForToolUse(sessionId, toolName, finalInput, (msg) => this.debug(msg));
    return true;
  };

  // Search / list tools (grep, find, ls): the subprocess drops result lines that point at
  // paths excluded by the agent ignore files (E6-4).
  const ignoreFilterFor = (finalInput: Record<string, unknown>) => {
    try {
      const ignoreFilter = buildPiIgnoreResultFilter(toolName, finalInput, {
        workspaceRootPath: rootPath,
        workingDirectory: this.config.session?.workingDirectory,
        only: getSessionReadScope(sessionId),
      });
      return ignoreFilter ? { ignoreFilter } : {};
    } catch (error) {
      this.debug(`PreToolUse(sessionId=${sessionId}): agent ignore filter failed: ${error instanceof Error ? error.message : String(error)}`);
      return {};
    }
  };

  // Pre Tool Use hooks (E7-2, KR-84) on the call the pipeline allowed, with its final input:
  // a failing shell hook blocks it; other output, and whether Post Tool Use hooks match, go
  // back to the subprocess, which adds the hooks' output after the tool's result.
  let hookFields: { hookContext?: string; postToolHooks?: boolean; looksAtResults?: boolean } = {};
  const passesUserHooks = async (finalInput: Record<string, unknown>): Promise<boolean> => {
    const earlier = toolCallId ? this.preToolHooksRunByCallId.get(toolCallId) : undefined;
    if (earlier) {
      // A proxy tool's second approval: the hooks ran on the first; the outer wrapper adds their output.
      return true;
    }
    const { blockReason, context } = await this.runPreToolUseHooks(toolName, finalInput, turnSignal);
    if (blockReason) {
      this.debug(`PreToolUse(sessionId=${sessionId}): ${toolName} blocked by a hook`);
      this.send({ type: 'pre_tool_use_response', requestId, action: 'block', reason: blockReason });
      return false;
    }
    const postToolHooks = this.hasAgentHooksFor('postToolUse', toolName) || isForEditor(sessionId, toolName);
    // Skills that apply only to some files (SKL-06): offered after the result of a call that works on one
    const skillOffer = this.fileSkillOfferFor(finalInput);
    const joined = [hooksJsonContext, context, skillOffer].filter(Boolean).join('\n');
    if (toolCallId) {
      this.preToolHooksRunByCallId.set(toolCallId, { context: joined || null, postToolHooks });
      if (this.preToolHooksRunByCallId.size > 500) {
        const oldest = this.preToolHooksRunByCallId.keys().next().value;
        if (oldest !== undefined) this.preToolHooksRunByCallId.delete(oldest);
      }
    }
    // CTL-13: the rules for messages hold for its answer too (handleLookAtResultRequest)
    const looksAtResults = messageRulesOf(sessionId) !== null;
    hookFields = { ...(joined ? { hookContext: joined } : {}), ...(postToolHooks ? { postToolHooks: true } : {}), ...(looksAtResults && { looksAtResults }) };
    return true;
  };

  if (hooksJsonAsk) checkResult = forceHookPermissionPrompt(checkResult, toolName, input, hooksJsonAsk.reason);

  // CTL-13: a changed file gets its own values in the place of the signs that the model has for them. Last of all: hooks, cards and records see the signs
  const run = async (response: { type: 'pre_tool_use_response'; requestId: string; action: 'allow' | 'modify'; input?: Record<string, unknown> }) => {
    const own = await callWithValues(sessionId, toolName, response.input ?? input, this.callsBeginAt());
    if (own && 'refusal' in own) this.send({ type: 'pre_tool_use_response', requestId, action: 'block', reason: own.refusal });
    else {
      // An editor shows in a terminal what a command writes, while it runs (CLI-3). Values that have to be hidden are taken out before it is written there
      const call = { sessionId, toolName, callId: toolCallId, input: response.input ?? input, cwd: this.resolvedCwd() };
      const showsIn = shownInEditor(call);
      this.send({ ...response, ...(own ? { action: 'modify', input: own.input } : {}), ...(showsIn ? { showsIn } : {}), ...(writesInEditor(call) ? { writesInEditor: true } : {}) } as Parameters<typeof this.send>[0]);
    }
  };

  // The subprocess still holds the model's arguments: a rewritten call goes back as `modify`
  const allowAs = (finalInput: Record<string, unknown>) => (hooksJsonRewrote
    ? { type: 'pre_tool_use_response' as const, requestId, action: 'modify' as const, input: finalInput, ...ignoreFilterFor(finalInput), ...hookFields }
    : { type: 'pre_tool_use_response' as const, requestId, action: 'allow' as const, ...ignoreFilterFor(finalInput), ...hookFields });

  const modifyAs = (finalInput: Record<string, unknown>) =>
    ({ type: 'pre_tool_use_response' as const, requestId, action: 'modify' as const, input: finalInput, ...ignoreFilterFor(finalInput), ...hookFields });
  // What is read from a copy instead: a skill's SKILL.md with the output of its `!` commands in place (SKL-07), and a file
  // that the person has in an editor with text that is not saved (CLI-3)
  const readInstead = async (finalInput: Record<string, unknown>): Promise<Record<string, unknown> | null> => {
    const skill = await this.expandSkillFileRead(toolName, finalInput, turnSignal);
    if (skill || !sessionId) return skill;
    const copy = await copyFromEditor({ sessionId, toolName, callId: toolCallId, input: finalInput, cwd: this.resolvedCwd() }, getSessionPath(rootPath, sessionId));
    if (!copy) return null;
    hookFields = { ...hookFields, hookContext: [hookFields.hookContext, copy.note].filter(Boolean).join('\n') };
    return copy.path === undefined ? null : { ...finalInput, [typeof finalInput.file_path === 'string' ? 'file_path' : 'path']: copy.path };
  };

  switch (checkResult.type) {
    case 'allow': {
      if (!await passesUserHooks(input) || !await isReadyToRun(input)) return;
      const other = await readInstead(input);
      await run(other ? modifyAs(other) : allowAs(input));
      return;
    }

    case 'modify': {
      if (!await passesUserHooks(checkResult.input) || !await isReadyToRun(checkResult.input)) return;
      await run(modifyAs(await readInstead(checkResult.input) ?? checkResult.input));
      return;
    }

    case 'block': {
      const diagnostics = getPermissionModeDiagnostics(sessionId);
      this.debug(`__PERMISSION_BLOCK__${JSON.stringify({
        sessionId,
        toolName,
        effectiveMode: diagnostics.permissionMode,
        modeVersion: diagnostics.modeVersion,
        changedBy: diagnostics.lastChangedBy,
        changedAt: diagnostics.lastChangedAt,
        reason: checkResult.reason,
      })}`);
      this.send({ type: 'pre_tool_use_response', requestId, action: 'block', reason: checkResult.reason });
      return;
    }

    case 'call_llm_intercept':
    case 'spawn_session_intercept':
      // These tools are proxy tools handled via tool_execute_request — just allow
      this.send({ type: 'pre_tool_use_response', requestId, action: 'allow' });
      return;

    case 'prompt': {
      if (!this.onPermissionRequest) {
        // Nobody can answer the prompt: deny, as ClaudeAgent does.
        this.send({
          type: 'pre_tool_use_response',
          requestId,
          action: 'block',
          reason: 'Permission required, but no permission handler is available. Denied for safety.',
        });
        return;
      }

      // A proxy tool is checked twice (wrapper, then the proxy): the first answer stands.
      if (toolCallId && promptAllowedCalls.get(this)?.has(toolCallId)) {
        promptAllowedCalls.get(this)?.delete(toolCallId);
        const allowedInput = checkResult.modifiedInput ?? input;
        await run(checkResult.modifiedInput
          ? { type: 'pre_tool_use_response', requestId, action: 'modify', input: allowedInput, ...ignoreFilterFor(allowedInput), ...hookFields }
          : allowAs(input));
        return;
      }

      const permRequestId = `pi-perm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      this.debug(`PreToolUse(sessionId=${sessionId}): Prompting user for ${toolName} - ${checkResult.description}`);

      // Wait for user response via pendingPermissions
      const permissionPromise = new Promise<boolean>((resolve) => {
        this.pendingPermissions.set(permRequestId, {
          resolve,
          toolName,
          remember: checkResult.remember,
        });
      });

      this.onPermissionRequest({
        requestId: permRequestId,
        toolName,
        command: checkResult.command,
        description: checkResult.description,
        arguments: permissionArguments(toolName, checkResult.promptType, checkResult.modifiedInput ?? input),
        change: fileChangePreview(toolName, checkResult.modifiedInput ?? input, this.resolvedCwd()),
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

      const allowed = await permissionPromise;
      this.pendingPermissions.delete(permRequestId);

      // Stop also settles permission promises, but it is not a user denial.
      // Use this call's captured signal, not a subsequent turn's controller.
      if (turnSignal.aborted) {
        this.send({ type: 'pre_tool_use_response', requestId, action: 'block', reason: 'The turn was stopped before permission was answered. The tool was not run.' });
        return;
      }
      if (!allowed) {
        this.send({ type: 'pre_tool_use_response', requestId, action: 'block', reason: this.takeHookPermissionDenial(permRequestId) ?? 'Permission denied by user.' });
        return;
      }
      const meanwhile = await refusedMeanwhile(buildCheckInput());
      if (meanwhile) {
        this.debug(`PreToolUse(sessionId=${sessionId}): ${toolName} was allowed, but may not run any more`);
        this.send({ type: 'pre_tool_use_response', requestId, action: 'block', reason: meanwhile });
        return;
      }
      if (toolCallId) rememberPromptAllowed(this, toolCallId);

      const asked = checkResult.modifiedInput ?? input;
      if (!await passesUserHooks(asked) || !await isReadyToRun(asked)) return;
      const other = await readInstead(asked);
      await run(other ? modifyAs(other) : checkResult.modifiedInput ? modifyAs(asked) : allowAs(input));
      return;
    }
  }
}

/** Ask the user to review the run's file edits (Supervised mode, #35). */
function askSupervisedReview(agent: PiAgent, prompt: SupervisedReviewPrompt): Promise<boolean> {
  if (!agent.onPermissionRequest) return Promise.resolve(true);
  const requestId = `pi-review-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const answer = new Promise<boolean>((resolve) => {
    agent.pendingPermissions.set(requestId, { resolve, toolName: SUPERVISED_REVIEW_TOOL_NAME });
  });
  agent.onPermissionRequest({
    requestId,
    toolName: SUPERVISED_REVIEW_TOOL_NAME,
    description: prompt.description,
    type: SUPERVISED_REVIEW_PERMISSION_TYPE,
    canRemember: false,
    reviewToolCallIds: prompt.reviewToolCallIds,
    reviewFiles: prompt.reviewFiles,
  });
  return answer.finally(() => agent.pendingPermissions.delete(requestId));
}

/**
 * Whether a tool's result ends the agent's turn: an accepted `attempt_completion` (its result is the
 * chat's answer). The Coding Agent's loop ends there; Pi's went on, and DeepSeek wrote the answer a
 * second time after "End your reply now" (a Security scan's report, then a summary of it). Pi stops
 * after the tool batch when every result in it says `terminate`.
 */
export function endsTurn(toolName: string, result: { content: string; isError: boolean }): boolean {
  return /(?:^|__)attempt_completion$/.test(toolName) && !result.isError && result.content === TASK_COMPLETED_ACK;
}

/**
 * Whether the app took this turn over for a person: a submitted plan waits for its approval, a source for its sign-in
 * (`interruptForHandoff`). The chat has stopped listening then. Pi's own loop knew nothing of it and went on: after a
 * sign-in card DeepSeek asked "tell me when you are done", which held the chat after the sign-in had long succeeded,
 * and a command or an edit would have run unseen.
 */
export function waitsForPerson(agent: Pick<PiAgent, 'abortReason'>): boolean {
  return agent.abortReason === AbortReason.PlanSubmitted || agent.abortReason === AbortReason.AuthRequest;
}

/**
 * Handle a tool_execute_request from the subprocess.
 * Routes proxy tool calls (MCP, API, session) to the appropriate handler.
 *
 * The subprocess expects responses in the format:
 *   { content: string; isError: boolean }
 */
export async function handleToolExecuteRequest(
  this: PiAgent,
  request: {
  requestId: string;
  toolName: string;
  toolCallId?: string;
  args: Record<string, unknown>;
},
): Promise<void> {
  // Prerequisite check: block source tools until guide.md is read
  const prereqResult = this.prerequisiteManager.checkPrerequisites(request.toolName);
  if (!prereqResult.allowed) {
    this.send({
      type: 'tool_execute_response',
      requestId: request.requestId,
      result: { content: prereqResult.blockReason!, isError: true },
    });
    return;
  }

  try {
    // The approved args no longer carry `_intent`; the pre-tool-use bridge kept it by call id.
    const intent = request.toolCallId ? this.preToolMetadataByCallId.get(request.toolCallId)?.intent : undefined;
    const result = await this.routeToolCall(request.toolName, request.args, intent);
    this.send({
      type: 'tool_execute_response',
      requestId: request.requestId,
      result: endsTurn(request.toolName, result) || waitsForPerson(this) ? { ...result, terminate: true } : result,
    });
  } catch (error) {
    this.send({
      type: 'tool_execute_response',
      requestId: request.requestId,
      result: {
        content: error instanceof Error ? error.message : String(error),
        isError: true,
      },
    });
  }
}

/**
 * Route a proxy tool call to the appropriate handler based on tool name.
 *
 * - Session tools (SubmitPlan, config_validate, etc.) -> session-tools-core handlers
 * - call_llm -> preExecuteCallLlm (BaseAgent)
 * - mcp__* tools -> MCP server proxy (TODO)
 * - api_* tools -> API source proxy (TODO)
 *
 * Returns { content: string; isError: boolean } matching subprocess protocol.
 */
export async function routeToolCall(
  this: PiAgent,
  toolName: string,
  args: Record<string, unknown>,
  intent?: string,
): Promise<{ content: string; isError: boolean; images?: Array<{ data: string; mimeType: string }> }> {
  // Session-scoped tools — strip mcp__session__ prefix added by the Pi SDK
  // registration (tools are registered as mcp__session__SubmitPlan, etc.)
  const strippedName = toolName.startsWith('mcp__session__')
    ? toolName.slice('mcp__session__'.length)
    : toolName;

  if (SESSION_TOOL_NAMES.has(strippedName)) {
    return this.executeSessionTool(strippedName, args);
  }

  // Call MCP tools as code (MCP-09): the script runs here, its MCP calls through the pool
  if (toolName === RUN_TOOL_SCRIPT_TOOL_NAME) {
    return this.runToolScriptCall(args, this.turnAbort.signal);
  }

  // MCP source tools — route through centralized pool
  if (this.mcpPool?.isProxyTool(toolName)) {
    // KB-1: a result's images go to a model that takes images (a text-only one is told it was not shown them)
    const result = await this.mcpPool.callTool(toolName, args, { intent });
    const shown = mcpResultImagesFor(result, this.modelSeesImages());
    return { content: shown.content, isError: result.isError, ...(shown.images.length > 0 ? { images: shown.images } : {}) };
  }

  // Unknown tool
  return {
    content: `Unknown proxy tool: ${toolName}`,
    isError: true,
  };
}

/**
 * Get or create a SessionToolContext for executing session-scoped tools.
 * Cached per agent instance since the workspace/session don't change.
 */
export function getSessionToolContext(this: PiAgent): SessionToolContext {
  if (this._sessionToolContext) return this._sessionToolContext;

  const sessionId = this.config.session?.id || '';
  const workspacePath = this.config.workspace.rootPath;
  const workspaceId = this.config.workspace.id;

  this._sessionToolContext = createClaudeContext({
    sessionId,
    workspacePath,
    workspaceId,
    onPlanSubmitted: (planPath: string) => {
      setLastPlanFilePath(sessionId, planPath);
      this.onPlanSubmitted?.(planPath);
    },
    onAuthRequest: (request: unknown) => {
      this.onAuthRequest?.(request as any);
    },
  });

  // Attach session self-management bindings (lazy getters from callback registry)
  attachSessionSelfManagementBindings(this._sessionToolContext, sessionId);

  return this._sessionToolContext;
}

/**
 * Execute a session-scoped tool by name.
 * Uses the canonical registry from @nexgile/session-tools-core.
 */
export async function executeSessionTool(
  this: PiAgent,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ content: string; isError: boolean; images?: Array<{ data: string; mimeType: string }> }> {
  try {
    // call_llm uses the shared pre-execution pipeline from BaseAgent
    if (toolName === 'call_llm') {
      try {
        const result = await this.preExecuteCallLlm(args);
        return { content: result.text || '(Model returned empty response)', isError: false };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        return { content: `call_llm failed: ${msg}`, isError: true };
      }
    }

    // spawn_session uses the shared pre-execution pipeline from BaseAgent
    if (toolName === 'spawn_session') {
      try {
        const result = await this.preExecuteSpawnSession(args);
        return { content: JSON.stringify(result, null, 2), isError: false };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        return { content: `spawn_session failed: ${msg}`, isError: true };
      }
    }

    // computer_use — desktop apps by screen (the desktop app hosts capture and input)
    if (toolName === 'computer_use') {
      const output = await runComputerUseTool({
        input: args,
        fns: getSessionScopedToolCallbacks(this._sessionId)?.computerUseFns,
        sessionPath: getSessionPath(this.config.workspace.rootPath, this._sessionId),
        getModelSupport: () => getSessionScopedToolCallbacks(this._sessionId)?.computerUseModelSupport?.(),
      });
      // The transcript shows the screenshot through the saved file's image-preview block; the model gets the image.
      return {
        content: output.text,
        isError: output.isError,
        ...(output.image ? { images: [{ data: output.image.data, mimeType: output.image.mimeType }] } : {}),
      };
    }

    // dev_server — long-running commands in named terminals (the desktop app hosts them)
    if (toolName === 'dev_server') {
      const output = await runDevServerTool({ input: args, fns: getSessionScopedToolCallbacks(this._sessionId)?.devServerFns });
      return { content: output.text, isError: output.isError };
    }

    // browser_tool — single CLI-like tool for all browser actions
    if (toolName === 'browser_tool') {
      const callbacks = getSessionScopedToolCallbacks(this._sessionId);
      const browserFns = callbacks?.browserPaneFns;
      if (!browserFns) {
        return { content: 'Browser window controls are not available. This tool requires the desktop app.', isError: true };
      }

      try {
        const result = await executeBrowserToolCommand({
          command: (args.command as string | string[]) ?? '',
          fns: browserFns,
          sessionId: this._sessionId,
          browserSession: typeof args.session === 'string' ? args.session : undefined,
          pageUrlWithImage: callbacks?.browserModelVision?.()?.checksScreens === true,
        });

        const content = result.output;
        if (result.image) {
          // The transcript shows the screenshot through the saved file's image-preview block. A model
          // that sees images gets the picture too; a text-only one is told it was not shown (BRW-15).
          const vision = callbacks?.browserModelVision?.();
          const shot = browserScreenshotResult({
            text: content,
            image: result.image,
            vision,
            sessionPath: getSessionPath(this.config.workspace.rootPath, this._sessionId),
            save: true,
            pageUrl: result.pageUrl,
            ...(result.moreImages ? { moreImages: result.moreImages } : {}),
          });
          if (shot.textOnly && vision) callbacks?.onBrowserTextOnly?.(vision.model);
          return { content: shot.text, isError: false, ...(shot.image ? { images: [shot.image, ...(shot.moreImages ?? [])] } : {}) };
        }

        return { content, isError: false };
      } catch (error) {
        // Branch on `err.code` (string), not `instanceof CodedError` — the
        // transport reconstructs a plain Error on the receiving side, so
        // class identity is lost across the wire.
        const rawCode = (error as { code?: unknown } | null)?.code;
        const code = typeof rawCode === 'string' ? rawCode : '';
        const msg = error instanceof Error ? error.message : String(error);
        const friendly = mapBrowserToolErrorCode(code) ?? msg;
        return { content: friendly, isError: true };
      }
    }

    // browser_handle_dialog — answer the page's dialog (BRW-11)
    if (toolName === 'browser_handle_dialog') {
      const browserFns = getSessionScopedToolCallbacks(this._sessionId)?.browserPaneFns;
      if (!browserFns) {
        return { content: 'Browser window controls are not available. This tool requires the desktop app.', isError: true };
      }
      try {
        const result = await executeBrowserDialogAnswer({
          accept: args.accept,
          promptText: args.promptText,
          browserSession: typeof args.session === 'string' ? args.session : undefined,
          fns: browserFns,
        });
        return { content: result.output, isError: false };
      } catch (error) {
        return { content: error instanceof Error ? error.message : String(error), isError: true };
      }
    }

    // browser_request_takeover — hand a browser session to the user and wait (BRW-03)
    if (toolName === 'browser_request_takeover') {
      const browserFns = getSessionScopedToolCallbacks(this._sessionId)?.browserPaneFns;
      if (!browserFns) {
        return { content: 'Browser window controls are not available. This tool requires the desktop app.', isError: true };
      }
      try {
        const result = await executeBrowserTakeoverRequest({
          reason: args.reason,
          timeoutMinutes: args.timeoutMinutes,
          record: args.record,
          name: args.name,
          browserSession: typeof args.session === 'string' ? args.session : undefined,
          fns: browserFns,
        });
        return { content: result.output, isError: false };
      } catch (error) {
        const rawCode = (error as { code?: unknown } | null)?.code;
        const code = typeof rawCode === 'string' ? rawCode : '';
        const msg = error instanceof Error ? error.message : String(error);
        return { content: mapBrowserToolErrorCode(code) ?? msg, isError: true };
      }
    }

    const def = SESSION_TOOL_REGISTRY.get(toolName);
    if (!def) {
      return { content: `Unknown session tool: ${toolName}`, isError: true };
    }
    if (!def.handler) {
      return {
        content: `Session tool '${toolName}' is backend-executed (${def.executionMode}) but has no PiAgent adapter implementation.`,
        isError: true,
      };
    }

    const ctx = this.getSessionToolContext();
    const result: SessionToolResult = await def.handler(ctx, args);

    // Convert ToolResult to subprocess response format
    const text = result.content.map(c => c.text).join('\n');
    return { content: text, isError: !!result.isError, ...(result.images?.length ? { images: result.images } : {}) };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    this.debug(`Session tool ${toolName} failed: ${msg}`);
    return { content: `Session tool error: ${msg}`, isError: true };
  }
}

export interface LookAtResultRequest {
  requestId: string;
  toolName: string;
  toolCallId: string;
  input: Record<string, unknown>;
  value: unknown;
}

/** What a call answered, under the organisation's rules for messages (CTL-13), before the subprocess keeps it or a model reads it. Always answers. */
export async function handleLookAtResultRequest(this: PiAgent, { requestId, toolName, toolCallId, input, value }: LookAtResultRequest): Promise<void> {
  const sessionId = this.config.session?.id || this._sessionId;
  const signal = this.turnAbort.signal;
  try {
    const next = await resultUnderRules(sessionId, { tool: toolName, id: toolCallId, input }, value, { asks: true, signal });
    signal.throwIfAborted();
    if (sessionId) messageRulesOf(sessionId)?.isDoneWith(sessionId, toolCallId);
    this.send({ type: 'look_at_result_response', requestId, value: next });
  } catch (error) {
    this.debug(`The answer of ${toolName} could not be looked at: ${error instanceof Error ? error.name : 'unknown'}`);
    this.send({ type: 'look_at_result_response', requestId, error: 'The answer of this tool was not looked at, so it was left out.' });
  }
}
