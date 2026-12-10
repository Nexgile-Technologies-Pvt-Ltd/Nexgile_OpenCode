/**
 * Centralized LLM Connection Validation
 *
 * Validates LLM connections by making a minimal query through the Claude Agent SDK.
 * Uses the same code path as actual agent sessions (query() with maxTurns:1).
 *
 * Follows the pattern established in ClaudeAgent.runMiniCompletion() — env-based
 * credential injection, no tools (getTextCompletionOptions), minimal system prompt.
 */

import { query } from '@anthropic-ai/claude-agent-sdk';
import { getTextCompletionOptions } from '../agent/options.ts';
import { getAgentKeyBroker, KeyBrokerRefusal, proxyOneOffClaudeEnv } from '../agent/key-broker.ts';
import { debug } from '../utils/debug.ts';

export interface LlmValidationConfig {
  /** Model to test with */
  model: string;
  /** API key credential (x-api-key header) */
  apiKey?: string;
  /** OAuth/bearer token (Authorization: Bearer header) */
  oauthToken?: string;
  /** Custom base URL for Anthropic-compatible endpoints */
  baseUrl?: string;
  /** Send `apiKey` as `Authorization: Bearer` (ANTHROPIC_AUTH_TOKEN) instead of x-api-key (PRV-02) */
  useAuthToken?: boolean;
  /**
   * The connection's own routing env (`resolveAuthEnvVars`) for a cloud route such as
   * Microsoft Foundry or Vertex AI; the Anthropic key, token and base URL are then cleared.
   */
  routeEnv?: Record<string, string>;
  /**
   * The connection whose key this is. In the cloud runner (RUN-20) the CLI gets the key proxy and a
   * token for it instead of the key, so a check without one is refused there.
   */
  connectionSlug?: string;
}

export interface LlmValidationResult {
  success: boolean;
  error?: string;
}

/**
 * Validate an Anthropic/Anthropic-compatible LLM connection.
 *
 * Makes a minimal query via the Claude Agent SDK to verify:
 * - Credentials are valid
 * - Model is accessible
 * - Endpoint is reachable
 *
 * @returns Validation result with parsed error message on failure
 */
export async function validateAnthropicConnection(
  config: LlmValidationConfig
): Promise<LlmValidationResult> {
  debug('[llm-validation] Validating connection', { model: config.model, hasApiKey: !!config.apiKey, hasOAuth: !!config.oauthToken, baseUrl: config.baseUrl, routeEnvKeys: config.routeEnv ? Object.keys(config.routeEnv) : undefined });

  // Without credentials the CLI would sign in with the user's own Claude Code login.
  if (!config.apiKey && !config.oauthToken && !config.routeEnv) {
    return { success: false, error: 'No API key or OAuth token to validate' };
  }

  // Only the credentials under test, without mutating process.env: the CLI starts without any
  // Claude auth variable from it (CLAUDE_AUTH_ENV_KEYS), such as another session's endpoint or
  // token, or another route's selection.
  let connectionEnv: Record<string, string>;
  if (config.routeEnv) {
    // A cloud route (Microsoft Foundry, Vertex AI) brings its whole routing env instead of a key
    connectionEnv = { ...config.routeEnv };
  } else {
    connectionEnv = config.apiKey
      // The key as `Authorization: Bearer` instead of x-api-key (PRV-02)
      ? (config.useAuthToken ? { ANTHROPIC_AUTH_TOKEN: config.apiKey } : { ANTHROPIC_API_KEY: config.apiKey })
      : { CLAUDE_CODE_OAUTH_TOKEN: config.oauthToken! };
    if (config.baseUrl) {
      connectionEnv.ANTHROPIC_BASE_URL = config.baseUrl;
    }
  }

  // In the cloud runner the key stays in the runner: the CLI gets a token for the key proxy (RUN-20)
  let releaseKeyGrant = () => {};
  if (getAgentKeyBroker()) {
    if (!config.connectionSlug) {
      return { success: false, error: 'The cloud checks a connection only through its key proxy, which needs the saved connection.' };
    }
    try {
      releaseKeyGrant = await proxyOneOffClaudeEnv(connectionEnv, 'connection-check', config.connectionSlug);
    } catch (error) {
      if (error instanceof KeyBrokerRefusal) return { success: false, error: error.message };
      throw error;
    }
  }

  const abortController = new AbortController();

  try {
    const options = {
      ...getTextCompletionOptions(undefined, connectionEnv),
      model: config.model,
      maxTurns: 1,
      abortController,
      systemPrompt: 'Reply with OK.',
      persistSession: false,
    };

    const q = query({ prompt: 'hi', options });

    // Consume the query — we just need it to succeed or fail
    for await (const msg of q) {
      if (msg.type === 'assistant') {
        // Check if the SDK reported an error on the assistant message
        if (msg.error) {
          abortController.abort();
          return { success: false, error: parseValidationError(msg.error) };
        }
        // Got a successful response — connection works, abort early
        abortController.abort();
        break;
      }
    }

    return { success: true };
  } catch (error) {
    abortController.abort();
    const msg = error instanceof Error ? error.message : String(error);
    debug('[llm-validation] Validation failed:', msg);
    return { success: false, error: parseValidationError(msg) };
  } finally {
    releaseKeyGrant();
  }
}

/**
 * Parse error messages into user-friendly descriptions.
 * Centralizes error message translation for all connection validation.
 */
export function parseValidationError(msg: string): string {
  const lowerMsg = msg.toLowerCase();

  // Connection errors — server unreachable
  if (lowerMsg.includes('econnrefused') || lowerMsg.includes('enotfound') || lowerMsg.includes('fetch failed')) {
    return 'Cannot connect to API server. Check the URL and ensure the server is running.';
  }

  // Auth errors
  if (lowerMsg.includes('401') || lowerMsg.includes('unauthorized') || lowerMsg.includes('authentication')) {
    return 'Authentication failed. Check your API key or OAuth token.';
  }

  // Permission errors
  if (lowerMsg.includes('403') || lowerMsg.includes('forbidden') || lowerMsg.includes('permission')) {
    return 'Access denied. Check your API key permissions.';
  }

  // Rate limit / quota errors
  if (lowerMsg.includes('429') || lowerMsg.includes('rate limit') || lowerMsg.includes('quota')) {
    return 'Rate limited or quota exceeded. Try again later.';
  }

  // Credit/billing errors
  if (lowerMsg.includes('402') || lowerMsg.includes('credit') || lowerMsg.includes('billing') || lowerMsg.includes('insufficient')) {
    return 'Billing issue. Check your account credits or payment method.';
  }

  // Model not found
  if (lowerMsg.includes('model not found') || lowerMsg.includes('invalid model')) {
    return 'Model not found. Check the connection configuration.';
  }

  // 404 on endpoint
  if (lowerMsg.includes('404') && !lowerMsg.includes('model')) {
    return 'Endpoint not found. Ensure the server supports the Anthropic Messages API.';
  }

  // Service unavailable
  if (lowerMsg.includes('500') || lowerMsg.includes('502') || lowerMsg.includes('503') || lowerMsg.includes('service unavailable')) {
    return 'API temporarily unavailable. Try again in a few seconds.';
  }

  // Fallback
  return msg.slice(0, 200);
}
