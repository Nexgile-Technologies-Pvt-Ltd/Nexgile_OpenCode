/**
 * LLM Connections
 *
 * Named provider configurations that users can add, configure, and switch between.
 * Sessions lock after the first message, but can explicitly switch compatible Claude OAuth accounts.
 * Workspaces can set a default connection.
 */

// Import model types and lists from centralized registry
// NOTE: Pi SDK functions (getPiModelsForAuthProvider, getAllPiModels) are NOT imported
// here because @earendil-works/pi-ai transitively pulls in @aws-sdk which uses Node.js
// `stream` module — breaking the Vite renderer build. Instead, Pi model resolution is
// injected at app startup via registerPiModelResolver().
import {
  type ModelDefinition,
  ANTHROPIC_MODELS,
  normalizeDeprecatedModelId,
} from './models';
import { toPiProviderId } from './pi-provider-ids.ts';
import type { CredentialManager } from '../credentials/manager.ts';
import type { ProfileModelSettings } from './profile-settings.ts';
import type { ProviderOptions } from './provider-options.ts';
import { VERTEX_DEFAULT_REGION, type FoundryConnectionConfig, type VertexConnectionConfig } from './provider-catalog.ts';
import { getRuntimeManagedSettings } from '../managed-settings/runtime.ts';
import { getAgentKeyBroker } from '../agent/key-broker.ts';
import { isModelAllowed } from '../managed-settings/match.ts';
import {
  CLAUDE_BEDROCK_ROUTING_ENV_KEYS,
  CLAUDE_FOUNDRY_ENV_KEYS,
  CLAUDE_VERTEX_ENV_KEYS,
  MANAGED_ANTHROPIC_AUTH_ENV_KEYS,
} from '../agent/connection-env-keys.ts';

// ============================================================
// Pi Model Resolver (dependency injection to avoid Pi SDK in renderer)
// ============================================================

type PiModelResolver = (piAuthProvider?: string) => ModelDefinition[];
let _piModelResolver: PiModelResolver = () => [];

/**
 * Register the Pi model resolver function.
 * Must be called from main process at app startup (before any Pi connections are used).
 * This avoids pulling @earendil-works/pi-ai into the renderer bundle.
 */
export function registerPiModelResolver(resolver: PiModelResolver): void {
  _piModelResolver = resolver;
}

/** Whether the Pi catalog lists a model as taking images (undefined: unknown). */
type PiModelImageInputResolver = (modelId: string, piAuthProvider?: string) => boolean | undefined;
let _piModelImageInputResolver: PiModelImageInputResolver = () => undefined;

/** Register the Pi catalog's image-input lookup (main process, next to {@link registerPiModelResolver}). */
export function registerPiModelImageInputResolver(resolver: PiModelImageInputResolver): void {
  _piModelImageInputResolver = resolver;
}

// ============================================================
// Types
// ============================================================

/**
 * Provider type determines which backend/SDK implementation to use.
 * This is separate from auth mechanism - a provider may support multiple auth types.
 *
 * - 'anthropic': Direct Anthropic API (api.anthropic.com) — uses Claude Agent SDK
 * - 'pi': Pi unified LLM API (20+ providers via @earendil-works/pi-ai)
 * - 'pi_compat': Pi with custom endpoint (Ollama, self-hosted models, Anthropic-compat endpoints)
 *
 * Legacy values (bedrock, vertex, anthropic_compat) are migrated on startup
 * by migrateLegacyProviderTypes() in storage.ts.
 */
export type LlmProviderType =
  | 'anthropic'
  | 'pi'
  | 'pi_compat';

/**
 * @deprecated Use LlmProviderType instead. Kept for migration compatibility.
 */
export type LlmConnectionType = 'anthropic' | 'openai' | 'openai-compat';

/**
 * Authentication mechanism for the connection.
 * Determines the UI pattern, credential storage format, and how credentials are passed.
 *
 * Simple token auth:
 * - 'api_key': Single API key field, fixed endpoint known
 * - 'api_key_with_endpoint': API key + custom endpoint URL fields
 * - 'bearer_token': Single bearer token (different header than API key)
 *
 * OAuth flows (browser redirect):
 * - 'oauth': Browser OAuth flow, provider determined by providerType
 *
 * Cloud provider auth:
 * - 'iam_credentials': AWS-style (Access Key + Secret Key + Region)
 * - 'service_account_file': GCP-style JSON file upload
 * - 'environment': Auto-detect from environment variables
 *
 * No auth:
 * - 'none': No authentication required (local models like Ollama)
 */
export type LlmAuthType =
  | 'api_key'
  | 'api_key_with_endpoint'
  | 'oauth'
  | 'iam_credentials'
  | 'bearer_token'
  | 'service_account_file'
  | 'environment'
  | 'none';

/**
 * Ownership mode for a connection's model list.
 * - automaticallySyncedFromProvider: provider defaults are synced automatically.
 * - userDefined3Tier: user-picked Best/Balanced/Fast list is preserved.
 */
export type ModelSelectionMode = 'automaticallySyncedFromProvider' | 'userDefined3Tier';

/**
 * Protocol for custom API endpoints.
 * Determines which streaming adapter the Pi SDK uses for requests.
 */
export type CustomEndpointApi = 'openai-completions' | 'anthropic-messages';

/**
 * Custom endpoint protocol config.
 * Set when user configures an arbitrary API endpoint (Ollama, DashScope, vLLM, etc.).
 */
export interface CustomEndpointConfig {
  api: CustomEndpointApi;
  /** Explicit capability hint for arbitrary endpoints — never guessed automatically. */
  supportsImages?: boolean;
  /**
   * Output-token cap for every model on this endpoint (positive integer; default 8192).
   * Pi also bounds compaction summaries by it, so raise it when long sessions fail
   * to compact. Must not exceed what the server accepts.
   */
  maxTokens?: number;
  /**
   * Extra HTTP headers on every request (PRV-01 provider presets, e.g. Requesty's
   * `HTTP-Referer`/`X-Title` or Unbound's `X-Unbound-Metadata`).
   */
  headers?: Record<string, string>;
  /**
   * LM Studio speculative decoding (PRV-01): a draft model of the same family, sent
   * as `draft_model` with every chat request.
   */
  draftModel?: string;
  /**
   * OpenAI Compatible "Use custom Host header" (PRV-02): sent as the `Host` header
   * with every request, for gateways that route by host name.
   */
  hostHeader?: string;
  /**
   * OpenAI Compatible reasoning toggle (PRV-02): the endpoint's models take a
   * reasoning effort, sent as `reasoning_effort` from the session's thinking level.
   */
  reasoning?: boolean;
  /** Ollama context window size (PRV-02), sent as `options.num_ctx` (minimum 128). */
  numCtx?: number;
}

/**
 * A custom endpoint model as the Pi backend registers it: a bare id, or an id with
 * the capabilities and prices it is known to have (PRV-01 catalog models).
 */
export type CustomEndpointModel = string | {
  id: string;
  contextWindow?: number;
  supportsImages?: boolean;
  maxTokens?: number;
  /** USD per million tokens. */
  cost?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
};

/**
 * The one mapping from a connection model to what the Pi backend registers for a
 * custom endpoint. Used when a session starts and when its connection changes, so
 * both send the same fields (explicit `supportsImages: false` included).
 */
export function toCustomEndpointModel(model: ModelDefinition | string): CustomEndpointModel {
  if (typeof model === 'string') return model;
  const supportsImages = typeof model.supportsImages === 'boolean' ? model.supportsImages : undefined;
  const entry = {
    id: model.id,
    ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}),
    ...(supportsImages !== undefined ? { supportsImages } : {}),
    ...(model.maxOutputTokens ? { maxTokens: model.maxOutputTokens } : {}),
    ...(model.pricing ? {
      cost: {
        input: model.pricing.input,
        output: model.pricing.output,
        ...(model.pricing.cacheRead !== undefined ? { cacheRead: model.pricing.cacheRead } : {}),
        ...(model.pricing.cacheWrite !== undefined ? { cacheWrite: model.pricing.cacheWrite } : {}),
      },
    } : {}),
  };
  return Object.keys(entry).length > 1 ? entry : model.id;
}

/**
 * Per-connection behavior when the user sends a message while the agent is
 * still streaming/processing a previous turn.
 *
 * - 'steer': Try to deliver the message into the in-flight turn (Pi's native
 *   `.steer()` or Claude's PreToolUse `additionalContext` hook). Falls back to
 *   abort+queue when the backend can't steer.
 * - 'queue': Hold the message; let the current turn finish naturally; replay
 *   as a new turn afterwards. No abort, no destructive interruption.
 *
 * Default is per-`providerType` via {@link defaultMidStreamBehavior}; reads
 * everywhere should go through {@link resolveMidStreamBehavior} so connections
 * created before this field existed still pick up the right default.
 */
export type MidStreamBehavior = 'steer' | 'queue';

/**
 * LLM Connection configuration.
 * Stored in config.llmConnections array.
 */
export interface LlmConnection {
  /** URL-safe identifier (e.g., 'anthropic-api', 'ollama-local') */
  slug: string;

  /** Display name shown in UI (e.g., 'Anthropic (API Key)', 'Ollama') */
  name: string;

  /** Provider type determines backend/SDK implementation */
  providerType: LlmProviderType;

  /**
   * @deprecated Use providerType instead. Kept for migration compatibility.
   * Will be removed in a future version.
   */
  type?: LlmConnectionType;

  /** Custom base URL (required for *_compat providers, optional override for others) */
  baseUrl?: string;

  /** Authentication mechanism */
  authType: LlmAuthType;

  /** Override available models (for custom endpoints that don't support model listing) */
  models?: Array<ModelDefinition | string>;

  /** Default model for this connection */
  defaultModel?: string;

  /**
   * Ownership mode for the model list.
   * - automaticallySyncedFromProvider: provider defaults are kept in sync.
   * - userDefined3Tier: preserve user-selected Best/Balanced/Fast list.
   */
  modelSelectionMode?: ModelSelectionMode;

  /**
   * Pi auth provider name (e.g., 'anthropic', 'openai', 'github-copilot').
   * Determines which provider credential Pi SDK uses for LLM calls.
   * Only relevant for 'pi' providerType connections.
   */
  piAuthProvider?: string;

  /**
   * Custom endpoint protocol config.
   * Set when user configures an arbitrary API endpoint (Ollama, DashScope, vLLM, etc.).
   * Determines which streaming adapter the Pi SDK uses for requests.
   */
  customEndpoint?: CustomEndpointConfig;

  /**
   * Behavior when the user sends a message while the agent is still streaming.
   * Optional for backward compat with config.json from before this field existed —
   * read via {@link resolveMidStreamBehavior} which falls back to a per-provider
   * default ({@link defaultMidStreamBehavior}).
   */
  midStreamBehavior?: MidStreamBehavior;

  // --- Configuration profile (PRV-03) ---

  /**
   * Model settings this profile carries (reasoning effort, verbosity, temperature,
   * rate limit, mistake limit, custom model info). Absent on connections saved
   * before profiles existed, which then behave exactly as before.
   */
  modelSettings?: ProfileModelSettings;

  /**
   * Slug of the profile whose sign-in this one uses. Set by "Add Profile", which
   * copies a profile without copying its secrets: the credential manager reads and
   * writes that profile's API key / OAuth tokens instead (one refresh token, so
   * rotating it never breaks the other profile). Cleared when the profile gets its
   * own credentials.
   */
  credentialsFrom?: string;

  /**
   * Provider chosen in the setup form when it is one of the PRV-01 catalog providers
   * (`provider-catalog.ts`, e.g. 'sambanova', 'lmstudio', 'vertex'). Lets the form
   * show that provider again when the connection is edited; routing itself still
   * comes from providerType, piAuthProvider, baseUrl and customEndpoint.
   */
  providerPreset?: string;

  /**
   * Provider-specific options (PRV-02): Bedrock auth extras, custom ARN, inference
   * scope, service tier, VPC endpoint, prompt caching and 1M context; OpenRouter
   * provider routing; Mistral's Codestral base URL. See `provider-options.ts`.
   */
  providerOptions?: ProviderOptions;

  /** GCP Vertex AI settings (PRV-01). A pasted credentials JSON is in the credential store. */
  vertex?: VertexConnectionConfig;

  /**
   * Microsoft Foundry settings (COW-03): Claude deployments of a Foundry resource, run by
   * the Claude Agent SDK (`providerType: 'anthropic'`). Models are deployment names. With
   * `authType: 'api_key'` the resource key is in the credential store; with `environment`
   * the SDK signs in with Microsoft Entra ID.
   */
  foundry?: FoundryConnectionConfig;

  /**
   * OAuth credentials file the connection reads its token from (Qwen Code:
   * `~/.qwen/oauth_creds.json`, written by the official Qwen client and refreshed here).
   */
  credentialsPath?: string;

  // --- Resolved Anthropic OAuth identity (issue #838) ---
  // Captured from the token-exchange response; lets the UI flag two Claude
  // connections that resolve to the same underlying account. All optional and
  // fail-soft — absent identity simply means nothing is shown.
  oauthAccountUuid?: string;
  oauthAccountEmail?: string;
  oauthOrganizationUuid?: string;
  oauthOrganizationName?: string;
  oauthProfileVerifiedAt?: number; // epoch ms

  // --- Timestamps ---

  /** Timestamp when connection was created */
  createdAt: number;

  /** Timestamp when connection was last used */
  lastUsedAt?: number;
}

/**
 * LLM Connection with authentication status.
 * Used by UI to show which connections are ready to use.
 */
export interface LlmConnectionWithStatus extends LlmConnection {
  /** Whether the connection has valid credentials */
  isAuthenticated: boolean;

  /** Error message if authentication check failed */
  authError?: string;

  /** Whether this is the global default connection */
  isDefault?: boolean;
}

// ============================================================
// Helpers
// ============================================================

/**
 * Returns true when `modelId` must NOT be used as the mini/summarization model
 * given the current auth flavor.
 *
 * - `codex-mini-latest` is always denied (Pi SDK rejects it outright).
 * - When `piAuthProvider === 'openai-codex'` (ChatGPT Plus/Pro OAuth or
 *   ChatGPT-JWT API key), all `*codex-mini*` variants (e.g. `gpt-5.1-codex-mini`)
 *   are denied — the ChatGPT backend refuses them with: "The '<model>' model is
 *   not supported when using Codex with a ChatGPT account."
 *   A regular OpenAI API key uses provider `'openai'`, which is unaffected.
 */
export function isDeniedMiniModelId(modelId: string, piAuthProvider?: string): boolean {
  const bare = modelId.startsWith('pi/') ? modelId.slice(3) : modelId;
  if (bare === 'codex-mini-latest') return true;
  if (piAuthProvider === 'openai-codex' && bare.includes('codex-mini')) return true;
  return false;
}

/**
 * Get the mini/utility model ID for a connection.
 * Provider-aware search:
 *   - Anthropic: find any model with "haiku" in its id/name
 *   - Pi: find any model with "mini" or "flash" in its id/name
 *   - Otherwise: last model in the list
 *
 * Auth-flavor-aware: skips models that the user's `piAuthProvider` would reject
 * (e.g. `gpt-5.1-codex-mini` under ChatGPT-account auth). See
 * {@link isDeniedMiniModelId}.
 *
 * Used for mini agent, title generation, and mini completions.
 */
export function getMiniModel(
  connection: Pick<LlmConnection, 'models' | 'providerType' | 'piAuthProvider'>,
): string | undefined {
  return findSmallModel(connection);
}

/**
 * The model for utility calls (titles, summaries, call_llm without a model,
 * the Claude CLI's own small-model calls): the connection's mini model, else
 * its default model. With an organization model allow-list (managed settings,
 * issue #79) only an allowed model is returned: the mini model, the default
 * model or the session's model, in that order, else undefined.
 */
export function getUtilityModel(
  connection: Pick<LlmConnection, 'models' | 'providerType' | 'piAuthProvider' | 'defaultModel'>,
  sessionModel?: string | null,
): string | undefined {
  const managed = getRuntimeManagedSettings();
  const mini = getMiniModel(connection);
  if (!managed.allowedModels) return mini ?? connection.defaultModel;
  return [mini, connection.defaultModel, sessionModel ?? undefined]
    .find((model): model is string => !!model && isModelAllowed(managed, model));
}

/**
 * The model a session on this connection should use when the organization's
 * allow-list (managed settings, issue #79) excludes the one it would pick: the
 * connection's default model when allowed, else its first allowed model.
 * Undefined when it lists none (or there is no allow-list and no default).
 */
export function getAllowedConnectionModel(
  connection: Pick<LlmConnection, 'models' | 'defaultModel'>,
): string | undefined {
  const managed = getRuntimeManagedSettings();
  if (connection.defaultModel && isModelAllowed(managed, connection.defaultModel)) return connection.defaultModel;
  const first = (connection.models ?? []).map(m => typeof m === 'string' ? m : m.id).find(id => isModelAllowed(managed, id));
  return first;
}

/**
 * Whether a connection is signed in with a claude.ai account (Anthropic OAuth).
 * claude.ai features such as Claude artifacts need one; an API key has no
 * claude.ai account behind it.
 */
export function isClaudeAccountConnection(connection: Pick<LlmConnection, 'providerType' | 'authType'>): boolean {
  return connection.providerType === 'anthropic' && connection.authType === 'oauth';
}

/**
 * Whether a started chat on `current` may move to `target` (OSS #1155). Only the
 * credentials may change, never the backend, endpoint, billing mode or model: both are
 * Claude subscription sign-ins on Anthropic's own API, the target lists the chat's model,
 * and they aren't known to be the same account and organization (nothing would change).
 */
export function canSwitchClaudeAccount(
  current: LlmConnection | null | undefined,
  target: LlmConnection,
  model: string,
): boolean {
  return !!current && !!model && current.slug !== target.slug
    && isClaudeAccountConnection(current) && isClaudeAccountConnection(target)
    && !current.baseUrl && !target.baseUrl
    && !isSameClaudeIdentity(current, target)
    && (target.models ?? ANTHROPIC_MODELS).some(entry => (typeof entry === 'string' ? entry : entry.id) === model);
}

function isSameClaudeIdentity(
  a: Pick<LlmConnection, 'oauthAccountUuid' | 'oauthOrganizationUuid'>,
  b: Pick<LlmConnection, 'oauthAccountUuid' | 'oauthOrganizationUuid'>,
): boolean {
  return !!a.oauthAccountUuid && a.oauthAccountUuid === b.oauthAccountUuid
    && !!a.oauthOrganizationUuid && a.oauthOrganizationUuid === b.oauthOrganizationUuid;
}

/**
 * The connection "Publish as Claude artifact" runs on: the default connection
 * when it is a claude.ai account, else the first one. Shared by the Pages
 * button (visibility) and the publish handler (execution).
 */
export function findClaudeArtifactConnection<T extends Pick<LlmConnection, 'slug' | 'providerType' | 'authType'>>(
  connections: readonly T[],
  defaultSlug?: string | null,
): T | undefined {
  return connections.find(c => c.slug === defaultSlug && isClaudeAccountConnection(c))
    ?? connections.find(isClaudeAccountConnection);
}

/**
 * Get the summarization model ID for a connection.
 * Same provider-aware logic as getMiniModel(), but separate
 * so summarization and mini agent models can diverge independently.
 *
 * Used for response summarization and API tool summarization.
 */
export function getSummarizationModel(
  connection: Pick<LlmConnection, 'models' | 'providerType' | 'piAuthProvider'>,
): string | undefined {
  return findSmallModel(connection);
}

/**
 * Provider-aware small model resolution.
 * Shared implementation for getMiniModel() and getSummarizationModel().
 *
 *   - Pi: the best entry of PI_PREFERRED_MINI_MODELS for the auth provider
 *   - Anthropic: find "haiku"
 *   - Pi: find "mini" or "flash"
 *   - Otherwise: last model in the list
 *
 * Skips models denied by {@link isDeniedMiniModelId} for the connection's
 * auth flavor.
 */
function findSmallModel(
  connection: Pick<LlmConnection, 'models' | 'providerType' | 'piAuthProvider'>,
): string | undefined {
  if (!connection.models || connection.models.length === 0) return undefined;

  const toId = (m: ModelDefinition | string) => typeof m === 'string' ? m : m.id;

  const toSearchStr = (m: ModelDefinition | string) =>
    typeof m === 'string' ? m.toLowerCase() : `${m.id} ${m.name} ${m.shortName}`.toLowerCase();

  // Models the organization's allow-list (managed settings, issue #79) excludes are never picked.
  const managed = getRuntimeManagedSettings();
  const isAllowedModel = (m: ModelDefinition | string): boolean =>
    !isDeniedMiniModelId(toId(m), connection.piAuthProvider) && isModelAllowed(managed, toId(m));

  // Explicit per-provider utility models first (Pi connections; the tables use Pi SDK ids)
  const preferredMini = (isPiProvider(connection.providerType) && connection.piAuthProvider
    && PI_PREFERRED_MINI_MODELS[toPiProviderId(connection.piAuthProvider)]) || [];
  const preferredId = findPreferredModelId(connection.models.filter(isAllowedModel).map(m => ({ id: toId(m) })), preferredMini);
  if (preferredId) return preferredId;

  // Provider-aware keyword search
  const keywords: string[] = [];

  if (isAnthropicProvider(connection.providerType)) {
    keywords.push('haiku');
  } else if (isPiProvider(connection.providerType)) {
    keywords.push('mini', 'flash');
  } else {
    // Aggregator providers (copilot, etc.) — try all common small-model keywords
    keywords.push('mini', 'haiku', 'flash');
  }

  if (keywords.length > 0) {
    // Whole tokens only: a substring match made every Gemini model "mini" (ge-mini).
    const hasKeyword = (searchStr: string) =>
      keywords.some(k => new RegExp(`(^|[^a-z])${k}([^a-z]|$)`).test(searchStr));
    const match = connection.models.find(m => isAllowedModel(m) && hasKeyword(toSearchStr(m)));
    if (match) {
      return toId(match);
    }
  }

  // Fallback: last allowed model in the list, otherwise final entry.
  const fallback = [...connection.models].reverse().find(isAllowedModel);
  if (fallback) return toId(fallback);
  // Nothing the organization allows: no small model (callers fall back to the session's model).
  if (managed.allowedModels) return undefined;
  return toId(connection.models[connection.models.length - 1]!);
}

/**
 * Generate a URL-safe slug from a display name.
 * @param name - Display name to convert
 * @returns URL-safe slug
 */
export function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Check if a slug is valid (URL-safe, non-empty).
 * @param slug - Slug to validate
 * @returns true if valid
 */
export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/.test(slug);
}

/**
 * Get credential key for an LLM connection.
 * Format: llm::{slug}::{credentialType}
 *
 * @param slug - Connection slug
 * @param credentialType - Type of credential ('api_key' or 'oauth_token')
 * @returns Credential key string
 */
export function getLlmCredentialKey(slug: string, credentialType: 'api_key' | 'oauth_token'): string {
  return `llm::${slug}::${credentialType}`;
}

/**
 * Credential storage type for each auth mechanism.
 */
export type LlmCredentialStorageType =
  | 'api_key'           // Single token stored as value
  | 'oauth_token'       // OAuth tokens (access, refresh, expiry)
  | 'iam_credentials'   // AWS-style (accessKeyId, secretAccessKey, region)
  | 'service_account'   // JSON file contents
  | null;               // No storage needed (environment or none)

/**
 * Map LlmAuthType to credential storage type.
 * Determines how credentials are stored in the credential manager.
 *
 * @param authType - LLM auth type
 * @returns Credential storage type or null if no credential storage needed
 */
export function authTypeToCredentialStorageType(authType: LlmAuthType): LlmCredentialStorageType {
  switch (authType) {
    case 'api_key':
    case 'api_key_with_endpoint':
    case 'bearer_token':
      return 'api_key';
    case 'oauth':
      return 'oauth_token';
    case 'iam_credentials':
      return 'iam_credentials';
    case 'service_account_file':
      return 'service_account';
    case 'environment':
    case 'none':
      return null;
  }
}

/**
 * @deprecated Use authTypeToCredentialStorageType instead.
 * Kept for backwards compatibility during migration.
 */
export function authTypeToCredentialType(authType: LlmAuthType): 'api_key' | 'oauth_token' | null {
  const storageType = authTypeToCredentialStorageType(authType);
  if (storageType === 'api_key' || storageType === 'oauth_token') {
    return storageType;
  }
  return null;
}

/**
 * Check if an auth type requires a custom endpoint URL.
 * @param authType - LLM auth type
 * @returns true if endpoint URL field should be shown in UI
 */
export function authTypeRequiresEndpoint(authType: LlmAuthType): boolean {
  return authType === 'api_key_with_endpoint';
}

/**
 * Check if a provider type is a "compat" provider.
 * Compat providers use custom endpoints and require explicit model lists.
 * @param providerType - Provider type to check
 * @returns true if this is a compat provider (pi_compat)
 */
export function isCompatProvider(providerType: LlmProviderType): boolean {
  return providerType === 'pi_compat';
}

/**
 * Check if a provider type uses the Anthropic Claude Agent SDK.
 * Only direct Anthropic API connections use the Claude SDK.
 * @param providerType - Provider type to check
 * @returns true if this provider uses the Anthropic SDK
 */
export function isAnthropicProvider(providerType: LlmProviderType): boolean {
  return providerType === 'anthropic';
}

/**
 * Check if a connection points to a local model runtime (loopback URL).
 */
export function isLocalConnection(conn: Pick<LlmConnection, 'baseUrl'>): boolean {
  if (!conn.baseUrl?.trim()) return false;
  try {
    const hostname = new URL(conn.baseUrl.trim()).hostname;
    const h = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '::1';
  } catch {
    return false;
  }
}

/**
 * Check if a provider type uses Pi unified API.
 * @param providerType - Provider type to check
 * @returns true if this provider uses Pi
 */
export function isPiProvider(providerType: LlmProviderType): boolean {
  return providerType === 'pi' || providerType === 'pi_compat';
}

/**
 * Default mid-stream send behavior for a given provider type.
 *
 * - 'anthropic' → 'queue': Claude's emulated steer (PreToolUse hook injection)
 *   has a real failure mode — if no tool fires before the turn ends, the steer
 *   becomes `steer_undelivered` and gets re-queued anyway, paying for the
 *   original turn's tokens for nothing. Default to queue for predictability.
 * - 'pi' / 'pi_compat' → 'steer': Pi's native `.steer()` is non-destructive
 *   (delivers after the current tool finishes, keeps full context). No
 *   downside to defaulting to immediate steering.
 */
export function defaultMidStreamBehavior(providerType: LlmProviderType): MidStreamBehavior {
  return providerType === 'anthropic' ? 'queue' : 'steer';
}

/**
 * Read the effective mid-stream behavior for a connection.
 *
 * Single source of truth — every call site that needs to decide steer-vs-queue
 * should go through here so legacy connections (created before the field
 * existed) and connections with corrupt/unexpected values fall through to the
 * provider-appropriate default.
 */
export function resolveMidStreamBehavior(
  connection: Pick<LlmConnection, 'midStreamBehavior' | 'providerType'>,
): MidStreamBehavior {
  if (connection.midStreamBehavior === 'steer' || connection.midStreamBehavior === 'queue') {
    return connection.midStreamBehavior;
  }
  return defaultMidStreamBehavior(connection.providerType);
}

/**
 * Return a new LlmConnection with the given model's `supportsImages` override set.
 *
 * Centralizes the string-vs-object normalization for `connection.models[]`:
 *   - string entry → promoted to `{ id, name, shortName, supportsImages: enabled }`
 *   - object entry → only `supportsImages` is updated
 *   - model not in array → connection returned unchanged (defensive)
 *
 * Pure function — does not mutate the input. Storage round-trip is handled
 * upstream via `saveLlmConnection`. The stored object form for custom-endpoint
 * models is `{ id, name?, shortName?, contextWindow?, supportsImages? }`
 * (passthrough-validated by the storage schema). `name` and `shortName` default
 * to the model's `id` when promoting so that downstream renderer surfaces that
 * read `m.name` (the trigger button display, picker row labels) keep showing a
 * label after the toggle promotes a string entry. The `ModelDefinition` cast
 * matches the existing shape produced by `ApiKeyInput.tsx` and the Pi driver.
 */
export function setModelSupportsImages(
  connection: LlmConnection,
  modelId: string,
  enabled: boolean,
): LlmConnection {
  if (!connection.models) return connection;
  const idOf = (m: ModelDefinition | string) => (typeof m === 'string' ? m : m.id);
  const idx = connection.models.findIndex(m => idOf(m) === modelId);
  if (idx === -1) return connection;

  const entry = connection.models[idx]!;
  const nextEntry =
    typeof entry === 'string'
      ? { id: entry, name: entry, shortName: entry, supportsImages: enabled }
      : { ...entry, supportsImages: enabled };

  const nextModels = connection.models.slice();
  nextModels[idx] = nextEntry as ModelDefinition;
  return { ...connection, models: nextModels };
}

/**
 * Resolve whether a given model on a connection accepts image input.
 *
 * For `pi_compat` (custom-endpoint) connections this mirrors the precedence used
 * by Pi's `buildCustomEndpointModelDef`:
 *   per-model `supportsImages` override
 *   ?? connection-level `customEndpoint.supportsImages` default
 *   ?? false
 *
 * For non-`pi_compat` connections the renderer doesn't own the catalog — Pi SDK's
 * bundled provider definitions and Anthropic's API do. This helper conservatively
 * returns `true` there (we don't know better; the upstream decides). The
 * pre-flight banner gates on `pi_compat` separately, so this just reports what
 * the renderer can know with confidence.
 */
export function modelSupportsImages(
  connection: Pick<LlmConnection, 'providerType' | 'models' | 'customEndpoint'>,
  modelId: string,
): boolean {
  if (!isCompatProvider(connection.providerType)) return true;

  const entry = connection.models?.find(m =>
    (typeof m === 'string' ? m : m.id) === modelId,
  );
  if (entry && typeof entry !== 'string' && typeof entry.supportsImages === 'boolean') {
    return entry.supportsImages;
  }
  return connection.customEndpoint?.supportsImages ?? false;
}

/**
 * What the provider's own model catalog says about image input for a built-in Pi connection's
 * model: false for a model listed as text-only (e.g. DeepSeek V4 Pro), true for one listed with
 * images, undefined when unknown (other providers, a model the catalog does not list). Custom
 * endpoints use {@link modelSupportsImages} instead.
 */
export function catalogModelSupportsImages(
  connection: Pick<LlmConnection, 'providerType' | 'piAuthProvider'>,
  modelId: string,
): boolean | undefined {
  if (connection.providerType !== 'pi') return undefined;
  try {
    return _piModelImageInputResolver(modelId.startsWith('pi/') ? modelId.slice(3) : modelId, connection.piAuthProvider);
  } catch {
    return undefined;
  }
}

/**
 * Get the default model list for a provider type from the registry.
 * For *_compat providers, returns empty array - those should use connection.models instead.
 *
 * @param providerType - Provider type
 * @param piAuthProvider - Optional Pi auth provider for filtering Pi models
 * @returns Model list from registry, or empty array for compat providers
 */
export function getModelsForProviderType(providerType: LlmProviderType, piAuthProvider?: string): ModelDefinition[] {
  // Compat providers require explicit model lists from the connection
  if (isCompatProvider(providerType)) {
    return [];
  }

  // Pi: fetch models via registered resolver (avoids Pi SDK import in renderer),
  // in Craft's preference order
  if (providerType === 'pi') {
    return sortPiModelsByPreference(_piModelResolver(piAuthProvider), piAuthProvider);
  }

  // Anthropic uses Claude models with bare Anthropic IDs.
  return ANTHROPIC_MODELS;
}

/**
 * Get the default model list for a connection's provider type.
 * Unlike getModelsForProviderType(), this handles compat providers by returning
 * the appropriate compat-prefixed model IDs instead of an empty array.
 *
 * Use this whenever you need to populate or backfill a connection's models.
 *
 * @param providerType - Provider type from the connection
 * @param piAuthProvider - Optional Pi auth provider for filtering Pi models
 * @returns Default model list (ModelDefinition[] for standard, string[] for compat)
 */
/** OpenAI's models on its own API and on Azure, newest first (see PI_PREFERRED_DEFAULTS). */
const OPENAI_PREFERRED_MODELS: string[] = ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.2-astra', 'gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5', 'gpt-5.4', 'gpt-5.2', 'gpt-5.1'];

/**
 * Preferred default model IDs per Pi auth provider.
 * The Pi SDK returns models in arbitrary order (alphabetical by ID), which means
 * deprecated models like claude-3-5-haiku-20241022 can end up first.
 * This map ensures getDefaultModelForConnection() picks a modern, capable model,
 * and orders the model lists Craft stores (sortPiModelsByPreference), so it is also
 * the order of the model menu: keep a provider's current generation together.
 *
 * Format: bare model IDs (without pi/ prefix). Matched against pi/{id} or pi/{id}-*.
 */
export const PI_PREFERRED_DEFAULTS: Record<string, string[]> = {
  // TODO(opus-4.6-sunset): drop 'claude-opus-4-6' from anthropic and amazon-bedrock
  // when Opus 4.6 is deprecated.
  // Opus 5.6 (in the Pi catalog since SDK 1.11.0) is the default for new
  // connections, matching the Claude Agent SDK path; older Opus generations follow.
  anthropic: ['claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-fable-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-sonnet-4-6', 'claude-haiku-5-5', 'claude-haiku-4-5'],
  // The newest Astra is the default for new connections, on the API-key and the
  // ChatGPT-account (openai-codex) flows alike: GPT-6.3 Astra since Pi 1.11.0 (same
  // price as GPT-6.2 Astra), then GPT-6.2 Sol, then the previous generations.
  openai: OPENAI_PREFERRED_MODELS,
  // Azure deployments are named by the customer; the list mirrors OpenAI's.
  azure: OPENAI_PREFERRED_MODELS,
  'openai-codex': ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.2-astra', 'gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5'],
  // Gemini Helium leads because an API key without billing can call it. Gemini Neon and
  // Carbon are stronger but have no free tier, so as the default they would fail the
  // connection test of every free AI Studio key. Preview models stay unranked.
  google: ['gemini-helium', 'gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash'],
  // Google Cloud projects are always billed, and the Pi catalog lists no Helium there.
  'google-vertex': ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash'],
  // Pi 0.86.0 replaced the retired `deepseek-v4-flash` alias (and the experimental
  // vision variant) with `deepseek-flash`; stored ids migrate via DEPRECATED_MODEL_REPLACEMENTS.
  deepseek: ['deepseek-v4-pro', 'deepseek-flash'],
  // Moonshot retires the whole K2 series at the end of December 2026.
  moonshotai: ['kimi-k3.1-pro', 'kimi-k3', 'kimi-k3.1-pro-highspeed'],
  'moonshotai-cn': ['kimi-k3.1-pro', 'kimi-k3', 'kimi-k3.1-pro-highspeed'],
  'kimi-coding': ['k3.1-pro', 'k3', 'k3.1-pro-highspeed', 'k3-256k', 'kimi-for-coding'],
  xai: ['grok-4.7', 'grok-4.6', 'grok-4.5', 'grok-4.3'],
  zai: ['glm-5.4', 'glm-5.3', 'glm-5.3-flash'],
  'zai-coding-cn': ['glm-5.4', 'glm-5.3', 'glm-5.3-flash'],
  // The catalog also lists DeepSeek-Flash on MiniMax's own endpoint, first in the alphabet.
  minimax: ['MiniMax-M4', 'MiniMax-M4-Highspeed', 'MiniMax-M3.1-Flash', 'MiniMax-M3'],
  'minimax-cn': ['MiniMax-M4', 'MiniMax-M4-Highspeed', 'MiniMax-M3.1-Flash', 'MiniMax-M3'],
  mistral: ['mistral-large-4', 'mistral-medium-latest', 'mistral-5-flash', 'mistral-5-nano', 'mistral-small-latest', 'codestral-latest'],
  // Copilot's catalog writes Claude versions with dots (claude-sonnet-5.6). Sonnet 5.6 is on
  // every Copilot plan; Opus 5.6 needs Pro+ or higher, so it is listed but not the default.
  'github-copilot': ['claude-sonnet-5.6', 'claude-sonnet-5.5', 'claude-opus-5.6', 'claude-opus-5.5', 'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'claude-haiku-5.5', 'claude-haiku-4.5'],
  // Bedrock refuses Opus 5.6 until the AWS account turns on its data retention mode, so
  // Opus 5.5 stays the default there and 5.6 comes right after it.
  'amazon-bedrock': ['claude-opus-5-5', 'claude-opus-5-6', 'claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-sonnet-4-6', 'claude-haiku-5-5', 'claude-haiku-4-5'],
  // Cloudflare AI Gateway proxies Anthropic, OpenAI and Workers AI; Claude first.
  'cloudflare-ai-gateway': ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2', 'claude-fable-5-1', 'gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'claude-haiku-5-5', 'claude-haiku-4-5'],
  // Catalogs of many labs: the current model of each, so a new connection does not start with
  // whatever is first in the alphabet or most expensive.
  openrouter: ['anthropic/claude-opus-5.6', 'anthropic/claude-sonnet-5.6', 'openai/gpt-6.3-astra', 'openai/gpt-6.2-sol', 'google/gemini-4-neon', 'google/gemini-helium', 'moonshotai/kimi-k3.1-pro', 'z-ai/glm-5.4', 'x-ai/grok-4.7', 'minimax/minimax-m4', 'deepseek/deepseek-v4-pro', 'anthropic/claude-haiku-5.5'],
  'vercel-ai-gateway': ['anthropic/claude-opus-5.6', 'anthropic/claude-sonnet-5.6', 'openai/gpt-6.3-astra', 'openai/gpt-6.2-sol', 'google/gemini-4-neon', 'google/gemini-helium', 'moonshotai/kimi-k3.1-pro', 'zai/glm-5.4', 'spacexai/grok-4.7', 'minimax/minimax-m4', 'deepseek/deepseek-v4-pro', 'anthropic/claude-haiku-5.5'],
  huggingface: ['moonshotai/Kimi-K3.1-Pro', 'zai-org/GLM-5.3', 'deepseek-ai/DeepSeek-V4.1-Flash-1214', 'MiniMaxAI/MiniMax-M3.1-Flash', 'mistralai/Mistral-Large-4-1T-A52B', 'openai/gpt-oss-120b'],
  groq: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
  cerebras: ['gpt-oss-120b', 'qwen-3.8-27b', 'inkling-2-small'],
};

/**
 * Utility (mini) models per Pi auth provider, best first, for titles, summaries
 * and `call_llm`. Consulted before findSmallModel's keyword search: tier names
 * such as OpenAI's "luna" carry no "mini"/"flash", and the keyword-less fallback
 * (the last model in the list) lands on whatever the catalog appended last —
 * `gpt-6.1-sol` ($2/$10 per M tokens) for ChatGPT accounts after Pi 1.1.0, where
 * `gpt-6-luna` costs $0.10/$0.50. Same id format and matching as
 * PI_PREFERRED_DEFAULTS. A model the account cannot use is retried against other
 * candidates by the subprocess (`pi-agent-server/src/mini-model-query.ts`).
 */
export const PI_PREFERRED_MINI_MODELS: Record<string, string[]> = {
  openai: ['gpt-6-luna', 'gpt-5.6-luna', 'gpt-5.4-mini'],
  azure: ['gpt-6-luna', 'gpt-5.6-luna', 'gpt-5.4-mini'],
  'openai-codex': ['gpt-6-luna', 'gpt-5.6-luna'],
  anthropic: ['claude-haiku-5-5', 'claude-haiku-4-5'],
  'amazon-bedrock': ['claude-haiku-5-5', 'claude-haiku-4-5'],
  google: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  'google-vertex': ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  'github-copilot': ['gpt-6-luna', 'claude-haiku-5.5', 'gpt-5.6-luna', 'claude-haiku-4.5'],
  // Moonshot has no small K3 model; K3.1 Pro is cheaper than K3. K2.6 serves old lists until its shutdown.
  moonshotai: ['kimi-k3.1-pro', 'kimi-k3', 'kimi-k2.6'],
  'moonshotai-cn': ['kimi-k3.1-pro', 'kimi-k3', 'kimi-k2.6'],
  zai: ['glm-5.3-flash'],
  'zai-coding-cn': ['glm-5.3-flash'],
  minimax: ['MiniMax-M3.1-Flash', 'MiniMax-M3'],
  'minimax-cn': ['MiniMax-M3.1-Flash', 'MiniMax-M3'],
  mistral: ['mistral-5-nano', 'mistral-5-flash', 'mistral-small-latest'],
  'cloudflare-ai-gateway': ['claude-haiku-5-5', 'gpt-6-luna', 'claude-haiku-4-5', 'gpt-5.6-luna'],
  openrouter: ['openai/gpt-6-luna', 'anthropic/claude-haiku-5.5', 'google/gemini-3.5-flash-lite'],
  'vercel-ai-gateway': ['openai/gpt-6-luna', 'anthropic/claude-haiku-5.5', 'google/gemini-3.5-flash-lite'],
  groq: ['openai/gpt-oss-20b'],
};

/**
 * The model of `models` that comes first in a preferred list, or undefined when none is in it.
 * Of the variants that share a rank (`gpt-6.3-astra`, `gpt-6.3-astra-fast`) the plain id wins,
 * whatever the order of `models`.
 */
export function findPreferredModelId(models: readonly { id: string }[], preferred: readonly string[] | undefined): string | undefined {
  if (!preferred?.length) return undefined;
  let best: { id: string; rank: number } | undefined;
  for (const { id } of models) {
    const rank = preferredModelRank(id, preferred);
    if (rank < 0) continue;
    if (!best || rank < best.rank || (rank === best.rank && id.length < best.id.length)) best = { id, rank };
  }
  return best?.id;
}

/**
 * Index of a model id in a preferred list (bare ids, `pi/` optional, `{id}-*`
 * snapshots and Bedrock inference profiles match their bare id), or -1.
 */
export function preferredModelRank(id: string, preferred: readonly string[]): number {
  const bare = id.startsWith('pi/') ? id.slice(3) : id
  // Deprecated IDs normalize to their replacement for stored-config migration.
  // Rank them as unranked: fromBedrockNativeId() applies the same normalization,
  // and letting a retired snapshot (e.g. claude-opus-4-5-20251101) inherit its
  // replacement's rank made the stable sort pick it as the connection default.
  if (normalizeDeprecatedModelId(bare) !== bare) return -1
  const matchIndex = (candidate: string): number =>
    preferred.findIndex(p => candidate === p || candidate.startsWith(`${p}-`))
  const direct = matchIndex(bare)
  if (direct >= 0) return direct
  // Bedrock: reverse-map the native inference-profile ID to bare, then match
  const reversed = fromBedrockNativeId(bare)
  return reversed !== bare ? matchIndex(reversed) : -1
}

/**
 * Pi models in Craft's order for the provider: PI_PREFERRED_DEFAULTS first, the rest in
 * the catalog's order (alphabetical, which would put a mini model like gpt-5.6-luna
 * first). Every path that stores a Pi connection's models goes through it (new
 * connections, the startup backfill, the background model refresh), because a
 * connection whose default model is gone falls back to the first one.
 *
 * Bedrock models come as inference profiles (pi/us.anthropic.claude-opus-4-8) and are
 * matched through the reverse Bedrock mapping (see preferredModelRank).
 */
export function sortPiModelsByPreference<T extends { id: string }>(models: readonly T[], piAuthProvider?: string): T[] {
  const preferred = (piAuthProvider && PI_PREFERRED_DEFAULTS[toPiProviderId(piAuthProvider)]) || [];
  if (preferred.length === 0) return [...models];
  const ids = new Set(models.map(m => m.id.startsWith('pi/') ? m.id.slice(3) : m.id));
  // A variant of a listed model (gpt-6.3-astra-healthcare, kimi-k3.1-pro-highspeed) comes after
  // every preferred model, not right behind its plain one. Unranked entries sort last, keeping the
  // SDK's catalog order.
  const rank = (id: string): number => {
    const r = preferredModelRank(id, preferred)
    if (r < 0) return 2 * preferred.length
    const bare = id.startsWith('pi/') ? id.slice(3) : id
    return bare !== preferred[r] && ids.has(preferred[r]!) ? preferred.length + r : r
  }
  return [...models].sort((a, b) => rank(a.id) - rank(b.id));
}

export function getDefaultModelsForConnection(providerType: LlmProviderType, piAuthProvider?: string): Array<ModelDefinition | string> {
  if (providerType === 'pi') {
    // Preferred models first, so getDefaultModelForConnection picks a modern model.
    return sortPiModelsByPreference(_piModelResolver(piAuthProvider), piAuthProvider);
  }
  if (providerType === 'pi_compat') return [];  // Dynamic — user specifies
  // anthropic
  return ANTHROPIC_MODELS;
}

/**
 * Get the default model ID for a connection's provider type.
 * Derived from the first entry in getDefaultModelsForConnection() — single source of truth.
 *
 * @param providerType - Provider type from the connection
 * @param piAuthProvider - Optional Pi auth provider for filtering Pi models
 * @returns Default model ID string
 */
export function getDefaultModelForConnection(providerType: LlmProviderType, piAuthProvider?: string): string {
  const models = getDefaultModelsForConnection(providerType, piAuthProvider);
  const first = models[0];
  if (!first) return '';  // Dynamic provider — no default
  return typeof first === 'string' ? first : first.id;
}

/**
 * Resolve the effective LLM connection slug from available fallbacks.
 *
 * Single source of truth for the fallback chain used everywhere in the UI:
 *   1. Explicit session connection (locked after first message)
 *   2. Workspace-level default override
 *   3. Global default (isDefault flag on a connection)
 *   4. First available connection
 *
 * @param sessionConnection  - Per-session connection slug (session.llmConnection)
 * @param workspaceDefault   - Workspace-level default connection slug
 * @param connections        - All available connections (with status metadata)
 * @returns The resolved slug, or undefined when no connections exist
 */
export function resolveEffectiveConnectionSlug(
  sessionConnection: string | undefined,
  workspaceDefault: string | undefined,
  connections: Pick<LlmConnectionWithStatus, 'slug' | 'isDefault'>[],
): string | undefined {
  return sessionConnection
    ?? workspaceDefault
    ?? connections.find(c => c.isDefault)?.slug
    ?? connections[0]?.slug
}

/**
 * Check if a session's locked connection is unavailable (deleted/removed).
 * Returns true only when a session has an explicit llmConnection that doesn't
 * match any current connection. Sessions without a stored connection (using
 * the fallback chain) are never "unavailable".
 *
 * @param sessionConnection - Per-session connection slug (session.llmConnection)
 * @param connections - All available connections
 * @returns true if the session's connection no longer exists
 */
export function isSessionConnectionUnavailable(
  sessionConnection: string | undefined,
  connections: Pick<LlmConnectionWithStatus, 'slug'>[],
): boolean {
  if (!sessionConnection) return false
  return !connections.some(c => c.slug === sessionConnection)
}

/**
 * Check if an auth type uses browser OAuth flow.
 * @param authType - LLM auth type
 * @returns true if OAuth browser flow should be triggered
 */
export function authTypeIsOAuth(authType: LlmAuthType): boolean {
  return authType === 'oauth';
}

/**
 * Check if a provider supports a given auth type.
 * Returns valid combinations for the type system.
 *
 * @param providerType - Provider type
 * @param authType - Auth type to check
 * @returns true if this is a valid combination
 */
export function isValidProviderAuthCombination(
  providerType: LlmProviderType,
  authType: LlmAuthType
): boolean {
  const validCombinations: Record<LlmProviderType, LlmAuthType[]> = {
    anthropic: ['api_key', 'oauth'],
    pi: ['api_key', 'oauth', 'iam_credentials', 'environment', 'none'],
    pi_compat: ['api_key_with_endpoint', 'none'],
  };

  return validCombinations[providerType]?.includes(authType) ?? false;
}

/**
 * Maps bare Anthropic model IDs → Bedrock cross-region inference profile IDs.
 * Uses US inference profiles (us.*) — required for on-demand throughput with
 * newer Claude models. Direct model IDs (anthropic.claude-*) are rejected
 * by Bedrock with "Retry your request with the ID or ARN of an inference profile".
 *
 * Source: Pi SDK registry (models.generated.js) — us.* variants
 */
const BEDROCK_MODEL_MAP: Record<string, string> = {
  'claude-opus-5-6': 'us.anthropic.claude-opus-5-6',
  'claude-opus-5-5': 'us.anthropic.claude-opus-5-5',
  'claude-opus-5': 'us.anthropic.claude-opus-5',
  'claude-opus-4-8': 'us.anthropic.claude-opus-4-8',
  'claude-opus-4-7': 'us.anthropic.claude-opus-4-7',
  'claude-fable-5-2': 'us.anthropic.claude-fable-5-2',
  'claude-fable-5-1': 'us.anthropic.claude-fable-5-1',
  'claude-fable-5': 'us.anthropic.claude-fable-5',
  'claude-sonnet-5-6': 'us.anthropic.claude-sonnet-5-6',
  'claude-sonnet-5-5': 'us.anthropic.claude-sonnet-5-5',
  'claude-sonnet-5': 'us.anthropic.claude-sonnet-5',
  'claude-haiku-5-5': 'us.anthropic.claude-haiku-5-5',
  'claude-sonnet-4-6': 'us.anthropic.claude-sonnet-4-6',
  'claude-haiku-4-5-20251001': 'us.anthropic.claude-haiku-4-5-20251001-v1:0',
  // Older models (for migration of existing connections)
  'claude-opus-4-6': 'us.anthropic.claude-opus-4-6-v1',
  'claude-opus-4-5-20251101': 'us.anthropic.claude-opus-4-5-20251101-v1:0',
  'claude-sonnet-4-5-20250929': 'us.anthropic.claude-sonnet-4-5-20250929-v1:0',
  // Also map base IDs (without region prefix) to US inference profiles
  'anthropic.claude-opus-5-6': 'us.anthropic.claude-opus-5-6',
  'anthropic.claude-opus-5-5': 'us.anthropic.claude-opus-5-5',
  'anthropic.claude-opus-5': 'us.anthropic.claude-opus-5',
  'anthropic.claude-opus-4-8': 'us.anthropic.claude-opus-4-8',
  'anthropic.claude-opus-4-7': 'us.anthropic.claude-opus-4-7',
  'anthropic.claude-opus-4-6-v1': 'us.anthropic.claude-opus-4-6-v1',
  'anthropic.claude-fable-5-2': 'us.anthropic.claude-fable-5-2',
  'anthropic.claude-fable-5-1': 'us.anthropic.claude-fable-5-1',
  'anthropic.claude-fable-5': 'us.anthropic.claude-fable-5',
  'anthropic.claude-sonnet-5-6': 'us.anthropic.claude-sonnet-5-6',
  'anthropic.claude-sonnet-5-5': 'us.anthropic.claude-sonnet-5-5',
  'anthropic.claude-sonnet-5': 'us.anthropic.claude-sonnet-5',
  'anthropic.claude-haiku-5-5': 'us.anthropic.claude-haiku-5-5',
  'anthropic.claude-sonnet-4-6': 'us.anthropic.claude-sonnet-4-6',
  'anthropic.claude-haiku-4-5-20251001-v1:0': 'us.anthropic.claude-haiku-4-5-20251001-v1:0',
  'anthropic.claude-opus-4-5-20251101-v1:0': 'us.anthropic.claude-opus-4-5-20251101-v1:0',
  'anthropic.claude-sonnet-4-5-20250929-v1:0': 'us.anthropic.claude-sonnet-4-5-20250929-v1:0',
}

/** Reverse map: all known Bedrock ID variants → bare Anthropic ID */
const BEDROCK_REVERSE_MAP: Record<string, string> = {
  // US inference profiles
  'us.anthropic.claude-opus-5-6': 'claude-opus-5-6',
  'us.anthropic.claude-opus-5-5': 'claude-opus-5-5',
  'us.anthropic.claude-opus-5': 'claude-opus-5',
  'us.anthropic.claude-opus-4-8': 'claude-opus-4-8',
  'us.anthropic.claude-fable-5-2': 'claude-fable-5-2',
  'us.anthropic.claude-fable-5-1': 'claude-fable-5-1',
  'us.anthropic.claude-fable-5': 'claude-fable-5',
  'us.anthropic.claude-opus-4-7': 'claude-opus-4-7',
  'us.anthropic.claude-opus-4-7-v1': 'claude-opus-4-7',
  'us.anthropic.claude-sonnet-5-6': 'claude-sonnet-5-6',
  'us.anthropic.claude-sonnet-5-5': 'claude-sonnet-5-5',
  'us.anthropic.claude-sonnet-5': 'claude-sonnet-5',
  'us.anthropic.claude-haiku-5-5': 'claude-haiku-5-5',
  'us.anthropic.claude-sonnet-4-6': 'claude-sonnet-4-6',
  'us.anthropic.claude-haiku-4-5-20251001-v1:0': 'claude-haiku-4-5-20251001',
  'us.anthropic.claude-opus-4-6-v1': 'claude-opus-4-6',
  'us.anthropic.claude-opus-4-5-20251101-v1:0': 'claude-opus-4-5-20251101',
  'us.anthropic.claude-sonnet-4-5-20250929-v1:0': 'claude-sonnet-4-5-20250929',
  // EU inference profiles
  'eu.anthropic.claude-opus-5-5': 'claude-opus-5-5',
  'eu.anthropic.claude-opus-5': 'claude-opus-5',
  'eu.anthropic.claude-opus-4-8': 'claude-opus-4-8',
  'eu.anthropic.claude-fable-5-2': 'claude-fable-5-2',
  'eu.anthropic.claude-fable-5-1': 'claude-fable-5-1',
  'eu.anthropic.claude-fable-5': 'claude-fable-5',
  'eu.anthropic.claude-opus-4-7': 'claude-opus-4-7',
  'eu.anthropic.claude-opus-4-7-v1': 'claude-opus-4-7',
  'eu.anthropic.claude-sonnet-5-5': 'claude-sonnet-5-5',
  'eu.anthropic.claude-sonnet-5': 'claude-sonnet-5',
  'eu.anthropic.claude-haiku-5-5': 'claude-haiku-5-5',
  'eu.anthropic.claude-sonnet-4-6': 'claude-sonnet-4-6',
  'eu.anthropic.claude-haiku-4-5-20251001-v1:0': 'claude-haiku-4-5-20251001',
  'eu.anthropic.claude-opus-4-6-v1': 'claude-opus-4-6',
  'eu.anthropic.claude-opus-4-5-20251101-v1:0': 'claude-opus-4-5-20251101',
  'eu.anthropic.claude-sonnet-4-5-20250929-v1:0': 'claude-sonnet-4-5-20250929',
  // Global inference profiles
  'global.anthropic.claude-opus-5-6': 'claude-opus-5-6',
  'global.anthropic.claude-opus-5-5': 'claude-opus-5-5',
  'global.anthropic.claude-opus-5': 'claude-opus-5',
  'global.anthropic.claude-opus-4-8': 'claude-opus-4-8',
  'global.anthropic.claude-fable-5-2': 'claude-fable-5-2',
  'global.anthropic.claude-fable-5-1': 'claude-fable-5-1',
  'global.anthropic.claude-fable-5': 'claude-fable-5',
  'global.anthropic.claude-opus-4-7': 'claude-opus-4-7',
  'global.anthropic.claude-opus-4-7-v1': 'claude-opus-4-7',
  'global.anthropic.claude-sonnet-5-6': 'claude-sonnet-5-6',
  'global.anthropic.claude-sonnet-5-5': 'claude-sonnet-5-5',
  'global.anthropic.claude-sonnet-5': 'claude-sonnet-5',
  'global.anthropic.claude-haiku-5-5': 'claude-haiku-5-5',
  'global.anthropic.claude-sonnet-4-6': 'claude-sonnet-4-6',
  'global.anthropic.claude-haiku-4-5-20251001-v1:0': 'claude-haiku-4-5-20251001',
  'global.anthropic.claude-opus-4-6-v1': 'claude-opus-4-6',
  // Base IDs (no region prefix)
  'anthropic.claude-opus-5-6': 'claude-opus-5-6',
  'anthropic.claude-opus-5-5': 'claude-opus-5-5',
  'anthropic.claude-opus-5': 'claude-opus-5',
  'anthropic.claude-opus-4-8': 'claude-opus-4-8',
  'anthropic.claude-fable-5-2': 'claude-fable-5-2',
  'anthropic.claude-fable-5-1': 'claude-fable-5-1',
  'anthropic.claude-fable-5': 'claude-fable-5',
  'anthropic.claude-opus-4-7': 'claude-opus-4-7',
  'anthropic.claude-opus-4-7-v1': 'claude-opus-4-7',
  'anthropic.claude-sonnet-5-6': 'claude-sonnet-5-6',
  'anthropic.claude-sonnet-5-5': 'claude-sonnet-5-5',
  'anthropic.claude-sonnet-5': 'claude-sonnet-5',
  'anthropic.claude-haiku-5-5': 'claude-haiku-5-5',
  'anthropic.claude-sonnet-4-6': 'claude-sonnet-4-6',
  'anthropic.claude-haiku-4-5-20251001-v1:0': 'claude-haiku-4-5-20251001',
  'anthropic.claude-opus-4-6-v1': 'claude-opus-4-6',
  'anthropic.claude-opus-4-5-20251101-v1:0': 'claude-opus-4-5-20251101',
  'anthropic.claude-sonnet-4-5-20250929-v1:0': 'claude-sonnet-4-5-20250929',
}

/**
 * Derive the Bedrock inference profile region prefix from an AWS region string.
 * Returns 'us', 'eu', or 'us' (default fallback for regions without inference profiles).
 */
export function deriveBedrockRegionPrefix(awsRegion?: string): string {
  if (!awsRegion) return 'us'
  if (awsRegion.startsWith('eu-')) return 'eu'
  // US regions and all others (ap-*, me-*, etc.) use US inference profiles
  return 'us'
}

/**
 * Claude models AWS serves through `us.` and `global.` inference profiles only, with the newest
 * model of the EU geography to use instead. Anthropic's Bedrock page lists no `eu.` profile for
 * them, so an `eu.` id would be refused on every request; the replacement keeps the data in the EU.
 */
const BEDROCK_EU_REPLACEMENTS: Record<string, string> = {
  'claude-opus-5-6': 'claude-opus-5-5',
  'claude-sonnet-5-6': 'claude-sonnet-5-5',
  'claude-fable-5-2': 'claude-opus-5-5',
  'claude-fable-5-1': 'claude-opus-5-5',
  'claude-fable-5': 'claude-opus-5-5',
}

/**
 * Map a bare Anthropic model ID to its Bedrock-native equivalent.
 * Uses the specified region prefix (default: 'us') for inference profile IDs; with 'eu', a model
 * without an EU profile maps to the one BEDROCK_EU_REPLACEMENTS names.
 * Pass-through if already native or unknown.
 */
export function toBedrockNativeId(modelId: string, regionPrefix?: string): string {
  const normalizedModelId = normalizeDeprecatedModelId(modelId)
  const nativeId = BEDROCK_MODEL_MAP[normalizedModelId]
  if (!nativeId) return normalizedModelId
  if (!regionPrefix || regionPrefix === 'us') return nativeId
  // 'none': the in-region model id, without an inference profile (PRV-02)
  if (regionPrefix === 'none') return nativeId.replace(/^us\./, '')
  if (regionPrefix === 'eu') {
    const euModel = BEDROCK_EU_REPLACEMENTS[fromBedrockNativeId(nativeId)]
    if (euModel) return BEDROCK_MODEL_MAP[euModel]!.replace(/^us\./, 'eu.')
  }
  // BEDROCK_MODEL_MAP stores us.* variants — swap the region prefix (eu, global, …)
  return nativeId.replace(/^us\./, `${regionPrefix}.`)
}

/** Map a Bedrock-native model ID back to its bare Anthropic equivalent. Pass-through if already bare or unknown. */
export function fromBedrockNativeId(modelId: string): string {
  const normalizedModelId = normalizeDeprecatedModelId(modelId)
  return BEDROCK_REVERSE_MAP[normalizedModelId] ?? normalizedModelId
}

/**
 * Normalize a model ID for Bedrock storage/usage.
 * Strips pi/ prefix and maps bare Anthropic IDs to Bedrock-native format.
 * Idempotent — already-native IDs pass through unchanged.
 */
export function normalizeBedrockModelId(
  modelId: string | undefined,
  regionPrefix?: string,
): string {
  if (!modelId) return '';
  const bare = modelId.startsWith('pi/') ? modelId.slice(3) : modelId
  return toBedrockNativeId(bare, regionPrefix)
}

// ============================================================
// Migration Helpers
// ============================================================

/**
 * Migrate legacy connection type to new provider type.
 * Used during config migration.
 *
 * @param legacyType - Legacy LlmConnectionType value
 * @returns New LlmProviderType value
 */
export function migrateConnectionType(legacyType: LlmConnectionType): LlmProviderType {
  switch (legacyType) {
    case 'anthropic':
      return 'anthropic';
    case 'openai':
      return 'pi';
    case 'openai-compat':
      return 'pi_compat';
  }
}

/**
 * Migrate legacy auth type to new auth type.
 * Determines new auth type based on legacy type + connection context.
 *
 * @param legacyAuthType - Legacy auth type ('api_key' | 'oauth' | 'none')
 * @param hasCustomEndpoint - Whether connection has a custom baseUrl
 * @returns New LlmAuthType value
 */
export function migrateAuthType(
  legacyAuthType: 'api_key' | 'oauth' | 'none',
  hasCustomEndpoint: boolean
): LlmAuthType {
  switch (legacyAuthType) {
    case 'api_key':
      // If has custom endpoint, use api_key_with_endpoint
      return hasCustomEndpoint ? 'api_key_with_endpoint' : 'api_key';
    case 'oauth':
      return 'oauth';
    case 'none':
      return 'none';
  }
}

// ============================================================
// Auth Environment Variable Resolution
// ============================================================

const CLAUDE_BEDROCK_ROUTING_ENV_KEY_SET = new Set<string>(
  CLAUDE_BEDROCK_ROUTING_ENV_KEYS,
)

/** Every variable a connection sets for the Claude CLI (defined in `connection-env-keys.ts`, which the browser can import too). */
export { MANAGED_ANTHROPIC_AUTH_ENV_KEYS }

function getRuntimeEnvValue(key: string): string | undefined {
  if (typeof process === 'undefined' || !process?.env) {
    return undefined
  }
  return process.env[key]
}

const MANAGED_ANTHROPIC_AUTH_ENV_BASELINE: Record<string, string | undefined> =
  Object.fromEntries(
    MANAGED_ANTHROPIC_AUTH_ENV_KEYS.map((key) => [
      key,
      CLAUDE_BEDROCK_ROUTING_ENV_KEY_SET.has(key)
        ? undefined
        : getRuntimeEnvValue(key),
    ]),
  )

export function clearClaudeBedrockRoutingEnvVars(
  targetEnv: Record<string, string | undefined> = process.env,
): void {
  for (const key of CLAUDE_BEDROCK_ROUTING_ENV_KEYS) {
    delete targetEnv[key]
  }
}

/**
 * Put the Claude-on-Vertex env (PRV-01) back to what the app started with, so a
 * Vertex connection never routes a later Claude session of another connection.
 */
export function resetClaudeVertexEnvVars(
  targetEnv: Record<string, string | undefined> = process.env,
): void {
  for (const key of CLAUDE_VERTEX_ENV_KEYS) {
    const original = MANAGED_ANTHROPIC_AUTH_ENV_BASELINE[key]
    if (original === undefined) delete targetEnv[key]
    else targetEnv[key] = original
  }
}

/**
 * Put the Claude-on-Foundry env (COW-03) back to what the app started with, so a
 * Foundry connection never routes a later Claude session of another connection.
 */
export function resetClaudeFoundryEnvVars(
  targetEnv: Record<string, string | undefined> = process.env,
): void {
  for (const key of CLAUDE_FOUNDRY_ENV_KEYS) {
    const original = MANAGED_ANTHROPIC_AUTH_ENV_BASELINE[key]
    if (original === undefined) delete targetEnv[key]
    else targetEnv[key] = original
  }
}

export function resetManagedAnthropicAuthEnvVars(): void {
  if (typeof process === 'undefined' || !process?.env) {
    return
  }

  for (const key of MANAGED_ANTHROPIC_AUTH_ENV_KEYS) {
    const originalValue = MANAGED_ANTHROPIC_AUTH_ENV_BASELINE[key]
    if (originalValue === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = originalValue
    }
  }
}

/**
 * A copy of `env` with the auth variables Craft manages at the values the app started with: the
 * user's own, or none. For a child process that must never get a connection's credentials from
 * process.env, whatever was written there (the Pi subprocess, whose agent runs shell commands with
 * its environment).
 */
export function withStartupManagedAuthEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = { ...env }
  for (const key of MANAGED_ANTHROPIC_AUTH_ENV_KEYS) {
    const startupValue = MANAGED_ANTHROPIC_AUTH_ENV_BASELINE[key]
    if (startupValue === undefined) delete result[key]
    else result[key] = startupValue
  }
  return result
}

/**
 * Result of resolving auth env vars for an LLM connection.
 */
export interface ResolvedAuthEnvVars {
  /** Environment variables to set (e.g., ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN) */
  envVars: Record<string, string>;
  /** Whether credentials were successfully resolved */
  success: boolean;
  /** Warning message if auth resolution encountered issues */
  warning?: string;
}

/**
 * Resolve authentication environment variables for an LLM connection.
 *
 * Provider-agnostic: switches on providerType to determine which env vars
 * to set and how to retrieve credentials. The result goes only to the CLI processes it is
 * resolved for (`ClaudeAgent.postInit()` → buildClaudeSubprocessEnv, the Publish as Claude
 * artifact query), never into process.env.
 *
 * Providers that handle auth internally (openai, copilot, pi) return
 * empty envVars — their auth is managed in postInit() via native mechanisms.
 *
 * @param connection - The LLM connection config
 * @param connectionSlug - Connection slug for credential lookup
 * @param credentialManager - Credential manager instance
 * @param getValidOAuthToken - Function to get a valid (refreshed) OAuth token
 * @returns Resolved env vars and status
 */
export async function resolveAuthEnvVars(
  connection: LlmConnection,
  connectionSlug: string,
  credentialManager: CredentialManager,
  getValidOAuthToken: (slug: string) => Promise<{ accessToken?: string | null }>,
): Promise<ResolvedAuthEnvVars> {
  const envVars: Record<string, string> = {};

  // Only Anthropic-SDK-based providers use env var auth
  // OpenAI (Codex), Copilot, and Pi handle auth internally in their postInit()
  if (!isAnthropicProvider(connection.providerType)) {
    return { envVars, success: true };
  }

  // Claude on Microsoft Foundry (COW-03): the SDK sends requests to the resource's
  // Anthropic endpoint, with its key or, without one, a Microsoft Entra ID token.
  if (connection.foundry) {
    const foundry = connection.foundry;
    const foundryEnv: Record<string, string> = { CLAUDE_CODE_USE_FOUNDRY: '1' };
    if (foundry.baseUrl?.trim()) foundryEnv.ANTHROPIC_FOUNDRY_BASE_URL = foundry.baseUrl.trim();
    else if (foundry.resource?.trim()) foundryEnv.ANTHROPIC_FOUNDRY_RESOURCE = foundry.resource.trim();
    else return { envVars: {}, success: false, warning: `No Microsoft Foundry resource for: ${connectionSlug}` };
    if (connection.authType === 'api_key') {
      const apiKey = await credentialManager.getLlmApiKey(connectionSlug);
      if (!apiKey) return { envVars: {}, success: false, warning: `No API key found for: ${connectionSlug}` };
      foundryEnv.ANTHROPIC_FOUNDRY_API_KEY = apiKey;
    }
    // RUN-23: a service principal stays in the cloud runner, which gets its access tokens for the key proxy
    if (foundry.auth === 'service_principal' && !getAgentKeyBroker()) {
      return { envVars: {}, success: false, warning: `Microsoft Foundry with a service principal runs only in the cloud: ${connectionSlug}` };
    }
    // Models are deployment names, so the CLI's own requests on the opus, sonnet and haiku
    // aliases (e.g. memory selection on Sonnet) go to deployments too: best, balanced, fast.
    const deployments = (connection.models ?? []).map(m => typeof m === 'string' ? m : m.id).filter(Boolean);
    const best = connection.defaultModel || deployments[0];
    if (best) {
      foundryEnv.ANTHROPIC_DEFAULT_OPUS_MODEL = best;
      foundryEnv.ANTHROPIC_DEFAULT_SONNET_MODEL = deployments.length >= 3 ? deployments[1]! : best;
      foundryEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL = deployments[deployments.length - 1] ?? best;
    }
    return { envVars: foundryEnv, success: true };
  }

  // Claude on Vertex AI (PRV-01): the SDK signs requests with Google credentials —
  // a pasted key (credential store), a key file, or application default credentials.
  if (connection.vertex) {
    const vertex = connection.vertex;
    if (!vertex.projectId?.trim()) {
      return { envVars: {}, success: false, warning: `No Google Cloud project id for: ${connectionSlug}` };
    }
    const vertexEnv: Record<string, string> = {
      CLAUDE_CODE_USE_VERTEX: '1',
      ANTHROPIC_VERTEX_PROJECT_ID: vertex.projectId.trim(),
      CLOUD_ML_REGION: vertex.region?.trim() || VERTEX_DEFAULT_REGION,
    };
    // A pasted key is used only while the connection is set to it (a key file or ADC otherwise).
    // In the cloud (RUN-23) the runner keeps the key and mints the access tokens: no key file is written for the CLI
    if (getAgentKeyBroker()) return { envVars: vertexEnv, success: true };
    const serviceAccount = connection.authType === 'service_account_file'
      ? await credentialManager.getLlmServiceAccount(connectionSlug)
      : null;
    const json = serviceAccount?.serviceAccountJson?.trim();
    const keyFile = json ? vertexCredentialsFileWriter?.(json) : vertex.keyFile?.trim() || undefined;
    if (keyFile) vertexEnv.GOOGLE_APPLICATION_CREDENTIALS = keyFile;
    return { envVars: vertexEnv, success: true };
  }

  // Set base URL if configured: the connection's, else the Anthropic provider's custom
  // base URL (PRV-02, "Use custom base URL")
  const anthropicOptions = connection.providerOptions?.anthropic;
  const baseUrl = connection.baseUrl || anthropicOptions?.baseUrl;
  if (baseUrl) {
    envVars.ANTHROPIC_BASE_URL = baseUrl;
  }

  const authType = connection.authType;

  if (authType === 'api_key' || authType === 'api_key_with_endpoint' || authType === 'bearer_token') {
    const apiKey = await credentialManager.getLlmApiKey(connectionSlug);
    if (apiKey && anthropicOptions?.useAuthToken) {
      // "Pass Anthropic API Key as Authorization header instead of X-Api-Key" (PRV-02):
      // the CLI sends ANTHROPIC_AUTH_TOKEN as `Authorization: Bearer` and no x-api-key
      envVars.ANTHROPIC_AUTH_TOKEN = apiKey;
    } else if (apiKey) {
      envVars.ANTHROPIC_API_KEY = apiKey;
    } else if (baseUrl) {
      // Keyless provider (e.g. Ollama)
      envVars.ANTHROPIC_API_KEY = 'not-needed';
    } else {
      return { envVars, success: false, warning: `No API key found for: ${connectionSlug}` };
    }
  } else if (authType === 'oauth') {
    if (connection.providerType === 'anthropic') {
      // Anthropic OAuth uses getValidClaudeOAuthToken which handles token refresh
      const tokenResult = await getValidOAuthToken(connectionSlug);
      if (tokenResult.accessToken) {
        envVars.CLAUDE_CODE_OAUTH_TOKEN = tokenResult.accessToken;
      } else {
        return { envVars, success: false, warning: `Failed to get OAuth token for: ${connectionSlug}` };
      }
    } else {
      // Fallback OAuth path (should not be reached after legacy migration)
      const llmOAuth = await credentialManager.getLlmOAuth(connectionSlug);
      if (llmOAuth?.accessToken) {
        envVars.CLAUDE_CODE_OAUTH_TOKEN = llmOAuth.accessToken;
      } else {
        return { envVars, success: false, warning: `No OAuth token found for: ${connectionSlug}` };
      }
    }
  } else if (authType === 'environment') {
    // Environment auth — credentials come from process.env, nothing to inject
    return { envVars, success: true };
  }

  return { envVars, success: true };
}

let vertexCredentialsFileWriter: ((credentialsJson: string) => string) | null = null;

/**
 * Register how a pasted Vertex credentials JSON becomes a key file path (the Google
 * auth library reads only paths). Node-only, so it is injected like the Pi model
 * resolver: `provider-credentials.ts` registers `writeVertexCredentialsFile`.
 */
export function registerVertexCredentialsFileWriter(writer: (credentialsJson: string) => string): void {
  vertexCredentialsFileWriter = writer;
}

/**
 * Migrate a legacy LlmConnection to the new format.
 * Creates a new connection object with providerType instead of type.
 *
 * @param legacy - Legacy connection with 'type' field
 * @returns Migrated connection with 'providerType' field
 */
export function migrateLlmConnection(legacy: {
  slug: string;
  name: string;
  type: LlmConnectionType;
  baseUrl?: string;
  authType: 'api_key' | 'oauth' | 'none';
  models?: ModelDefinition[];
  defaultModel?: string;
  createdAt: number;
  lastUsedAt?: number;
}): LlmConnection {
  const providerType = migrateConnectionType(legacy.type);
  const hasCustomEndpoint = !!legacy.baseUrl && legacy.type !== 'anthropic';
  const authType = migrateAuthType(legacy.authType, hasCustomEndpoint);

  return {
    slug: legacy.slug,
    name: legacy.name,
    providerType,
    type: legacy.type, // Keep for backwards compatibility
    baseUrl: legacy.baseUrl,
    authType,
    models: legacy.models,
    defaultModel: legacy.defaultModel,
    createdAt: legacy.createdAt,
    lastUsedAt: legacy.lastUsedAt,
  };
}
