/**
 * The persistent streaming query: start, per-turn sync of model/thinking/MCP servers, the background consumer and background tasks.
 *
 * Part of ClaudeAgent, split out of claude-agent.ts (issue #90). Functions that take
 * `this: ClaudeAgent` are the bodies of ClaudeAgent methods; the class delegates to them.
 */

import { query, AbortError, type SDKMessage, type SDKUserMessage, type Options } from '@anthropic-ai/claude-agent-sdk'
import { randomUUID } from 'node:crypto'
import { debug } from '../../utils/debug.ts'
import { createPushableInputStream, type PushableInputStream } from '../backend/claude/persistent-input.ts'
import {
  liveMcpServers,
  mcpServerChanges,
  mcpServerSignature,
  waitForIdleMcpServers,
  waitForMcpServers,
  type LiveMcpServers,
} from '../backend/claude/live-mcp-servers.ts'
import { classifyClaudeTaskNotification, classifyClaudeTaskProgress } from '../backend/claude/task-notification.ts'
import { promptSuggestionEvent } from '../backend/claude/prompt-suggestion.ts'
import { LIVE_THINKING_UPDATE_TIMEOUT_MS, LIVE_MCP_UPDATE_TIMEOUT_MS, LIVE_MCP_IDLE_WAIT_MS } from './constants.ts'
import { persistentRulesKey } from './own-files.ts'
import { persistentPluginsKey } from './own-plugins.ts'
import { claudeThinkingKey } from './thinking-options.ts'
import type { ClaudeAgent } from '../claude-agent.ts'
import { DISABLE_1M_CONTEXT_ENV } from '../../config/context-1m.ts'
import { agentViewKey } from '../../sandbox/agent-view.ts'

/** The message that a turn of the app sent, and whether the program began with it. */
export interface TurnPrompt { uuid: NonNullable<SDKUserMessage['uuid']>; isHeard: boolean }
/** A turn that the program began by itself: what it wrote until now, and its end once there is one. */
export interface OwnTurn { messages: SDKMessage[]; result: SDKMessage | null }

/**
 * Tear down the persistent query. Idempotent, and the single funnel for ALL
 * teardown paths (dispose/destroy, auth-fail, recreate-on-change, clearHistory,
 * consumer exit). Guarantees no subprocess leak: ends the input, returns the
 * iterator, and — as a hard backstop — aborts the controller (SIGTERM/SIGKILL)
 * so the subprocess dies even if the graceful close is ignored.
 */
export function teardownPersistentQuery(this: ClaudeAgent, reason: string = 'teardown'): void {
  if (!this.persistentInput && !this.persistentIterator && !this.persistentAbortController) {
    return; // already torn down
  }
  debug(`[bg-lifecycle] teardownPersistentQuery (${reason})`, { sessionId: this.config.session?.id });
  try { this.persistentInput?.end(); } catch { /* already ended */ }
  try { void this.persistentIterator?.return?.(undefined); } catch { /* best-effort */ }
  try { this.persistentAbortController?.abort(); } catch { /* best-effort hard backstop */ }
  try { this.activeTurnChannel?.end(); } catch { /* best-effort */ }
  this.persistentInput = null;
  this.persistentIterator = null;
  this.persistentAbortController = null;
  this.persistentThinkingKey = null;
  this.persistentModel = null;
  this.persistentMcpServers = null;
  this.persistentFoldersKey = null;
  this.persistentToolsKey = null;
  this.persistentContextKey = null;
  this.persistentPluginsKey = null;
  this.persistentRulesKey = null;
  this.activeTurnChannel = null;
  this.activeTurnState = null;
  this.turnPrompt = null;
  this.ownTurn = null;
  this.tellsWhoseTurn = false;
  if (this.stoppedTurn) clearTimeout(this.stoppedTurn.fallback);
  this.stoppedTurn = null;
  // A dead query can't stop tasks: stopBackgroundTask must report "not running", not reject
  this.currentQuery = null;
}

/** What the live query knows of the session's folders: its extra folders, its sandbox write list, and the folders of a cloud workspace's view (#2305). */
export function persistentFoldersKey(options: Pick<Options, 'additionalDirectories' | 'sandbox' | 'env'>): string {
  return JSON.stringify([options.additionalDirectories ?? [], options.sandbox?.filesystem?.allowWrite ?? [], agentViewKey(options.env)]);
}

/**
 * The tools the live query leaves out (`disallowedTools`): they are fixed when the query starts,
 * so a mode change (MSH-01) that offers other tools starts a new query that resumes the conversation.
 */
export function persistentToolsKey(options: Pick<Options, 'disallowedTools'>): string {
  return JSON.stringify([...(options.disallowedTools ?? [])].sort());
}

/** Whether the live query runs with the 1M context window turned off (COW-04). */
export function persistentContextKey(options: Pick<Options, 'env'>): string {
  return options.env?.[DISABLE_1M_CONTEXT_ENV] ? 'standard' : '1m';
}

/**
 * Begin a turn in persistent streaming-input mode. First call builds the one
 * long-lived query (with this turn's resume/fork options) + starts the single
 * consumer; later calls reuse it. Always sets up a fresh per-turn channel and
 * pushes the user message. Returns the channel stream for chatImpl to drain —
 * ending that channel at `result` completes the turn WITHOUT closing the real
 * query (the subprocess, and its background sub-agents, stay alive).
 *
 * The query reads its options only when it is created, so a later turn's
 * model (picked mid-session), thinking (the session level, or a per-turn
 * override) and MCP servers (a source turned on or off since) are applied
 * to the live query before its message is pushed.
 *
 * `goesOn`: this turn shows one that the program began by itself (`OwnTurn`), and its message says no more than that there is one.
 * It is sent only where the program begins none.
 */
export async function beginPersistentTurn(this: ClaudeAgent, prompt: SDKUserMessage, options: Options, thinking: Partial<Options>, goesOn = false): Promise<AsyncIterable<SDKMessage>> {
  // The session's folders (multi-root, E2-10) and the sandbox built from them are fixed when the
  // query starts: after a change, start a new one (the turn's options resume the same conversation).
  const foldersKey = persistentFoldersKey(options);
  if (this.persistentInput && this.currentQuery && typeof this.persistentFoldersKey === 'string' && this.persistentFoldersKey !== foldersKey) {
    this.teardownPersistentQuery('session-folders-changed');
  }
  const toolsKey = persistentToolsKey(options);
  if (this.persistentInput && this.currentQuery && typeof this.persistentToolsKey === 'string' && this.persistentToolsKey !== toolsKey) {
    this.teardownPersistentQuery('session-tools-changed');
  }
  // The 1M context window (COW-04) is fixed when the CLI process starts: switching between a model's
  // plain and 1M entries starts a new query that resumes the conversation.
  const contextKey = persistentContextKey(options);
  if (this.persistentInput && this.currentQuery && typeof this.persistentContextKey === 'string' && this.persistentContextKey !== contextKey) {
    this.teardownPersistentQuery('context-window-changed');
  }
  // Which plugins of its own the program may have (CTL-14)
  const pluginsKey = persistentPluginsKey(options);
  if (this.persistentInput && this.currentQuery && typeof this.persistentPluginsKey === 'string' && this.persistentPluginsKey !== pluginsKey) {
    this.teardownPersistentQuery('plugin-rules-changed');
  }
  // What the repository forbids in its settings of the program, and the sub-agents
  const rulesKey = persistentRulesKey(options);
  if (this.persistentInput && this.currentQuery && typeof this.persistentRulesKey === 'string' && this.persistentRulesKey !== rulesKey) {
    this.teardownPersistentQuery('repository-rules-changed');
  }
  if (!this.persistentInput || !this.currentQuery) {
    // First turn: create the persistent query + consumer.
    this.ownTurn = null;
    this.tellsWhoseTurn = false;
    this.persistentInput = createPushableInputStream<SDKUserMessage>();
    this.persistentAbortController = this.currentQueryAbortController;
    this.currentQuery = query({ prompt: this.persistentInput.stream, options });
    this.persistentThinkingKey = claudeThinkingKey(thinking);
    this.persistentModel = options.model ?? '';
    this.persistentMcpServers = liveMcpServers(options.mcpServers ?? {});
    this.persistentFoldersKey = foldersKey;
    this.persistentToolsKey = toolsKey;
    this.persistentContextKey = contextKey;
    this.persistentPluginsKey = pluginsKey;
    this.persistentRulesKey = rulesKey;
    this.persistentIterator = this.currentQuery[Symbol.asyncIterator]();
    this.startPersistentConsumer();
  } else {
    // Subsequent turn: keep redirect()/forceAbort() targeting the LIVE query by
    // restoring its controller (the per-turn setup created a fresh, unused one).
    if (this.persistentAbortController) {
      this.currentQueryAbortController = this.persistentAbortController;
    }
    // The model first: the effort to apply can depend on it
    await Promise.all([
      this.syncPersistentModel(options.model).then(() => this.syncPersistentThinking(thinking)),
      this.syncPersistentMcpServers(options.mcpServers),
    ]);
    // Stopped meanwhile (forceAbort drops currentQuery at once; the SDK rejects the pending
    // settings call before the query itself finishes): do not start the turn on a dying query.
    if (goesOn) await ownTurnBegins.call(this);
    if (!this.persistentInput || !this.currentQuery) throw new AbortError('Persistent query closed while preparing the turn');
  }
  const channel = createPushableInputStream<SDKMessage>();
  this.activeTurnChannel = channel;
  this.activeTurnState = { aborted: false };
  const own = this.ownTurn;
  this.ownTurn = null;
  for (const message of own?.messages ?? []) channel.push(message);
  if (own && goesOn) {
    this.turnPrompt = null;
    this.unsaidNotes = this.notesOfTurn;
    if (own.result) endTurn.call(this, channel, own.result);
  } else {
    this.turnPrompt = { uuid: randomUUID(), isHeard: false };
    this.persistentInput.push({ ...prompt, uuid: this.turnPrompt.uuid });
  }
  return channel.stream;
}

/** The program takes a moment from the notice that a background command ended to the turn that it begins with it. */
const OWN_TURN_WAIT_MS = 1_000;
async function ownTurnBegins(this: ClaudeAgent): Promise<void> {
  for (const until = Date.now() + OWN_TURN_WAIT_MS; !this.ownTurn && this.persistentInput && Date.now() < until;) await new Promise(resolve => setTimeout(resolve, 20));
}

/** Turn boundary: detach and end the channel so chatImpl's for-await completes. The real iterator stays: the query lives on. */
function endTurn(this: ClaudeAgent, channel: PushableInputStream<SDKMessage>, result?: SDKMessage): void {
  if (result) channel.push(result);
  this.activeTurnChannel = null;
  this.activeTurnState = null;
  this.turnPrompt = null;
  channel.end();
}

/** News of what runs in the background, which the chat hears of at once (`routeBackgroundMessage`). */
const isOfATask = (message: SDKMessage): boolean => !!classifyClaudeTaskProgress(message) || classifyClaudeTaskNotification(message).kind !== 'not-task-notification';

/** What only a turn that works writes. */
function isOfATurn(message: SDKMessage): boolean {
  return message.type === 'assistant' || message.type === 'stream_event' || (message.type === 'system' && message.subtype === 'status' && (message as { status?: unknown }).status === 'requesting');
}

/**
 * The program says of each message when it is read, and when it begins with it. So a `result` is the end of the app's turn only once
 * the program began with the message of that turn: one that was sent while the program was in a turn of its own waits behind it.
 */
function noteCommand(this: ClaudeAgent, { command_uuid: uuid, state }: { command_uuid?: string; state?: string }): void {
  this.tellsWhoseTurn = true;
  const isStopped = this.stoppedTurn?.prompt?.uuid === uuid;
  const prompt = isStopped ? this.stoppedTurn!.prompt! : this.turnPrompt?.uuid === uuid ? this.turnPrompt : null;
  if (!prompt || state === 'queued') return;
  const isNew = !prompt.isHeard;
  prompt.isHeard = true;
  if (isStopped && isNew && state === 'started') void this.currentQuery?.interrupt().catch(() => {});
  // It is through with a message for which there was no turn: nothing else would end this one
  else if (!isStopped && state !== 'started' && this.activeTurnChannel) endTurn.call(this, this.activeTurnChannel);
}

/**
 * Apply this turn's model to the live persistent query: a model picked mid-session used to reach a
 * running Claude session only when its query restarted. Best effort and bounded like the thinking
 * update. When the CLI moves the session to a fallback model by itself (refusal fallback), that
 * model becomes the session's model in Craft too (SessionManager, `model_refusal`), so the next
 * turn sets it again as Craft passes it (with its 1M suffix).
 */
export async function syncPersistentModel(this: ClaudeAgent, model: string | undefined): Promise<void> {
  const live = this.currentQuery;
  const key = model ?? '';
  if (!live || key === this.persistentModel) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const applied = await Promise.race([
      live.setModel(model).then(() => true),
      new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), LIVE_THINKING_UPDATE_TIMEOUT_MS); }),
    ]);
    // A timed-out update may still land: the model is unknown until the next turn sets it again.
    this.persistentModel = applied ? key : null;
    debug(applied ? `[chat] Set the live query's model to ${model ?? 'the default'}` : '[chat] Setting the live query\'s model timed out; retrying next turn');
  } catch (error) {
    this.persistentModel = null;
    debug(`[chat] Could not set the live query's model: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Apply this turn's thinking to the live persistent query. Best effort and bounded: when it fails
 * or times out the turn runs with the query's current thinking and the next turn tries again.
 */
export async function syncPersistentThinking(this: ClaudeAgent, thinking: Partial<Options>): Promise<void> {
  const live = this.currentQuery;
  const key = claudeThinkingKey(thinking);
  if (!live || key === this.persistentThinkingKey) return;
  // Unknown state: re-enable before setting an effort, in case thinking was left disabled.
  const wasDisabled = this.persistentThinkingKey === null || (JSON.parse(this.persistentThinkingKey) as { disabled: boolean }).disabled;
  const apply = async () => {
    if (thinking.thinking?.type === 'disabled') {
      await live.setMaxThinkingTokens(0);
    } else if (thinking.effort) {
      if (wasDisabled) await live.setMaxThinkingTokens(null);
      await live.applyFlagSettings({ effortLevel: thinking.effort });
    } else if (typeof thinking.maxThinkingTokens === 'number') {
      await live.setMaxThinkingTokens(thinking.maxThinkingTokens);
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const applied = await Promise.race([
      apply().then(() => true),
      new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), LIVE_THINKING_UPDATE_TIMEOUT_MS); }),
    ]);
    // A timed-out update may still land: the state is unknown until the next turn applies again.
    this.persistentThinkingKey = applied ? key : null;
    if (!applied) debug('[chat] Applying thinking to the live query timed out; retrying next turn');
  } catch (error) {
    this.persistentThinkingKey = null;
    debug(`[chat] Could not apply thinking to the live query: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Set this turn's MCP servers on the live persistent query, so a source turned on or off since the
 * query started (and a session tool set that changed with it) reaches the session at this turn, not
 * only after a restart. Best effort and bounded like the thinking update: on failure or timeout the
 * turn runs with the query's current servers and the next turn sets them all again.
 *
 * A server to remove or replace that is still answering a call (a background agent's: the session's
 * own turn has not started) stays as it is, so the call is not failed; a later turn retries.
 */
export async function syncPersistentMcpServers(this: ClaudeAgent, servers: Options['mcpServers']): Promise<void> {
  const live = this.currentQuery;
  if (!live || !servers) return;
  const current = this.persistentMcpServers;
  const changes = mcpServerChanges(current, servers);
  if (!changes) return;
  const deadline = Date.now() + LIVE_MCP_UPDATE_TIMEOUT_MS;
  const apply = async () => {
    const busy = current
      ? await waitForIdleMcpServers(current, [...changes.replaced, ...changes.dropped], Math.min(deadline, Date.now() + LIVE_MCP_IDLE_WAIT_MS))
      : [];
    const target = { ...servers, ...Object.fromEntries(busy.map(name => [name, current!.get(name)!.config])) };
    const kept = [...changes.unchanged, ...busy];
    // The SDK keeps the instance it has under a name, so a server whose tools changed is removed first
    const removed = changes.replaced.some(name => !busy.includes(name))
      ? (await live.setMcpServers(Object.fromEntries(kept.map(name => [name, target[name]!])))).removed
      : [];
    const result = await live.setMcpServers(target);
    const unconnected = await waitForMcpServers(live, result.added, deadline);
    return { ...result, removed: [...removed, ...result.removed], unconnected, busy, target };
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      apply(),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), LIVE_MCP_UPDATE_TIMEOUT_MS); }),
    ]);
    if (!result) {
      this.persistentMcpServers = null;
      debug('[chat] Setting MCP servers on the live query timed out; retrying next turn');
      return;
    }
    // The SDK uses a server it added; one it kept stays the instance it had (a busy server, with
    // what it served, so the next turn tries again). One that did not connect is unknown.
    const unconnected = new Set([...Object.keys(result.errors), ...result.unconnected]);
    const next: LiveMcpServers = new Map();
    for (const [name, config] of Object.entries(result.target)) {
      const kept = !result.added.includes(name) ? current?.get(name) : undefined;
      next.set(name, unconnected.has(name) ? { config, signature: null } : kept ?? { config, signature: mcpServerSignature(config) });
    }
    this.persistentMcpServers = next;
    debug(`[chat] Set MCP servers on the live query: added [${result.added.join(', ')}], removed [${result.removed.join(', ')}]`);
    if (result.busy.length > 0) debug(`[chat] MCP servers still answering calls, left for a later turn: [${result.busy.join(', ')}]`);
    for (const name of unconnected) debug(`[chat] MCP server "${name}" did not connect to the live query${result.errors[name] ? `: ${result.errors[name]}` : ''}`);
  } catch (error) {
    this.persistentMcpServers = null;
    debug(`[chat] Could not set MCP servers on the live query: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The single always-on consumer — the SOLE caller of the persistent iterator's
 * `.next()` (so there is never a concurrent `.next()`). Routes each SDK message
 * to the active turn's channel; on that turn's `result` it ends the channel
 * (completing chatImpl's for-await without closing the query). Between turns it
 * forwards background task-completion events via `onBackgroundEvent`, and keeps
 * draining so the subprocess never stalls on pipe backpressure.
 *
 * The program also begins turns by itself: when a background command ended, or a Monitor saw something. Nobody was told of them. What they
 * wrote was dropped, and a message that was sent meanwhile got their `result` for its own: each answer from then on was the one to the message
 * before. Such a turn is kept (`ownTurn`) until the app shows it, which it is asked to at once (`onOwnTurn`).
 */
export function startPersistentConsumer(this: ClaudeAgent): void {
  const iterator = this.persistentIterator;
  if (!iterator || this.persistentConsumerIterator === iterator) return;
  // A consumer is bound to its own query: an aborted query's consumer may still be draining
  // (the SDK waits for the killed CLI to exit) when the next turn starts a new one.
  this.persistentConsumerIterator = iterator;
  void (async () => {
    try {
      while (true) {
        const { done, value } = await iterator.next();
        if (done) break;
        // A newer query took over: this one's leftover messages belong to no turn.
        if (this.persistentIterator !== iterator) continue;
        const type = (value as { type?: string } | undefined)?.type;
        if (type === 'command_lifecycle') {
          noteCommand.call(this, value as { command_uuid?: string; state?: string });
          continue;
        }
        if (this.stoppedTurn) {
          // The stopped turn's remains: background notifications still count, the rest is dropped.
          if (type === 'result') {
            // That was a turn of the program's own: the message that was stopped comes after it, and is stopped then
            if (this.tellsWhoseTurn && this.stoppedTurn.prompt && !this.stoppedTurn.prompt.isHeard) continue;
            clearTimeout(this.stoppedTurn.fallback);
            this.stoppedTurn = null;
          } else {
            this.routeBackgroundMessage(value);
          }
          continue;
        }
        const channel = this.activeTurnChannel;
        if (channel) {
          if (type !== 'result') channel.push(value);
          // The end of a turn of the program's own is not the end of this one: its message waits behind it
          else if (!this.tellsWhoseTurn || !this.turnPrompt || this.turnPrompt.isHeard) endTurn.call(this, channel, value);
        } else {
          if (isOfATurn(value) && (!this.ownTurn || this.ownTurn.result)) {
            // One that nobody showed comes before it
            this.ownTurn = { messages: this.ownTurn?.messages ?? [], result: null };
            this.onOwnTurn?.();
          }
          if (this.ownTurn && !this.ownTurn.result && !isOfATask(value)) {
            if (type === 'result') this.ownTurn.result = value;
            else this.ownTurn.messages.push(value);
          } else this.routeBackgroundMessage(value);
        }
      }
    } catch (err) {
      this.debug(`[bg-lifecycle] persistent consumer error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      // Tear down only the query this consumer served, never a newer one.
      if (this.persistentIterator === iterator) this.teardownPersistentQuery('consumer-exit');
      if (this.persistentConsumerIterator === iterator) this.persistentConsumerIterator = null;
    }
  })();
}

/**
 * Convert a between-turns background SDK message to an AgentEvent and emit it
 * via `onBackgroundEvent`: terminal task notifications (completion/failure) and
 * the activity of the session's own tasks (what the task-chip card shows while
 * it runs). Elapsed-time ticks stay dropped: the UI derives elapsed from
 * startTime. Uses the same classifiers as the turn-scoped event adapter so
 * validation cannot drift.
 */
export function routeBackgroundMessage(this: ClaudeAgent, message: SDKMessage): void {
  // The guess at the person's next message comes after the turn's `result`, so between turns
  if (message.type === 'prompt_suggestion') {
    const event = promptSuggestionEvent(message);
    if (event) this.onBackgroundEvent?.(event);
    return;
  }

  const activity = classifyClaudeTaskProgress(message);
  if (activity) {
    if (this.eventAdapter?.wasLaunchedByMainAgent(activity.taskId, activity.toolUseId)) {
      this.onBackgroundEvent?.({ type: 'task_activity', ...activity });
    }
    return;
  }

  const classification = classifyClaudeTaskNotification(message);
  if (classification.kind === 'valid') {
    const { taskId, toolUseId } = classification.notification;
    this.onBackgroundEvent?.({
      type: 'task_completed',
      taskId,
      ...(toolUseId ? { toolUseId } : {}),
      // Optional chaining: partially constructed agents (teardown, test fixtures) have no adapter.
      launchedHere: this.eventAdapter?.wasLaunchedByMainAgent(taskId, toolUseId) ?? false,
      ...(this.eventAdapter?.ranInForeground(taskId) ? { inForeground: true as const } : {}),
      status: classification.notification.status,
      ...(classification.notification.outputFile ? { outputFile: classification.notification.outputFile } : {}),
      ...(classification.notification.summary ? { summary: classification.notification.summary } : {}),
    });
    return;
  }

  const msg = message as unknown as {
    type?: string;
    subtype?: string;
    status?: string;
  };
  if (classification.kind === 'missing-task-id') {
    // This malformed terminal notification is the one dropped-message shape
    // that can strand a task chip. Keep the warning metadata-only.
    console.warn('[bg-lifecycle] task_notification missing task_id', {
      type: msg?.type,
      subtype: msg?.subtype,
      status: msg?.status,
    });
    return;
  }

  // Progress and other between-turn SDK traffic is expected and intentionally
  // ignored; keep it at debug level so normal background work does not flood
  // warning logs and hide the malformed notification above.
  this.debug(`[bg-lifecycle] dropping expected between-turns message: ${msg?.type}/${msg?.subtype ?? ''}`);
}
