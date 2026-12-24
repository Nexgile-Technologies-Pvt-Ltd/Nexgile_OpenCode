import type { ExtensionAPI, InlineExtension } from '@earendil-works/pi-coding-agent'
import type { CustomEndpointConfig } from './custom-endpoint-models.ts'
import { applyProviderOptionsToPayload, type ProviderOptions } from '../../shared/src/config/provider-options.ts'
import type { ProfileModelSettings } from '../../shared/src/config/profile-settings.ts'
import type { RequestRateLimiter } from '../../shared/src/agent/core/request-rate-limit.ts'
import { applyModelSettingsToPayload, applyPromptCacheToPayload } from './model-settings.ts'

/**
 * Fields a connection adds to every chat request body its endpoint receives.
 *
 * Today: LM Studio speculative decoding (PRV-01), which LM Studio reads as
 * `draft_model` on its OpenAI-compatible `/v1/chat/completions`, as the Coding
 * Agent's LM Studio handler sends it.
 */
export function customEndpointBodyExtras(customEndpoint: CustomEndpointConfig | undefined | null): Record<string, unknown> {
  if (!customEndpoint || customEndpoint.api !== 'openai-completions') return {}
  const draftModel = customEndpoint.draftModel?.trim()
  return draftModel ? { draft_model: draftModel } : {}
}

/**
 * The payload with the extras added. Only a Chat Completions body (one with
 * `messages`) is touched, and a field the payload already has is kept.
 */
export function applyBodyExtras(payload: unknown, extras: Record<string, unknown>): unknown {
  if (Object.keys(extras).length === 0) return undefined
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const body = payload as Record<string, unknown>
  if (!Array.isArray(body.messages)) return undefined
  const missing = Object.entries(extras).filter(([key]) => !(key in body))
  if (missing.length === 0) return undefined
  return { ...body, ...Object.fromEntries(missing) }
}

export const NEXGILE_REQUEST_BODY_EXTENSION_NAME = 'nexgile-request-body-extras'

/** What a request is changed from: the connection's endpoint and provider options. */
export interface RequestBodyContext {
  customEndpoint?: CustomEndpointConfig | null
  /** Pi provider id of the connection (after `toPiProviderId`). */
  provider?: string
  providerOptions?: ProviderOptions
  /** The profile's model settings (PRV-04): temperature and verbosity are applied here. */
  modelSettings?: ProfileModelSettings
  /** API of the session's current model (`openai-responses`, `anthropic-messages`, …). */
  api?: string
  /**
   * The caller's output limit for this request (`queryLlm`'s `maxTokens`: `call_llm`, a page's
   * `ai.complete`). Pi sends the model's own limit (8192 on a custom endpoint), so without this the
   * caller's was never sent.
   */
  maxOutputTokens?: number
  /** The model's own limit is only assumed (`outputLimitIsAssumed`), so the caller's higher one goes in its place. */
  raiseOutputLimit?: boolean
}

/** Whether an error says that the endpoint takes no such output limit: "max_tokens is too large", "the valid range of max_tokens is [1, 8192]". */
export function refusesOutputLimit(message: string): boolean {
  return /\bmax_(?:completion_|output_)?tokens\b|\bcontext (?:length|window)\b/i.test(message)
}

/** The output-limit fields of the provider bodies Pi builds: Chat Completions, Anthropic, Responses, Google, Bedrock. */
const OUTPUT_LIMIT_FIELDS = ['max_tokens', 'max_completion_tokens', 'max_output_tokens'] as const

/**
 * The payload with its output limit lowered to `cap`, where the body names one (a limit is raised only
 * with `raise`, and a body without one is left alone, since which field a provider accepts is the
 * provider's). An Anthropic thinking budget that would no longer fit under the cap is dropped, as the
 * API refuses a budget at or over `max_tokens`. Undefined when nothing changes.
 */
export function applyOutputLimitToPayload(payload: unknown, cap: number | undefined, raise = false): unknown {
  if (!cap || !Number.isFinite(cap) || cap < 1) return undefined
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const limit = Math.floor(cap)
  const body = { ...(payload as Record<string, unknown>) }
  let changed = false
  for (const field of OUTPUT_LIMIT_FIELDS) {
    const value = body[field]
    if (typeof value === 'number' && (raise ? value !== limit : value > limit)) {
      body[field] = limit
      changed = true
    }
  }
  for (const [key, field] of [['generationConfig', 'maxOutputTokens'], ['inferenceConfig', 'maxTokens']] as const) {
    const nested = body[key]
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      const value = (nested as Record<string, unknown>)[field]
      if (typeof value === 'number' && value > limit) {
        body[key] = { ...(nested as Record<string, unknown>), [field]: limit }
        changed = true
      }
    }
  }
  const thinking = body.thinking as { budget_tokens?: unknown } | undefined
  if (changed && typeof thinking?.budget_tokens === 'number' && typeof body.max_tokens === 'number' && thinking.budget_tokens >= body.max_tokens) {
    delete body.thinking
  }
  return changed ? body : undefined
}

/**
 * The provider request with every connection-level change applied: the endpoint's
 * body extras (LM Studio draft model, PRV-01) and the provider options (PRV-02:
 * Bedrock ARN / service tier / 1M context / prompt caching, OpenRouter routing,
 * Ollama `num_ctx`). Undefined when nothing changes.
 */
export function transformProviderRequest(payload: unknown, context: RequestBodyContext): unknown {
  const extended = applyBodyExtras(payload, customEndpointBodyExtras(context.customEndpoint))
  const base = extended ?? payload
  const withOptions = applyProviderOptionsToPayload(base, {
    // A custom endpoint is its own provider, whatever piAuth names
    provider: context.customEndpoint ? 'custom-endpoint' : context.provider,
    providerOptions: context.providerOptions,
    numCtx: context.customEndpoint?.numCtx,
  })
  const withSettings = applyModelSettingsToPayload(withOptions ?? base, context.modelSettings, context.api)
  // The custom model's "Prompt cache" (PRV-04): cache breakpoints on OpenAI-compatible requests
  const withCache = applyPromptCacheToPayload(withSettings ?? withOptions ?? base, context.modelSettings?.customModelInfo, context.api)
  const withLimit = applyOutputLimitToPayload(withCache ?? withSettings ?? withOptions ?? base, context.maxOutputTokens, context.raiseOutputLimit)
  return withLimit ?? withCache ?? withSettings ?? withOptions ?? extended
}

/**
 * Inline extension that adds the connection's request changes to each provider
 * request. `getContext` is read per request, so a runtime config update
 * (an edited connection) applies to the next request. With a rate limiter, each
 * request first waits until the profile's rate limit lets it go.
 */
export function createRequestBodyExtension(getContext: () => RequestBodyContext, rateLimiter?: RequestRateLimiter, beforeRequest?: () => Promise<void>): InlineExtension {
  const factory = (pi: ExtensionAPI): void => {
    pi.on('before_provider_request', async (event) => {
      // The profile's error limit (PRV-04): after the limit of failed tool calls, the host's stop goes first
      if (beforeRequest) await beforeRequest()
      // The profile's rate limit (PRV-04): each request of the chat waits its turn
      if (rateLimiter) await rateLimiter.wait()
      return transformProviderRequest(event.payload, getContext())
    })
  }
  return { name: NEXGILE_REQUEST_BODY_EXTENSION_NAME, factory, hidden: true }
}
