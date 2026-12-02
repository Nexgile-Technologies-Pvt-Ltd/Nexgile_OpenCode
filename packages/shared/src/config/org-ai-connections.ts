/**
 * The cloud's rules for an organisation's shared AI connections (WEB-17 step 2). Browser-safe: the web app's
 * organisation AI page refuses with it before any request, and platform-api refuses the same bodies with it, so the
 * two never disagree and give the same reason keys.
 *
 * A shared connection is an API key with a provider preset, an optional base URL and models. On top of RUN-11's
 * cloud rules (`providerAvailability({ host: 'cloud' })` and `checkCloudEndpointUrl`):
 *
 * - subscription sign-ins (Claude, ChatGPT, Copilot) are personal and never shared (`web.settings.ai.notShareable`);
 * - presets whose connection needs more than a key, an address and models (Vertex AI's service-account JSON, Amazon
 *   Bedrock's region and AWS keys, Microsoft Foundry's resource) are not shared either (`web.settings.ai.notShareable`);
 * - the provider type must be the one the preset's connections use (`web.settings.ai.providerTypeMismatch`): Anthropic
 *   is `anthropic`, a custom endpoint is `anthropic` (Anthropic-compatible) or `pi_compat` (OpenAI-compatible), a
 *   catalog provider reached as OpenAI-compatible is `pi_compat`, every other preset `pi`;
 * - a default model must be one of the listed models when models are listed (`web.settings.ai.defaultModelNotListed`).
 *
 * `allowHosts` is RUN-11's development exception (`checkCloudEndpointUrl`): exact `host:port` entries of the local
 * stack's fake model, passed only in development and test.
 */
import { getCatalogProvider } from './provider-catalog.ts'
import { checkCloudEndpointUrl, type CloudEndpointUrlReason } from './cloud-endpoint-url.ts'
import { cloudProviderRule, providerAvailability, type ProviderAvailabilityReason } from './provider-availability.ts'

export type OrgConnectionProviderType = 'anthropic' | 'pi' | 'pi_compat'

/** Presets an organisation connection cannot carry, and what they would need. */
export const ORG_CONNECTION_UNSHAREABLE_PRESETS: Readonly<Record<string, string>> = {
  vertex: "a service account's JSON",
  'amazon-bedrock': 'a region and AWS keys',
  'microsoft-foundry': 'a Foundry resource',
}

export type OrgConnectionReason =
  | ProviderAvailabilityReason
  | CloudEndpointUrlReason
  | 'web.settings.ai.notShareable'
  | 'web.settings.ai.providerTypeMismatch'
  | 'web.settings.ai.defaultModelNotListed'

export interface OrgConnectionProblem {
  field: 'presetId' | 'providerType' | 'baseUrl' | 'defaultModel'
  reasonKey: OrgConnectionReason
}

export interface OrgConnectionShape {
  presetId: string
  providerType: string
  baseUrl?: string | null
  models?: readonly string[] | null
  defaultModel?: string | null
}

/** The provider types a preset's connections use (the first is the usual one). */
export function orgConnectionProviderTypes(presetId: string): readonly OrgConnectionProviderType[] {
  if (presetId === 'anthropic') return ['anthropic']
  if (presetId === 'custom') return ['pi_compat', 'anthropic']
  const catalog = getCatalogProvider(presetId)
  if (catalog?.route === 'openai-compat') return ['pi_compat']
  return ['pi']
}

/** Whether a preset can be an organisation connection at all (before its address and provider type). */
export function orgConnectionPresetProblem(presetId: string): OrgConnectionReason | null {
  const rule = cloudProviderRule(presetId)
  if (rule?.kind === 'sign-in') return 'web.settings.ai.notShareable'
  if (Object.prototype.hasOwnProperty.call(ORG_CONNECTION_UNSHAREABLE_PRESETS, presetId)) return 'web.settings.ai.notShareable'
  // A base URL is checked on its own below; here only whether the preset can be used in the cloud.
  const availability = providerAvailability({ host: 'cloud', preset: presetId })
  return availability.available ? null : availability.reasonKey
}

/** Every reason the cloud refuses this connection, by field; empty when it can be shared. */
export function orgConnectionProblems(input: OrgConnectionShape, opts: { allowHosts?: readonly string[] } = {}): OrgConnectionProblem[] {
  const problems: OrgConnectionProblem[] = []
  const preset = orgConnectionPresetProblem(input.presetId)
  if (preset) problems.push({ field: 'presetId', reasonKey: preset })
  else if (!(orgConnectionProviderTypes(input.presetId) as readonly string[]).includes(input.providerType)) {
    problems.push({ field: 'providerType', reasonKey: 'web.settings.ai.providerTypeMismatch' })
  }
  const baseUrl = typeof input.baseUrl === 'string' && input.baseUrl.length > 0 ? input.baseUrl : null
  if (baseUrl) {
    const check = checkCloudEndpointUrl(baseUrl, opts.allowHosts ? { allowHosts: opts.allowHosts } : {})
    if (!check.ok) problems.push({ field: 'baseUrl', reasonKey: check.reasonKey })
  } else if (!preset && cloudProviderRule(input.presetId)?.kind === 'public-url') {
    // OpenAI-compatible, custom, LiteLLM and LM Studio have no address of their own in the cloud.
    problems.push({ field: 'baseUrl', reasonKey: 'cloud.ai.localAddress' })
  }
  const models = input.models ?? []
  if (input.defaultModel && models.length > 0 && !models.includes(input.defaultModel)) {
    problems.push({ field: 'defaultModel', reasonKey: 'web.settings.ai.defaultModelNotListed' })
  }
  return problems
}
