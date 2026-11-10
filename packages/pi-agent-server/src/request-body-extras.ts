import type { ExtensionAPI, InlineExtension } from '@earendil-works/pi-coding-agent'
import type { CustomEndpointConfig } from './custom-endpoint-models.ts'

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

/**
 * Inline extension that adds the connection's body extras to each provider
 * request. `getCustomEndpoint` is read per request, so a runtime config update
 * (an edited connection) applies to the next request.
 */
export function createRequestBodyExtension(getCustomEndpoint: () => CustomEndpointConfig | undefined | null): InlineExtension {
  const factory = (pi: ExtensionAPI): void => {
    pi.on('before_provider_request', (event) => applyBodyExtras(event.payload, customEndpointBodyExtras(getCustomEndpoint())))
  }
  return { name: NEXGILE_REQUEST_BODY_EXTENSION_NAME, factory, hidden: true }
}
