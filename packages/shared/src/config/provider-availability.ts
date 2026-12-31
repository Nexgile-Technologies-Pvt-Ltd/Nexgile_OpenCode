/**
 * Which AI providers a workspace can use where it runs (RUN-11 step 4). Browser-safe: the web app's provider
 * setup (WEB-06) hides with it, and the cloud runner refuses with it, so the two never disagree. WEB-06 imports
 * this file and keeps no copy.
 *
 * On the desktop everything is available: `providerAvailability({ host: 'desktop', … })` answers
 * `{ available: true }` for every input, so the desktop does not change.
 *
 * In the cloud (`host: 'cloud'`), every preset and catalog id of `provider-presets.ts` and `provider-catalog.ts`
 * has a row in {@link CLOUD_PROVIDER_RULES} (a test fails on an id without one, so a new provider must be
 * classified):
 *
 * - `available`: API-key providers with a public endpoint, Vertex AI with a pasted service-account JSON;
 * - `public-url`: OpenAI-compatible, custom, LiteLLM and LM Studio, available with a public `https://` base URL
 *   (`checkCloudEndpointUrl`); their local default address is not pre-filled in the cloud
 *   (`cloudDefaultBaseUrl`), and without an address they answer `cloud.ai.localAddress`;
 * - `unavailable`: Qwen Code (`cloud.ai.localCredentialFile`: its token is a file on the person's computer);
 * - `sign-in`: the Claude Pro or Max, ChatGPT and GitHub Copilot sign-ins, available only when listed in
 *   `enabledSignIns` (the runner's sign-in policy, RUN-11 step 2), else `cloud.ai.signInNotOffered`.
 *
 * Whatever the row, an AWS profile or environment credentials for Bedrock and Microsoft Entra ID for Foundry
 * (`authType` `profile`, `environment` or `entra_id`) answer `cloud.ai.environmentAuth`, and a provider the
 * build's edition leaves out (`isProviderExcludedInEdition`) answers `cloud.ai.notInEdition`, as the desktop
 * leaves it out too.
 *
 * `providerAvailabilityOfSetup` derives the same input from a connection setup request (the runner's path), so
 * the runner and the screen ask one function.
 */
import { isProviderExcludedInEdition, type NexgileEdition, NEXGILE_EDITION } from './taa.ts'

export type ProviderHostKind = 'desktop' | 'cloud'

/** A subscription sign-in. */
export type CloudSignInKind = 'claude' | 'chatgpt' | 'copilot'

export type ProviderAvailabilityReason =
  | 'cloud.ai.localAddress'
  | 'cloud.ai.environmentAuth'
  | 'cloud.ai.localCredentialFile'
  | 'cloud.ai.signInNotOffered'
  | 'cloud.ai.notInEdition'
  | 'cloud.ai.unknownProvider'

export type ProviderAvailability = { available: true } | { available: false; reasonKey: ProviderAvailabilityReason }

/**
 * What `cloud-workspace:get-provider-policy` answers (RUN-11 step 4): the part of the cloud's provider rules that
 * changes at run time. WEB-06 hides with {@link providerAvailability} and reads only this from the runner.
 */
export interface CloudProviderPolicy {
  /** The sign-ins the runner offers now, sorted (none while OPS-16's `cloud.signin` is off). */
  enabledSignIns: CloudSignInKind[]
  /** Whether members may add the workspace's own connections (WEB-17; true until then). */
  allowWorkspaceConnections: boolean
  /** The organisation's shared connections (WEB-17; none until then). */
  orgConnectionSlugs: string[]
  /** Changes when the organisation's AI settings change (WEB-17; 0 until then). */
  aiSettingsVersion: number
}

export type CloudProviderRule =
  | { kind: 'available' }
  | { kind: 'public-url' }
  | { kind: 'unavailable'; reasonKey: ProviderAvailabilityReason }
  | { kind: 'sign-in'; signIn: CloudSignInKind }

const AVAILABLE: CloudProviderRule = { kind: 'available' }
const PUBLIC_URL: CloudProviderRule = { kind: 'public-url' }

/**
 * Every provider id the setup screen offers, classified for the cloud. Keys: the API-key presets
 * (`API_KEY_PRESETS`, `OPENAI_PRESETS`, `PI_PRESETS`, `GOOGLE_PRESETS`), the makers of an organisation's AI page (`ORG_MAKER_PRESETS`), the catalog ids (`PROVIDER_CATALOG`),
 * and the built-in sign-in connections (`claude-max`, `chatgpt-plus`, `github-copilot`).
 */
export const CLOUD_PROVIDER_RULES: Readonly<Record<string, CloudProviderRule>> = {
  // API-key presets with the provider's own public endpoint
  anthropic: AVAILABLE,
  openai: AVAILABLE,
  'openai-eu': AVAILABLE,
  'openai-us': AVAILABLE,
  google: AVAILABLE,
  openrouter: AVAILABLE,
  'azure-openai-responses': AVAILABLE, // the tenant's https://<resource>.openai.azure.com address
  'amazon-bedrock': AVAILABLE, // with an API key or access keys; a profile or the environment is refused below
  groq: AVAILABLE,
  mistral: AVAILABLE,
  deepseek: AVAILABLE,
  xai: AVAILABLE,
  cerebras: AVAILABLE,
  zai: AVAILABLE,
  huggingface: AVAILABLE,
  'minimax-global': AVAILABLE,
  'minimax-cn': AVAILABLE,
  'kimi-coding': AVAILABLE,
  moonshotai: AVAILABLE,
  'moonshotai-cn': AVAILABLE,
  'vercel-ai-gateway': AVAILABLE,
  'cloudflare-ai-gateway': AVAILABLE, // the account's https://gateway.ai.cloudflare.com/v1/… address
  manifest: AVAILABLE,
  'opencode-go': AVAILABLE,
  // "Nexgile Code Backend (Direct)": a Pi provider with its own key
  pi: AVAILABLE,
  // Only for the shared connections of an organisation (`ORG_MAKER_PRESETS`)
  nvidia: AVAILABLE,
  cohere: AVAILABLE,
  together: AVAILABLE,
  // Catalog providers (PRV-01)
  baseten: AVAILABLE,
  fireworks: AVAILABLE,
  poe: AVAILABLE,
  requesty: AVAILABLE,
  sambanova: AVAILABLE,
  unbound: AVAILABLE,
  vertex: AVAILABLE, // a pasted service-account JSON; a key file path on the server is refused by the runner
  'microsoft-foundry': AVAILABLE, // with an API key or a pasted service principal (RUN-23); Entra ID is refused below
  litellm: PUBLIC_URL,
  lmstudio: PUBLIC_URL,
  custom: PUBLIC_URL,
  'qwen-code': { kind: 'unavailable', reasonKey: 'cloud.ai.localCredentialFile' },
  // Subscription sign-ins (the built-in connection slugs)
  'claude-max': { kind: 'sign-in', signIn: 'claude' },
  'chatgpt-plus': { kind: 'sign-in', signIn: 'chatgpt' },
  'github-copilot': { kind: 'sign-in', signIn: 'copilot' },
}

/** Pi SDK and stored provider ids that name a preset of another id (`minimax` is the "Minimax Global" preset). */
const PROVIDER_ID_ALIASES: Readonly<Record<string, string>> = {
  minimax: 'minimax-global',
  azure: 'azure-openai-responses',
  'openai-codex': 'chatgpt-plus',
}

/** Auth methods that read credentials from the computer the engine runs on, never offered in the cloud. */
const ENVIRONMENT_AUTH: ReadonlySet<string> = new Set(['profile', 'environment', 'entra_id'])

export interface ProviderAvailabilityInput {
  /** A preset key of the setup screen, or a built-in sign-in slug. */
  preset?: string
  /** A PRV-01 catalog id (`provider-catalog.ts`); wins over `preset`. */
  catalogId?: string
  /** The auth method: `LlmAuthType`, Bedrock's `bedrockAuthMethod` or Foundry's `foundry.auth`. */
  authType?: string
  host: ProviderHostKind
  /** The sign-ins the cloud offers now (`cloud-workspace:get-provider-policy`). */
  enabledSignIns?: ReadonlySet<CloudSignInKind>
  /** Whether a base URL was entered (the `public-url` rows need one in the cloud). */
  hasBaseUrl?: boolean
  /** Tests only. */
  edition?: NexgileEdition
}

/** The row of a provider id, with its aliases; undefined for an id the table does not know. */
export function cloudProviderRule(id: string | undefined): CloudProviderRule | undefined {
  if (!id) return undefined
  const key = Object.prototype.hasOwnProperty.call(CLOUD_PROVIDER_RULES, id) ? id : PROVIDER_ID_ALIASES[id]
  return key ? CLOUD_PROVIDER_RULES[key] : undefined
}

export function providerAvailability(input: ProviderAvailabilityInput): ProviderAvailability {
  if (input.host !== 'cloud') return { available: true }
  const id = input.catalogId || input.preset
  if (isProviderExcludedInEdition(id, input.edition ?? NEXGILE_EDITION)) return { available: false, reasonKey: 'cloud.ai.notInEdition' }
  if (input.authType && ENVIRONMENT_AUTH.has(input.authType)) return { available: false, reasonKey: 'cloud.ai.environmentAuth' }
  const rule = cloudProviderRule(id)
  if (!rule) return { available: false, reasonKey: 'cloud.ai.unknownProvider' }
  switch (rule.kind) {
    case 'available':
      return { available: true }
    case 'public-url':
      return input.hasBaseUrl === false ? { available: false, reasonKey: 'cloud.ai.localAddress' } : { available: true }
    case 'unavailable':
      return { available: false, reasonKey: rule.reasonKey }
    case 'sign-in':
      return input.enabledSignIns?.has(rule.signIn) ? { available: true } : { available: false, reasonKey: 'cloud.ai.signInNotOffered' }
  }
}

/**
 * The base URL the setup form pre-fills: in the cloud, a provider whose default address is the person's own
 * computer (LiteLLM `http://localhost:4000`, LM Studio `http://localhost:1234`) gets none.
 */
export function cloudDefaultBaseUrl(defaultBaseUrl: string | undefined, host: ProviderHostKind): string | undefined {
  if (host !== 'cloud' || !defaultBaseUrl) return defaultBaseUrl
  try {
    const name = new URL(defaultBaseUrl).hostname.toLowerCase()
    return name === 'localhost' || name.endsWith('.localhost') || name === '127.0.0.1' || name === '[::1]' ? undefined : defaultBaseUrl
  } catch {
    return undefined
  }
}

/** The parts of a connection setup request (`LlmConnectionSetup`) that decide its provider row. */
export interface ProviderSetupShape {
  slug?: string
  providerPreset?: string
  piAuthProvider?: string
  baseUrl?: string | null
  customEndpoint?: unknown
  bedrockAuthMethod?: string
  foundry?: { auth?: string } | null
  credentialsPath?: string
}

/** The built-in sign-in slugs (`claude-max`, `chatgpt-plus-2`, …) and the sign-in they are. */
export function signInOfSlug(slug: string | undefined): CloudSignInKind | undefined {
  const base = slug?.replace(/-\d+$/, '')
  if (!base || !Object.prototype.hasOwnProperty.call(CLOUD_PROVIDER_RULES, base)) return undefined
  const rule = CLOUD_PROVIDER_RULES[base]!
  return rule.kind === 'sign-in' ? rule.signIn : undefined
}

/** The availability input of a setup request: its catalog provider, sign-in, Pi provider or custom endpoint. */
export function providerInputOfSetup(setup: ProviderSetupShape): Omit<ProviderAvailabilityInput, 'host' | 'enabledSignIns'> {
  const hasBaseUrl = typeof setup.baseUrl === 'string' && setup.baseUrl.trim().length > 0
  const authType = setup.foundry?.auth ?? setup.bedrockAuthMethod
  const base = { hasBaseUrl, ...(authType ? { authType } : {}) }
  if (setup.providerPreset) return { ...base, catalogId: setup.providerPreset }
  if (setup.credentialsPath) return { ...base, preset: 'qwen-code' }
  const signIn = signInOfSlug(setup.slug)
  if (signIn) return { ...base, preset: setup.slug!.replace(/-\d+$/, '') }
  if (setup.piAuthProvider) return { ...base, preset: setup.piAuthProvider }
  // An address without a provider: an Anthropic- or OpenAI-compatible endpoint
  if (setup.customEndpoint || hasBaseUrl) return { ...base, preset: 'custom' }
  // `anthropic-api` without an address and the plain `pi-api-key` take the provider's own endpoint
  return { ...base, preset: setup.slug?.startsWith('pi-api-key') ? 'pi' : 'anthropic' }
}

/** {@link providerAvailability} for a setup request. */
export function providerAvailabilityOfSetup(
  setup: ProviderSetupShape,
  host: ProviderHostKind,
  enabledSignIns?: ReadonlySet<CloudSignInKind>,
): ProviderAvailability {
  return providerAvailability({ ...providerInputOfSetup(setup), host, ...(enabledSignIns ? { enabledSignIns } : {}) })
}
