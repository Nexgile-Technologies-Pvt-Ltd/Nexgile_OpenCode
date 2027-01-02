/**
 * One chat turn through the Pi subprocess (chatImpl).
 *
 * Part of PiAgent, split out of pi-agent.ts (issue #90). Functions that take
 * `this: PiAgent` are the bodies of PiAgent methods; the class delegates to them.
 */

import { forChat } from '../../rule-sets/in-force.ts'
import { join } from 'node:path'
import type { AgentEvent } from '@nexgile/core/types'
import type { FileAttachment } from '../../utils/files.ts'
import type { ChatOptions } from '../backend/types.ts'
import { AbortReason } from '../backend/types.ts'
import { AgentEndedAtStart } from '../errors.ts'
import { SourceActivationDrainController } from '../source-activation-drain.ts'
import type { ThinkingLevel } from '../thinking-levels.ts'
import { getSystemPrompt, PI_PROMPT_BACKEND_NAME } from '../../prompts/system.ts'
import { formatPreferencesForPrompt, getCoAuthorPreference } from '../../config/preferences.ts'
import { mergeSessionScopedToolCallbacks } from '../session-scoped-tools.ts'
import { delegatedTurnsLeft } from '../session-scoped-tool-callback-registry.ts'
import { getPermissionModeDiagnostics } from '../mode-manager.ts'
import { getSessionPath, getSessionPlansPath } from '../../sessions/storage.ts'
import { messageRulesOf } from '../../message-rules/index.ts'
import { SMALL_CONTEXT_WINDOW } from '../../mcp-config/tool-settings.ts'
import { chatContextWindow } from './subprocess.ts'
import type { PiAgent } from '../pi-agent.ts'

/**
 * The note a /compact shows when Pi had nothing to summarize ("Nothing to compact (session
 * too small)", "Already compacted"); null for a real failure, which stays an error.
 * Neither note starts with "Compacted": that word marks a compaction that happened.
 */
export function nothingToCompactNote(errorMessage: string): string | null {
  if (/already compacted/i.test(errorMessage)) {
    return 'Already compacted: there are no new messages since the last compaction.'
  }
  if (/nothing to compact/i.test(errorMessage)) {
    return 'Nothing to compact yet: this chat has no messages to summarize.'
  }
  return null
}

// ============================================================
// Chat (AsyncGenerator backed by the subprocess event queue)
// ============================================================

export async function* chatImpl(
  this: PiAgent,
  messageParam: string,
  attachments?: FileAttachment[],
  options?: ChatOptions,
): AsyncGenerator<AgentEvent> {
  let message = messageParam;
  const compactMatch = message.trim().match(/^\/compact(?:\s+([\s\S]+))?$/i);
  if (this.inFormerFolder()) await this.leaveFormerFolder();
  const compactEpoch = this.compactionEpoch;
  // A summary costs, also one that failed
  const compactEnd = (): AgentEvent => {
    const usage = this.adapter.usageOfCompact();
    return { type: 'complete', ...(usage ? { usage } : {}) };
  };
  // Reset state for new turn
  this._isProcessing = true;
  this.agentRunActive = false;
  this.abortReason = undefined;
  this.onPromptHeard = options?.onPromptHeard;
  this.turnAbort = new AbortController();
  this.eventQueue.reset();
  this.adapter.startTurn();
  // Steers belong to the turn they were sent into
  this.steers.reset();

  // Fire UserPromptSubmit hook event (fire-and-forget)
  this.emitAutomationEvent('UserPromptSubmit', {
    hook_event_name: 'UserPromptSubmit',
    prompt: message,
  });

  // Refresh session-scoped tool callbacks (for SubmitPlan, source auth, etc.)
  // IMPORTANT: merge (don't replace) so SessionManager-provided browserPaneFns
  // survives across turns.
  const sessionId = this.config.session?.id;
  if (sessionId) {
    mergeSessionScopedToolCallbacks(sessionId, {
      onPlanSubmitted: (planPath) => this.onPlanSubmitted?.(planPath),
      onAuthRequest: (request) => this.onAuthRequest?.(request),
      queryFn: (request) => this.queryLlm(request),
      browserModelVision: () => this.browserModelVision(),
      computerUseModelSupport: () => this.computerUseModelSupport(),
      onBrowserTextOnly: (model) => this.onBrowserTextOnly?.(model),
    });
  }

  // A per-turn thinking override (adaptive thinking) is sent before the prompt and the
  // session level restored when the turn ends (Pi applies thinking per subprocess session).
  let turnThinkingOverride: ThinkingLevel | undefined;
  try {
    // Beside the start of the subprocess: the prompt says how the folder's repository stands
    const git = compactMatch ? undefined : this.promptBuilder.askGit();
    // Ensure subprocess is spawned and ready
    try {
      await this.ensureSubprocess();
    } catch (subprocessError) {
      const errorMsg = subprocessError instanceof Error ? subprocessError.message : String(subprocessError);
      this.debug(`Failed to spawn Pi subprocess: ${errorMsg}`);

      // If resume failed, clear and try fresh
      if (this.piSessionId && !options?.isRetry) {
        this.piSessionId = null;
        this.killSubprocess();
        this.clearSessionForRecovery();
        this.clearPinnedPromptSnapshot();

        const recoveryContext = await this.buildRecoveryContext();
        if (recoveryContext) {
          message = recoveryContext + message;
          this.debug('Injected recovery context into message');
        }

        await this.ensureSubprocess();
      } else {
        throw subprocessError;
      }
    }

    if (compactMatch) {
      if (compactEpoch !== this.compactionEpoch) throw new Error('Compaction aborted');
      // The chat shows this line until the summary is ready ("Compacting" marks it as compaction)
      yield { type: 'status', message: 'Compacting conversation...' };
      const customInstructions = compactMatch[1]?.trim() || undefined;
      const compactResult = await this.requestCompact(customInstructions);
      if (compactEpoch !== this.compactionEpoch) throw new Error('Compaction aborted');
      this.resetPrerequisiteState();
      yield* this.adapter.adaptContextUsage(compactResult, true, compactResult.estimatedTokensAfter);
      // A consumer can stop between yielded occupancy and success.
      if (compactEpoch !== this.compactionEpoch) throw new Error('Compaction aborted');
      yield {
        type: 'info',
        message: `Compacted context to fit within limits (from ~${compactResult.tokensBefore.toLocaleString()} tokens)`,
        compactionTrigger: 'manual',
        // PostCompact hooks read the summary (hooks finding 14)
        ...(compactResult.summary ? { compactSummary: compactResult.summary } : {}),
      };
      yield compactEnd();
      return;
    }

    // Build system prompt from a pinned session snapshot. Pi folds stable
    // blocks into its cached system prefix, so changing these mid-session
    // would silently churn cache and diverge from Claude's behavior.
    // The memory policy decides what memory the prompt carries; it is pinned with the
    // prompt, and a later change is announced per turn (memoryPolicyNotice) instead.
    const pinnedOrCurrentMemoryPolicy = this.pinnedMemoryPolicy ?? this.currentMemoryPolicy();
    const currentPreferencesPrompt = formatPreferencesForPrompt({ includeAccountMemory: pinnedOrCurrentMemoryPolicy.accountMemory });
    const currentIncludeCoAuthoredBy = getCoAuthorPreference();
    const currentProjectContext = this.resolveProjectContext(pinnedOrCurrentMemoryPolicy);

    if (this.pinnedPreferencesPrompt === null) {
      this.pinnedMemoryPolicy = pinnedOrCurrentMemoryPolicy;
      this.pinnedPreferencesPrompt = currentPreferencesPrompt;
      this.pinnedIncludeCoAuthoredBy = currentIncludeCoAuthoredBy;
      this.pinnedProjectContext = currentProjectContext;
    } else {
      const preferencesDrifted = currentPreferencesPrompt !== this.pinnedPreferencesPrompt;
      const coAuthorDrifted = currentIncludeCoAuthoredBy !== this.pinnedIncludeCoAuthoredBy;
      const projectDrifted = JSON.stringify(currentProjectContext) !== JSON.stringify(this.pinnedProjectContext);
      if ((preferencesDrifted || coAuthorDrifted || projectDrifted) && !this.promptDriftNotified) {
        yield {
          type: 'info',
          message: 'Note: System prompt context changed since this session started. Start a new session to apply preference or project-memory changes.',
        };
        this.promptDriftNotified = true;
      }
    }

    const systemPrompt = forChat(this._sessionId, () => getSystemPrompt(
      this.pinnedPreferencesPrompt ?? undefined,
      this.config.debugMode,
      this.config.workspace.rootPath,
      this.config.session?.workingDirectory,
      this.config.systemPromptPreset,
      PI_PROMPT_BACKEND_NAME, // backendName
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
      (chatContextWindow(this.getModel(), this.config) ?? Infinity) < SMALL_CONTEXT_WINDOW,
    ));

    // Build context from sources
    // Volatile: the source state plus, when the memory settings changed since the prompt was
    // pinned, the memory policy update.
    const sourceContext = [
      this.sourceManager.formatSourceState({ activeOnly: this._agentProfile === 'coding' }),
      this.memoryPolicyNotice(),
    ].filter(Boolean).join('\n\n');

    const promptModeDiagnostics = getPermissionModeDiagnostics(this._sessionId)
    this.debug(
      `[ModeSnapshot] sessionId=${this._sessionId} chatPrompt mode=${promptModeDiagnostics.permissionMode} ` +
      `modeVersion=${promptModeDiagnostics.modeVersion} changedBy=${promptModeDiagnostics.lastChangedBy} changedAt=${promptModeDiagnostics.lastChangedAt}`
    )

    // Build context parts using centralized PromptBuilder, split into stable
    // vs volatile (issue #862). Stable blocks (workspace capabilities, working
    // directory) stay in the cached system prefix; volatile blocks (date/time,
    // session_state, source state) ride the user-message tail so a per-turn
    // re-stamp doesn't invalidate the prompt cache. buildVolatileContextParts
    // consumes the one-shot mode-change signal, so it is called exactly once.
    const plansFolderPath = getSessionPlansPath(this.config.workspace.rootPath, this._sessionId);
    const repository = await git;
    // Stopped while the turn was prepared, when there was no run yet that could be aborted. Nothing waits from here on
    if (this.wasStopped()) return;
    const { stableParts, volatileParts } = this.promptBuilder.withGit(repository, () => ({
      stableParts: this.promptBuilder.buildStableContextParts(),
      volatileParts: this.promptBuilder.buildVolatileContextParts({ plansFolderPath }, sourceContext),
    }));

    // Process attachments
    const attachmentParts: string[] = [];
    const images: Array<{ type: string; data: string; mimeType: string }> = [];
    for (const att of attachments || []) {
      if (att.mimeType?.startsWith('image/') && att.base64) {
        images.push({
          type: 'image',
          data: att.base64,
          mimeType: att.mimeType,
        });
      } else if (att.mimeType?.startsWith('image/') && (att.storedPath || att.path)) {
        attachmentParts.push(`[Attached image: ${att.name}]\n[Stored at: ${att.storedPath || att.path}]`);
      } else if (att.mimeType === 'application/pdf' && att.storedPath) {
        attachmentParts.push(`[Attached PDF: ${att.name}]\n[Stored at: ${att.storedPath}]`);
      } else if (att.storedPath) {
        let pathInfo = `[Attached file: ${att.name}]\n[Stored at: ${att.storedPath}]`;
        if (att.markdownPath) {
          pathInfo += `\n[Markdown version: ${att.markdownPath}]`;
        }
        attachmentParts.push(pathInfo);
      }
    }

    // System prompt carries only stable context (issue #862): the system block
    // is pi-ai's cache prefix before all history, so anything volatile here
    // re-stamps the prefix every turn and drops cacheRead to 0. Volatile blocks
    // ride the user-message tail instead — exactly as the Claude path already
    // does (buildTextPrompt / buildSDKUserMessage append context to the tail).
    const fullSystemPrompt = [
      systemPrompt,
      ...stableParts,
    ].filter(Boolean).join('\n\n');

    // User message: volatile context + attachments + the actual message
    // (skill read directive is already prepended to message by BaseAgent.chat())
    const userParts = [
      ...volatileParts,
      ...attachmentParts,
      message,
    ].filter(Boolean);
    const userMessage = userParts.join('\n\n');

    if (options?.thinkingOverride && options.thinkingOverride !== this._thinkingLevel) {
      turnThinkingOverride = options.thinkingOverride;
      this.send({ type: 'set_thinking_level', level: turnThinkingOverride });
    }

    // The session tools follow the session's state (a project assigned, the Coding profile's
    // source tools), which can change without a source change
    this.syncProxyTools();

    // What the subprocess writes down for itself is looked at when it rests (CTL-13)
    const chat = this.config.session?.id;
    if (chat) messageRulesOf(chat)?.writesTo(chat, join(getSessionPath(this.config.workspace.rootPath ?? this.workingDirectory, chat), '.pi-sessions'));

    // Send prompt to subprocess
    const turnId = `turn-${++this.rpcIdCounter}`;
    this.send({
      type: 'prompt',
      id: turnId,
      message: userMessage,
      systemPrompt: fullSystemPrompt,
      images: images.length > 0 ? images : undefined,
      steps: delegatedTurnsLeft(this.config.session?.id),
    });

    // Yield events as they arrive. The source-activation drain controller
    // captures a pending restart on the first triggering tool_result and
    // drains sibling tool_results from the same parallel-tool batch before
    // firing `source_activated` + `forceAbort` — Pi's subprocess only picks
    // up new proxy tools on the next handlePrompt, so the restart is needed
    // here too. Without the drain, sibling tool_results from parallel
    // source_test calls are lost (#790).
    const sourceActivationDrain = new SourceActivationDrainController('fire-on-non-tool-result');
    for await (const event of this.eventQueue.drain()) {
      // Pre-yield check: when we're past capture and the incoming event is
      // not a tool_result, fire BEFORE yielding it (the event belongs to
      // the about-to-be-aborted next turn — letting it through would leak
      // a fragment of the cancelled response into the session journal).
      const preFire = sourceActivationDrain.shouldFireBeforeEvent(event);
      if (preFire) {
        this.debug(`source_test activated "${preFire.sourceSlug}", drained sibling tool_results, restarting turn`);
        yield preFire;
        this.forceAbort(AbortReason.SourceActivated);
        return;
      }

      if (sourceActivationDrain.observe(event, () => this.consumePendingSourceActivationRestart())) {
        yield event;
        continue;
      }

      // A message steered in while the model gave its last reply was not read any more. It goes back to
      // the host before `complete`, as with the Claude backend, and the host starts a turn with it.
      if (event.type === 'complete') {
        for (const steer of this.takePendingSteers()) yield { type: 'steer_undelivered', ...steer };
      }
      yield event;
    }

    // Stream-end fallback: queue drained naturally with a captured restart
    // still pending. Fire and return (no further events expected).
    const sourceActivationFireAtEnd = sourceActivationDrain.shouldFireAtBoundary();
    if (sourceActivationFireAtEnd) {
      this.debug(`source_test activated "${sourceActivationFireAtEnd.sourceSlug}", stream ended with pending restart, restarting turn`);
      yield sourceActivationFireAtEnd;
      this.forceAbort(AbortReason.SourceActivated);
      return;
    }
  } catch (error) {
    if (compactMatch) yield { type: 'compaction_failed' };
    if (error instanceof Error && error.message.includes('abort')) {
      if (compactMatch) yield compactEnd();
      if (this.abortReason === AbortReason.PlanSubmitted) {
        return;
      }
      if (this.abortReason === AbortReason.AuthRequest) {
        return;
      }
      return;
    }

    const errorObj = error instanceof Error ? error : new Error(String(error));
    // A /compact with nothing (new) to summarize is not a failure: a calm note, not an error box
    const note = compactMatch ? nothingToCompactNote(errorObj.message) : null;
    if (note) {
      yield { type: 'info', message: note };
      yield compactEnd();
      return;
    }
    const typedError = this.parsePiError(errorObj);

    if (typedError.code !== 'unknown_error' || errorObj instanceof AgentEndedAtStart) {
      yield { type: 'typed_error', error: typedError };
    } else {
      yield { type: 'error', message: errorObj.message };
    }

    yield compactMatch ? compactEnd() : { type: 'complete' };
  } finally {
    this._isProcessing = false;
    this.agentRunActive = false;
    this.onPromptHeard = undefined;
    if (turnThinkingOverride) {
      try {
        this.send({ type: 'set_thinking_level', level: this._thinkingLevel });
      } catch (error) {
        this.debug(`Could not restore thinking level after the turn: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}
