/**
 * Typed errors for better error handling and user-friendly messages.
 *
 * These error types map HTTP status codes and error patterns to
 * actionable error information that can be displayed to users.
 *
 * The `ErrorCode` union is owned by `@nexgile/core` so the wire
 * format (which crosses package boundaries) stays in one place; this
 * file owns the user-facing text and recovery actions for each code.
 */

import type { ErrorCode } from '@nexgile/core/types';
import { getProviderMetadata } from '../config/provider-metadata.ts';
import { ERROR_SENTENCES, errorSentence } from './error-sentences.ts';

export type { ErrorCode };

/** Provider info attached to errors for user-facing context */
export interface ProviderInfo {
  name: string;
  statusPageUrl?: string;
  dashboardUrl?: string;
}

export interface RecoveryAction {
  /** Keyboard shortcut (single letter) */
  key: string;
  /** Description of the action */
  label: string;
  /** Slash command to execute (e.g., '/settings') */
  command?: string;
  /** Custom action type for special handling */
  action?: 'retry' | 'settings' | 'reauth' | 'open_url' | 'reconnect_source';
  /** URL to open (for 'open_url' action) */
  url?: string;
  /** Source slug (for 'reconnect_source' action) */
  sourceSlug?: string;
}

export interface AgentError {
  /** Error code for programmatic handling */
  code: ErrorCode;
  /** User-friendly title */
  title: string;
  /** Detailed message explaining what went wrong */
  message: string;
  /** Suggested recovery actions */
  actions: RecoveryAction[];
  /** Whether auto-retry is possible */
  canRetry: boolean;
  /** Retry delay in ms (if canRetry is true) */
  retryDelayMs?: number;
  /** Original error message for debugging */
  originalError?: string;
  /** Diagnostic check results for debugging */
  details?: string[];
  /** Provider info for user-facing context */
  providerInfo?: ProviderInfo;
}

/**
 * Error definitions with user-friendly messages and recovery actions. The app shows these texts through `builtIn` (`shared/i18n/built-in.ts`), in the language of
 * the person who reads them.
 */
export const ERROR_DEFINITIONS: Record<ErrorCode, Omit<AgentError, 'code' | 'originalError' | 'details'>> = {
  invalid_api_key: {
    title: 'Invalid API Key',
    message: 'Your API key was rejected. It may be invalid or expired.',
    actions: [
      { key: 's', label: 'Update API key', command: '/settings', action: 'settings' },
    ],
    canRetry: false,
  },
  invalid_credentials: {
    title: 'Invalid Credentials',
    message: 'Your API key or OAuth token is missing or invalid.',
    actions: [
      { key: 's', label: 'Update credentials', command: '/settings', action: 'settings' },
    ],
    canRetry: false,
  },
  // response_too_large is set by the UI tool-result handler; parseError
  // never produces it, but the union requires a definition entry.
  response_too_large: {
    title: 'Response Too Large',
    message: 'The tool response was too large to display inline. The full output has been saved to disk.',
    actions: [],
    canRetry: false,
  },
  expired_oauth_token: {
    title: 'Session Expired',
    message: 'Your session has expired. Please try signing in again.',
    actions: [
      { key: 'r', label: 'Re-authenticate', action: 'reauth' },
      { key: 's', label: 'Switch API setup', command: '/settings', action: 'settings' },
    ],
    canRetry: false,
  },
  token_expired: {
    title: 'Workspace Session Expired',
    message: 'Your workspace authentication has expired. Please re-authenticate the workspace.',
    actions: [
      { key: 'w', label: 'Open workspace menu', command: '/workspace' },
    ],
    canRetry: false,
  },
  rate_limited: {
    title: 'Rate Limited',
    message: 'The AI service refused more requests for now (rate limit). Wait a minute, then send your message again.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
    retryDelayMs: 5000,
  },
  service_error: {
    title: 'Service Error',
    message: 'The AI service is temporarily unavailable. This usually resolves on its own.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
    retryDelayMs: 2000,
  },
  service_unavailable: {
    title: 'Service Unavailable',
    message: 'The AI service is experiencing issues. All credentials appear valid. Try again in a moment.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
    retryDelayMs: 2000,
  },
  network_error: {
    title: 'Connection Error',
    message: 'Could not reach the AI service. Check your internet connection or VPN settings.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
    retryDelayMs: 1000,
  },
  proxy_error: {
    title: 'Network Proxy Error',
    message: 'A proxy, firewall, or captive portal intercepted the API request and returned an HTML page instead of the expected response.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
      { key: 's', label: 'Check proxy settings', command: '/settings', action: 'settings' },
    ],
    canRetry: true,
    retryDelayMs: 2000,
  },
  mcp_auth_required: {
    title: 'Workspace Authentication Required',
    message: 'Your workspace connection needs to be re-authenticated.',
    actions: [
      { key: 'w', label: 'Open workspace menu', command: '/workspace' },
    ],
    canRetry: false,
  },
  mcp_unreachable: {
    title: 'MCP Server Unreachable',
    message: 'Cannot connect to the Craft MCP server. Check your network connection.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
    retryDelayMs: 2000,
  },
  billing_error: {
    title: 'Payment Required',
    message: 'Your account has a billing issue. Check your provider account status.',
    actions: [
      { key: 's', label: 'Update credentials', command: '/settings', action: 'settings' },
    ],
    canRetry: false,
  },
  model_no_tool_support: {
    title: 'Model Does Not Support Tools',
    message: 'The selected model does not support tool/function calling, which is required for Nexgile Code. Please choose a model with tool support (e.g., Claude, GPT-4, Gemini).',
    actions: [
      { key: 's', label: 'Change model', command: '/settings', action: 'settings' },
    ],
    canRetry: false,
  },
  invalid_model: {
    title: 'Invalid Model',
    message: 'The selected model was not found. Please check your model configuration in settings.',
    actions: [
      { key: 's', label: 'Change model', command: '/settings', action: 'settings' },
    ],
    canRetry: false,
  },
  data_policy_error: {
    title: 'Data Policy Restriction',
    message: 'OpenRouter blocked this request due to your data policy settings. Configure your privacy settings at openrouter.ai/settings/privacy to allow this model.',
    actions: [
      { key: 's', label: 'Open Settings', command: '/settings', action: 'settings' },
    ],
    canRetry: false,
  },
  invalid_request: {
    title: 'Invalid Request',
    message: 'The API rejected this request.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
  },
  // CTL-13: always with the sentence of the workspace that held it back, which says what helps
  message_rules: {
    title: 'Held back by a rule for messages',
    message: 'Every text is checked against the rules for messages before a model gets it. This request stayed in the workspace.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
  },
  model_refusal: {
    title: 'Reply Stopped by Safeguards',
    message: "The model's safeguards stopped its reply to your last message. Rephrase the request, or switch to another model.",
    actions: [],
    // The same request on the same model is stopped again
    canRetry: false,
  },
  // #2305: "ENOSPC: no space left on device, write" is nothing that a person can act on
  disk_full: {
    title: 'The disk is full',
    message: 'The agent could not go on, because the disk has no room left. Delete files that nobody needs, then retry.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
  },
  image_too_large: {
    title: 'Image Too Large',
    message: 'The image exceeds API limits (max 8000px or 5MB). Please resize or use a smaller image.',
    actions: [],
    canRetry: false,
  },
  provider_error: {
    title: 'AI Provider Error',
    message: 'The AI provider is experiencing issues. This usually resolves on its own — retry in a moment.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
    retryDelayMs: 5000,
  },
  // ART-62 (#304): a provider stream that ends with no text and no tool call. Set by the Pi event
  // adapter at the end of such a turn; parseError never produces it.
  empty_response: {
    title: 'No reply from the model',
    message: 'The model ended its turn without a reply or a step. Retry to ask again.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
  },
  // The provider stopped the model's last answer at its output limit (thinking counts too), so it is not
  // whole. Set by the Pi event adapter and the Claude SDK error mapper; parseError never produces it.
  output_limit: {
    title: 'The answer was cut off',
    message: 'The model reached the longest answer it may give before it was finished; its thinking counts too. Ask it to go on, or ask for less at once.',
    actions: [],
    canRetry: false,
  },
  // The same end, but because the request left the answer no room: asking to go on would end the same way.
  // Set by the Pi event adapter, with the two numbers as the original error, and where the provider refuses the request for its length.
  context_full: {
    title: 'The model has no room left to answer',
    message: "The chat and the agent's instructions fill the model's context window. Check the context window in the model's settings, choose a model with a larger one, or start a new chat.",
    actions: [],
    canRetry: false,
  },
  queued_message_replay_failed: {
    title: 'Queued message could not be sent',
    message: 'A message you sent while the agent was running could not be re-sent automatically. Tap retry to send it now.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
  },
  sdk_binary_missing: {
    title: 'Claude Code binary missing from app bundle',
    message:
      'The Claude Agent SDK binary expected on disk is not present. ' +
      'This usually means the app bundle is incomplete (interrupted download, partial update, ' +
      'or a security tool removed it). Reinstalling Nexgile Code typically fixes this.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
    retryDelayMs: 1000,
  },
  sdk_cwd_missing: {
    title: 'Branch source unavailable',
    message:
      "The folder this branched session was forked from doesn't exist here. " +
      'This typically happens after importing a session from another workspace. ' +
      'Retrying will start a fresh fork from a summary of the parent conversation.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
    retryDelayMs: 1000,
  },
  unknown_error: {
    title: 'Error',
    message: 'Something went wrong. If this persists, check the provider status page or retry.',
    actions: [
      { key: 'r', label: 'Retry', action: 'retry' },
    ],
    canRetry: true,
  },
};

/**
 * Extract all error messages from an error object, including nested causes.
 */
function extractErrorMessages(error: unknown): string {
  const messages: string[] = [];

  if (error instanceof Error) {
    messages.push(error.message);

    // Check for nested cause (ES2022 Error.cause)
    if ('cause' in error && error.cause) {
      messages.push(extractErrorMessages(error.cause));
    }

    // Check for stdout/stderr (common in subprocess errors)
    const anyError = error as unknown as Record<string, unknown>;
    if (typeof anyError.stdout === 'string') messages.push(anyError.stdout);
    if (typeof anyError.stderr === 'string') messages.push(anyError.stderr);
    if (typeof anyError.output === 'string') messages.push(anyError.output);
  } else {
    messages.push(String(error));
  }

  return messages.join(' ');
}

const HTML_DOC_HINTS = ['<html', '<!doctype html', '<head', '<body', '<title', '<h1'] as const;
const HTML_PROXY_HINTS = [
  'cloudflare',
  'cf-ray',
  'captcha',
  'security check',
  'access denied',
  'attention required',
  'web application firewall',
  'waf',
  'proxy authentication required',
  'sucuri',
  'imperva',
  'akamai',
] as const;
const HTML_STATUS_PATTERN = /\b(400|401|403|407|408|409|429|500|502|503|504)\b/;

function looksLikeHtmlPayload(textLower: string): boolean {
  if (textLower.includes('<!doctype html') || textLower.includes('<html')) {
    return true;
  }

  let hintCount = 0;
  for (const hint of HTML_DOC_HINTS) {
    if (textLower.includes(hint)) hintCount++;
  }

  return hintCount >= 3;
}

function hasHtmlErrorPageSignals(textLower: string): boolean {
  const hasKnownHttpTitle =
    textLower.includes('bad request') ||
    textLower.includes('unauthorized') ||
    textLower.includes('forbidden') ||
    textLower.includes('service unavailable') ||
    textLower.includes('bad gateway') ||
    textLower.includes('gateway timeout') ||
    textLower.includes('proxy authentication required');

  return HTML_STATUS_PATTERN.test(textLower) && hasKnownHttpTitle;
}

function isLikelyProxyInterception(textLower: string): boolean {
  if (textLower.includes('unexpected html error page') || textLower.includes('network proxy')) {
    return true;
  }

  if (!looksLikeHtmlPayload(textLower)) {
    return false;
  }

  if (HTML_PROXY_HINTS.some((hint) => textLower.includes(hint))) {
    return true;
  }

  return hasHtmlErrorPageSignals(textLower);
}

function buildProxyErrorMessage(errorMessage: string, fullErrorText: string): string {
  const lowerErrorMessage = errorMessage.toLowerCase();
  if (!looksLikeHtmlPayload(lowerErrorMessage)) {
    // Interceptor-produced proxy messages are already user-safe and actionable.
    return errorMessage;
  }

  const details: string[] = [];
  const statusMatch = fullErrorText.match(HTML_STATUS_PATTERN);
  if (statusMatch?.[1]) {
    details.push(`HTTP ${statusMatch[1]}`);
  }
  if (fullErrorText.toLowerCase().includes('cloudflare')) {
    details.push('Cloudflare');
  }

  const suffix = details.length > 0 ? ` (${details.join(', ')})` : '';
  return errorSentence('htmlPage', { details: suffix });
}

/**
 * RUN-23: the cloud runner's key proxy answers a request whose credential the provider refused (a revoked service
 * account key, an expired secret) with `{"type":"error","error":{"type":"key_proxy","code":"credential_refused",
 * "message":<the reason, for the person>}}`. The agent passes that body on as its error text. With the code
 * `message_rules` (CTL-13) it is the sentence of a request that the organisation's rules for messages held back.
 */
const KEY_PROXY_ANSWER = /"type"\s*:\s*"key_proxy"\s*,\s*"code"\s*:\s*"(credential_refused|message_rules)"\s*,\s*"message"\s*:\s*("(?:[^"\\]|\\.)*")/;

function keyProxyAnswer(text: string, code: 'credential_refused' | 'message_rules'): string | null {
  const match = KEY_PROXY_ANSWER.exec(text);
  if (match?.[1] !== code) return null;
  try {
    const reason: unknown = JSON.parse(match[2]!);
    return typeof reason === 'string' && reason.trim() ? reason.trim() : null;
  } catch {
    return null;
  }
}

/** The reason in a key proxy refusal, or null when the text holds none. */
export const keyProxyRefusalReason = (text: string): string | null => keyProxyAnswer(text, 'credential_refused');

/**
 * Why the cloud's key proxy did not let a turn's last request go, as the chat shows it, or null when it did: the
 * credential that the provider refused (no retry would change it), or the organisation's rules for messages. It stands
 * in the grant, because a provider client that keeps only the message or the status of an answer loses the reason.
 */
export function keyProxyError(grant: { refusal?(): string | null; heldBack?(): string | null } | null | undefined): AgentError | null {
  const refusal = grant?.refusal?.();
  if (refusal) return { ...createAgentError('invalid_credentials', refusal), message: refusal, canRetry: false };
  const heldBack = grant?.heldBack?.();
  return heldBack ? { ...createAgentError('message_rules', heldBack), message: heldBack } : null;
}

/** An HTTP status named as one: at the start of the text, or after "status", "HTTP" or "error". */
const STATUS_PATTERN = /(?:^\s*|\b(?:status(?:\s+code)?|http(?:\/\d(?:\.\d)?)?|error)[\s:=(]+)([45]\d\d)\b/i;

/**
 * Whether an error's text names one of these HTTP statuses. Where it names a status as such ("404: {…}", "API Error:
 * 503"), only that one counts: a request of 140250 tokens is no unpaid account.
 */
export function namesHttpStatus(text: string, ...codes: number[]): boolean {
  const status = STATUS_PATTERN.exec(text)?.[1];
  return status ? codes.includes(Number(status)) : codes.some(code => new RegExp(`\\b${code}\\b`).test(text));
}

/** An account without money, also under another status than 402: Anthropic answers 400, OpenAI 429. */
const UNPAID_PATTERN = /\bcredit balance is too low\b|\binsufficient (?:balance|credits?|funds)\b|\binsufficient_quota\b/;

/** A request that is longer than the model's context window, in the words of OpenAI and its compatible servers, Anthropic, Google and llama.cpp. */
const CONTEXT_FULL_PATTERN = /\bmaximum context length\b|\bcontext_length_exceeded\b|\bprompt is too long\b|\binput token count\b.{0,40}\bexceeds the maximum\b|\bexceeds? the (?:available |model'?s? )?context (?:size|window|length)\b/;

/** How the providers say that they do not know a model: OpenAI's, DeepSeek's, Ollama's, Google's and Anthropic's words. */
const UNKNOWN_MODEL_PATTERN = /\bmodel_not_found\b|\bmodels?(?:\/[\w.:@-]+|:?\s+[`'"][\w./:@-]+[`'"]|:?\s+[\w./:@-]*[\d./:-][\w./:@-]*)?\s+(?:(?:is|was|does|do)\s+)?not\s+(?:found|exist)\b|\bnot_found_error\b.{0,40}"message"\s*:\s*"model:/i;

/** Whether an error's text says that the provider does not know the model. */
export function saysUnknownModel(text: string): boolean {
  return UNKNOWN_MODEL_PATTERN.test(text);
}

/**
 * #2305: the filter of the provider or the model itself ended the answer. Each provider has its own word for it, and a person read that word
 * ("Provider finish_reason: content_filter"). Words of Pi (`@earendil-works/pi-ai`), of Azure, OpenAI, Google and Amazon.
 */
const SAFEGUARD_WORDS = [
  /\bcontent_filter(?:ed)?\b/i,
  /\bstopped with: (?:safety|prohibited_content|blocklist|spii|recitation|language|image_[a-z_]+|sensitive|guardrail_intervened)\b/i,
  /\bprompt blocked: /i,
  /\bcontent management policy\b/i,
  /\bflagged as potentially violating\b/i,
  /^the model refused to complete the request\b/i,
];

function saysStoppedBySafeguards(text: string): boolean {
  return SAFEGUARD_WORDS.some((words) => words.test(text));
}

/**
 * Parse an error and return a typed AgentError with user-friendly info
 */
export function parseError(
  error: unknown,
  providerContext?: { providerType?: string; piAuthProvider?: string },
): AgentError {
  // Extract all error messages including nested causes and subprocess output
  const fullErrorText = extractErrorMessages(error);
  const errorMessage = error instanceof Error ? error.message : String(error);
  const lowerMessage = fullErrorText.toLowerCase();

  // Resolve provider info from context
  const providerInfo = providerContext
    ? getProviderMetadata(
        providerContext.providerType ?? 'anthropic',
        providerContext.piAuthProvider,
      ) ?? undefined
    : undefined;

  // RUN-23: a credential the provider refused, named by the cloud's key proxy. Its reason says what to do; not an
  // expired token to refresh and send again (no auth retry), and no retry would change it
  const refusal = keyProxyRefusalReason(fullErrorText);
  if (refusal) {
    return { code: 'invalid_credentials', ...ERROR_DEFINITIONS.invalid_credentials, message: refusal, canRetry: false, originalError: errorMessage, providerInfo };
  }

  const heldBack = keyProxyAnswer(fullErrorText, 'message_rules');
  if (heldBack) return { code: 'message_rules', ...ERROR_DEFINITIONS.message_rules, message: heldBack, originalError: errorMessage, providerInfo };

  // What the system says of a disk without room. It says it for a program of ours, never for the model
  if (/\b(?:ENOSPC|EDQUOT): /.test(fullErrorText)) return { code: 'disk_full', ...ERROR_DEFINITIONS.disk_full, originalError: errorMessage, providerInfo };

  const hasStatus = (...codes: number[]) => namesHttpStatus(fullErrorText, ...codes);

  if (saysStoppedBySafeguards(fullErrorText)) return { code: 'model_refusal', ...ERROR_DEFINITIONS.model_refusal, originalError: errorMessage, providerInfo };

  // Detect error type from message/status
  let code: ErrorCode = 'unknown_error';

  // Check for OpenRouter data policy errors first (these contain "no endpoints" which could confuse other checks)
  if (lowerMessage.includes('data policy') || lowerMessage.includes('privacy')) {
    code = 'data_policy_error';
  // Check for model-specific errors (OpenRouter, etc.)
  // Tool support errors must be checked BEFORE model errors since tool errors often contain "model"
  } else if (
    lowerMessage.includes('no endpoints found that support tool use') ||
    lowerMessage.includes('does not support tool') ||
    lowerMessage.includes('tool_use is not supported') ||
    lowerMessage.includes('function calling not available') ||
    lowerMessage.includes('tools are not supported') ||
    lowerMessage.includes('doesn\'t support tool') ||
    lowerMessage.includes('tool use is not supported')
    // NOTE: do NOT match on `invalid_request_error + tool` or `tool + not + support`
    // alone. Anthropic 400 errors frequently mention `tools` (e.g. the cache_control
    // ordering error "blocks are processed in the following order: `tools`, `system`,
    // `messages`") which would otherwise be misclassified as "Model Does Not Support
    // Tools". The specific phrases above are tight enough to catch real tool-support
    // refusals without these broad fallbacks.
  ) {
    code = 'model_no_tool_support';
  } else if (lowerMessage.includes('is not a valid model') || lowerMessage.includes('model not found') || lowerMessage.includes('invalid model') || lowerMessage.includes('model identifier is invalid') || saysUnknownModel(fullErrorText)) {
    code = 'invalid_model';
  // HTML-intercepted responses (proxy/firewall/captive portal).
  // Must be checked BEFORE status codes: a 502 Cloudflare page or 401 proxy login
  // page would otherwise be misclassified as service_error or invalid_api_key.
  } else if (isLikelyProxyInterception(lowerMessage)) {
    code = 'proxy_error';
  // Check for specific HTTP status codes or patterns
  } else if (hasStatus(402) || UNPAID_PATTERN.test(lowerMessage) || lowerMessage.includes('payment required')) {
    code = 'billing_error';
  } else if (hasStatus(401) || lowerMessage.includes('unauthorized') || lowerMessage.includes('invalid api key') || lowerMessage.includes('invalid x-api-key') || lowerMessage.includes('authentication failed') || lowerMessage.includes('token is expired') || lowerMessage.includes('token expired')) {
    // Distinguish between API key and OAuth errors
    if (lowerMessage.includes('oauth') || lowerMessage.includes('token') || lowerMessage.includes('session')) {
      code = 'expired_oauth_token';
    } else {
      code = 'invalid_api_key';
    }
  } else if (hasStatus(429) || lowerMessage.includes('rate limit') || lowerMessage.includes('too many requests')) {
    code = 'rate_limited';
  } else if (hasStatus(500, 502, 503, 504, 529) || lowerMessage.includes('internal server error') || lowerMessage.includes('service unavailable') || lowerMessage.includes('overloaded')) {
    code = 'service_error';
  } else if (lowerMessage.includes('network') || lowerMessage.includes('econnrefused') || lowerMessage.includes('enotfound') || lowerMessage.includes('fetch failed') || lowerMessage.includes('connection')) {
    code = 'network_error';
  } else if (lowerMessage.includes('mcp') && (lowerMessage.includes('auth') || hasStatus(401))) {
    code = 'mcp_auth_required';
  } else if (
    lowerMessage.includes('image') &&
    (lowerMessage.includes('dimension') || lowerMessage.includes('8000') || lowerMessage.includes('5mb')) &&
    (lowerMessage.includes('exceed') || lowerMessage.includes('too large'))
  ) {
    code = 'image_too_large';
  } else if (lowerMessage.includes('malformed server-sent event')) {
    // The provider's stream holds what is no answer: its fault, and the next answer is most often whole
    code = 'provider_error';
  } else if (lowerMessage.includes('exited with code') || lowerMessage.includes('process exited')) {
    // SDK subprocess crashed - likely auth/setup issue
    // Check if the error contains more specific info
    if (lowerMessage.includes('api') || lowerMessage.includes('key') || lowerMessage.includes('credential')) {
      code = 'invalid_api_key';
    } else {
      code = 'service_error';
    }
  } else if (CONTEXT_FULL_PATTERN.test(lowerMessage)) {
    code = 'context_full';
  } else if (lowerMessage.includes('invalid_request_error') || hasStatus(400, 404, 422)) {
    // Generic Anthropic-style API validation failures (cache_control ordering, malformed
    // payloads, etc.). Lands here only after all the more specific branches above have
    // declined; better than falling through to "unknown_error" which hides the message.
    code = 'invalid_request';
  }

  // ErrorCode is a finite union and ERROR_DEFINITIONS covers every member,
  // so the lookup is exhaustive — non-null assert to satisfy the
  // noUncheckedIndexedAccess compiler option after the cross-module import.
  const definition = ERROR_DEFINITIONS[code]!;

  // For proxy_error, prefer safe user-facing text over raw HTML payloads.
  if (code === 'proxy_error') {
    return {
      code,
      ...definition,
      message: buildProxyErrorMessage(errorMessage, fullErrorText),
      originalError: errorMessage,
      providerInfo,
    };
  }

  // For model_no_tool_support errors, try to extract the model name for a more helpful message
  if (code === 'model_no_tool_support') {
    // Try to extract model name from various error message formats
    // Common patterns: "model: xxx", "model 'xxx'", "model \"xxx\"", "model xxx does not"
    const modelMatch = fullErrorText.match(/model[:\s]+["']?([a-zA-Z0-9\-_/:.]+)["']?/i) ||
                       fullErrorText.match(/["']([a-zA-Z0-9\-_/:.]+)["']\s+does not support/i);
    if (modelMatch?.[1]) {
      return {
        code,
        ...definition,
        message: errorSentence('noTools', { model: modelMatch[1] }),
        originalError: errorMessage,
        providerInfo,
      };
    }
  }

  return {
    code,
    ...definition,
    originalError: errorMessage,
    providerInfo,
  };
}

/**
 * Build a typed {@link AgentError} for a code the caller has already
 * determined, e.g. when a backend-specific classifier (the Pi SDK's
 * `isRetryableAssistantError`) recognizes a transient failure that
 * {@link parseError}'s generic text matching does not.
 *
 * Same shape as a `parseError` result: user-facing text and recovery actions
 * come from `ERROR_DEFINITIONS`, the raw provider text is kept in
 * `originalError` for diagnostics.
 */
export function createAgentError(
  code: ErrorCode,
  originalError?: string,
  providerContext?: { providerType?: string; piAuthProvider?: string },
): AgentError {
  const definition = ERROR_DEFINITIONS[code]!;
  const providerInfo = providerContext
    ? getProviderMetadata(
        providerContext.providerType ?? 'anthropic',
        providerContext.piAuthProvider,
      ) ?? undefined
    : undefined;
  return {
    code,
    ...definition,
    originalError,
    providerInfo,
  };
}

/**
 * The agent's own process ended in the middle of a turn. Killed from outside (`SIGKILL`) is nearly always the system's
 * answer to memory that ran out, so it says what helps; any other end shows the last error the process wrote.
 */
export function agentProcessEndedError(end: { code: number | null; signal: string | null; lastError?: string; inCloud: boolean }): AgentError {
  const reason = end.signal ? `signal ${end.signal}` : `code ${end.code}`;
  const killed = end.signal === 'SIGKILL';
  const why = !killed ? errorSentence('ended', { reason }) : errorSentence(end.inCloud ? 'noMemoryInCloud' : 'noMemoryHere');
  return {
    ...createAgentError('unknown_error', `Pi subprocess exited unexpectedly (${reason})`),
    title: errorSentence('stopped'),
    message: `${why} ${errorSentence('kept')}`,
    ...(end.lastError && !killed ? { details: [end.lastError] } : {}),
  };
}

/** The agent's process ended before it was ready: `message` is for the log, `agentError` for the person. */
export class AgentEndedAtStart extends Error {
  constructor(message: string, readonly agentError: AgentError) {
    super(message);
    this.name = 'AgentEndedAtStart';
  }
}

/** What only who looks after a shared connection can repair, not who chats with it. */
const SHARED_CONNECTION_MESSAGES: Partial<Record<ErrorCode, keyof typeof ERROR_SENTENCES>> = {
  invalid_api_key: 'sharedKey',
  invalid_credentials: 'sharedCredentials',
  expired_oauth_token: 'sharedSignIn',
  billing_error: 'sharedBilling',
  data_policy_error: 'sharedDataPolicy',
  invalid_model: 'sharedNoModel',
  context_full: 'sharedContextFull',
};

/**
 * The error of a connection the organisation shares. Its key and its account are the organisation's:
 * the person in the chat can neither pay the bill, replace the key nor change its models, so they are told who can
 * instead of being sent to their own settings. Every other error stays as it is.
 */
export function sharedConnectionError(error: AgentError): AgentError {
  const problem = SHARED_CONNECTION_MESSAGES[error.code];
  if (!problem) return error;
  // The cloud's key proxy names its own reason (RUN-23), which says more than the code does
  const reason = keyProxyRefusalReason(error.originalError ?? '') ?? errorSentence(problem);
  // The connection's other models still answer
  const instead = error.code === 'invalid_model' || error.code === 'context_full' ? 'sharedOtherModel' : 'sharedOtherConnection';
  return {
    ...error,
    message: `${reason} ${errorSentence(instead)}`,
    actions: [{ key: 'r', label: 'Retry', action: 'retry' }],
  };
}

/**
 * A connection error in a cloud workspace: the request leaves the workspace's machine, so the
 * person's own internet connection or VPN, which the desktop's words name, has no part in it.
 */
export function cloudConnectionError(error: AgentError): AgentError {
  if (error.code !== 'network_error') return error;
  return {
    ...error,
    message: errorSentence('cloudNetwork'),
  };
}

/**
 * Check if an error is a billing/auth error that blocks usage
 */
export function isBillingError(error: AgentError): boolean {
  return error.code === 'billing_error' || error.code === 'invalid_api_key' || error.code === 'expired_oauth_token';
}

/**
 * Check if an error can be automatically retried
 */
export function canAutoRetry(error: AgentError): boolean {
  return error.canRetry && error.retryDelayMs !== undefined;
}

/**
 * Parse SDK error text and return a typed AgentError if detected.
 *
 * The SDK emits errors in two distinctive formats:
 * 1. "Error title · Action hint" - using middle dot (·, U+00B7) separator
 *    e.g., "Invalid API key · Fix external API key"
 * 2. "API Error: {status} {json}" - raw API error dump
 *    e.g., "API Error: 402 {"error":{"code":402,"message":"Payment required"}}"
 *
 * Returns null if text is not an SDK error.
 */
export function parseSDKErrorText(text: string): AgentError | null {
  const trimmed = text.trim();
  const isSingleLine = !trimmed.includes('\n');
  const isShortMessage = trimmed.length < 200;

  // Format 1: Raw API error (e.g., "API Error: 402 {...}")
  // Extract status code and use it to determine error type
  if (trimmed.startsWith('API Error:') && isSingleLine) {
    const statusMatch = trimmed.match(/API Error:\s*(\d{3})/);
    if (statusMatch) {
      const statusCode = parseInt(statusMatch[1]!, 10);
      // Create error message with status code for parseError to detect
      return parseError(new Error(`${statusCode} ${trimmed}`));
    }
    // Fallback: just use the raw message
    return parseError(new Error(trimmed));
  }

  // Format 2: Middle dot separator (e.g., "Invalid API key · Fix external API key")
  if (trimmed.includes(' · ') && isShortMessage && isSingleLine) {
    // The text before · is the error title, use it for parsing
    return parseError(new Error(trimmed));
  }

  return null;
}

/**
 * Quick check if text looks like an SDK error (for filtering).
 */
export function isSDKErrorText(text: string): boolean {
  return parseSDKErrorText(text) !== null;
}
