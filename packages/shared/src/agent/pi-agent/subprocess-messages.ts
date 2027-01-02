/**
 * Reading and dispatching messages from the subprocess.
 *
 * Part of PiAgent, split out of pi-agent.ts (issue #90). Functions that take
 * `this: PiAgent` are the bodies of PiAgent methods; the class delegates to them.
 */

import type { AgentEvent } from '@nexgile/core/types'
import type { PiAfterSummaryRequest, PiAfterSummaryResponse, PiLargeResultGateRequest, PiLargeResultGateResponse } from '../backend/pi/protocol.ts'
import { noteRefusedWork } from '../../rule-sets/refused-work.ts'
import { askLargeResultFilter } from '../../utils/large-response.ts'
import { keyProxyError, parseError } from '../errors.ts'
import { writeInEditor } from '../editor/index.ts'
import type { AgentKeyGrant } from '../key-broker.ts'
import type { LLMQueryResult } from '../llm-tool.ts'
import { PiAgent } from '../pi-agent.ts'
import { handleLookAtResultRequest, type LookAtResultRequest } from './tool-calls.ts'
import { reportSideUsage, type SideTokens } from '../side-usage.ts'

/** Answer the subprocess with the large-result filter installed in this process (`null` without one). */
export async function handleLargeResultGateRequest(this: PiAgent, msg: PiLargeResultGateRequest): Promise<void> {
  const excerpt = await askLargeResultFilter({
    text: msg.text,
    context: { toolName: msg.toolName, intent: msg.intent },
    budgetChars: msg.budgetChars,
    filePath: msg.filePath,
    sessionId: this.config.session?.id,
  });
  const response: PiLargeResultGateResponse = { type: 'large_result_gate_response', requestId: msg.requestId, excerpt };
  this.send({ ...response });
}

/** The chat is shortened in the middle of a run: what the agent was told once goes behind the summary. */
async function handleAfterSummaryRequest(this: PiAgent, { requestId, maxChars }: PiAfterSummaryRequest): Promise<void> {
  const response: PiAfterSummaryResponse = { type: 'after_summary_response', requestId, text: await this.contextAfterSummary(maxChars) };
  this.send({ ...response });
}

/**
 * Send a JSONL command to the subprocess stdin. A request that cannot be sent is refused at once: the process ended
 * between its start and this line, so nothing would answer, and whoever asked would wait for the time limit.
 */
export function send(this: PiAgent, cmd: Record<string, unknown>): void {
  if (!this.subprocess?.stdin?.writable) {
    this.debug('Cannot send to subprocess: stdin not writable');
    if (typeof cmd.id === 'string') refuseUnsent.call(this, cmd.id);
    return;
  }
  const line = JSON.stringify(cmd);
  this.subprocess.stdin.write(line + '\n');
}

/** Refuses the one that waits for the answer to a request, if anybody does. */
function refuseUnsent(this: PiAgent, id: string): void {
  const reason = new Error('The agent process has ended');
  (this.takePendingEphemeral(this.pendingLlmQueries, id) ?? this.takePendingEphemeral(this.pendingMiniCompletions, id))?.reject(reason);
  for (const waiting of [this.pendingEnsureSessionReady, this.pendingCompactions, this.pendingAutoCompactionToggles, this.pendingRuntimeConfigUpdates]) {
    const request = waiting.get(id);
    waiting.delete(id);
    request?.reject(reason);
  }
}

/**
 * Parse a JSONL line from subprocess stdout and dispatch by type.
 */
export function handleLine(this: PiAgent, line: string): void {
  if (!line.trim()) return;

  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(line);
  } catch {
    this.debug(`Invalid JSONL from subprocess: ${line.slice(0, 200)}`);
    return;
  }

  const type = msg.type as string;

  if (type !== 'error') {
    this.resetSubprocessErrorDedup();
  }

  switch (type) {
    case 'ready':
      if (msg.sessionId) {
        this.piSessionId = msg.sessionId as string;
        this.config.onSdkSessionIdUpdate?.(this.piSessionId!);
      }
      this.subprocessReadyResolve?.();
      // Nobody waits for the start any more: from here on the end of the process ends the turn that goes on
      this.subprocessReadyResolve = null;
      this.subprocessReadyReject = null;
      break;

    case 'event':
      // Pi SDK event -- forward through PiEventAdapter
      this.handleSubprocessEvent(msg.event as Record<string, unknown>);
      break;

    case 'pre_tool_use_request':
      // Subprocess needs permission check + transforms before tool execution
      this.handlePreToolUseRequest(msg as {
        requestId: string;
        toolName: string;
        toolCallId?: string;
        input: Record<string, unknown>;
      });
      break;

    case 'post_tool_use_request':
      // A call whose pre-tool-use response asked for it: run the Post Tool Use hooks (E7-2)
      void this.handlePostToolUseRequest(msg as unknown as {
        requestId: string;
        toolName: string;
        toolCallId?: string;
        input: Record<string, unknown>;
        output: string;
        isError: boolean;
      });
      break;

    case 'look_at_result_request':
      // A call whose pre-tool-use response asked for it: its answer under the rules for messages (CTL-13)
      void handleLookAtResultRequest.call(this, msg as unknown as LookAtResultRequest);
      break;

    case 'write_in_editor_request': {
      // An allowed change of a file that the person may have in an editor (CLI-3). Without a yes the subprocess writes it
      const { requestId, toolCallId, path, text } = msg as unknown as { requestId: string; toolCallId: string; path: string; text: string };
      void writeInEditor(this.config.session?.id, toolCallId, path, text).catch(() => false).then((isWritten) => this.send({ type: 'write_in_editor_response', requestId, isWritten }));
      break;
    }

    case 'large_result_gate_request':
      // Subprocess asks whether a large tool result needs a summary (toggle `largeResults`)
      void this.handleLargeResultGateRequest(msg as unknown as PiLargeResultGateRequest);
      break;

    case 'after_summary_request':
      void handleAfterSummaryRequest.call(this, msg as unknown as PiAfterSummaryRequest);
      break;

    case 'tool_execute_request':
      // Subprocess wants main process to execute a proxy tool (MCP/API/session)
      this.handleToolExecuteRequest(msg as {
        requestId: string;
        toolName: string;
        args: Record<string, unknown>;
      });
      break;

    case 'session_tool_completed':
      // Session MCP tool completed -- fire callbacks (SubmitPlan, auth, etc.)
      this.handleSessionToolCompleted(msg);
      break;

    case 'mini_completion_result':
      // Response to a mini_completion request
      this.handleMiniCompletionResult(msg);
      break;

    case 'llm_query_delta': {
      // A piece of a streamed queryLlm answer
      const pending = this.pendingLlmQueries.get(msg.id as string);
      if (pending?.onTextDelta && typeof msg.delta === 'string') pending.onTextDelta(msg.delta);
      break;
    }

    case 'side_usage':
      // What a side request used, whoever waits for its answer. A summary of this chat belongs to the turn that goes on with it, and to its limits
      if (msg.isOfTurn === true && this._isProcessing) {
        const update = this.adapter.addToTurn(msg.tokens as SideTokens, Number(msg.costUsd) || 0, typeof msg.model === 'string' ? msg.model : undefined);
        // The turn of a /compact does not read the queue: its end has the sums
        if (!this.isCompactionInFlight()) this.eventQueue.enqueue(update);
      } else {
        reportSideUsage(this.config, typeof msg.model === 'string' ? msg.model : undefined, msg.tokens as SideTokens, Number(msg.costUsd) || 0);
      }
      break;

    case 'address_refused':
      // The commands and the fetched pages of this chat start there, under the rules that it was told
      if (typeof msg.host === 'string') noteRefusedWork({ by: 'rules', what: 'network', sessionId: this.config.session?.id, host: msg.host });
      break;

    case 'llm_query_result': {
      // Response to an llm_query request. A result arriving after host timeout
      // has no pending entry and is intentionally ignored.
      const id = msg.id as string;
      const pending = this.takePendingEphemeral(this.pendingLlmQueries, id);
      if (pending) {
        const result = msg.result as LLMQueryResult | null;
        if (result) {
          pending.resolve(result);
        } else {
          const errorMessage = typeof msg.errorMessage === 'string' ? msg.errorMessage : 'llm_query failed';
          pending.reject(new Error(errorMessage));
        }
      }
      break;
    }

    case 'ensure_session_ready_result':
      // Response to an ensure_session_ready request
      this.handleEnsureSessionReadyResult(msg);
      break;

    case 'compact_result':
      // Response to a compact request
      this.handleCompactResult(msg);
      break;

    case 'set_auto_compaction_result':
      // Response to an auto-compaction toggle request
      this.handleSetAutoCompactionResult(msg);
      break;

    case 'update_runtime_config_result':
      // Response to a runtime config refresh request
      this.handleRuntimeConfigUpdateResult(msg);
      break;

    case 'session_id_update':
      // Pi session ID changed
      if (msg.sessionId) {
        this.piSessionId = msg.sessionId as string;
        this.config.onSdkSessionIdUpdate?.(this.piSessionId!);
      }
      break;

    case 'error': {
      const errorCode = typeof msg.code === 'string' ? msg.code : undefined;
      const rawMessage = String(msg.message || 'Unknown subprocess error');

      this.debug(`Subprocess error${errorCode ? ` (${errorCode})` : ''}: ${rawMessage}`);
      const errorMsg = rawMessage.toLowerCase();

      // Detect auth errors and attempt token refresh for OAuth connections
      if (this.config.authType === 'oauth' && (
        errorMsg.includes('401') ||
        errorMsg.includes('421') ||
        errorMsg.includes('unauthorized') ||
        errorMsg.includes('misdirected') ||
        (errorMsg.includes('token') && errorMsg.includes('expired')) ||
        errorMsg.includes('authentication')
      )) {
        this.debug('Auth error detected from subprocess, attempting token refresh');
        this.refreshAndPushTokens().catch(err => {
          this.debug(`Token refresh after auth error failed: ${err}`);
        });
      }

      const requestId = typeof msg.id === 'string' ? msg.id : undefined;

      // Utility errors are request-scoped. A late error for a timed-out query
      // must not reject another concurrent query that is still healthy.
      if (errorCode === 'mini_completion_error') {
        if (requestId) {
          this.takePendingEphemeral(this.pendingMiniCompletions, requestId)
            ?.reject(new Error(rawMessage));
        } else {
          // Compatibility fallback for an older subprocess without error ids.
          this.rejectPendingEphemeralMap(this.pendingMiniCompletions, new Error(rawMessage));
        }
        this.debug('Ignoring mini_completion_error subprocess error in chat stream');
        break;
      }
      if (errorCode === 'llm_query_error') {
        if (requestId) {
          this.takePendingEphemeral(this.pendingLlmQueries, requestId)
            ?.reject(new Error(rawMessage));
        } else {
          // Compatibility fallback for an older subprocess without error ids.
          this.rejectPendingEphemeralMap(this.pendingLlmQueries, new Error(rawMessage));
        }
        this.debug('Ignoring llm_query_error subprocess error in chat stream');
        break;
      }

      // An unscoped subprocess failure invalidates all outstanding utility work.
      this.rejectAllPendingEphemeral(new Error(rawMessage));

      // Reject pending ensure_session_ready requests (used by branch preflight)
      for (const [id, pending] of this.pendingEnsureSessionReady) {
        pending.reject(new Error(rawMessage));
        this.pendingEnsureSessionReady.delete(id);
      }

      // Reject pending compact/toggle requests
      for (const [id, pending] of this.pendingCompactions) {
        pending.reject(new Error(rawMessage));
        this.pendingCompactions.delete(id);
      }
      for (const [id, pending] of this.pendingAutoCompactionToggles) {
        pending.reject(new Error(rawMessage));
        this.pendingAutoCompactionToggles.delete(id);
      }
      for (const [id, pending] of this.pendingRuntimeConfigUpdates) {
        pending.reject(new Error(rawMessage));
        this.pendingRuntimeConfigUpdates.delete(id);
      }

      // Suppress repeated identical errors to prevent a broken subprocess
      // from flooding the user's session (e.g. EFAULT loop).
      if (rawMessage === this.lastSubprocessError) {
        this.subprocessErrorRepeatCount++;
        if (this.subprocessErrorRepeatCount > PiAgent.MAX_IDENTICAL_SUBPROCESS_ERRORS) {
          this.debug(`Suppressing repeated subprocess error (${this.subprocessErrorRepeatCount}x): ${rawMessage}`);
          break;
        }
      } else {
        this.lastSubprocessError = rawMessage;
        this.subprocessErrorRepeatCount = 1;
      }

      const parsed = parseError(new Error(rawMessage));
      if (parsed.code !== 'unknown_error') {
        this.eventQueue.enqueue({ type: 'typed_error', error: parsed });
      } else {
        this.eventQueue.enqueue({
          type: 'error',
          message: `The agent stopped with an error: ${rawMessage}`,
        });
      }

      // Note: The subprocess should follow this with a synthetic agent_end event
      // which will call eventQueue.complete(). If it doesn't, handleSubprocessExit()
      // will complete the queue when the process exits.
      break;
    }

    default:
      this.debug(`Unknown subprocess message type: ${type}`);
  }
}

/**
 * RUN-23: a failed turn while the cloud's key proxy refuses the connection's credential (the provider refused it: a
 * revoked sign-in, a deleted key) names the proxy's reason, with no retry. A provider client that keeps only the
 * error's message (ChatGPT's) loses the proxy's answer, which would read as a connection error; so the reason comes
 * from the grant, which keeps it until a request goes through again. So it is with a request that the organisation's
 * rules for messages held back (CTL-13).
 */
function withKeyProxyRefusal(event: AgentEvent, grant: AgentKeyGrant | null): AgentEvent {
  if (event.type !== 'typed_error' && event.type !== 'error') return event;
  const kept = keyProxyError(grant);
  return !kept || (event.type === 'typed_error' && event.error.code === kept.code) ? event : { type: 'typed_error', error: kept };
}

/**
 * Forward a Pi SDK event from the subprocess through the event adapter.
 */
export function handleSubprocessEvent(this: PiAgent, event: Record<string, unknown>): void {
  // The subprocess sends Pi SDK AgentSessionEvent objects serialized as JSON.
  // Feed them through PiEventAdapter to convert to Craft AgentEvents.

  // Detect session MCP tool completions (same pattern as in-process version)
  const eventType = event.type as string;
  // A retried or recovered run starts again with its own agent_start.
  if (eventType === 'agent_start') this.agentRunActive = this._isProcessing;
  else if (eventType === 'agent_end') this.agentRunActive = false;
  // Manual /compact uses an RPC-owned generator rather than the event queue.
  // Its SDK end arrives before compact_result; only the correlated response
  // may report success (including after a timeout/stop discarded the request).
  if (eventType === 'compaction_end' && event.reason === 'manual') return;
  // The SDK's steering queue changed: which steered messages the model has read (takePendingSteers)
  if (eventType === 'queue_update') this.steers.queueUpdate(event.steering);
  // The SDK writes the message into the conversation's file as it says this
  if (eventType === 'message_end' && (event.message as { role?: string } | undefined)?.role === 'user') this.onPromptHeard?.();
  // Each SDK turn is one model response and its tool calls: a step for Supervised mode (#35).
  if (eventType === 'turn_start') {
    this.supervisedStep += 1;
    // A new model response: the hooks' per-turn budgets start again (MSH-12)
    this.noteModelTurnStart();
  }
  let adaptedEvent = event;

  if (eventType === 'tool_execution_start') {
    const toolName = event.toolName as string;
    if (toolName?.startsWith('session__') || toolName?.startsWith('mcp__session__')) {
      // Session tool tracking is handled by the subprocess; it sends
      // session_tool_completed events when appropriate.
    }

    // Deterministic metadata bridge: if subprocess event lacks toolMetadata,
    // inject metadata captured from pre_tool_use_request before stripping.
    const toolCallId = event.toolCallId as string | undefined;
    const existingMeta = event.toolMetadata as { intent?: string; displayName?: string } | undefined;
    if (toolCallId && !existingMeta) {
      const cached = this.preToolMetadataByCallId.get(toolCallId);
      if (cached && (cached.intent || cached.displayName)) {
        adaptedEvent = {
          ...event,
          toolMetadata: {
            intent: cached.intent,
            displayName: cached.displayName,
            source: 'interceptor',
          },
        };
        this.debug(`Injected pre-tool metadata for ${toolName} (${toolCallId}) from bridge cache`);
      }
    }
  }

  if (eventType === 'tool_execution_end') {
    const toolCallId = event.toolCallId as string | undefined;
    if (toolCallId) {
      this.preToolMetadataByCallId.delete(toolCallId);
    }
  }

  // Adapt event to CraftAgentEvents
  // The event adapter expects typed PiAgentEvent/AgentSessionEvent objects,
  // but since we're receiving plain JSON, we cast through unknown.
  for (const adapted of this.adapter.adaptEvent(adaptedEvent as any)) {
    const agentEvent = withKeyProxyRefusal(adapted, this.keyGrant);
    // Track Read tool calls for prerequisite checking
    if (agentEvent.type === 'tool_start' && agentEvent.toolName === 'Read') {
      this.prerequisiteManager.trackReadTool(agentEvent.input as Record<string, unknown>);
    }
    // Reset prerequisite state on compaction (LLM loses guide content)
    if (agentEvent.type === 'info' && typeof agentEvent.message === 'string' && agentEvent.message.startsWith('Compacted')) {
      this.resetPrerequisiteState();
    }

    // Coding mode post-tool hook: a Bash `gh pr create` pins the PR it opened (fire-and-forget;
    // Pi has no hook output to tell the model, the carousel shows it)
    if (agentEvent.type === 'tool_result' && !agentEvent.isError && agentEvent.toolName === 'Bash') {
      const command = (agentEvent.input as { command?: unknown } | undefined)?.command;
      void this.pinCreatedPr(command, typeof agentEvent.result === 'string' ? agentEvent.result : '');
    }

    // Fire PostToolUse / PostToolUseFailure hook events (fire-and-forget)
    if (agentEvent.type === 'tool_result') {
      const hookEvent = agentEvent.isError ? 'PostToolUseFailure' : 'PostToolUse';
      this.emitAutomationEvent(hookEvent, {
        hook_event_name: hookEvent,
        tool_name: agentEvent.toolName ?? (event.toolName as string) ?? 'unknown',
        tool_input: agentEvent.input,
        ...(agentEvent.isError
          ? { error: typeof agentEvent.result === 'string' ? agentEvent.result : undefined }
          : { tool_response: typeof agentEvent.result === 'string' ? agentEvent.result : undefined }),
      });
    }

    this.eventQueue.enqueue(agentEvent);
  }

  // Turn-completion is adapter-driven so overflow recovery and the SDK's
  // auto-retry can hold the queue open across compaction → agent.continue()
  // and agent_end { willRetry } → backoff → agent.continue() sequences (see
  // the PiEventAdapter state machines). The adapter returns true when the
  // queue should terminate — a normal agent_end with no recovery in flight,
  // a compaction_end failure that drains a held overflow, or a cancelled
  // auto-retry.
  if (this.adapter.shouldCompleteQueue(eventType === 'agent_end')) {
    this.eventQueue.complete();
  }
}
