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
 *   catalog provider reached as OpenAI-compatible and the branded OpenAI-compatible presets (Manifest, OpenCode Go, Cohere) are
 *   `pi_compat`, every other preset `pi`;
 * - a connection whose provider brings no model list of its own (an OpenAI- or Anthropic-compatible address, a catalog
 *   provider) lists at least one model (`web.settings.ai.modelRequired`): the workspace's engine needs a default model
 *   for it, as the setup screen asks for one;
 * - a default model must be one of the listed models when models are listed (`web.settings.ai.defaultModelNotListed`).
 *
 * In a workspace a shared connection's slug is `org-<slug>` ({@link ORG_CONNECTION_SLUG_PREFIX}), a prefix the
 * workspace's own connections cannot use (the cloud runner refuses it, WEB-17 step 4).
 *
 * `allowHosts` is RUN-11's development exception (`checkCloudEndpointUrl`): exact `host:port` entries of the local
 * stack's fake model, passed only in development and test.
 */
import { getCatalogProvider } from './provider-catalog.ts'
import { OPENAI_COMPAT_CUSTOM_URL_PRESETS } from './provider-presets.ts'
import { checkCloudEndpointUrl, type CloudEndpointUrlReason } from './cloud-endpoint-url.ts'
import { cloudProviderRule, providerAvailability, type ProviderAvailabilityReason } from './provider-availability.ts'

export type OrgConnectionProviderType = 'anthropic' | 'pi' | 'pi_compat'

/** A shared connection's slug in a workspace starts with this (`@nexgile/platform-client`'s value too). */
export const ORG_CONNECTION_SLUG_PREFIX = 'org-'

/** Whether a workspace connection's slug names an organisation's shared connection. */
export function isOrgConnectionSlug(slug: unknown): boolean {
  return typeof slug === 'string' && slug.startsWith(ORG_CONNECTION_SLUG_PREFIX)
}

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
  | 'web.settings.ai.baseUrlRequired'
  | 'web.settings.ai.providerTypeMismatch'
  | 'web.settings.ai.defaultModelNotListed'
  | 'web.settings.ai.modelRequired'

export interface OrgConnectionProblem {
  field: 'presetId' | 'providerType' | 'baseUrl' | 'models' | 'defaultModel'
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
  if (OPENAI_COMPAT_CUSTOM_URL_PRESETS.has(presetId)) return ['pi_compat']
  const catalog = getCatalogProvider(presetId)
  if (catalog?.route === 'openai-compat') return ['pi_compat']
  return ['pi']
}

/**
 * Whether a connection of this preset needs its models listed: everything but a Pi provider's own preset and
 * Anthropic at its own address, whose models the engine knows.
 */
export function orgConnectionNeedsModels(input: Pick<OrgConnectionShape, 'presetId' | 'providerType' | 'baseUrl'>): boolean {
  if (input.presetId === 'anthropic') return typeof input.baseUrl === 'string' && input.baseUrl.length > 0
  if (input.providerType === 'pi_compat' || input.presetId === 'custom' || OPENAI_COMPAT_CUSTOM_URL_PRESETS.has(input.presetId)) return true
  return getCatalogProvider(input.presetId) !== undefined
}

/**
 * Whether only the organisation knows what the models of this connection can do and cost (`modelDetails`): a server of its
 * own, which no list of models describes. A provider's own models are known by their names.
 */
export function orgConnectionTakesModelDetails(input: Pick<OrgConnectionShape, 'presetId' | 'baseUrl'>): boolean {
  if (input.presetId === 'anthropic') return typeof input.baseUrl === 'string' && input.baseUrl.length > 0
  return input.presetId === 'custom' || OPENAI_COMPAT_CUSTOM_URL_PRESETS.has(input.presetId)
}

/** Whether a preset has no address of its own in the cloud, so the connection has to name one: custom, LiteLLM and LM Studio. */
export function orgConnectionNeedsAddress(presetId: string): boolean {
  return cloudProviderRule(presetId)?.kind === 'public-url'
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
  } else if (!preset && orgConnectionNeedsAddress(input.presetId)) {
    problems.push({ field: 'baseUrl', reasonKey: 'web.settings.ai.baseUrlRequired' })
  }
  const models = input.models ?? []
  if (!preset && models.length === 0 && orgConnectionNeedsModels(input)) {
    problems.push({ field: 'models', reasonKey: 'web.settings.ai.modelRequired' })
  } else if (input.defaultModel && models.length > 0 && !models.includes(input.defaultModel)) {
    problems.push({ field: 'defaultModel', reasonKey: 'web.settings.ai.defaultModelNotListed' })
  }
  return problems
}
