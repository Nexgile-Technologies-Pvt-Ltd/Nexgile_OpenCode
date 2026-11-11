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
  return withCache ?? withSettings ?? withOptions ?? extended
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
