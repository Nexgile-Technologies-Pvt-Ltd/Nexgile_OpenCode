/**
 * Provider catalog (PRV-01): the ten providers of the Coding Agent that OpenCode
 * did not have (Qwen Code, GCP Vertex AI, LM Studio, Requesty, LiteLLM, SambaNova,
 * Fireworks AI, Baseten, Unbound, Poe), and Microsoft Foundry for Claude (COW-03).
 *
 * Renderer-safe: no Pi SDK and no Node imports. The setup form (ApiKeyInput), the
 * setup RPC and the runtime all read the same entries, so a provider's label, base
 * URL, headers and models cannot drift between the screen and the requests.
 *
 * Each provider takes one of five routes:
 * - `pi`: a provider the Pi SDK knows (Fireworks AI, Baseten); its own catalog
 *   gives the models, prices and context windows.
 * - `openai-compat`: an OpenAI-compatible endpoint (`pi_compat` connection with
 *   `customEndpoint.api = 'openai-completions'`), with the provider's base URL and
 *   headers.
 * - `vertex`: Gemini through the Pi SDK's `google-vertex` provider, or Claude
 *   through the Claude Agent SDK's Vertex support.
 * - `qwen-code`: OpenAI-compatible with the token read from Qwen Code's OAuth
 *   credentials file.
 * - `foundry`: Claude deployments of a Microsoft Foundry resource, through the
 *   Claude Agent SDK's Foundry support (`CLAUDE_CODE_USE_FOUNDRY`), with an API key
 *   or Microsoft Entra ID.
 */

import {
  FOUNDRY_CLAUDE_DEFAULT_MODEL_ID,
  FOUNDRY_CLAUDE_MODELS,
  QWEN_CODE_DEFAULT_MODEL_ID,
  QWEN_CODE_MODELS,
  SAMBANOVA_DEFAULT_MODEL_ID,
  SAMBANOVA_MODELS,
  VERTEX_CLAUDE_DEFAULT_MODEL_ID,
  VERTEX_CLAUDE_MODELS,
} from './provider-catalog-models.ts'
import { NEXGILE_EDITION, editionDefaultModelId, filterModelsForEdition, isProviderExcludedInEdition, type NexgileEdition } from './taa.ts'

export type CatalogProviderId =
  | 'baseten'
  | 'fireworks'
  | 'litellm'
  | 'lmstudio'
  | 'microsoft-foundry'
  | 'poe'
  | 'qwen-code'
  | 'requesty'
  | 'sambanova'
  | 'unbound'
  | 'vertex'

/** A model of a static registry. Prices are USD per million tokens. */
export interface CatalogModel {
  id: string
  contextWindow: number
  maxTokens: number
  supportsImages: boolean
  inputPrice: number
  outputPrice: number
  cacheReadsPrice?: number
  cacheWritesPrice?: number
  reasoning?: boolean
  /** Kept so saved connections still resolve; hidden in pickers. */
  deprecated?: boolean
}

export type CatalogRoute = 'pi' | 'openai-compat' | 'vertex' | 'qwen-code' | 'foundry'

/**
 * How the base URL is set:
 * - `fixed`: the provider's own endpoint, no field (SambaNova, Unbound, …)
 * - `editable`: a field prefilled with the default (LM Studio, LiteLLM, Poe)
 * - `custom-toggle`: the default unless "Use custom base URL" is ticked (Requesty)
 */
export type CatalogBaseUrlMode = 'fixed' | 'editable' | 'custom-toggle'

/** Where the model list comes from. */
export type CatalogModelSource =
  | { kind: 'static'; models: CatalogModel[]; defaultModelId: string }
  /** The Pi SDK catalog of `piAuthProvider`. */
  | { kind: 'pi' }
  /** `GET <base>/models` on the provider (Refresh models). */
  | { kind: 'fetch'; defaultModelId?: string }

export interface CatalogProvider {
  id: CatalogProviderId
  /** Label in the provider list, as in the reference. */
  label: string
  route: CatalogRoute
  /** Pi provider id for `pi` routes (and Gemini on Vertex). */
  piAuthProvider?: string
  /** The provider's endpoint (before {@link catalogBaseUrl} normalizes it). */
  defaultBaseUrl?: string
  baseUrlMode: CatalogBaseUrlMode
  /** i18n key of the base URL field label. */
  baseUrlLabelKey?: string
  /** `required`: no key, no connection; `optional`: local servers; `none`: no key field. */
  apiKey: 'required' | 'optional' | 'none'
  /** Name used in "<name> API Key" and "Get <name> API Key". */
  keyName?: string
  keyPlaceholder?: string
  /** "Get … API key" link. `labelKey` overrides the generic label. */
  getApiKey?: { url: string; labelKey?: string }
  models: CatalogModelSource
  /** Sent with every request (and the model list). */
  headers?: Record<string, string>
}

/** Who the app is, for gateways that ask (the reference sends the same pair). */
export const CATALOG_APP_HEADERS: Readonly<Record<string, string>> = {
  'HTTP-Referer': 'https://code.nexgile.com',
  'X-Title': 'Nexgile Code',
}

export const QWEN_CODE_DEFAULT_CREDENTIALS_PATH = '~/.qwen/oauth_creds.json'
export const QWEN_CODE_DEFAULT_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
/** Google's recommendation, and with `us` and `eu` the only endpoints that serve Claude models newer than Sonnet 4.6. */
export const VERTEX_DEFAULT_REGION = 'global'

/** Vertex AI's global and multi-region (`us`, `eu`) endpoints, then the regions as listed by the reference. */
export const VERTEX_REGIONS: readonly string[] = [
  'global', 'us', 'eu',
  'us-central1', 'us-east1', 'us-east4', 'us-east5', 'us-south1', 'us-west1', 'us-west2', 'us-west3',
  'us-west4', 'northamerica-northeast1', 'northamerica-northeast2', 'southamerica-east1', 'europe-west1',
  'europe-west2', 'europe-west3', 'europe-west4', 'europe-west6', 'europe-central2', 'asia-east1', 'asia-east2',
  'asia-northeast1', 'asia-northeast2', 'asia-northeast3', 'asia-south1', 'asia-south2', 'asia-southeast1',
  'asia-southeast2', 'australia-southeast1', 'australia-southeast2', 'me-west1', 'me-central1', 'africa-south1',
]

/** Which models a Vertex connection runs: Gemini through Pi, Claude through the Claude Agent SDK. */
export type VertexModelFamily = 'gemini' | 'claude'

/** Vertex settings kept on the connection (the credentials JSON goes to the credential store). */
export interface VertexConnectionConfig {
  family: VertexModelFamily
  projectId: string
  region: string
  /** Path of a service-account key file. Without it (and without stored JSON), application default credentials. */
  keyFile?: string
  /** "Enable 1M context window (Beta)" for the Claude models that offer it on Vertex ({@link VERTEX_1M_CONTEXT_MODEL_IDS}). */
  enable1MContext?: boolean
}

/** Google Cloud region names (`us-central1`, `northamerica-northeast2`), `global`, and the multi-regions `us` and `eu`. */
const VERTEX_REGION_NAME = /^(?:global|us|eu|[a-z]+-[a-z]+\d{1,2})$/

/** The host Vertex AI answers a location at, or null for a name that is not one (so it cannot change the host). */
export function vertexHost(region: string): string | null {
  if (!VERTEX_REGION_NAME.test(region)) return null
  if (region === 'global') return 'aiplatform.googleapis.com'
  if (region === 'us' || region === 'eu') return `aiplatform.${region}.rep.googleapis.com`
  return `${region}-aiplatform.googleapis.com`
}
/** Google Cloud project ids (`my-project-123`, a legacy `example.com:my-project`): nothing a path could carry. */
const VERTEX_PROJECT_ID = /^(?:[a-z][a-z0-9.-]*:)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

/** Where Vertex AI is called for a project and region (RUN-23). */
export interface VertexEndpoint {
  /** {@link vertexHost} of the region. */
  host: string
  /** `https://<host>/v1`: the Claude CLI's `ANTHROPIC_VERTEX_BASE_URL`. */
  apiBase: string
  /** `https://<host>/v1/projects/<project>/locations/<region>`: every model of the project in the region is under it. */
  locationBase: string
  projectId: string
  region: string
}

/**
 * RUN-23: the Vertex AI endpoint of a project in a region, as Google's clients call it, or null when the project id or
 * region is not one Google would accept (so it cannot change the host or path).
 */
export function vertexEndpoint(projectId: string | undefined, region: string | undefined): VertexEndpoint | null {
  const project = projectId?.trim() ?? ''
  const location = region?.trim() ?? ''
  const host = vertexHost(location)
  if (!host || !VERTEX_PROJECT_ID.test(project)) return null
  const apiBase = `https://${host}/v1`
  return { host, apiBase, locationBase: `${apiBase}/projects/${project}/locations/${location}`, projectId: project, region: location }
}

/** Claude models on Vertex AI with the 1M context window beta (as the reference's `VERTEX_1M_CONTEXT_MODEL_IDS`). */
export const VERTEX_1M_CONTEXT_MODEL_IDS: readonly string[] = [
  'claude-sonnet-4@20250514',
  'claude-sonnet-4-5@20250929',
  'claude-sonnet-4-6',
  'claude-opus-4-6',
]

/** True when a Claude-on-Vertex request for `modelId` should ask for the 1M context window. */
export function vertexUses1MContext(vertex: VertexConnectionConfig | undefined | null, modelId: string | undefined | null): boolean {
  if (!vertex || vertex.family !== 'claude' || vertex.enable1MContext !== true || !modelId) return false
  return VERTEX_1M_CONTEXT_MODEL_IDS.includes(modelId.replace(/\[1m\]$/, ''))
}

export const VERTEX_GEMINI_PI_PROVIDER = 'google-vertex'

/**
 * How a Microsoft Foundry connection signs in: its resource key, Microsoft Entra ID on the computer it runs on, or
 * (RUN-23, the cloud) a Microsoft Entra ID service principal pasted in the form.
 */
export type FoundryAuthMethod = 'api_key' | 'entra_id' | 'service_principal'

/**
 * Microsoft Foundry settings kept on the connection (COW-03). One of `resource` and
 * `baseUrl` is set: the resource name (requests go to
 * `https://<resource>.services.ai.azure.com/anthropic`) or the endpoint as entered. The key,
 * with `auth: 'api_key'`, is in the credential store; with `entra_id` the Claude Agent SDK
 * signs in with the Azure credential chain (`az login`, environment, managed identity); with
 * `service_principal` the principal is in the credential store (`{ tenantId, clientId, clientSecret }`
 * as a service account JSON) and the cloud runner gets its access tokens (RUN-23).
 */
export interface FoundryConnectionConfig {
  resource?: string
  baseUrl?: string
  auth: FoundryAuthMethod
}

/** RUN-23: a Microsoft Entra ID service principal (an app registration and one of its client secrets). */
export interface FoundryServicePrincipal {
  /** The directory (tenant) ID, or a verified domain such as `contoso.onmicrosoft.com`. */
  tenantId: string
  /** The application (client) ID. */
  clientId: string
  clientSecret: string
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TENANT_DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i
/** Entra ID client secrets are 40 characters; certificates and longer values are not pasted here. */
const CLIENT_SECRET_MAX = 256

/**
 * A pasted service principal: the JSON `az ad sp create-for-rbac` prints (`appId`, `password`, `tenant`), or the
 * same with `clientId`, `clientSecret`, `tenantId` (also in snake case). Returns the principal, or a sentence for the
 * person that never holds the secret.
 */
export function parseFoundryServicePrincipal(text: string | undefined | null): { principal: FoundryServicePrincipal } | { error: string } {
  let value: unknown
  try {
    value = JSON.parse(text?.trim() ?? '')
  } catch {
    return { error: 'The service principal is not valid JSON. Paste what az ad sp create-for-rbac prints.' }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'The service principal is not a JSON object. Paste what az ad sp create-for-rbac prints.' }
  const record = value as Record<string, unknown>
  const field = (...names: string[]) => {
    for (const name of names) {
      const found = record[name]
      if (typeof found === 'string' && found.trim()) return found.trim()
    }
    return ''
  }
  const tenantId = field('tenant', 'tenantId', 'tenant_id')
  const clientId = field('appId', 'clientId', 'client_id')
  const clientSecret = field('password', 'clientSecret', 'client_secret')
  if (!tenantId || !clientId || !clientSecret) {
    return { error: 'The service principal needs its tenant, appId and password. Paste what az ad sp create-for-rbac prints.' }
  }
  if (!GUID.test(tenantId) && !(TENANT_DOMAIN.test(tenantId) && tenantId.length <= 253)) return { error: 'The service principal\'s tenant is not a directory (tenant) ID or domain.' }
  if (!GUID.test(clientId)) return { error: 'The service principal\'s appId is not an application (client) ID.' }
  if (clientSecret.length > CLIENT_SECRET_MAX || /\s/.test(clientSecret)) return { error: 'The service principal\'s password is not a client secret.' }
  return { principal: { tenantId: tenantId.toLowerCase(), clientId: clientId.toLowerCase(), clientSecret } }
}

/** A Foundry resource name, as Azure allows it. */
const FOUNDRY_RESOURCE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?$/

/**
 * The resource or endpoint typed in the Foundry form, as connection settings. A resource
 * name stays a name; a URL loses a trailing `/v1/messages`, `/v1` or `/`, and the resource
 * endpoint `https://<resource>.services.ai.azure.com` gets the Claude path `/anthropic`.
 */
export function parseFoundryEndpoint(input: string | undefined | null): Pick<FoundryConnectionConfig, 'resource' | 'baseUrl'> | null {
  const value = input?.trim()
  if (!value) return null
  if (!value.includes('/') && !value.includes('.')) return FOUNDRY_RESOURCE.test(value) ? { resource: value } : null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.search || url.hash || url.username || url.password) return null
  let path = url.pathname.replace(/\/+$/, '').replace(/\/v1(\/messages)?$/, '')
  if (!path && /\.services\.ai\.azure\.com$/i.test(url.hostname)) path = '/anthropic'
  return { baseUrl: `${url.protocol}//${url.host}${path}` }
}

/** The endpoint a Foundry connection sends requests to, for display. */
export function foundryEndpointUrl(foundry: Pick<FoundryConnectionConfig, 'resource' | 'baseUrl'> | undefined | null): string {
  if (foundry?.baseUrl) return foundry.baseUrl
  return foundry?.resource ? `https://${foundry.resource}.services.ai.azure.com/anthropic` : ''
}

/** Every catalog provider, whatever the edition (tests and {@link catalogForEdition}). */
export const FULL_PROVIDER_CATALOG: readonly CatalogProvider[] = [
  {
    id: 'baseten',
    label: 'Baseten',
    route: 'pi',
    piAuthProvider: 'baseten',
    defaultBaseUrl: 'https://inference.baseten.co/v1',
    baseUrlMode: 'fixed',
    apiKey: 'required',
    keyName: 'Baseten',
    getApiKey: { url: 'https://app.baseten.co/settings/api_keys' },
    models: { kind: 'pi' },
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    route: 'pi',
    piAuthProvider: 'fireworks',
    defaultBaseUrl: 'https://api.fireworks.ai/inference/v1',
    baseUrlMode: 'fixed',
    apiKey: 'required',
    keyName: 'Fireworks',
    keyPlaceholder: 'fw_...',
    getApiKey: { url: 'https://fireworks.ai/' },
    models: { kind: 'pi' },
  },
  {
    id: 'vertex',
    label: 'GCP Vertex AI',
    route: 'vertex',
    piAuthProvider: VERTEX_GEMINI_PI_PROVIDER,
    baseUrlMode: 'fixed',
    apiKey: 'none',
    models: { kind: 'static', models: VERTEX_CLAUDE_MODELS, defaultModelId: VERTEX_CLAUDE_DEFAULT_MODEL_ID },
  },
  {
    id: 'litellm',
    label: 'LiteLLM',
    route: 'openai-compat',
    defaultBaseUrl: 'http://localhost:4000',
    baseUrlMode: 'editable',
    baseUrlLabelKey: 'apiSetup.provider.litellmBaseUrl',
    apiKey: 'optional',
    keyName: 'LiteLLM',
    models: { kind: 'fetch', defaultModelId: 'claude-sonnet-5-6' },
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    route: 'openai-compat',
    defaultBaseUrl: 'http://localhost:1234',
    baseUrlMode: 'editable',
    baseUrlLabelKey: 'apiSetup.provider.lmStudioBaseUrl',
    apiKey: 'none',
    models: { kind: 'fetch', defaultModelId: 'mistralai/devstral-small-2505' },
  },
  {
    id: 'microsoft-foundry',
    label: 'Microsoft Foundry',
    route: 'foundry',
    baseUrlMode: 'fixed',
    apiKey: 'required',
    keyName: 'Foundry',
    getApiKey: { url: 'https://ai.azure.com/' },
    models: { kind: 'static', models: FOUNDRY_CLAUDE_MODELS, defaultModelId: FOUNDRY_CLAUDE_DEFAULT_MODEL_ID },
  },
  {
    id: 'poe',
    label: 'Poe',
    route: 'openai-compat',
    defaultBaseUrl: 'https://api.poe.com/v1',
    baseUrlMode: 'editable',
    baseUrlLabelKey: 'apiSetup.provider.poeBaseUrl',
    apiKey: 'required',
    keyName: 'Poe',
    getApiKey: { url: 'https://poe.com/api_key' },
    models: { kind: 'fetch' },
  },
  {
    id: 'qwen-code',
    label: 'Qwen Code',
    route: 'qwen-code',
    defaultBaseUrl: QWEN_CODE_DEFAULT_BASE_URL,
    baseUrlMode: 'fixed',
    apiKey: 'none',
    models: { kind: 'static', models: QWEN_CODE_MODELS, defaultModelId: QWEN_CODE_DEFAULT_MODEL_ID },
  },
  {
    id: 'requesty',
    label: 'Requesty',
    route: 'openai-compat',
    defaultBaseUrl: 'https://router.requesty.ai/v1',
    baseUrlMode: 'custom-toggle',
    baseUrlLabelKey: 'apiSetup.provider.baseUrl',
    apiKey: 'required',
    keyName: 'Requesty',
    getApiKey: { url: 'https://app.requesty.ai/api-keys', labelKey: 'apiSetup.provider.getRequestyApiKey' },
    models: { kind: 'fetch', defaultModelId: 'anthropic/claude-sonnet-5-6' },
    headers: { ...CATALOG_APP_HEADERS },
  },
  {
    id: 'sambanova',
    label: 'SambaNova',
    route: 'openai-compat',
    defaultBaseUrl: 'https://api.sambanova.ai/v1',
    baseUrlMode: 'fixed',
    apiKey: 'required',
    keyName: 'SambaNova',
    getApiKey: { url: 'https://cloud.sambanova.ai/?utm_source=nexgilecode&utm_medium=external&utm_campaign=cloud_signup' },
    models: { kind: 'static', models: SAMBANOVA_MODELS, defaultModelId: SAMBANOVA_DEFAULT_MODEL_ID },
  },
  {
    id: 'unbound',
    label: 'Unbound',
    route: 'openai-compat',
    defaultBaseUrl: 'https://api.getunbound.ai/v1',
    baseUrlMode: 'fixed',
    apiKey: 'required',
    keyName: 'Unbound',
    getApiKey: { url: 'https://gateway.getunbound.ai' },
    models: { kind: 'fetch', defaultModelId: 'anthropic/claude-sonnet-5' },
    headers: {
      ...CATALOG_APP_HEADERS,
      'X-Unbound-Metadata': JSON.stringify({ labels: [{ key: 'app', value: 'nexgile-code' }] }),
    },
  },
]

/**
 * The catalog of an edition (PRV-07). The standard edition gets every entry; the TAA
 * edition drops Qwen Code, removes the Chinese-origin models from the static registries
 * (SambaNova's DeepSeek, Qwen and MiniMax rows) and moves a default that pointed at one
 * of them to the first model left.
 */
export function catalogForEdition(providers: readonly CatalogProvider[], edition: NexgileEdition): readonly CatalogProvider[] {
  if (edition !== 'taa') return providers
  return providers
    .filter(p => !isProviderExcludedInEdition(p.id, edition))
    .map(p => {
      if (p.models.kind === 'static') {
        const models = filterModelsForEdition(p.models.models, edition)
        if (models.length === p.models.models.length) return p
        const defaultModelId = editionDefaultModelId(p.models.defaultModelId, catalogPickerModels(models), edition) ?? models[0]?.id ?? ''
        return { ...p, models: { kind: 'static' as const, models, defaultModelId } }
      }
      if (p.models.kind === 'fetch' && p.models.defaultModelId) {
        const defaultModelId = editionDefaultModelId(p.models.defaultModelId, [], edition)
        return { ...p, models: { kind: 'fetch' as const, ...(defaultModelId ? { defaultModelId } : {}) } }
      }
      return p
    })
}

/** The providers this build offers (every one in the standard edition). */
export const PROVIDER_CATALOG: readonly CatalogProvider[] = catalogForEdition(FULL_PROVIDER_CATALOG, NEXGILE_EDITION)

const BY_ID = new Map<string, CatalogProvider>(PROVIDER_CATALOG.map(p => [p.id, p]))

export function getCatalogProvider(id: string | undefined | null): CatalogProvider | undefined {
  return id ? BY_ID.get(id) : undefined
}

export function isCatalogProviderId(id: string | undefined | null): id is CatalogProviderId {
  return !!id && BY_ID.has(id)
}

/** Providers whose OpenAI API sits under `/v1` while users enter the server root (LM Studio, LiteLLM). */
const ROOT_URL_PROVIDERS: ReadonlySet<CatalogProviderId> = new Set(['lmstudio', 'litellm'])

/**
 * The base URL requests go to: the entered one, else the default, without a trailing
 * slash. LM Studio and LiteLLM take the server root (as in the reference) and get `/v1`.
 */
export function catalogBaseUrl(provider: CatalogProvider, entered?: string | null): string {
  const raw = (provider.baseUrlMode !== 'fixed' && entered?.trim()) || provider.defaultBaseUrl || ''
  let url = raw.trim().replace(/\/+$/, '')
  if (ROOT_URL_PROVIDERS.has(provider.id) && url && !/\/v1$/.test(url)) url = `${url}/v1`
  return url
}

/** The OpenAI-style model list of a provider: `<base>/models`. */
export function catalogModelsUrl(provider: CatalogProvider, entered?: string | null): string {
  return `${catalogBaseUrl(provider, entered)}/models`
}

/** Headers for a request to the provider: its own headers plus the bearer key, if any. */
export function catalogRequestHeaders(provider: CatalogProvider, apiKey?: string | null): Record<string, string> {
  const headers: Record<string, string> = { ...(provider.headers ?? {}) }
  const key = apiKey?.trim()
  if (key) headers.Authorization = `Bearer ${key}`
  return headers
}

/** Models of a static registry, without deprecated rows unless every row is deprecated. */
export function catalogPickerModels(models: readonly CatalogModel[]): CatalogModel[] {
  const current = models.filter(m => !m.deprecated)
  return current.length > 0 ? current : [...models]
}

/** A model of a provider's static registry (Claude on Vertex or Foundry, SambaNova, Qwen Code). */
export function findCatalogModel(providerId: string | undefined, modelId: string): CatalogModel | undefined {
  const provider = getCatalogProvider(providerId)
  if (!provider || provider.models.kind !== 'static') return undefined
  const bare = modelId.startsWith('pi/') ? modelId.slice(3) : modelId
  return provider.models.models.find(m => m.id === bare)
}

export interface FetchedProviderModel {
  id: string
  contextWindow?: number
}

/**
 * Read an OpenAI-style model list (`{ data: [{ id }] }`). LM Studio, LiteLLM, Requesty,
 * Unbound and Poe all answer this shape; some add a context window (Poe as
 * `context_window: { context_length }`).
 */
export function parseProviderModelList(body: unknown): FetchedProviderModel[] {
  const list = Array.isArray(body)
    ? body
    : body && typeof body === 'object' && Array.isArray((body as { data?: unknown }).data)
      ? (body as { data: unknown[] }).data
      : []
  const seen = new Set<string>()
  const models: FetchedProviderModel[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const id = (entry as { id?: unknown }).id
    if (typeof id !== 'string' || !id.trim() || seen.has(id)) continue
    seen.add(id)
    const raw = entry as Record<string, unknown>
    const nested = raw.context_window && typeof raw.context_window === 'object'
      ? (raw.context_window as { context_length?: unknown }).context_length
      : undefined
    const contextWindow = [raw.context_window, raw.context_length, raw.max_context_length, nested]
      .find((v): v is number => typeof v === 'number' && v > 0)
    models.push(contextWindow ? { id, contextWindow } : { id })
  }
  return models.sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * Fetch a provider's model list. Used by the setup form's Refresh models (through
 * the main process, so no browser CORS applies). Throws on an HTTP error.
 */
export async function fetchCatalogProviderModels(
  provider: CatalogProvider,
  options: { baseUrl?: string | null; apiKey?: string | null; timeoutMs?: number; fetchImpl?: typeof fetch },
): Promise<FetchedProviderModel[]> {
  const doFetch = options.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000)
  try {
    const response = await doFetch(catalogModelsUrl(provider, options.baseUrl), {
      headers: { Accept: 'application/json', ...catalogRequestHeaders(provider, options.apiKey) },
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(`${provider.label} models request failed: ${response.status} ${response.statusText}`.trim())
    }
    // PRV-07: a TAA build never lists a Chinese-origin model from a fetched catalog
    return filterModelsForEdition(parseProviderModelList(await response.json()))
  } finally {
    clearTimeout(timer)
  }
}
