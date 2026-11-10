import type { ExtensionAPI, InlineExtension } from '@earendil-works/pi-coding-agent'
import type { CustomEndpointConfig } from './custom-endpoint-models.ts'
import { applyProviderOptionsToPayload, type ProviderOptions } from '../../shared/src/config/provider-options.ts'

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
  return withOptions ?? extended
}

/**
 * Inline extension that adds the connection's request changes to each provider
 * request. `getContext` is read per request, so a runtime config update
 * (an edited connection) applies to the next request.
 */
export function createRequestBodyExtension(getContext: () => RequestBodyContext): InlineExtension {
  const factory = (pi: ExtensionAPI): void => {
    pi.on('before_provider_request', (event) => transformProviderRequest(event.payload, getContext()))
  }
  return { name: NEXGILE_REQUEST_BODY_EXTENSION_NAME, factory, hidden: true }
}
