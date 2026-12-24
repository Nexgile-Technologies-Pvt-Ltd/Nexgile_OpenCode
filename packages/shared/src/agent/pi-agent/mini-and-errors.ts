/**
 * Mini completions, LLM queries and parsing Pi errors.
 *
 * Part of PiAgent, split out of pi-agent.ts (issue #90). Functions that take
 * `this: PiAgent` are the bodies of PiAgent methods; the class delegates to them.
 */

import { AgentEndedAtStart, createAgentError, parseError, type AgentError } from '../errors.ts'
import { KeyBrokerRefusal } from '../key-broker.ts'
import { LLM_QUERY_CLEANUP_MS, LLM_QUERY_TIMEOUT_MS, llmQueryAbortError, type LLMQueryOptions, type LLMQueryRequest, type LLMQueryResult } from '../llm-tool.ts'
import type { PiAgent } from '../pi-agent.ts'

// ============================================================
// Mini Completion (for title generation + summarization)
// ============================================================

/**
 * Run a simple text completion via the subprocess.
 * Sends a mini_completion request and waits for the result.
 */
export async function runMiniCompletion(this: PiAgent, prompt: string): Promise<string | null> {
  // If subprocess isn't running, spawn it
  await this.ensureSubprocess();

  const id = `mini-${++this.rpcIdCounter}`;
  const resultPromise = new Promise<string | null>((resolve, reject) => {
    const timeout = setTimeout(() => {
      const pending = this.takePendingEphemeral(this.pendingMiniCompletions, id);
      if (!pending) return;

      this.debug(`[runMiniCompletion] Timed out after ${LLM_QUERY_TIMEOUT_MS / 1000}s`);
      this.send({ type: 'cancel_ephemeral_query', id });
      pending.resolve(null);
    }, LLM_QUERY_TIMEOUT_MS);
    this.pendingMiniCompletions.set(id, { resolve, reject, timeout });
  });

  this.send({ type: 'mini_completion', id, prompt });

  const text = await resultPromise;
  this.debug(`[runMiniCompletion] Result: ${text ? `${text.length} characters` : 'null'}`);
  return text;
}

/**
 * Execute an LLM query via the subprocess.
 * Used by session-scoped tool callbacks (call_llm).
 *
 * Sends the full LLMQueryRequest over the `llm_query` RPC so the subprocess's
 * model-aware queryLlm() can honor `request.model`, `request.systemPrompt`,
 * and (transitively via buildCallLlmRequest) `request.outputSchema`.
 * See packages/shared/CLAUDE.md → "queryLlm backend contract" and
 * packages/pi-agent-server/src/index.ts → handleLlmQuery for the invariant.
 */
export async function queryLlm(this: PiAgent, request: LLMQueryRequest, options?: LLMQueryOptions): Promise<LLMQueryResult> {
  this.debug('[PiAgent.queryLlm] Starting');
  const signal = options?.signal;
  const timeoutMs = options?.timeoutMs ?? LLM_QUERY_TIMEOUT_MS;
  if (signal?.aborted) throw llmQueryAbortError();

  await this.ensureSubprocess();
  if (signal?.aborted) throw llmQueryAbortError();

  const id = `llm-${++this.rpcIdCounter}`;
  // Aborting cancels the subprocess's query and rejects this call at once
  const onAbort = () => {
    const pending = this.takePendingEphemeral(this.pendingLlmQueries, id);
    if (!pending) return;
    this.send({ type: 'cancel_ephemeral_query', id });
    pending.reject(llmQueryAbortError());
  };
  const resultPromise = new Promise<LLMQueryResult>((resolve, reject) => {
    const timeout = setTimeout(() => {
      const pending = this.takePendingEphemeral(this.pendingLlmQueries, id);
      if (!pending) return;

      this.send({ type: 'cancel_ephemeral_query', id });
      pending.reject(new Error(`queryLlm timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);
    this.pendingLlmQueries.set(id, { resolve, reject, timeout, ...(options?.onTextDelta ? { onTextDelta: options.onTextDelta } : {}) });
  });
  signal?.addEventListener('abort', onAbort, { once: true });

  // `stream` asks the subprocess for `llm_query_delta` messages, `deadlineMs` is when it ends the call itself; neither is part of the request
  this.send({ type: 'llm_query', id, request, ...(options?.onTextDelta ? { stream: true } : {}), ...(options?.timeoutMs ? { deadlineMs: Math.max(1_000, timeoutMs - LLM_QUERY_CLEANUP_MS) } : {}) });
  try {
    return await resultPromise;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

// ============================================================
// Error Parsing
// ============================================================

/**
 * Parse a Pi error into a typed AgentError.
 */
export function parsePiError(this: PiAgent, error: Error): AgentError {
  // RUN-20/RUN-23: the cloud cannot use the connection's credential (the runner refused it, or the provider did when
  // the session started): the reason says what to do, and no retry would change it
  if (error instanceof KeyBrokerRefusal) {
    return { ...createAgentError('invalid_credentials', error.message), message: error.message, canRetry: false };
  }
  // Its last lines can name a service or a number that has nothing to do with why it ended
  if (error instanceof AgentEndedAtStart) return error.agentError;
  const errorMessage = error.message.toLowerCase();

  // Auth errors
  if (
    errorMessage.includes('api key') ||
    errorMessage.includes('unauthorized') ||
    errorMessage.includes('401') ||
    errorMessage.includes('authentication')
  ) {
    // For OAuth connections, attempt token refresh before giving up
    if (this.config.authType === 'oauth') {
      this.refreshAndPushTokens().catch(err => {
        this.debug(`Token refresh from parsePiError failed: ${err}`);
      });
    }

    return {
      code: 'invalid_api_key',
      title: 'Invalid API Key',
      message: 'Your API key was rejected. Check your credentials in Settings.',
      actions: [
        { key: 's', label: 'Update API key', command: '/settings', action: 'settings' },
      ],
      canRetry: this.config.authType === 'oauth',
      originalError: error.message,
    };
  }

  // Rate limiting
  if (errorMessage.includes('rate') || errorMessage.includes('429')) {
    return {
      code: 'rate_limited',
      title: 'Rate Limited',
      message: 'Too many requests. Please wait a moment before trying again.',
      actions: [
        { key: 'r', label: 'Retry', action: 'retry' },
      ],
      canRetry: true,
      retryDelayMs: 5000,
      originalError: error.message,
    };
  }

  // Service errors
  if (
    errorMessage.includes('500') ||
    errorMessage.includes('502') ||
    errorMessage.includes('503') ||
    errorMessage.includes('service') ||
    errorMessage.includes('overloaded')
  ) {
    return {
      code: 'service_error',
      title: 'Service Error',
      message: 'The AI service is temporarily unavailable. Please try again.',
      actions: [
        { key: 'r', label: 'Retry', action: 'retry' },
      ],
      canRetry: true,
      retryDelayMs: 2000,
      originalError: error.message,
    };
  }

  // Network errors
  if (
    errorMessage.includes('network') ||
    errorMessage.includes('econnrefused') ||
    errorMessage.includes('fetch failed')
  ) {
    return {
      code: 'network_error',
      title: 'Connection Error',
      message: 'Could not connect to the server. Check your internet connection.',
      actions: [
        { key: 'r', label: 'Retry', action: 'retry' },
      ],
      canRetry: true,
      retryDelayMs: 1000,
      originalError: error.message,
    };
  }

  // Fall back to shared error parsing
  return parseError(error);
}
