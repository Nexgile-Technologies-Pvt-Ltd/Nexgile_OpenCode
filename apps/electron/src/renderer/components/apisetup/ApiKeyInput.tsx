/**
 * ApiKeyInput - Reusable API key entry form control
 *
 * Renders a password input for the API key, a preset selector for Base URL,
 * and an optional Model override field.
 *
 * Does NOT include layout wrappers or action buttons — the parent
 * controls placement via the form ID ("api-key-form") for submit binding.
 *
 * Used in: Onboarding CredentialsStep, Settings API dialog
 */

import { useState, useEffect, useCallback, useRef } from "react"
import { useTranslation } from "react-i18next"
import { Command as CommandPrimitive } from "cmdk"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from "@/components/ui/styled-dropdown"
import { cn } from "@/lib/utils"
import { Check, ChevronDown, Eye, EyeOff, Loader2 } from "lucide-react"
import { catalogTierDefaults, resolveTierModels, type PiModelInfo } from "./tier-models"
import {
  resolveCustomEndpointPayload,
  resolvePiAuthProviderForSubmit,
  resolvePresetStateForBaseUrlChange,
  type PresetKey,
} from "./submit-helpers"

import type { CustomEndpointApi, CustomEndpointConfig } from '@config/llm-connections'
import { CLOUDFLARE_AI_GATEWAY_PROVIDER, CLOUDFLARE_AI_GATEWAY_URL_EXAMPLE, parseCloudflareGatewayUrl } from '@config/cloudflare-gateway'
import { isProviderExcludedInEdition, isTaaEdition } from '@config/taa'
import {
  PROVIDER_CATALOG,
  QWEN_CODE_DEFAULT_CREDENTIALS_PATH,
  VERTEX_DEFAULT_REGION,
  VERTEX_GEMINI_PI_PROVIDER,
  catalogBaseUrl,
  foundryEndpointUrl,
  getCatalogProvider,
  parseFoundryEndpoint,
  type CatalogProvider,
  type FoundryConnectionConfig,
  type VertexConnectionConfig,
} from '@config/provider-catalog'
import {
  CatalogKeyHelp,
  LmStudioHelp,
  LmStudioDraftModelFields,
  type LmStudioDraftValues,
  QwenCodeFields,
  RefreshModelsControl,
  VertexFields,
  FoundryFields,
  type FoundryFieldValues,
  type RefreshModelsState,
  type VertexFieldValues,
} from "./CatalogProviderFields"
import {
  BedrockOptionsFields,
  CodestralBaseUrlField,
  OllamaNumCtxField,
  OpenAiCompatibleOptionsFields,
  OpenRouterRoutingFields,
  ZaiEntrypointField,
  type BedrockOptionValues,
  type OpenAiCompatibleValues,
  type OpenRouterRoutingValues,
} from "./ProviderOptionsFields"
import {
  bedrockAuthMethodOf,
  isOllamaUrl,
  isValidHeaderName,
  isValidVpcEndpoint,
  normalizeNumCtx,
  parseProviderOrder,
  validateBedrockArn,
  zaiEntrypointBaseUrl,
  zaiEntrypointForUrl,
  type BedrockAuthMethod,
  type ProviderOptions,
  type ZaiEntrypoint,
} from '@config/provider-options'

export type ApiKeyStatus = 'idle' | 'validating' | 'success' | 'error'

export type { CustomEndpointApi }

export interface ApiKeySubmitData {
  apiKey: string
  baseUrl?: string
  connectionDefaultModel?: string
  models?: string[]
  piAuthProvider?: string
  modelSelectionMode?: 'automaticallySyncedFromProvider' | 'userDefined3Tier'
  /** Custom endpoint protocol — set when user configures an arbitrary API endpoint */
  customEndpoint?: CustomEndpointConfig
  /** IAM credentials for Pi+Bedrock (piAuthProvider='amazon-bedrock') setup */
  iamCredentials?: {
    accessKeyId: string
    secretAccessKey: string
    sessionToken?: string
  }
  /** AWS region for Pi+Bedrock */
  awsRegion?: string
  /** Bedrock authentication method — determines auth type for Pi+Bedrock connections */
  bedrockAuthMethod?: BedrockAuthMethod
  /** Provider-specific options (PRV-02); null clears the stored ones */
  providerOptions?: ProviderOptions | null
  /** PRV-01 catalog provider id (provider-catalog.ts); the server routes the connection from it. */
  providerPreset?: string
  /** GCP Vertex AI settings */
  vertex?: VertexConnectionConfig
  /** Pasted service-account / ADC JSON for Vertex (kept in the credential store) */
  vertexCredentialsJson?: string
  /** Microsoft Foundry settings (COW-03); the key, if any, is `apiKey` */
  foundry?: FoundryConnectionConfig
  /** Qwen Code OAuth credentials file */
  credentialsPath?: string
}

export interface ApiKeyInputProps {
  /** Current validation status */
  status: ApiKeyStatus
  /** Error message to display when status is 'error' */
  errorMessage?: string
  /** Called when the form is submitted with the key and optional endpoint config */
  onSubmit: (data: ApiKeySubmitData) => void
  /** Form ID for external submit button binding (default: "api-key-form") */
  formId?: string
  /** Disable the input (e.g. during validation) */
  disabled?: boolean
  /** Provider type determines which presets and placeholders to show */
  providerType?: 'anthropic' | 'openai' | 'pi' | 'google' | 'pi_api_key'
  /** Pre-fill values when editing an existing connection */
  initialValues?: {
    apiKey?: string
    baseUrl?: string
    connectionDefaultModel?: string
    activePreset?: string
    models?: string[]
    /** Pre-fill the protocol toggle for custom endpoints */
    customApi?: CustomEndpointApi
    /** GCP Vertex AI settings of the connection being edited */
    vertex?: VertexConnectionConfig
    /** The connection already has a Vertex credentials JSON stored */
    hasVertexCredentials?: boolean
    /** Microsoft Foundry settings of the connection being edited */
    foundry?: FoundryConnectionConfig
    /** Qwen Code OAuth credentials file */
    credentialsPath?: string
    /** LM Studio speculative decoding: the draft model of the connection being edited */
    lmStudioDraftModel?: string
    /** Slug of the connection being edited: lets Refresh models use its stored key. */
    connectionSlug?: string
    /** Provider-specific options of the connection being edited (PRV-02) */
    providerOptions?: ProviderOptions
    /** Custom endpoint settings of the connection being edited (headers, Host header, reasoning, num_ctx) */
    customEndpoint?: CustomEndpointConfig
    /** Auth type of the connection being edited (Bedrock: which sign-in it uses) */
    authType?: string
  }
}

interface Preset {
  key: PresetKey
  label: string
  url: string
  placeholder?: string
  /** Requires the Pi SDK for authentication (e.g. OpenAI-compatible-only endpoint) — hidden in Anthropic API Key mode. */
  piOnly?: boolean
  /** Hint for the base URL field when the user must enter a tenant-specific endpoint. */
  urlPlaceholder?: string
  /** PRV-01 catalog provider (provider-catalog.ts) */
  catalog?: CatalogProvider
}

/** PRV-01 providers, from the shared catalog so the labels and URLs match the server. */
const CATALOG_PRESETS: Preset[] = PROVIDER_CATALOG.map(provider => ({
  key: provider.id,
  label: provider.label,
  url: provider.defaultBaseUrl ?? '',
  placeholder: provider.keyPlaceholder ?? 'Paste your key here...',
  piOnly: true,
  catalog: provider,
}))

// Anthropic provider presets - for Claude Code backend
// Also used by Pi API key flow (same providers, routed via Pi SDK)
const ANTHROPIC_PRESETS: Preset[] = [
  { key: 'anthropic', label: 'Anthropic', url: 'https://api.anthropic.com', placeholder: 'sk-ant-...' },
  { key: 'openai', label: 'OpenAI', url: 'https://api.openai.com/v1', placeholder: 'sk-...' },
  { key: 'openai-eu', label: 'OpenAI EU', url: 'https://eu.api.openai.com/v1', placeholder: 'sk-...' },
  { key: 'openai-us', label: 'OpenAI US', url: 'https://us.api.openai.com/v1', placeholder: 'sk-...' },
  { key: 'google', label: 'Google AI Studio', url: 'https://generativelanguage.googleapis.com/v1beta', placeholder: 'AIza...' },
  { key: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/api/v1', placeholder: 'sk-or-...' },
  { key: 'azure-openai-responses', label: 'Azure OpenAI', url: '', placeholder: 'Paste your key here...', urlPlaceholder: 'https://<resource>.openai.azure.com/openai/v1' },
  { key: 'amazon-bedrock', label: 'Amazon Bedrock', url: 'https://bedrock-runtime.us-east-1.amazonaws.com', placeholder: 'AKIA...' },
  { key: 'groq', label: 'Groq', url: 'https://api.groq.com/openai/v1', placeholder: 'gsk_...' },
  { key: 'mistral', label: 'Mistral', url: 'https://api.mistral.ai/v1', placeholder: 'Paste your key here...' },
  { key: 'deepseek', label: 'DeepSeek', url: 'https://api.deepseek.com', placeholder: 'sk-...' },
  { key: 'xai', label: 'xAI (Grok)', url: 'https://api.x.ai/v1', placeholder: 'xai-...' },
  { key: 'cerebras', label: 'Cerebras', url: 'https://api.cerebras.ai/v1', placeholder: 'csk-...' },
  { key: 'zai', label: 'z.ai (GLM)', url: 'https://api.z.ai/api/coding/paas/v4', placeholder: 'Paste your key here...' },
  { key: 'huggingface', label: 'Hugging Face', url: 'https://router.huggingface.co/v1', placeholder: 'hf_...' },
  { key: 'minimax-global', label: 'Minimax Global', url: 'https://api.minimax.io/anthropic', placeholder: 'Paste your key here...', piOnly: true },
  { key: 'minimax-cn', label: 'Minimax CN', url: 'https://api.minimaxi.com/anthropic', placeholder: 'Paste your key here...', piOnly: true },
  { key: 'kimi-coding', label: 'Kimi (Coding)', url: 'https://api.kimi.com/coding', placeholder: 'sk-kimi-...' },
  { key: 'moonshotai', label: 'Moonshot AI', url: 'https://api.moonshot.ai/v1', placeholder: 'sk-...', piOnly: true },
  { key: 'moonshotai-cn', label: 'Moonshot AI (CN)', url: 'https://api.moonshot.cn/v1', placeholder: 'sk-...', piOnly: true },
  { key: 'vercel-ai-gateway', label: 'Vercel AI Gateway', url: 'https://ai-gateway.vercel.sh', placeholder: 'Paste your key here...' },
  // The gateway URL carries the account and gateway ids the Pi SDK needs (cloudflare-gateway.ts).
  { key: CLOUDFLARE_AI_GATEWAY_PROVIDER, label: 'Cloudflare AI Gateway', url: '', placeholder: 'Cloudflare API token', urlPlaceholder: CLOUDFLARE_AI_GATEWAY_URL_EXAMPLE, piOnly: true },
  { key: 'manifest', label: 'Manifest', url: 'https://app.manifest.build/v1', placeholder: 'mnfst_...' },
  { key: 'opencode-go', label: 'OpenCode Go', url: 'https://opencode.ai/zen/go/v1', placeholder: 'Paste your key here...' },
  ...CATALOG_PRESETS,
  { key: 'custom', label: 'Custom', url: '', placeholder: 'Paste your key here...' },
  // PRV-07: a TAA build offers no Chinese-domiciled provider (DeepSeek, z.ai, Minimax, Kimi, Moonshot AI)
].filter(preset => !isProviderExcludedInEdition(preset.key))

/**
 * Presets without a Pi SDK provider entry that nonetheless expose a known
 * OpenAI-compatible protocol. They behave like 'custom' on submit (customEndpoint
 * gets pinned to openai-completions) but stay branded in the dropdown.
 */
const OPENAI_COMPAT_CUSTOM_URL_PRESETS: ReadonlySet<string> = new Set(['manifest', 'opencode-go'])

// OpenAI provider presets - for Codex backend
// Only direct OpenAI is supported; 3PP providers (OpenRouter, Vercel, Ollama) should be
// configured via the Anthropic/Claude connection which routes through the Claude Agent SDK.
const OPENAI_PRESETS: Preset[] = [
  { key: 'openai', label: 'OpenAI', url: '' },
]

// Pi provider presets - unified API for 20+ LLM providers
const PI_PRESETS: Preset[] = [
  { key: 'pi', label: 'Nexgile Code Backend (Direct)', url: '' },
  { key: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/api' },
  { key: 'custom', label: 'Custom', url: '' },
]

// Google AI Studio preset - single endpoint, no custom URL needed
const GOOGLE_PRESETS: Preset[] = [
  { key: 'google', label: 'Google AI Studio', url: '' },
]

const COMPAT_ANTHROPIC_DEFAULTS = 'claude-opus-5-5, claude-opus-4-8, claude-sonnet-5, claude-haiku-4-5'
const COMPAT_OPENAI_DEFAULTS = 'openai/gpt-5.2-codex, openai/gpt-5.1-codex-mini'
const COMPAT_MINIMAX_DEFAULTS = 'MiniMax-M2.5, MiniMax-M2.5-highspeed'
const COMPAT_KIMI_DEFAULTS = 'k3, kimi-for-coding, kimi-for-coding-highspeed'
/** The model an Ollama connection starts with; a TAA build suggests no Chinese-origin model (PRV-07). */
const OLLAMA_DEFAULT_MODEL = isTaaEdition ? 'gpt-oss:20b' : 'qwen3-coder'

/** Above this many presets the provider list gets a "Search providers" field. */
const PRESET_SEARCH_MIN_COUNT = 8

/** Presets whose label contains the query (case-insensitive); all of them for an empty query. */
export function filterPresets<T extends { label: string }>(presets: T[], query: string): T[] {
  const needle = query.trim().toLowerCase()
  return needle ? presets.filter(p => p.label.toLowerCase().includes(needle)) : presets
}

function getPresetsForProvider(providerType: 'anthropic' | 'openai' | 'pi' | 'google' | 'pi_api_key'): Preset[] {
  if (providerType === 'pi_api_key') return ANTHROPIC_PRESETS
  if (providerType === 'google') return GOOGLE_PRESETS
  if (providerType === 'pi') return PI_PRESETS
  if (providerType === 'openai') return OPENAI_PRESETS
  // Anthropic mode: exclude presets that only work via Pi SDK
  return ANTHROPIC_PRESETS.filter(p => !p.piOnly)
}

function getPresetForUrl(url: string, presets: Preset[]): PresetKey {
  // Catalog providers are picked from the list, never guessed from a URL (LM Studio's
  // localhost URL would otherwise claim every local server).
  const match = presets.find(p => p.key !== 'custom' && !p.catalog && p.url === url)
  return match?.key ?? 'custom'
}

function parseModelList(value: string): string[] {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

// ============================================================
// Pi model tier selection (for providers with many models)
// ============================================================

export function ApiKeyInput({
  status,
  errorMessage,
  onSubmit,
  formId = "api-key-form",
  disabled,
  providerType = 'anthropic',
  initialValues,
}: ApiKeyInputProps) {
  const connectionSlug = initialValues?.connectionSlug
  // Get presets based on provider type
  const presets = getPresetsForProvider(providerType)
  const defaultPreset = presets[0]

  // Compute initial preset: explicit (Pi piAuthProvider), derived from URL, or default
  const initialPreset = initialValues?.activePreset
    ?? (initialValues?.baseUrl ? getPresetForUrl(initialValues.baseUrl, presets) : defaultPreset.key)

  const { t } = useTranslation()
  const [apiKey, setApiKey] = useState(initialValues?.apiKey ?? '')
  const [showValue, setShowValue] = useState(false)
  const [baseUrl, setBaseUrl] = useState(initialValues?.baseUrl ?? defaultPreset.url)
  const [activePreset, setActivePreset] = useState<PresetKey>(initialPreset)
  const [lastNonCustomPreset, setLastNonCustomPreset] = useState<PresetKey | null>(
    initialPreset !== 'custom' ? initialPreset : defaultPreset.key
  )
  const [connectionDefaultModel, setConnectionDefaultModel] = useState(initialValues?.connectionDefaultModel ?? '')
  const [customApi, setCustomApi] = useState<CustomEndpointApi>(initialValues?.customApi ?? 'openai-completions')
  const [modelError, setModelError] = useState<string | null>(null)

  // Bedrock auth state
  const savedBedrock = initialPreset === 'amazon-bedrock' ? initialValues?.providerOptions?.bedrock : undefined
  const [bedrockAuthMethod, setBedrockAuthMethod] = useState<BedrockAuthMethod>(
    initialPreset === 'amazon-bedrock' && initialValues?.authType ? bedrockAuthMethodOf(initialValues.authType, savedBedrock) : 'iam_credentials',
  )
  const [awsAccessKeyId, setAwsAccessKeyId] = useState('')
  const [awsSecretAccessKey, setAwsSecretAccessKey] = useState('')
  const [awsSessionToken, setAwsSessionToken] = useState('')
  const [awsRegion, setAwsRegion] = useState(savedBedrock?.region ?? 'us-east-1')
  // Provider-specific options (PRV-02)
  const [awsProfile, setAwsProfile] = useState(savedBedrock?.profile ?? '')
  const [bedrockApiKey, setBedrockApiKey] = useState(
    initialPreset === 'amazon-bedrock' && initialValues?.authType === 'api_key' ? initialValues?.apiKey ?? '' : '',
  )
  const [bedrockOptions, setBedrockOptions] = useState<BedrockOptionValues>({
    useCustomArn: !!savedBedrock?.customArn,
    customArn: savedBedrock?.customArn ?? '',
    crossRegion: savedBedrock?.crossRegion !== false,
    globalInference: savedBedrock?.globalInference === true,
    serviceTier: savedBedrock?.serviceTier ?? 'standard',
    useVpcEndpoint: !!savedBedrock?.vpcEndpoint,
    vpcEndpoint: savedBedrock?.vpcEndpoint ?? '',
    promptCaching: savedBedrock?.promptCaching !== false,
    enable1MContext: savedBedrock?.enable1MContext === true,
  })
  const savedEndpoint = initialValues?.customEndpoint
  const [compatOptions, setCompatOptions] = useState<OpenAiCompatibleValues>({
    headers: initialPreset === 'custom'
      ? Object.entries(savedEndpoint?.headers ?? {}).map(([name, value]) => ({ name, value }))
      : [],
    useHostHeader: initialPreset === 'custom' && !!savedEndpoint?.hostHeader,
    hostHeader: initialPreset === 'custom' ? savedEndpoint?.hostHeader ?? '' : '',
    reasoning: initialPreset === 'custom' && savedEndpoint?.reasoning === true,
  })
  const [numCtx, setNumCtx] = useState(savedEndpoint?.numCtx ? String(savedEndpoint.numCtx) : '')
  const savedRouting = initialPreset === 'openrouter' ? initialValues?.providerOptions?.openRouter : undefined
  const [openRouterRouting, setOpenRouterRouting] = useState<OpenRouterRoutingValues>({
    order: (savedRouting?.order ?? []).join(', '),
    allowFallbacks: savedRouting?.allowFallbacks !== false,
  })
  const [codestralBaseUrl, setCodestralBaseUrl] = useState(
    initialPreset === 'mistral' ? initialValues?.providerOptions?.mistral?.codestralBaseUrl ?? '' : '',
  )
  const [zaiEntrypoint, setZaiEntrypoint] = useState<ZaiEntrypoint>(
    initialPreset === 'zai' ? zaiEntrypointForUrl(initialValues?.baseUrl) : 'international_coding',
  )
  const [optionsError, setOptionsError] = useState<string | null>(null)

  // Pi model tier state (for providers with many models like OpenRouter, Vercel)
  const [piModels, setPiModels] = useState<PiModelInfo[]>([])
  const [piModelsLoading, setPiModelsLoading] = useState(false)
  const [bestModel, setBestModel] = useState('')
  const [defaultModel, setDefaultModel] = useState('')
  const [cheapModel, setCheapModel] = useState('')
  const [openTier, setOpenTier] = useState<string | null>(null)
  const [tierFilter, setTierFilter] = useState('')
  const [tierDropdownPosition, setTierDropdownPosition] = useState<{ top: number; left: number; width: number } | null>(null)
  const tierFilterInputRef = useRef<HTMLInputElement>(null)
  const hydratedTierProviderRef = useRef<string | null>(null)

  // PRV-01 catalog provider state
  const initialCatalog = getCatalogProvider(initialPreset)
  const [useCustomBaseUrl, setUseCustomBaseUrl] = useState(
    initialCatalog?.baseUrlMode === 'custom-toggle'
      && !!initialValues?.baseUrl
      && catalogBaseUrl(initialCatalog, initialValues.baseUrl) !== catalogBaseUrl(initialCatalog),
  )
  const [qwenPath, setQwenPath] = useState(initialValues?.credentialsPath || QWEN_CODE_DEFAULT_CREDENTIALS_PATH)
  const [vertexValues, setVertexValues] = useState<VertexFieldValues>({
    family: initialValues?.vertex?.family ?? 'claude',
    credentialsJson: '',
    keyFile: initialValues?.vertex?.keyFile ?? '',
    projectId: initialValues?.vertex?.projectId ?? '',
    region: initialValues?.vertex?.region ?? VERTEX_DEFAULT_REGION,
    enable1MContext: initialValues?.vertex?.enable1MContext === true,
  })
  const [foundryValues, setFoundryValues] = useState<FoundryFieldValues>({
    endpoint: initialPreset === 'microsoft-foundry' ? foundryEndpointUrl(initialValues?.foundry) : '',
    auth: initialValues?.foundry?.auth ?? 'api_key',
    deployments: initialPreset === 'microsoft-foundry' ? (initialValues?.models ?? []).join(', ') : '',
  })
  const [refreshState, setRefreshState] = useState<RefreshModelsState>({ status: 'idle' })
  const [lmDraft, setLmDraft] = useState<LmStudioDraftValues>(() => {
    const saved = initialPreset === 'lmstudio' ? initialValues?.lmStudioDraftModel?.trim() : undefined
    return { enabled: !!saved, draftModel: saved ?? '' }
  })
  // "Search providers" in the provider list (as the reference's provider picker)
  const [presetMenuOpen, setPresetMenuOpen] = useState(false)
  const [presetQuery, setPresetQuery] = useState('')
  const refreshRequestRef = useRef(0)

  const isDisabled = disabled || status === 'validating'

  const isPiApiKeyFlow = providerType === 'pi_api_key'
  const isBedrock = activePreset === 'amazon-bedrock'
  const catalog = getCatalogProvider(activePreset)
  const isFoundry = catalog?.route === 'foundry'
  const showsApiKey = !isBedrock && catalog?.apiKey !== 'none' && !(isFoundry && foundryValues.auth === 'entra_id')
  const showsBaseUrlField = !catalog
    || catalog.baseUrlMode === 'editable'
    || (catalog.baseUrlMode === 'custom-toggle' && useCustomBaseUrl)
  /** Where the model pickers read from: the Pi catalog id, a static catalog id, or none (fetched). */
  const modelListKey = catalog
    ? catalog.route === 'vertex'
      ? (vertexValues.family === 'gemini' ? VERTEX_GEMINI_PI_PROVIDER : catalog.id)
      // Foundry models are deployment names the user typed; the registry only adds metadata
      : catalog.models.kind === 'fetch' || catalog.route === 'foundry' ? '' : (catalog.piAuthProvider ?? catalog.id)
    : activePreset
  // Hide endpoint/model fields for providers with well-known endpoints handled by the SDK
  const DEFAULT_ENDPOINT_PROVIDERS = new Set(['anthropic', 'openai', 'pi', 'google'])
  const isDefaultProviderPreset = DEFAULT_ENDPOINT_PROVIDERS.has(activePreset)

  // Provider-specific placeholders from the active preset
  const activePresetObj = presets.find(p => p.key === activePreset)
  const apiKeyPlaceholder = activePresetObj?.placeholder
    ?? (providerType === 'google' ? 'AIza...'
    : providerType === 'pi' ? 'pi-...'
    : providerType === 'openai' ? 'sk-...'
    : 'Paste your key here...')

  // Fetch Pi SDK models when a provider is selected in pi_api_key flow.
  // Returns all models sorted by cost (expensive-first) for the searchable tier dropdowns.
  const loadPiModels = useCallback(async (provider: string, preset: string) => {
    if (!isPiApiKeyFlow || !provider || provider === 'custom' || DEFAULT_ENDPOINT_PROVIDERS.has(provider) || OPENAI_COMPAT_CUSTOM_URL_PRESETS.has(provider)) {
      setPiModels([])
      return
    }
    setPiModelsLoading(true)
    try {
      const result = await window.electronAPI.getPiProviderModels(provider)
      setPiModels(result.models)

      if (hydratedTierProviderRef.current !== provider) {
        const saved = preset === initialPreset ? initialValues?.models : undefined
        const presetCatalog = getCatalogProvider(preset)
        const preferred = presetCatalog?.models.kind === 'static' && provider === presetCatalog.id
          ? presetCatalog.models.defaultModelId
          : undefined
        const tiers = saved?.length || !preferred
          ? resolveTierModels(result.models, saved)
          : catalogTierDefaults(result.models, preferred)
        setBestModel(tiers.best)
        setDefaultModel(tiers.default_)
        setCheapModel(tiers.cheap)
        hydratedTierProviderRef.current = provider
      }
    } catch (err) {
      console.error('[ApiKeyInput] Failed to load models for', provider, err)
      setPiModels([])
    } finally {
      setPiModelsLoading(false)
    }
  }, [isPiApiKeyFlow])

  useEffect(() => {
    loadPiModels(modelListKey, activePreset)
  }, [modelListKey, activePreset, loadPiModels])

  /** Refresh models: the provider's own `GET /models`, fetched by the server. */
  const refreshCatalogModels = useCallback(async (provider: CatalogProvider, entered: string, key: string) => {
    const request = ++refreshRequestRef.current
    setRefreshState({ status: 'loading' })
    setModelError(null)
    try {
      const result = await window.electronAPI.listProviderModels({
        providerPreset: provider.id,
        baseUrl: catalogBaseUrl(provider, entered),
        apiKey: key.trim() || undefined,
        connectionSlug,
      })
      if (request !== refreshRequestRef.current) return
      if (!result.success) {
        setRefreshState({ status: 'error', message: result.error })
        return
      }
      const models: PiModelInfo[] = result.models.map(m => ({
        id: m.id,
        name: m.id,
        costInput: 0,
        costOutput: 0,
        contextWindow: m.contextWindow ?? 0,
        reasoning: false,
      }))
      setPiModels(models)
      setRefreshState({ status: 'success', count: models.length })
      if (models.length > 0) {
        const saved = provider.id === initialPreset ? initialValues?.models : undefined
        const preferred = provider.models.kind === 'fetch' ? provider.models.defaultModelId : undefined
        const tiers = saved?.length ? resolveTierModels(models, saved) : catalogTierDefaults(models, preferred, { sameForAllTiers: true })
        setBestModel(tiers.best)
        setDefaultModel(tiers.default_)
        setCheapModel(tiers.cheap)
      }
    } catch (err) {
      if (request !== refreshRequestRef.current) return
      setRefreshState({ status: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }, [connectionSlug, initialPreset, initialValues?.models])

  // A keyless local server (LM Studio) lists its models as soon as it is picked.
  useEffect(() => {
    if (catalog?.models.kind === 'fetch' && catalog.apiKey === 'none') {
      void refreshCatalogModels(catalog, baseUrl, '')
    }
    // Only when the provider changes; later changes use the Refresh models button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePreset])

  // Whether to show 3 tier dropdowns instead of text input
  const hasPiModels = isPiApiKeyFlow && piModels.length > 0 && !isDefaultProviderPreset && activePreset !== 'custom' && !isBedrock

  const handlePresetSelect = (preset: Preset) => {
    if (preset.key !== activePreset) {
      refreshRequestRef.current++
      setRefreshState({ status: 'idle' })
      hydratedTierProviderRef.current = null
    }
    setActivePreset(preset.key)
    if (preset.key !== 'custom') {
      setLastNonCustomPreset(preset.key)
    }
    if (preset.key === 'custom') {
      setBaseUrl('')
    } else {
      setBaseUrl(preset.url)
    }
    setModelError(null)
    setOptionsError(null)
    if (preset.key === 'zai') setZaiEntrypoint('international_coding')
    // Pre-fill recommended model for Ollama; clear for all others
    // (Default provider presets hide the field entirely, others default to provider model IDs when empty)
    if (preset.key === 'ollama') {
      setConnectionDefaultModel(OLLAMA_DEFAULT_MODEL)
    } else if (preset.key === 'openrouter' || preset.key === 'vercel-ai-gateway') {
      setConnectionDefaultModel(providerType === 'openai' ? COMPAT_OPENAI_DEFAULTS : COMPAT_ANTHROPIC_DEFAULTS)
    } else if (preset.key === 'minimax-global' || preset.key === 'minimax-cn') {
      setConnectionDefaultModel(COMPAT_MINIMAX_DEFAULTS)
    } else if (preset.key === 'kimi-coding') {
      setConnectionDefaultModel(COMPAT_KIMI_DEFAULTS)
    } else if (preset.key === 'manifest') {
      setConnectionDefaultModel('auto')
    } else if (preset.key === 'custom' || OPENAI_COMPAT_CUSTOM_URL_PRESETS.has(preset.key)) {
      setConnectionDefaultModel(providerType === 'openai' ? COMPAT_OPENAI_DEFAULTS : COMPAT_ANTHROPIC_DEFAULTS)
    } else if (preset.catalog?.models.kind === 'fetch') {
      setConnectionDefaultModel(preset.catalog.models.defaultModelId ?? '')
    } else {
      setConnectionDefaultModel('')
    }
  }

  const handleBaseUrlChange = (value: string) => {
    setBaseUrl(value)
    if (catalog) {
      // A catalog provider keeps its identity whatever URL it is given.
      setModelError(null)
      return
    }
    const presetKey = getPresetForUrl(value, presets)
    const currentPresetObj = presets.find(p => p.key === activePreset)
    const nextPresetState = resolvePresetStateForBaseUrlChange({
      matchedPreset: presetKey,
      activePreset,
      activePresetHasEmptyUrl: currentPresetObj?.url === '',
      lastNonCustomPreset,
    })
    setActivePreset(nextPresetState.activePreset)
    setLastNonCustomPreset(nextPresetState.lastNonCustomPreset)
    setModelError(null)
    if (!connectionDefaultModel.trim()) {
      if (presetKey === 'ollama') {
        setConnectionDefaultModel(OLLAMA_DEFAULT_MODEL)
      } else if (presetKey === 'manifest') {
        setConnectionDefaultModel('auto')
      } else if (presetKey === 'minimax-global' || presetKey === 'minimax-cn') {
        setConnectionDefaultModel(COMPAT_MINIMAX_DEFAULTS)
      } else if (presetKey === 'kimi-coding') {
        setConnectionDefaultModel(COMPAT_KIMI_DEFAULTS)
      } else if (presetKey === 'openrouter' || presetKey === 'vercel-ai-gateway' || presetKey === 'custom' || OPENAI_COMPAT_CUSTOM_URL_PRESETS.has(presetKey)) {
        setConnectionDefaultModel(providerType === 'openai' ? COMPAT_OPENAI_DEFAULTS : COMPAT_ANTHROPIC_DEFAULTS)
      }
    }
  }

  // Provider-specific options (PRV-02)
  const isOpenAiCompatCustom = activePreset === 'custom' && customApi === 'openai-completions'
  const isOllamaEndpoint = isOpenAiCompatCustom && isOllamaUrl(baseUrl)

  /** OpenRouter routing / Codestral base URL of the chosen provider; null clears stored options. */
  const buildProviderOptions = (): ProviderOptions | null => {
    if (activePreset === 'openrouter') {
      const order = parseProviderOrder(openRouterRouting.order)
      return order.length > 0 ? { openRouter: { order, allowFallbacks: openRouterRouting.allowFallbacks } } : null
    }
    if (activePreset === 'mistral' && codestralBaseUrl.trim()) {
      return { mistral: { codestralBaseUrl: codestralBaseUrl.trim() } }
    }
    return null
  }

  /**
   * The custom endpoint with the OpenAI Compatible options (custom headers, Host header,
   * reasoning) and Ollama's num_ctx, or null after showing why they cannot be saved.
   */
  const withEndpointOptions = (endpoint: CustomEndpointConfig | undefined): CustomEndpointConfig | undefined | null => {
    if (!endpoint || endpoint.api !== 'openai-completions' || activePreset !== 'custom') return endpoint
    const rows = compatOptions.headers.filter(row => row.name.trim() || row.value.trim())
    const badRow = rows.find(row => !isValidHeaderName(row.name.trim()) || /[\r\n]/.test(row.value))
    if (badRow) {
      setOptionsError(t('apiSetup.provider.invalidHeaderName', { name: badRow.name.trim() || '…' }))
      return null
    }
    const ctx = numCtx.trim()
    if (isOllamaEndpoint && ctx && !normalizeNumCtx(ctx)) {
      setOptionsError(t('apiSetup.provider.ollamaNumCtxInvalid'))
      return null
    }
    const headers = Object.fromEntries(rows.map(row => [row.name.trim(), row.value]))
    const hostHeader = compatOptions.useHostHeader ? compatOptions.hostHeader.trim() : ''
    const numCtxValue = isOllamaEndpoint ? normalizeNumCtx(ctx) : undefined
    return {
      ...endpoint,
      ...(rows.length > 0 ? { headers } : {}),
      ...(hostHeader ? { hostHeader } : {}),
      ...(compatOptions.reasoning ? { reasoning: true } : {}),
      ...(numCtxValue ? { numCtx: numCtxValue } : {}),
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setOptionsError(null)

    const effectivePiAuthProvider = isPiApiKeyFlow
      ? resolvePiAuthProviderForSubmit(activePreset, lastNonCustomPreset)
      : undefined

    if (catalog) {
      submitCatalogProvider(catalog)
      return
    }

    if (activePreset === CLOUDFLARE_AI_GATEWAY_PROVIDER && !parseCloudflareGatewayUrl(baseUrl)) {
      setModelError(`Enter your gateway URL: ${CLOUDFLARE_AI_GATEWAY_URL_EXAMPLE}`)
      return
    }

    // Pi API key flow with tier dropdowns — submit selected models
    if (hasPiModels) {
      if (!bestModel || !defaultModel || !cheapModel) {
        setModelError('Please select a model for each tier.')
        return
      }
      const models: string[] = [bestModel, defaultModel, cheapModel]
      onSubmit({
        apiKey: apiKey.trim(),
        baseUrl: baseUrl.trim() || undefined,
        connectionDefaultModel: bestModel,
        models,
        piAuthProvider: effectivePiAuthProvider,
        modelSelectionMode: 'userDefined3Tier',
        providerOptions: buildProviderOptions(),
      })
      return
    }

    // Bedrock — routes through Pi SDK with piAuthProvider='amazon-bedrock'.
    // Submit with auth method and optional IAM credentials.
    if (isBedrock) {
      if (bedrockAuthMethod === 'iam_credentials' && !awsAccessKeyId.trim()) {
        setModelError('Access Key ID is required for IAM authentication.')
        return
      }
      if (bedrockAuthMethod === 'iam_credentials' && !awsSecretAccessKey.trim()) {
        setModelError('Secret Access Key is required for IAM authentication.')
        return
      }
      if (bedrockAuthMethod === 'profile' && !awsProfile.trim()) {
        setOptionsError(t('apiSetup.provider.awsProfileRequired'))
        return
      }
      if (bedrockAuthMethod === 'api_key' && !bedrockApiKey.trim()) {
        setOptionsError(t('apiSetup.provider.awsApiKeyRequired'))
        return
      }
      const region = awsRegion.trim() || 'us-east-1'
      const customArn = bedrockOptions.useCustomArn ? bedrockOptions.customArn.trim() : ''
      if (bedrockOptions.useCustomArn) {
        const check = validateBedrockArn(customArn, region)
        if (!check.ok) {
          setOptionsError(check.error === 'invalidArnFormat'
            ? t('apiSetup.provider.invalidArnFormat')
            : t('apiSetup.provider.arnRegionMismatch', { arnRegion: check.arnRegion, region }))
          return
        }
      }
      const vpcEndpoint = bedrockOptions.useVpcEndpoint ? bedrockOptions.vpcEndpoint.trim() : ''
      if (vpcEndpoint && !isValidVpcEndpoint(vpcEndpoint)) {
        setOptionsError(t('apiSetup.provider.invalidVpcEndpoint'))
        return
      }
      const parsedModels = parseModelList(connectionDefaultModel)
      onSubmit({
        apiKey: bedrockAuthMethod === 'api_key' ? bedrockApiKey.trim() : '',
        piAuthProvider: effectivePiAuthProvider,
        bedrockAuthMethod,
        awsRegion: region,
        ...(bedrockAuthMethod === 'iam_credentials' ? {
          iamCredentials: {
            accessKeyId: awsAccessKeyId.trim(),
            secretAccessKey: awsSecretAccessKey.trim(),
            ...(awsSessionToken.trim() ? { sessionToken: awsSessionToken.trim() } : {}),
          },
        } : {}),
        providerOptions: {
          bedrock: {
            region,
            ...(bedrockAuthMethod === 'profile' ? { profile: awsProfile.trim() } : {}),
            ...(customArn ? { customArn } : {}),
            crossRegion: bedrockOptions.crossRegion,
            globalInference: bedrockOptions.globalInference,
            serviceTier: bedrockOptions.serviceTier,
            ...(vpcEndpoint ? { vpcEndpoint } : {}),
            promptCaching: bedrockOptions.promptCaching,
            enable1MContext: bedrockOptions.enable1MContext,
          },
        },
        connectionDefaultModel: parsedModels[0],
        models: parsedModels.length > 0 ? parsedModels : undefined,
      })
      return
    }

    const effectiveBaseUrl = baseUrl.trim()

    const parsedModels = parseModelList(connectionDefaultModel)

    const isUsingDefaultEndpoint = isDefaultProviderPreset || !effectiveBaseUrl
    const requiresModel = !isDefaultProviderPreset && !!effectiveBaseUrl
    if (requiresModel && parsedModels.length === 0) {
      setModelError('Default model is required for custom endpoints.')
      return
    }

    // Include custom endpoint protocol when user configured a custom base URL.
    // Branded openai-compat presets (e.g. Manifest) are pinned to openai-completions
    // and routed via the Pi SDK's openai adapter.
    const { customEndpoint, piAuthProvider: resolvedPiAuthProvider } = resolveCustomEndpointPayload({
      activePreset,
      baseUrl: effectiveBaseUrl,
      customApi,
      brandedOpenAiCompatPresets: OPENAI_COMPAT_CUSTOM_URL_PRESETS,
      fallbackPiAuthProvider: effectivePiAuthProvider,
    })
    const endpointWithOptions = withEndpointOptions(customEndpoint)
    if (endpointWithOptions === null) return

    onSubmit({
      apiKey: apiKey.trim(),
      baseUrl: isUsingDefaultEndpoint ? undefined : effectiveBaseUrl,
      connectionDefaultModel: parsedModels[0],
      models: parsedModels.length > 0 ? parsedModels : undefined,
      piAuthProvider: resolvedPiAuthProvider,
      modelSelectionMode: isPiApiKeyFlow
        ? (parsedModels.length > 0 ? 'userDefined3Tier' : 'automaticallySyncedFromProvider')
        : undefined,
      customEndpoint: endpointWithOptions,
      providerOptions: isPiApiKeyFlow ? buildProviderOptions() : undefined,
    })
  }

  /** PRV-01 providers: the server builds the connection from `providerPreset` (catalog-provider-setup.ts). */
  const submitCatalogProvider = (provider: CatalogProvider) => {
    if (provider.route === 'foundry') {
      submitFoundry(provider)
      return
    }
    let models: string[]
    if (hasPiModels) {
      if (!bestModel || !defaultModel || !cheapModel) {
        setModelError(t('apiSetup.provider.chooseModels'))
        return
      }
      models = [...new Set([bestModel, defaultModel, cheapModel])]
    } else {
      models = parseModelList(connectionDefaultModel)
      const fallback = provider.models.kind === 'fetch' ? provider.models.defaultModelId : undefined
      if (models.length === 0 && fallback) models = [fallback]
    }
    if (models.length === 0 && !(provider.route === 'vertex' && vertexValues.family === 'claude')) {
      setModelError(t('apiSetup.provider.modelRequired'))
      return
    }

    const vertex: VertexConnectionConfig | undefined = provider.route === 'vertex'
      ? {
          family: vertexValues.family,
          projectId: vertexValues.projectId.trim(),
          region: vertexValues.region || VERTEX_DEFAULT_REGION,
          ...(vertexValues.keyFile.trim() ? { keyFile: vertexValues.keyFile.trim() } : {}),
          ...(vertexValues.family === 'claude' && vertexValues.enable1MContext ? { enable1MContext: true } : {}),
        }
      : undefined
    if (vertex && !vertex.projectId) {
      setModelError(t('apiSetup.provider.projectIdRequired'))
      return
    }

    const draftModel = provider.id === 'lmstudio' && lmDraft.enabled ? lmDraft.draftModel.trim() : ''
    if (provider.id === 'lmstudio' && lmDraft.enabled && !draftModel) {
      setModelError(t('apiSetup.provider.lmStudioDraftModelRequired'))
      return
    }

    const isOpenAiCompat = provider.route === 'openai-compat' || provider.route === 'qwen-code'
    onSubmit({
      apiKey: provider.apiKey === 'none' ? '' : apiKey.trim(),
      baseUrl: provider.route === 'openai-compat'
        ? catalogBaseUrl(provider, showsBaseUrlField ? baseUrl : undefined)
        : undefined,
      connectionDefaultModel: models[0],
      models,
      piAuthProvider: provider.route === 'pi'
        ? provider.piAuthProvider
        : provider.route === 'vertex'
          ? (vertexValues.family === 'gemini' ? VERTEX_GEMINI_PI_PROVIDER : undefined)
          : 'openai',
      modelSelectionMode: 'userDefined3Tier',
      customEndpoint: isOpenAiCompat
        ? {
            api: 'openai-completions',
            ...(provider.headers ? { headers: { ...provider.headers } } : {}),
            ...(draftModel ? { draftModel } : {}),
          }
        : undefined,
      providerPreset: provider.id,
      vertex,
      vertexCredentialsJson: vertex && vertexValues.credentialsJson.trim() ? vertexValues.credentialsJson.trim() : undefined,
      credentialsPath: provider.route === 'qwen-code' ? (qwenPath.trim() || QWEN_CODE_DEFAULT_CREDENTIALS_PATH) : undefined,
    })
  }

  /** Microsoft Foundry (COW-03): resource or endpoint, sign-in, and deployment names. */
  const submitFoundry = (provider: CatalogProvider) => {
    const endpoint = parseFoundryEndpoint(foundryValues.endpoint)
    if (!endpoint) {
      setModelError(t('apiSetup.provider.foundryEndpointRequired'))
      return
    }
    const deployments = [...new Set(parseModelList(foundryValues.deployments))]
    if (deployments.length === 0) {
      setModelError(t('apiSetup.provider.foundryDeploymentRequired'))
      return
    }
    const key = foundryValues.auth === 'api_key' ? apiKey.trim() : ''
    if (foundryValues.auth === 'api_key' && !key && !connectionSlug) {
      setModelError(t('apiSetup.provider.foundryApiKeyRequired'))
      return
    }
    onSubmit({
      apiKey: key,
      connectionDefaultModel: deployments[0],
      models: deployments,
      modelSelectionMode: 'userDefined3Tier',
      providerPreset: provider.id,
      foundry: { ...endpoint, auth: foundryValues.auth },
    })
  }

  const tierConfigs = [
    { label: 'Best', desc: 'most capable', value: bestModel, onChange: setBestModel },
    { label: 'Balanced', desc: 'good for everyday use', value: defaultModel, onChange: setDefaultModel },
    { label: 'Fast', desc: 'summarization & utility', value: cheapModel, onChange: setCheapModel },
  ]
  const activeTierConfig = openTier ? tierConfigs.find(t => t.label === openTier) : null

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-6">
      {/* API Key — hidden for Bedrock (uses IAM/Environment auth) and keyless catalog providers */}
      {showsApiKey && (<div className="space-y-2">
        <Label htmlFor="api-key">
          {catalog?.keyName ? t('apiSetup.provider.apiKeyLabel', { name: catalog.keyName }) : 'API Key'}
          {catalog?.apiKey === 'optional' && <span className="font-normal text-tertiary"> · {t('apiSetup.provider.optional')}</span>}
        </Label>
        <div className={cn(
          "field-surface relative rounded-md"
        )}>
          <Input
            id="api-key"
            type={showValue ? 'text' : 'password'}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={apiKeyPlaceholder}
            className={cn(
              "pr-10 border-0 bg-transparent shadow-none",
              status === 'error' && "focus-visible:ring-destructive"
            )}
            disabled={isDisabled}
            autoFocus
          />
          <button
            type="button"
            onClick={() => setShowValue(!showValue)}
            className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center text-tertiary hover:text-foreground"
            tabIndex={-1}
            aria-label={showValue ? t('common.hide') : t('common.show')}
          >
            {showValue ? (
              <EyeOff className="size-4" />
            ) : (
              <Eye className="size-4" />
            )}
          </button>
        </div>
        {catalog && <CatalogKeyHelp provider={catalog} />}
      </div>)}

      {/* Endpoint/Provider Preset Selector - hidden when only one preset (e.g. Codex/OpenAI direct) */}
      {presets.length > 1 && (
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="base-url">Endpoint</Label>
          <DropdownMenu
            open={presetMenuOpen}
            onOpenChange={(open) => {
              setPresetMenuOpen(open)
              if (!open) setPresetQuery('')
            }}
          >
            <DropdownMenuTrigger
              disabled={isDisabled}
              className="motion-press flex h-control-sm items-center gap-1 rounded-full pl-2.5 pr-2 text-label-sm font-medium text-secondary ring-1 ring-inset ring-border hover:bg-fill-hover hover:text-foreground data-[state=open]:bg-fill-hover data-[state=open]:text-foreground"
            >
              {presets.find(p => p.key === activePreset)?.label}
              <ChevronDown className="size-2.5 text-tertiary" />
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end" className="z-floating-menu max-h-[min(420px,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto">
              {presets.length > PRESET_SEARCH_MIN_COUNT && (
                <div className="px-1 pb-1.5 mb-1 border-b border-subtle">
                  <div className="field-surface flex h-control items-center rounded-md px-2">
                    <input
                      type="text"
                      value={presetQuery}
                      onChange={(e) => setPresetQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowDown') {
                          // Hand the keyboard to the menu's own navigation
                          e.preventDefault()
                          const menu = (e.target as HTMLElement).closest('[role="menu"]')
                          ;(menu?.querySelector('[role="menuitem"]') as HTMLElement | null)?.focus()
                          return
                        }
                        const matches = filterPresets(presets, presetQuery)
                        if (e.key === 'Enter' && matches.length > 0) {
                          e.preventDefault()
                          handlePresetSelect(matches[0])
                          setPresetMenuOpen(false)
                          setPresetQuery('')
                          return
                        }
                        // Typing goes to the field, not to the menu's typeahead
                        if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation()
                      }}
                      placeholder={t("apiSetup.provider.searchProviders")}
                      aria-label={t("apiSetup.provider.searchProviders")}
                      className="w-full bg-transparent text-label text-foreground placeholder:text-tertiary outline-none"
                      autoFocus
                    />
                  </div>
                </div>
              )}
              {filterPresets(presets, presetQuery).map((preset) => (
                <StyledDropdownMenuItem
                  key={preset.key}
                  onClick={() => handlePresetSelect(preset)}
                  className="justify-between"
                >
                  {preset.label}
                  <Check className={cn("size-3", activePreset === preset.key ? "opacity-100" : "opacity-0")} />
                </StyledDropdownMenuItem>
              ))}
              {filterPresets(presets, presetQuery).length === 0 && (
                <div className="px-3 py-2 text-label-sm text-tertiary" role="status">
                  {t("apiSetup.provider.noProviderMatchFound")}
                </div>
              )}
            </StyledDropdownMenuContent>
          </DropdownMenu>
        </div>
        {catalog?.baseUrlMode === 'custom-toggle' && (
          <label className="flex items-center gap-2 text-label-sm text-secondary">
            <input
              type="checkbox"
              checked={useCustomBaseUrl}
              onChange={(e) => {
                setUseCustomBaseUrl(e.target.checked)
                if (!e.target.checked) setBaseUrl(catalog.defaultBaseUrl ?? '')
              }}
              disabled={isDisabled}
              data-testid="use-custom-base-url"
            />
            {t('apiSetup.provider.useCustomBaseUrl')}
          </label>
        )}
        {catalog?.baseUrlLabelKey && showsBaseUrlField && (
          <Label htmlFor="base-url" className="font-normal text-secondary">{t(catalog.baseUrlLabelKey)}</Label>
        )}
        {/* Base URL input - hidden for default provider presets (Anthropic/OpenAI), Bedrock and fixed catalog endpoints */}
        {!isDefaultProviderPreset && !isBedrock && activePreset !== 'zai' && showsBaseUrlField && (
          <div className={cn(
            "field-surface rounded-md"
          )}>
            <Input
              id="base-url"
              type="text"
              value={baseUrl}
              onChange={(e) => handleBaseUrlChange(e.target.value)}
              placeholder={activePresetObj?.urlPlaceholder ?? "https://your-api-endpoint.com"}
              className="border-0 bg-transparent shadow-none"
              disabled={isDisabled}
            />
          </div>
        )}
      </div>
      )}

      {/* Z.ai entrypoint (PRV-02): picks the base URL */}
      {activePreset === 'zai' && (
        <ZaiEntrypointField
          value={zaiEntrypoint}
          onChange={(entrypoint) => {
            setZaiEntrypoint(entrypoint)
            setBaseUrl(zaiEntrypointBaseUrl(entrypoint))
          }}
          disabled={isDisabled}
        />
      )}

      {/* Protocol Toggle — visible as soon as Custom preset is selected */}
      {activePreset === 'custom' && !isDefaultProviderPreset && (
        <div className="space-y-2">
          <Label>Protocol</Label>
          <div className={cn(
            "flex gap-0.5 rounded-md bg-fill-hover p-0.5",
            "bg-foreground-2",
            isDisabled && "opacity-50 pointer-events-none"
          )}>
            {([
              { value: 'openai-completions' as const, label: 'OpenAI Compatible' },
              { value: 'anthropic-messages' as const, label: 'Anthropic Compatible' },
            ]).map(({ value, label }) => (
              <button
                key={value}
                type="button"
                disabled={isDisabled}
                onClick={() => setCustomApi(value)}
                className={cn(
                  "flex-1 rounded-sm py-1 text-label-sm font-medium transition-colors duration-micro ease-out-subtle hover:duration-instant",
                  customApi === value
                    ? "bg-raised text-foreground shadow-elev-1"
                    : "text-secondary hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="text-label-sm text-tertiary">
            Most third-party APIs (Ollama, vLLM, DashScope) use OpenAI Compatible.
          </p>
        </div>
      )}

      {/* OpenAI Compatible options and Ollama's num_ctx (PRV-02) */}
      {isOpenAiCompatCustom && (
        <OpenAiCompatibleOptionsFields
          values={compatOptions}
          onChange={(patch) => {
            setCompatOptions(v => ({ ...v, ...patch }))
            setOptionsError(null)
          }}
          disabled={isDisabled}
        />
      )}
      {isOllamaEndpoint && (
        <OllamaNumCtxField
          value={numCtx}
          onChange={(value) => {
            setNumCtx(value)
            setOptionsError(null)
          }}
          disabled={isDisabled}
        />
      )}
      {isPiApiKeyFlow && activePreset === 'openrouter' && (
        <OpenRouterRoutingFields
          values={openRouterRouting}
          onChange={(patch) => setOpenRouterRouting(v => ({ ...v, ...patch }))}
          disabled={isDisabled}
        />
      )}
      {isPiApiKeyFlow && activePreset === 'mistral' && (
        <CodestralBaseUrlField value={codestralBaseUrl} onChange={setCodestralBaseUrl} disabled={isDisabled} />
      )}

      {/* PRV-01 provider sections */}
      {activePreset === 'lmstudio' && <LmStudioHelp />}
      {activePreset === 'lmstudio' && (
        <LmStudioDraftModelFields
          values={lmDraft}
          onChange={(patch) => {
            setLmDraft(v => ({ ...v, ...patch }))
            setModelError(null)
          }}
          models={piModels.map(m => m.id)}
          modelsListed={refreshState.status === 'success'}
          disabled={isDisabled}
        />
      )}
      {catalog?.route === 'qwen-code' && (
        <QwenCodeFields path={qwenPath} onPathChange={setQwenPath} disabled={isDisabled} />
      )}
      {catalog?.route === 'vertex' && (
        <VertexFields
          values={vertexValues}
          onChange={(patch) => {
            setVertexValues(v => ({ ...v, ...patch }))
            setModelError(null)
          }}
          disabled={isDisabled}
          hasStoredCredentials={initialValues?.hasVertexCredentials && initialPreset === 'vertex'}
        />
      )}
      {isFoundry && (
        <FoundryFields
          values={foundryValues}
          onChange={(patch) => {
            setFoundryValues(v => ({ ...v, ...patch }))
            setModelError(null)
          }}
          disabled={isDisabled}
          error={modelError}
        />
      )}
      {catalog?.models.kind === 'fetch' && (
        <RefreshModelsControl
          state={refreshState}
          onRefresh={() => void refreshCatalogModels(catalog, showsBaseUrlField ? baseUrl : '', apiKey)}
          disabled={isDisabled}
        />
      )}

      {/* Bedrock Auth Section */}
      {isBedrock && (
        <>
          {/* Auth Method Toggle */}
          <div className="space-y-2">
            <Label>Authentication</Label>
            <div className={cn(
              "flex gap-0.5 rounded-md bg-fill-hover p-0.5",
              "bg-foreground-2",
              isDisabled && "opacity-50 pointer-events-none"
            )}>
              {([
                { value: 'iam_credentials' as const, label: t('apiSetup.provider.awsAuthIam') },
                { value: 'profile' as const, label: t('apiSetup.provider.awsAuthProfile') },
                { value: 'api_key' as const, label: t('apiSetup.provider.awsAuthApiKey') },
                { value: 'environment' as const, label: t('apiSetup.provider.awsAuthEnvironment') },
              ]).map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  disabled={isDisabled}
                  data-testid={`bedrock-auth-${value}`}
                  onClick={() => {
                    setBedrockAuthMethod(value)
                    setOptionsError(null)
                  }}
                  className={cn(
                    "flex-1 rounded-sm py-1 text-label-sm font-medium transition-colors duration-micro ease-out-subtle hover:duration-instant",
                    bedrockAuthMethod === value
                      ? "bg-raised text-foreground shadow-elev-1"
                      : "text-secondary hover:text-foreground"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* IAM Credential Fields */}
          {bedrockAuthMethod === 'iam_credentials' && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="aws-access-key-id" className="text-label-sm font-normal text-secondary">
                  Access Key ID
                </Label>
                <div className="field-surface rounded-md">
                  <Input
                    id="aws-access-key-id"
                    type="text"
                    value={awsAccessKeyId}
                    onChange={(e) => setAwsAccessKeyId(e.target.value)}
                    placeholder="AKIA..."
                    className="border-0 bg-transparent shadow-none"
                    disabled={isDisabled}
                    autoFocus
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="aws-secret-key" className="text-label-sm font-normal text-secondary">
                  Secret Access Key
                </Label>
                <div className="field-surface relative rounded-md">
                  <Input
                    id="aws-secret-key"
                    type={showValue ? 'text' : 'password'}
                    value={awsSecretAccessKey}
                    onChange={(e) => setAwsSecretAccessKey(e.target.value)}
                    placeholder={t("apiSetup.secretAccessKey")}
                    className="pr-10 border-0 bg-transparent shadow-none"
                    disabled={isDisabled}
                  />
                  <button
                    type="button"
                    onClick={() => setShowValue(!showValue)}
                    className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center text-tertiary hover:text-foreground"
                    tabIndex={-1}
                    aria-label={showValue ? t('common.hide') : t('common.show')}
                  >
                    {showValue ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="aws-session-token" className="text-label-sm font-normal text-secondary">
                  Session Token <span className="text-tertiary">· optional</span>
                </Label>
                <div className="field-surface rounded-md">
                  <Input
                    id="aws-session-token"
                    type="text"
                    value={awsSessionToken}
                    onChange={(e) => setAwsSessionToken(e.target.value)}
                    placeholder={t("apiSetup.temporaryCredentials")}
                    className="border-0 bg-transparent shadow-none"
                    disabled={isDisabled}
                  />
                </div>
              </div>
            </div>
          )}

          {/* AWS profile (PRV-02) */}
          {bedrockAuthMethod === 'profile' && (
            <div className="space-y-1.5">
              <Label htmlFor="aws-profile" className="text-label-sm font-normal text-secondary">
                {t('apiSetup.provider.awsProfileName')}
              </Label>
              <div className="field-surface rounded-md">
                <Input
                  id="aws-profile"
                  type="text"
                  value={awsProfile}
                  onChange={(e) => {
                    setAwsProfile(e.target.value)
                    setOptionsError(null)
                  }}
                  placeholder={t('apiSetup.provider.awsProfileNamePlaceholder')}
                  className="border-0 bg-transparent shadow-none"
                  disabled={isDisabled}
                  data-testid="aws-profile"
                />
              </div>
              <p className="text-label-sm text-tertiary">{t('apiSetup.provider.awsProfileHint')}</p>
            </div>
          )}

          {/* Amazon Bedrock API key (PRV-02) */}
          {bedrockAuthMethod === 'api_key' && (
            <div className="space-y-1.5">
              <Label htmlFor="aws-bedrock-api-key" className="text-label-sm font-normal text-secondary">
                {t('apiSetup.provider.awsApiKey')}
              </Label>
              <div className="field-surface relative rounded-md">
                <Input
                  id="aws-bedrock-api-key"
                  type={showValue ? 'text' : 'password'}
                  value={bedrockApiKey}
                  onChange={(e) => {
                    setBedrockApiKey(e.target.value)
                    setOptionsError(null)
                  }}
                  placeholder={t('apiSetup.provider.awsApiKeyPlaceholder')}
                  className="pr-10 border-0 bg-transparent shadow-none"
                  disabled={isDisabled}
                  data-testid="aws-bedrock-api-key"
                />
                <button
                  type="button"
                  onClick={() => setShowValue(!showValue)}
                  className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center text-tertiary hover:text-foreground"
                  tabIndex={-1}
                  aria-label={showValue ? t('common.hide') : t('common.show')}
                >
                  {showValue ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
          )}

          {/* Environment info */}
          {bedrockAuthMethod === 'environment' && (
            <div className="rounded-md bg-foreground-2 p-3">
              <p className="text-label-sm text-tertiary">
                Uses your existing AWS credential chain — <code className="text-secondary">~/.aws/credentials</code>, <code className="text-secondary">AWS_PROFILE</code>, IAM roles, SSO sessions, and environment variables.
              </p>
            </div>
          )}

          {/* AWS Region */}
          <div className="space-y-1.5">
            <Label htmlFor="aws-region" className="text-label-sm font-normal text-secondary">
              AWS Region
            </Label>
            <div className="field-surface rounded-md">
              <Input
                id="aws-region"
                type="text"
                value={awsRegion}
                onChange={(e) => setAwsRegion(e.target.value)}
                placeholder="us-east-1"
                className="border-0 bg-transparent shadow-none"
                disabled={isDisabled}
              />
            </div>
          </div>

          {/* Bedrock options (PRV-02) */}
          <BedrockOptionsFields
            values={bedrockOptions}
            onChange={(patch) => {
              setBedrockOptions(v => ({ ...v, ...patch }))
              setOptionsError(null)
            }}
            disabled={isDisabled}
          />
        </>
      )}

      {optionsError && (
        <p className="text-xs text-destructive" data-testid="provider-options-error">{optionsError}</p>
      )}

      {/* Model Selection — 3 tier dropdowns for Pi providers, text input for custom/compat */}
      {hasPiModels ? (
        <div className="space-y-3">
          {piModelsLoading ? (
            <div className="flex items-center gap-2 py-3 text-tertiary">
              <Loader2 className="size-3.5 animate-spin" />
              <span className="text-xs">{t("apiSetup.loadingModels")}</span>
            </div>
          ) : (
            <>
              {tierConfigs.map(({ label, desc, value }) => (
                <div key={label} className="space-y-1.5">
                  <Label className="text-label-sm font-normal text-secondary">
                    {label}{' '}
                    <span className="text-tertiary">· {desc}</span>
                  </Label>
                  <button
                    type="button"
                    disabled={isDisabled}
                    onClick={(e) => {
                      if (openTier === label) {
                        setOpenTier(null)
                        setTierFilter('')
                      } else {
                        const rect = e.currentTarget.getBoundingClientRect()
                        setTierDropdownPosition({ top: rect.bottom + 4, left: rect.left, width: rect.width })
                        setOpenTier(label)
                        setTierFilter('')
                        setTimeout(() => tierFilterInputRef.current?.focus(), 0)
                      }
                    }}
                    className={cn(
                      "field-surface flex h-9 w-full items-center justify-between rounded-md px-3 text-label",
                      isDisabled && "opacity-50 pointer-events-none"
                    )}
                  >
                    <span className="truncate text-foreground">
                      {piModels.find(m => m.id === value)?.name ?? 'Select model...'}
                    </span>
                    <ChevronDown className="size-3 shrink-0 text-tertiary" />
                  </button>
                </div>
              ))}
              {activeTierConfig && tierDropdownPosition && (
                <>
                  <div
                    className="fixed inset-0 z-floating-backdrop"
                    onClick={() => { setOpenTier(null); setTierFilter('') }}
                  />
                  <div
                    className="popover-styled fixed z-floating-menu min-w-[200px] overflow-hidden text-foreground"
                    style={{
                      top: tierDropdownPosition.top,
                      left: tierDropdownPosition.left,
                      width: tierDropdownPosition.width,
                    }}
                  >
                    <CommandPrimitive
                      className="min-w-[200px]"
                      shouldFilter={false}
                    >
                      <div className="border-b border-subtle px-3 py-2">
                        <CommandPrimitive.Input
                          ref={tierFilterInputRef}
                          value={tierFilter}
                          onValueChange={setTierFilter}
                          placeholder={t("apiSetup.searchModels")}
                          autoFocus
                          className="w-full bg-transparent text-label outline-none placeholder:text-tertiary placeholder:select-none"
                        />
                      </div>
                      <CommandPrimitive.List className="max-h-[240px] overflow-y-auto p-1">
                        {piModels
                          .filter(m => m.name.toLowerCase().includes(tierFilter.toLowerCase()))
                          .map((model) => (
                            <CommandPrimitive.Item
                              key={model.id}
                              value={model.id}
                              onSelect={() => {
                                activeTierConfig.onChange(model.id)
                                setOpenTier(null)
                                setTierFilter('')
                              }}
                              className={cn(
                                "flex min-h-row-menu cursor-pointer select-none items-center justify-between gap-3 rounded-md px-3 text-label",
                                "outline-none data-[selected=true]:bg-fill-hover"
                              )}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="truncate">{model.name}</span>
                                {model.reasoning && (
                                  <span className="shrink-0 text-caption text-tertiary">reasoning</span>
                                )}
                              </div>
                              <Check className={cn("size-3 shrink-0", activeTierConfig.value === model.id ? "opacity-100" : "opacity-0")} />
                            </CommandPrimitive.Item>
                          ))}
                      </CommandPrimitive.List>
                    </CommandPrimitive>
                  </div>
                </>
              )}
              {modelError && (
                <p className="text-xs text-destructive">{modelError}</p>
              )}
            </>
          )}
        </div>
      ) : !isDefaultProviderPreset && !isFoundry && (
        <div className="space-y-2">
          <Label htmlFor="connection-default-model" className="font-normal text-secondary">
            Default Model{' '}
            <span className="text-tertiary">
              · {!isBedrock && baseUrl.trim() ? 'required' : 'optional'}
            </span>
          </Label>
          <div className={cn(
            "field-surface rounded-md",
            modelError && "ring-1 ring-destructive/40"
          )}>
            <Input
              id="connection-default-model"
              type="text"
              value={connectionDefaultModel}
              onChange={(e) => {
                setConnectionDefaultModel(e.target.value)
                setModelError(null)
              }}
              placeholder="e.g. claude-opus-5-5, claude-opus-4-8, claude-sonnet-5, claude-haiku-4-5"
              className="border-0 bg-transparent shadow-none"
              disabled={isDisabled}
            />
          </div>
          {modelError && (
            <p className="text-xs text-destructive">{modelError}</p>
          )}
          <p className="text-label-sm text-tertiary">
            Comma-separated list. The first model is the default. The last is used for summarization.
          </p>
          {(activePreset === 'custom' || !activePreset) && (
            <p className="text-label-sm text-tertiary">
              Required for custom endpoints. Use the provider-specific model ID.
            </p>
          )}
        </div>
      )}

      {/* Error message */}
      {status === 'error' && errorMessage && (
        <p className="text-sm text-destructive">{errorMessage}</p>
      )}
    </form>
  )
}
