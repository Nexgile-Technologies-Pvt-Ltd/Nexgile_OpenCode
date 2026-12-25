import { CUSTOM_ENDPOINT_CONTEXT_WINDOW, endpointRequestHeaders } from '../../shared/src/config/provider-options.ts'

export type CustomEndpointInput = 'text' | 'image'

/** Custom endpoint protocol — determines which streaming adapter Pi SDK uses. */
export type CustomEndpointApi = 'openai-completions' | 'anthropic-messages'

/**
 * Output-token cap for custom endpoint models when the connection doesn't set
 * `customEndpoint.maxTokens`. We can't query an arbitrary endpoint for its real
 * limit, so the default stays conservative; `output-limit.ts` asks for more first.
 */
export const DEFAULT_CUSTOM_ENDPOINT_MAX_TOKENS = 8_192

/** Connection-level custom endpoint config (`LlmConnection.customEndpoint`) as sent by the main process. */
export interface CustomEndpointConfig {
  api: CustomEndpointApi
  supportsImages?: boolean
  maxTokens?: number
  /** Extra headers on every request (provider presets such as Requesty or Unbound). */
  headers?: Record<string, string>
  /** LM Studio speculative decoding: sent as `draft_model` in every chat request body. */
  draftModel?: string
  /** OpenAI Compatible "Use custom Host header" (PRV-02): sent as `Host`. */
  hostHeader?: string
  /** OpenAI Compatible reasoning toggle (PRV-02): models take a reasoning effort. */
  reasoning?: boolean
  /** Ollama `num_ctx` (PRV-02), sent as `options.num_ctx`. */
  numCtx?: number
}

export interface CustomEndpointModelDefaults {
  supportsImages?: boolean
  maxTokens?: number
  /** Endpoint-wide reasoning toggle (PRV-02); a model's own `reasoning` wins. */
  reasoning?: boolean
}

/** USD per million tokens, as the Pi SDK counts cost. */
export interface CustomEndpointModelCost {
  input: number
  output: number
  cacheRead?: number
  cacheWrite?: number
}

export interface CustomEndpointModelOverrides {
  contextWindow?: number
  supportsImages?: boolean
  /** Output cap of this model (a catalog model's own limit); the endpoint's `maxTokens`, when set, wins. */
  maxTokens?: number
  cost?: CustomEndpointModelCost
  reasoning?: boolean
}

export interface CustomEndpointModelEntry extends CustomEndpointModelOverrides {
  id: string
}

export type CustomEndpointModelConfig = string | ({ id: string } & CustomEndpointModelOverrides)

/** Strip bare model IDs (remove pi/ prefix if present). */
export function stripPiPrefix(id: string): string {
  return id.startsWith('pi/') ? id.slice(3) : id
}

/**
 * Normalize a user-configured custom endpoint model for Pi SDK registration.
 *
 * Keep explicit per-model capability overrides intact. In particular,
 * `supportsImages: false` is meaningful because it can override a global
 * endpoint default of `supportsImages: true` for text-only models.
 */
export function normalizeCustomEndpointModelEntry(model: CustomEndpointModelConfig): CustomEndpointModelEntry {
  if (typeof model === 'string') {
    return { id: stripPiPrefix(model) }
  }

  return {
    id: stripPiPrefix(model.id),
    ...(model.contextWindow !== undefined ? { contextWindow: model.contextWindow } : {}),
    ...(model.supportsImages !== undefined ? { supportsImages: model.supportsImages } : {}),
    ...(model.maxTokens !== undefined ? { maxTokens: model.maxTokens } : {}),
    ...(model.cost ? { cost: model.cost } : {}),
    ...(model.reasoning !== undefined ? { reasoning: model.reasoning } : {}),
  }
}

/**
 * Honor a configured output cap only when it's a positive integer. Config can
 * reach the subprocess unvalidated, and `0`/strings would otherwise become an
 * invalid `max_tokens` on anthropic-messages requests.
 */
function resolveMaxTokens(configured: number | undefined): number {
  return configured !== undefined && Number.isSafeInteger(configured) && configured > 0
    ? configured
    : DEFAULT_CUSTOM_ENDPOINT_MAX_TOKENS
}

/**
 * Whether the output limit of a custom endpoint's model is only our default: neither the connection nor the model
 * says one. More is then asked for first (`output-limit.ts`).
 */
export function outputLimitIsAssumed(
  customEndpoint: Pick<CustomEndpointConfig, 'maxTokens'> | undefined | null,
  overrides: CustomEndpointModelOverrides | undefined,
): boolean {
  return !!customEndpoint && customEndpoint.maxTokens === undefined && overrides?.maxTokens === undefined
}

/**
 * Build a synthetic model definition for a custom endpoint.
 * Uses reasonable defaults for context window and max tokens since we can't
 * query the endpoint for its actual capabilities. Image support must be
 * explicitly enabled either at the connection level or per-model.
 *
 * `maxTokens` is the model's output cap. Pi also bounds compaction summaries by
 * it (`min(0.8 × reserveTokens, model.maxTokens)`), so the connection-level
 * `customEndpoint.maxTokens` override is what lets long-session summaries exceed
 * the default. See craft-agents-oss#1100.
 *
 * For `openai-completions` endpoints we set `compat.supportsStore = false` so the
 * pi-ai driver omits the OpenAI-platform-specific `store` param entirely. Third-party
 * OpenAI-compatible gateways gain nothing from `store`, and strict ones reject unknown
 * params with a 400 — which made those connections unusable. See craft-agents-oss#1022.
 */
export function buildCustomEndpointModelDef(
  id: string,
  defaults?: CustomEndpointModelDefaults,
  overrides?: CustomEndpointModelOverrides,
  api?: CustomEndpointApi,
) {
  const supportsImages = overrides?.supportsImages ?? defaults?.supportsImages ?? false
  const input: CustomEndpointInput[] = supportsImages ? ['text', 'image'] : ['text']

  const cost = overrides?.cost
  return {
    id,
    name: id,
    reasoning: overrides?.reasoning ?? defaults?.reasoning ?? false,
    input,
    cost: {
      input: cost?.input ?? 0,
      output: cost?.output ?? 0,
      cacheRead: cost?.cacheRead ?? 0,
      cacheWrite: cost?.cacheWrite ?? 0,
    },
    contextWindow: overrides?.contextWindow ?? CUSTOM_ENDPOINT_CONTEXT_WINDOW,
    maxTokens: resolveMaxTokens(defaults?.maxTokens ?? overrides?.maxTokens),
    ...(api === 'openai-completions' ? { compat: { supportsStore: false } } : {}),
  }
}

/**
 * Headers sent with every request to the custom endpoint (PRV-01: Requesty and Unbound
 * ask for the app's name). Only string values; undefined when there are none.
 */
export function customEndpointProviderHeaders(
  customEndpoint: Pick<CustomEndpointConfig, 'headers' | 'hostHeader'> | undefined,
): Record<string, string> | undefined {
  // Custom headers and the Host header (PRV-02), checked as header names / values
  return endpointRequestHeaders(customEndpoint)
}
