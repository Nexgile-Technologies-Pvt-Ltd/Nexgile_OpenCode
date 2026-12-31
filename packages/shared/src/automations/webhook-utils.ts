/**
 * Webhook Execution Utilities
 *
 * Shared webhook HTTP execution logic used by both the production WebhookHandler
 * and the RPC test handler. Centralizes timeout, body consumption, request building,
 * env var expansion, and retry logic so the two code paths can't diverge.
 */

import type { WebhookAction, WebhookActionResult } from './types.ts';
import type { ScheduledRunThread } from '../threads/scheduled-tasks.ts';
import { ENV_VAR_PATTERN, WEBHOOK_SECRET_PREFIX, expandEnvVars, expandEnvVarsInJson } from './utils.ts';
import { BLOCKED_HEADER } from '../sandbox/egress-proxy.ts';
import { networkProblemText } from '../utils/network-refusal.ts';
import { DEFAULT_WEBHOOK_METHOD, HISTORY_FIELD_MAX_LENGTH } from './constants.ts';

/**
 * Redact a URL for safe logging. Webhook URLs may contain secrets
 * (e.g., Slack webhook paths). Keep scheme + host, truncate long paths.
 */
export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.pathname.length > 20) {
      return `${parsed.origin}${parsed.pathname.slice(0, 15)}...`;
    }
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url.slice(0, 30) + '...';
  }
}

/** Which action of an automation failed, and the event's values it was filled in with. */
export interface WebhookReplay {
  /** Its place among the automation's actions */
  action: number;
  /** The event's variables that the action names. Never a secret: `NEXGILE_WH_*` is read again at the retry. */
  vars: Record<string, string>;
}

/** The names of the variables written in an action, as `$NAME` or `${NAME}`. */
function variablesIn(action: WebhookAction): Set<string> {
  const names = new Set<string>();
  const look = (value: unknown): void => {
    if (typeof value === 'string') {
      for (const [, braced, bare] of value.matchAll(ENV_VAR_PATTERN)) names.add((braced ?? bare)!);
    } else if (Array.isArray(value)) value.forEach(look);
    else if (value !== null && typeof value === 'object') Object.entries(value).forEach(([key, item]) => { look(key); look(item); });
  };
  look([action.url, action.headers, action.body, action.auth]);
  return names;
}

/** What a failed run has to keep, so that Retry sends what the event said. */
export function webhookReplay(action: WebhookAction, index: number, env: Record<string, string>): WebhookReplay {
  const vars: Record<string, string> = {};
  for (const name of variablesIn(action)) {
    if (!name.startsWith(WEBHOOK_SECRET_PREFIX) && env[name] !== undefined) vars[name] = env[name]!;
  }
  return { action: index, vars };
}

/**
 * The variables for a request without its event (Run test, or Retry of an old run): what has no value keeps its
 * placeholder, so that the receiver and the error show which one it is, and not an empty text.
 */
export function withPlaceholders(action: WebhookAction, env: Record<string, string>): Record<string, string> {
  const filled = { ...env };
  for (const name of variablesIn(action)) filled[name] ??= `\${${name}}`;
  return filled;
}

let lastTime = 0;

/**
 * The time of now, and never the same twice: Retry finds a run by its automation and its time, and two webhooks of
 * one automation often fail in the same millisecond. A clock that was set back is followed.
 */
function timeOfItsOwn(): number {
  const now = Date.now();
  lastTime = now <= lastTime && lastTime - now < 1000 ? lastTime + 1 : now;
  return lastTime;
}

/**
 * Create a webhook history entry for appending to the history JSONL file.
 */
export function createWebhookHistoryEntry(opts: {
  matcherId: string;
  ok: boolean;
  method?: string;
  url: string;
  statusCode: number;
  durationMs: number;
  attempts?: number;
  error?: string;
  responseBody?: string;
  /** What Retry needs of a run that failed; not kept for one that went through. */
  replay?: WebhookReplay;
}): Record<string, unknown> {
  return {
    id: opts.matcherId,
    ts: timeOfItsOwn(),
    ok: opts.ok,
    ...(!opts.ok && opts.replay ? { replay: opts.replay } : {}),
    webhook: {
      method: opts.method ?? DEFAULT_WEBHOOK_METHOD,
      url: redactUrl(opts.url),
      statusCode: opts.statusCode,
      durationMs: opts.durationMs,
      ...(opts.attempts && opts.attempts > 1 ? { attempts: opts.attempts } : {}),
      ...(opts.error ? { error: opts.error.slice(0, HISTORY_FIELD_MAX_LENGTH) } : {}),
      ...(opts.responseBody ? { responseBody: opts.responseBody.slice(0, HISTORY_FIELD_MAX_LENGTH) } : {}),
    },
  };
}

/**
 * Create a prompt-action history entry for appending to the history JSONL file.
 */
export function createPromptHistoryEntry(opts: {
  matcherId: string;
  ok: boolean;
  sessionId?: string;
  prompt?: string;
  error?: string;
  /** Why the run was skipped (e.g. its semantic condition was not met); not an error. */
  skipped?: string;
  /** THR-20: the thread a project's scheduled run started (instead of a session). */
  threadId?: string;
  /** How that thread stood when this run went on in it (`inside_thread`): the result of the run before. */
  before?: ScheduledRunThread;
  /** THR-20: what started the run when it was not its time: Run now, a script's wake link, a GitHub event; AUT-1 `start`: something from outside. */
  trigger?: 'run_now' | 'wake_link' | 'github' | 'start';
  /** AUT-1: what came in: its number, its kind and its first words, and the platform's id of it. */
  start?: { id: string; kind: string; number: number; title?: string };
  /** THR-20: the GitHub event the run was for (or skipped for). */
  event?: { kind: string; ref: string; url?: string; author?: string };
}): Record<string, unknown> {
  return {
    id: opts.matcherId,
    ts: Date.now(),
    ok: opts.ok,
    ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
    ...(opts.threadId ? { threadId: opts.threadId } : {}),
    ...(opts.before ? { before: opts.before } : {}),
    ...(opts.trigger ? { trigger: opts.trigger } : {}),
    ...(opts.event ? { event: opts.event } : {}),
    ...(opts.start ? { start: opts.start } : {}),
    ...(opts.prompt ? { prompt: opts.prompt.slice(0, HISTORY_FIELD_MAX_LENGTH) } : {}),
    ...(opts.error ? { error: opts.error.slice(0, HISTORY_FIELD_MAX_LENGTH) } : {}),
    ...(opts.skipped ? { skipped: opts.skipped.slice(0, HISTORY_FIELD_MAX_LENGTH) } : {}),
  };
}

/**
 * Return a copy of a WebhookAction with all env-expandable string fields resolved.
 * Used before enqueueing for deferred retry so the retry scheduler doesn't need
 * the original event environment.
 */
export function expandWebhookAction(action: WebhookAction, env: Record<string, string>): WebhookAction {
  const expanded: WebhookAction = {
    ...action,
    url: expandEnvVars(action.url, env),
  };

  if (action.headers) {
    expanded.headers = {};
    for (const [key, value] of Object.entries(action.headers)) {
      expanded.headers[key] = expandEnvVars(value, env);
    }
  }

  if (typeof action.body === 'string') {
    expanded.body = expandEnvVars(action.body, env);
  } else if (action.body !== undefined && typeof action.body === 'object' && action.body !== null) {
    expanded.body = expandEnvVarsInJson(action.body, env);
  }

  if (action.auth) {
    if (action.auth.type === 'basic') {
      expanded.auth = {
        type: 'basic',
        username: expandEnvVars(action.auth.username, env),
        password: expandEnvVars(action.auth.password, env),
      };
    } else if (action.auth.type === 'bearer') {
      expanded.auth = {
        type: 'bearer',
        token: expandEnvVars(action.auth.token, env),
      };
    }
  }

  return expanded;
}

/** Default fetch timeout in milliseconds (30 seconds, matching Claude Code's HTTP hook default) */
const DEFAULT_TIMEOUT_MS = 30_000;

export interface RetryConfig {
  /** Max retry attempts (default: 0 = no retry) */
  maxAttempts: number;
  /** Initial delay in ms (default: 1000). Doubles each attempt. */
  initialDelayMs?: number;
  /** Max delay cap in ms (default: 10000) */
  maxDelayMs?: number;
}

export interface ExecuteWebhookOptions {
  /** Timeout in milliseconds (default: 30000) */
  timeoutMs?: number;
  /** Environment variables for $VAR expansion. If undefined, no expansion is performed (raw mode for tests) */
  env?: Record<string, string>;
  /** Retry config for transient failures. Disabled by default. */
  retry?: RetryConfig;
}

/**
 * Execute a single webhook HTTP request.
 *
 * Handles: request building, env var expansion, timeout via AbortController,
 * response body consumption (prevents memory leaks), and error wrapping.
 * Includes durationMs in the result for observability.
 *
 * @param action - The webhook action definition from automations config
 * @param options - Execution options (timeout, env vars for expansion)
 * @returns WebhookActionResult with status, success flag, timing, and any error
 */
export async function executeWebhookRequest(
  action: WebhookAction,
  options?: ExecuteWebhookOptions,
): Promise<WebhookActionResult> {
  const env = options?.env;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const method = action.method ?? DEFAULT_WEBHOOK_METHOD;
  const url = env ? expandEnvVars(action.url, env) : action.url;

  // Validate URL scheme after expansion
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        type: 'webhook', url, statusCode: 0, success: false,
        error: `Invalid URL scheme "${parsed.protocol}" — only http and https are allowed`,
        durationMs: 0,
      };
    }
  } catch {
    return {
      type: 'webhook', url, statusCode: 0, success: false,
      error: `Invalid URL after variable expansion: "${url.slice(0, 50)}"`,
      durationMs: 0,
    };
  }

  const start = Date.now();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // Build headers
    const headers: Record<string, string> = {};

    // Apply auth shorthand (before custom headers, so headers can override)
    if (action.auth) {
      if (action.auth.type === 'basic') {
        const user = env ? expandEnvVars(action.auth.username, env) : action.auth.username;
        const pass = env ? expandEnvVars(action.auth.password, env) : action.auth.password;
        headers['Authorization'] = `Basic ${btoa(`${user}:${pass}`)}`;
      } else if (action.auth.type === 'bearer') {
        const token = env ? expandEnvVars(action.auth.token, env) : action.auth.token;
        headers['Authorization'] = `Bearer ${token}`;
      }
    }

    if (action.headers) {
      for (const [key, value] of Object.entries(action.headers)) {
        headers[key] = env ? expandEnvVars(value, env) : value;
      }
    }

    // Build body
    let requestBody: string | undefined;
    if (method !== 'GET' && action.body !== undefined) {
      const bodyFormat = action.bodyFormat ?? 'json';

      if (bodyFormat === 'json') {
        if (!headers['Content-Type'] && !headers['content-type']) {
          headers['Content-Type'] = 'application/json';
        }
        if (typeof action.body === 'string') {
          requestBody = env ? expandEnvVars(action.body, env) : action.body;
        } else {
          requestBody = JSON.stringify(env ? expandEnvVarsInJson(action.body, env) : action.body);
        }
      } else if (bodyFormat === 'form') {
        if (!headers['Content-Type'] && !headers['content-type']) {
          headers['Content-Type'] = 'application/x-www-form-urlencoded';
        }
        if (typeof action.body === 'object' && action.body !== null) {
          const params = new URLSearchParams();
          for (const [k, v] of Object.entries(action.body as Record<string, unknown>)) {
            const val = String(v ?? '');
            params.append(k, env ? expandEnvVars(val, env) : val);
          }
          requestBody = params.toString();
        } else {
          const raw = String(action.body);
          requestBody = env ? expandEnvVars(raw, env) : raw;
        }
      } else {
        // Raw body
        const raw = String(action.body);
        requestBody = env ? expandEnvVars(raw, env) : raw;
      }
    }

    const response = await fetch(url, {
      method,
      headers,
      body: requestBody,
      signal: controller.signal,
    });

    const success = response.status >= 200 && response.status < 300;

    // Consume response body to release the TCP connection and prevent memory leaks.
    // Optionally capture it when requested (truncated to 4KB).
    const MAX_RESPONSE_SIZE = 4096;
    let responseBody: string | undefined;
    // Refused on the way by the network policy of the workspace: the receiver never saw it
    const blocked = !success && response.headers.get(BLOCKED_HEADER) !== null;
    let error = success ? undefined : `HTTP ${response.status} ${response.statusText}`;
    try {
      const text = await response.text();
      if (blocked && text.trim()) error = text.trim();
      if (action.captureResponse) {
        responseBody = text.length > MAX_RESPONSE_SIZE
          ? text.slice(0, MAX_RESPONSE_SIZE) + '...(truncated)'
          : text;
      }
    } catch {
      // Body consumption failed — not fatal
    }

    return {
      type: 'webhook',
      url,
      statusCode: response.status,
      success,
      error,
      durationMs: Date.now() - start,
      ...(responseBody !== undefined ? { responseBody } : {}),
    };
  } catch (err) {
    const isTimeout = err instanceof DOMException && err.name === 'AbortError';
    const said = err instanceof Error ? err.message : 'Unknown error';
    const error = isTimeout
      ? `Request timed out after ${timeoutMs}ms`
      // An https address refused on the way has no answer to read: the proxy's words name neither the host nor who can allow it
      : networkProblemText(said, url) ?? said;

    return {
      type: 'webhook',
      url,
      statusCode: 0,
      success: false,
      error,
      durationMs: Date.now() - start,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Determine if a webhook result represents a transient failure worth retrying.
 * - 5xx server errors: likely transient
 * - Timeout / connection errors (statusCode 0): likely transient
 * - 4xx client errors: not retryable (bad request, auth issues, etc.)
 * - 2xx success: obviously not
 */
export function isTransientFailure(result: WebhookActionResult): boolean {
  if (result.success) return false;
  // 4xx = client error, not retryable
  if (result.statusCode >= 400 && result.statusCode < 500) return false;
  // 5xx or 0 (timeout/connection error) = retryable
  return true;
}

/**
 * Execute a webhook request with optional retry for transient failures.
 *
 * Wraps executeWebhookRequest with exponential backoff + jitter.
 * If retry is not configured (or maxAttempts=0), behaves identically to executeWebhookRequest.
 *
 * @param action - The webhook action definition
 * @param options - Execution options including retry config
 * @returns WebhookActionResult with attempts count and total duration
 */
export async function executeWithRetry(
  action: WebhookAction,
  options?: ExecuteWebhookOptions,
): Promise<WebhookActionResult> {
  const maxAttempts = options?.retry?.maxAttempts ?? 0;

  // No retry configured — single attempt
  if (maxAttempts <= 0) {
    const result = await executeWebhookRequest(action, options);
    return { ...result, attempts: 1 };
  }

  const initialDelay = options?.retry?.initialDelayMs ?? 1000;
  const maxDelay = options?.retry?.maxDelayMs ?? 10_000;
  const totalStart = Date.now();

  let lastResult: WebhookActionResult | undefined;

  for (let attempt = 0; attempt <= maxAttempts; attempt++) {
    lastResult = await executeWebhookRequest(action, options);

    // Success or non-transient failure — return immediately
    if (!isTransientFailure(lastResult)) {
      return {
        ...lastResult,
        attempts: attempt + 1,
        durationMs: Date.now() - totalStart,
      };
    }

    // Last attempt — don't delay, just return
    if (attempt === maxAttempts) break;

    // Exponential backoff with jitter (±10%)
    const delay = Math.min(initialDelay * Math.pow(2, attempt), maxDelay);
    const jitter = delay * 0.1 * (Math.random() * 2 - 1); // ±10%
    await new Promise(r => setTimeout(r, delay + jitter));
  }

  return {
    ...lastResult!,
    attempts: maxAttempts + 1,
    durationMs: Date.now() - totalStart,
  };
}
