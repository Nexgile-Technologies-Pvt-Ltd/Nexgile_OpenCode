/**
 * Provider-specific options (PRV-02).
 *
 * The Coding Agent offers per-provider settings in its provider forms: Bedrock
 * (profile / API key auth, custom ARN, cross-region and global inference, service
 * tier, VPC endpoint, prompt caching, 1M context), OpenRouter provider routing,
 * Mistral's Codestral base URL, the Z.ai entrypoint and Anthropic's custom base URL
 * and Authorization header. They are stored on the connection as
 * `LlmConnection.providerOptions`.
 *
 * Endpoint-wide options of OpenAI-compatible endpoints (custom headers, Host
 * header, reasoning toggle, Ollama's `num_ctx`) live on `customEndpoint`, next to
 * the other endpoint settings.
 *
 * Renderer-safe: no Node imports. The Pi subprocess applies the request changes
 * through `applyProviderOptionsToPayload` (pi-agent-server request-body-extras).
 */

import { NEXGILE_EDITION, TAA_OPENROUTER_IGNORED_PROVIDERS, isTaaRestrictedEndpointProvider, type NexgileEdition } from './taa.ts'

// ============================================================
// Custom endpoints
// ============================================================

/**
 * The context window (tokens) of a custom endpoint's model whose connection does not say it: an address cannot be asked
 * for it. The Pi subprocess registers such a model with it, and what is sent to the model is measured against it.
 */
export const CUSTOM_ENDPOINT_CONTEXT_WINDOW = 131_072

/**
 * The context window a model of this connection runs with: what the connection says of the model, the default of a
 * custom endpoint, else what `known` (the model catalog) says; undefined for a model nobody knows.
 */
export function connectionModelContextWindow(
  modelId: string,
  connection: { customEndpoint?: unknown; customModels?: ReadonlyArray<string | { id: string; contextWindow?: number }> },
  known: (modelId: string) => number | undefined,
): number | undefined {
  const listed = connection.customModels?.find(model => typeof model !== 'string' && model.id === modelId)
  if (typeof listed === 'object' && listed.contextWindow) return listed.contextWindow
  return connection.customEndpoint ? CUSTOM_ENDPOINT_CONTEXT_WINDOW : known(modelId)
}

// ============================================================
// Types
// ============================================================

/** How a Bedrock connection signs in. `iam_credentials` / `environment` are the original two. */
export type BedrockAuthMethod = 'iam_credentials' | 'profile' | 'api_key' | 'environment'

export const BEDROCK_AUTH_METHODS: readonly BedrockAuthMethod[] = ['iam_credentials', 'profile', 'api_key', 'environment']

/**
 * The connection `authType` of a Bedrock auth method: a profile is read from the
 * AWS credential chain like the environment, an API key is a stored key.
 */
export function bedrockAuthTypeFor(method: BedrockAuthMethod): 'iam_credentials' | 'environment' | 'api_key' {
  if (method === 'iam_credentials') return 'iam_credentials'
  if (method === 'api_key') return 'api_key'
  return 'environment'
}

/** The auth method a saved Bedrock connection shows in its form. */
export function bedrockAuthMethodOf(authType: string | undefined, options: BedrockProviderOptions | undefined): BedrockAuthMethod {
  if (authType === 'api_key') return 'api_key'
  if (authType === 'environment') return options?.profile ? 'profile' : 'environment'
  return 'iam_credentials'
}

/** Bedrock service tiers (Converse `serviceTier.type`). Standard sends nothing. */
export type BedrockServiceTier = 'standard' | 'flex' | 'priority'

export const BEDROCK_SERVICE_TIERS: readonly BedrockServiceTier[] = ['standard', 'flex', 'priority']

export interface BedrockProviderOptions {
  /** AWS region (us-east-1 when unset). Also kept for auth methods without stored keys. */
  region?: string
  /** Named profile from ~/.aws/config (auth method `profile`). */
  profile?: string
  /** Inference profile / provisioned model ARN sent instead of the chosen model's id. */
  customArn?: string
  /** Cross-region inference (`us.` / `eu.` profiles). On unless set to false (OpenCode's default). */
  crossRegion?: boolean
  /** Global inference (`global.` profiles): AWS picks the Region. Wins over cross-region. */
  globalInference?: boolean
  serviceTier?: BedrockServiceTier
  /** VPC (PrivateLink) endpoint URL used instead of the public bedrock-runtime endpoint. */
  vpcEndpoint?: string
  /** Prompt caching (cache points). On unless set to false. */
  promptCaching?: boolean
  /** Sends the 1M-context beta (`context-1m-2025-08-07`) with Claude requests. */
  enable1MContext?: boolean
}

export interface OpenRouterProviderOptions {
  /** OpenRouter provider slugs in the order to try them (`provider.order`). */
  order?: string[]
  /** `provider.allow_fallbacks`; OpenRouter's default (true) when unset. */
  allowFallbacks?: boolean
}

export interface MistralProviderOptions {
  /** Base URL for Codestral models (`codestral-*`), e.g. https://codestral.mistral.ai */
  codestralBaseUrl?: string
}

/**
 * The Anthropic provider's options, as in the Coding Agent's Anthropic form: "Use custom
 * base URL" (Anthropic's API behind another address, such as a proxy or gateway; the
 * models stay Anthropic's) and "Pass Anthropic API Key as Authorization header instead
 * of X-Api-Key". The Claude backend sends them as ANTHROPIC_BASE_URL and
 * ANTHROPIC_AUTH_TOKEN (`resolveAuthEnvVars`), the Pi backend through its Anthropic
 * provider (pi-agent-server `providerEndpointOverrides`).
 */
export interface AnthropicProviderOptions {
  /** Base URL used instead of https://api.anthropic.com */
  baseUrl?: string
  /** Send the key as `Authorization: Bearer <key>` instead of `x-api-key`. */
  useAuthToken?: boolean
}

export interface ProviderOptions {
  bedrock?: BedrockProviderOptions
  openRouter?: OpenRouterProviderOptions
  mistral?: MistralProviderOptions
  anthropic?: AnthropicProviderOptions
}

// ============================================================
// Bedrock
// ============================================================

/** The 1M context beta Anthropic models on Bedrock take in `anthropic_beta`. */
export const BEDROCK_1M_CONTEXT_BETA = 'context-1m-2025-08-07'

/**
 * Bedrock ARNs the Converse API accepts as `modelId`: foundation models, inference
 * profiles (system and application), provisioned / custom / imported models,
 * prompt routers and marketplace endpoints.
 */
const BEDROCK_ARN_PATTERN = /^arn:aws(?:-[a-z]+)*:bedrock:([a-z0-9-]+):(\d{12})?:(?:foundation-model|inference-profile|application-inference-profile|provisioned-model|custom-model|imported-model|default-prompt-router|prompt-router|endpoint|marketplace\/model-endpoint)\/[A-Za-z0-9._:/-]+$/

export type BedrockArnCheck =
  | { ok: true; region: string }
  | { ok: false; error: 'invalidArnFormat' | 'arnRegionMismatch'; arnRegion?: string }

/**
 * Checks a custom ARN: its format, and that its region is the connection's
 * region (Bedrock answers in the ARN's region, so a different one means another
 * endpoint than the one chosen).
 */
export function validateBedrockArn(arn: string, region?: string): BedrockArnCheck {
  const match = BEDROCK_ARN_PATTERN.exec(arn.trim())
  if (!match) return { ok: false, error: 'invalidArnFormat' }
  const arnRegion = match[1]!
  if (region && region.trim() && arnRegion !== region.trim()) {
    return { ok: false, error: 'arnRegionMismatch', arnRegion }
  }
  return { ok: true, region: arnRegion }
}

/**
 * The inference-profile prefix a Bedrock model id gets: `global` for global
 * inference, the region's geography (`us`, `eu`) for cross-region inference
 * (OpenCode's behaviour before PRV-02, so it stays the default), or `none` for
 * the plain in-region model id.
 */
export function bedrockInferencePrefix(options: Pick<BedrockProviderOptions, 'region' | 'crossRegion' | 'globalInference'> | undefined): string {
  if (options?.globalInference) return 'global'
  if (options?.crossRegion === false) return 'none'
  const region = options?.region ?? ''
  return region.startsWith('eu-') ? 'eu' : 'us'
}

/** An AWS region name (`us-east-1`, `us-gov-west-1`, `cn-north-1`). */
const AWS_REGION_NAME = /^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/

/**
 * RUN-23: where a Bedrock connection's model requests go, and the region they are signed for: the VPC endpoint when
 * it has one, else the region's public runtime endpoint. The region is the stored access keys' (as the desktop's
 * `AWS_REGION`), else the connection's, else `us-east-1`. The cloud runner's key proxy reaches this address alone.
 */
export function bedrockRuntimeEndpoint(options: Pick<BedrockProviderOptions, 'region' | 'vpcEndpoint'> | undefined, credentialRegion?: string): { url: string; region: string } {
  const candidates = [credentialRegion, options?.region].map(r => r?.trim()).filter((r): r is string => !!r && AWS_REGION_NAME.test(r))
  const region = candidates[0] ?? 'us-east-1'
  const vpc = options?.vpcEndpoint?.trim().replace(/\/+$/, '')
  if (vpc) return { url: vpc, region }
  return { url: `https://bedrock-runtime.${region}.amazonaws.com${region.startsWith('cn-') ? '.cn' : ''}`, region }
}

/** Whether a VPC endpoint value is a usable https URL. */
export function isValidVpcEndpoint(url: string): boolean {
  return isHttpUrl(url)
}

/** An http(s) URL (VPC endpoints, Anthropic's custom base URL). */
export function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim())
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

// ============================================================
// Mistral
// ============================================================

export const CODESTRAL_DEFAULT_BASE_URL = 'https://codestral.mistral.ai'

/** Codestral models (`codestral-latest`, `codestral-2508`, …) use the Codestral base URL. */
export function isCodestralModel(modelId: string | undefined): boolean {
  if (!modelId) return false
  const bare = modelId.startsWith('pi/') ? modelId.slice(3) : modelId
  return bare.toLowerCase().startsWith('codestral')
}

// ============================================================
// Z.ai
// ============================================================

/** The Coding Agent's "Z AI Entrypoint" choices. */
export type ZaiEntrypoint = 'international_coding' | 'international_api' | 'china_coding' | 'china_api'

export const ZAI_ENTRYPOINTS: ReadonlyArray<{ id: ZaiEntrypoint; baseUrl: string }> = [
  { id: 'international_coding', baseUrl: 'https://api.z.ai/api/coding/paas/v4' },
  { id: 'international_api', baseUrl: 'https://api.z.ai/api/paas/v4' },
  { id: 'china_coding', baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4' },
  { id: 'china_api', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
]

/** Base URL of a Z.ai entrypoint. */
export function zaiEntrypointBaseUrl(entrypoint: ZaiEntrypoint): string {
  return ZAI_ENTRYPOINTS.find(e => e.id === entrypoint)?.baseUrl ?? ZAI_ENTRYPOINTS[0]!.baseUrl
}

/** The entrypoint a stored base URL belongs to (International Coding when unknown). */
export function zaiEntrypointForUrl(url: string | undefined): ZaiEntrypoint {
  const normalized = (url ?? '').trim().replace(/\/+$/, '')
  return ZAI_ENTRYPOINTS.find(e => e.baseUrl === normalized)?.id ?? 'international_coding'
}

// ============================================================
// Ollama
// ============================================================

/** Ollama's minimum context size. */
export const OLLAMA_MIN_NUM_CTX = 128

/** Whether a custom endpoint is an Ollama server (default port 11434 or an "ollama" host). */
export function isOllamaUrl(url: string | undefined): boolean {
  if (!url) return false
  try {
    const parsed = new URL(url.trim())
    return parsed.port === '11434' || parsed.hostname.includes('ollama')
  } catch {
    return false
  }
}

/** A usable `num_ctx`: a whole number of at least 128, else undefined. */
export function normalizeNumCtx(value: unknown): number | undefined {
  const n = typeof value === 'string' ? Number(value.trim()) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= OLLAMA_MIN_NUM_CTX ? n : undefined
}

// ============================================================
// Custom headers (OpenAI Compatible)
// ============================================================

/** An HTTP header name (RFC 7230 token). */
export function isValidHeaderName(name: string): boolean {
  return /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)
}

/** What HTTP lets a header's value hold: Latin-1 without the control characters, but with a tab. */
const NOT_IN_A_HEADER = /[^\t\x20-\x7e\x80-\xff]/u

/**
 * The place (from 1) of the first character that no header's value can hold, such as a curly quote, an emoji or a line
 * break; null when it can be sent. A request with one fails before it leaves, in words that name no header (#1803).
 */
export function unsendableHeaderCharacter(value: string): number | null {
  const at = value.search(NOT_IN_A_HEADER)
  return at < 0 ? null : [...value.slice(0, at)].length + 1
}

/**
 * Headers of an endpoint: the custom headers plus the Host header when one is
 * set. Names that are not header names and values with line breaks are left out.
 */
export function endpointRequestHeaders(endpoint: { headers?: Record<string, string>; hostHeader?: string } | undefined): Record<string, string> | undefined {
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(endpoint?.headers ?? {})) {
    if (typeof value === 'string' && isValidHeaderName(name) && !/[\r\n]/.test(value)) headers[name] = value
  }
  const host = endpoint?.hostHeader?.trim()
  if (host && !/[\r\n\s/]/.test(host)) headers.Host = host
  return Object.keys(headers).length > 0 ? headers : undefined
}

// ============================================================
// Normalization (what the setup RPC stores)
// ============================================================

function trimmed(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/** Drops empty and unknown values so config.json keeps only what was chosen. */
export function normalizeProviderOptions(options: ProviderOptions | undefined | null): ProviderOptions | undefined {
  if (!options) return undefined
  const out: ProviderOptions = {}

  const b = options.bedrock
  if (b) {
    const bedrock: BedrockProviderOptions = {}
    const region = trimmed(b.region)
    if (region) bedrock.region = region
    const profile = trimmed(b.profile)
    if (profile) bedrock.profile = profile
    const arn = trimmed(b.customArn)
    if (arn) bedrock.customArn = arn
    if (b.crossRegion === false) bedrock.crossRegion = false
    if (b.globalInference === true) bedrock.globalInference = true
    if (b.serviceTier === 'flex' || b.serviceTier === 'priority') bedrock.serviceTier = b.serviceTier
    const vpc = trimmed(b.vpcEndpoint)
    if (vpc) bedrock.vpcEndpoint = vpc.replace(/\/+$/, '')
    if (b.promptCaching === false) bedrock.promptCaching = false
    if (b.enable1MContext === true) bedrock.enable1MContext = true
    if (Object.keys(bedrock).length > 0) out.bedrock = bedrock
  }

  const r = options.openRouter
  if (r) {
    const order = (r.order ?? []).map(s => (typeof s === 'string' ? s.trim() : '')).filter(Boolean)
    const openRouter: OpenRouterProviderOptions = {}
    if (order.length > 0) openRouter.order = [...new Set(order)]
    if (typeof r.allowFallbacks === 'boolean' && order.length > 0) openRouter.allowFallbacks = r.allowFallbacks
    if (Object.keys(openRouter).length > 0) out.openRouter = openRouter
  }

  const codestral = trimmed(options.mistral?.codestralBaseUrl)
  if (codestral) out.mistral = { codestralBaseUrl: codestral.replace(/\/+$/, '') }

  const a = options.anthropic
  if (a) {
    const anthropic: AnthropicProviderOptions = {}
    const baseUrl = trimmed(a.baseUrl)
    if (baseUrl) anthropic.baseUrl = baseUrl.replace(/\/+$/, '')
    if (a.useAuthToken === true) anthropic.useAuthToken = true
    if (Object.keys(anthropic).length > 0) out.anthropic = anthropic
  }

  return Object.keys(out).length > 0 ? out : undefined
}

/** Comma- or newline-separated OpenRouter provider slugs. */
export function parseProviderOrder(value: string): string[] {
  return value.split(/[,\n]/).map(s => s.trim()).filter(Boolean)
}

// ============================================================
// Request changes (applied in the Pi subprocess)
// ============================================================

export interface PayloadContext {
  /** Pi provider id of the connection (after `toPiProviderId`). */
  provider?: string
  providerOptions?: ProviderOptions
  /** Ollama `num_ctx` of the custom endpoint. */
  numCtx?: number
  /** The build's edition (PRV-07); tests pass one. */
  edition?: NexgileEdition
}

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** A Converse `ContentBlock`/`SystemContentBlock` list without its cache points. */
function withoutCachePoints(blocks: unknown): unknown {
  if (!Array.isArray(blocks)) return blocks
  return blocks.filter(block => !(isObject(block) && 'cachePoint' in block))
}

function applyBedrock(body: JsonObject, options: BedrockProviderOptions): JsonObject | undefined {
  let changed = false
  const next: JsonObject = { ...body }
  if (options.customArn) {
    next.modelId = options.customArn
    changed = true
  }
  if (options.serviceTier === 'flex' || options.serviceTier === 'priority') {
    next.serviceTier = { type: options.serviceTier }
    changed = true
  }
  // Claude models only (an ARN names no model, so it is trusted to be one)
  if (options.enable1MContext && (String(body.modelId ?? '').includes('anthropic') || options.customArn)) {
    const fields = isObject(body.additionalModelRequestFields) ? { ...body.additionalModelRequestFields } : {}
    const betas = Array.isArray(fields.anthropic_beta) ? fields.anthropic_beta.map(String) : []
    if (!betas.includes(BEDROCK_1M_CONTEXT_BETA)) betas.push(BEDROCK_1M_CONTEXT_BETA)
    fields.anthropic_beta = betas
    next.additionalModelRequestFields = fields
    changed = true
  }
  if (options.promptCaching === false) {
    next.system = withoutCachePoints(body.system)
    if (Array.isArray(body.messages)) {
      next.messages = body.messages.map(message => isObject(message) && Array.isArray(message.content)
        ? { ...message, content: withoutCachePoints(message.content) }
        : message)
    }
    changed = true
  }
  return changed ? next : undefined
}

/**
 * The provider request body with the connection's provider options applied, or
 * undefined when nothing changes. Recognizes a Bedrock Converse input (`modelId`
 * + `messages`) and a Chat Completions body (`model` + `messages`).
 */
/**
 * OpenRouter routing in a TAA build (PRV-07): no Chinese-domiciled host in `order` or
 * `only`, and those hosts in `ignore`, so OpenRouter's load balancing never picks one.
 */
export function taaOpenRouterRouting(provider: JsonObject): JsonObject {
  const allowed = (list: unknown) => Array.isArray(list) ? list.filter(slug => typeof slug === 'string' && !isTaaRestrictedEndpointProvider(slug)) : undefined
  const next: JsonObject = { ...provider }
  const order = allowed(provider.order)
  if (order) next.order = order
  const only = allowed(provider.only)
  if (only) next.only = only
  const ignore = Array.isArray(provider.ignore) ? provider.ignore.filter((slug): slug is string => typeof slug === 'string') : []
  next.ignore = [...new Set([...ignore, ...TAA_OPENROUTER_IGNORED_PROVIDERS])]
  return next
}

export function applyProviderOptionsToPayload(payload: unknown, context: PayloadContext): unknown {
  if (!isObject(payload) || !Array.isArray(payload.messages)) return undefined
  const options = context.providerOptions

  if (context.provider === 'amazon-bedrock' && typeof payload.modelId === 'string') {
    return options?.bedrock ? applyBedrock(payload, options.bedrock) : undefined
  }

  if (typeof payload.model !== 'string') return undefined
  const extras: JsonObject = {}
  if (context.provider === 'openrouter' && options?.openRouter?.order?.length && !('provider' in payload)) {
    extras.provider = {
      order: options.openRouter.order,
      ...(typeof options.openRouter.allowFallbacks === 'boolean' ? { allow_fallbacks: options.openRouter.allowFallbacks } : {}),
    }
  }
  if (context.provider === 'openrouter' && (context.edition ?? NEXGILE_EDITION) === 'taa') {
    extras.provider = taaOpenRouterRouting(isObject(extras.provider) ? extras.provider : isObject(payload.provider) ? payload.provider : {})
  }
  const numCtx = normalizeNumCtx(context.numCtx)
  if (numCtx) {
    const current = isObject(payload.options) ? payload.options : {}
    if (!('num_ctx' in current)) extras.options = { ...current, num_ctx: numCtx }
  }
  return Object.keys(extras).length > 0 ? { ...payload, ...extras } : undefined
}
