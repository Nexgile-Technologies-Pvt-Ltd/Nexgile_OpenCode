/**
 * The providers the connection setup screen (`ApiKeyInput`) offers, with their labels,
 * preset base URLs and key placeholders. Renderer-safe. Kept here, not in the component,
 * so the provider regression suite (PRV-08) reads the same list the screen shows: a
 * provider added, removed or renamed here changes what that suite checks.
 */
import { CLOUDFLARE_AI_GATEWAY_PROVIDER, CLOUDFLARE_AI_GATEWAY_URL_EXAMPLE } from './cloudflare-gateway.ts'
import { isProviderExcludedInEdition } from './taa.ts'
import { PROVIDER_CATALOG, type CatalogProvider } from './provider-catalog.ts'

export interface ProviderPreset {
  key: string
  label: string
  url: string
  placeholder?: string
  /** Requires the Pi SDK for authentication (e.g. OpenAI-compatible-only endpoint) — hidden in Anthropic API Key mode. */
  piOnly?: boolean
  /** Hint for the base URL field when the user must enter a tenant-specific endpoint. */
  urlPlaceholder?: string
  /** PRV-01 catalog provider (provider-catalog.ts) */
  catalog?: CatalogProvider
  /** What else people type to find it in the list's search; never shown */
  searchWords?: string
}

/** The app itself lists such a connection as "OpenAI Compatible" or "Anthropic Compatible", so its search finds it by that */
const CUSTOM_SEARCH_WORDS = 'openai anthropic compatible own endpoint base url address self-hosted server vllm'

/** PRV-01 providers, from the shared catalog so the labels and URLs match the server. */
export const CATALOG_PRESETS: ProviderPreset[] = PROVIDER_CATALOG.map(provider => ({
  key: provider.id,
  label: provider.label,
  url: provider.defaultBaseUrl ?? '',
  placeholder: provider.keyPlaceholder ?? 'Paste your key here...',
  piOnly: true,
  catalog: provider,
}))

/**
 * The API key screen's providers, in the order it lists them. Also used in Anthropic
 * API Key mode (Claude Code backend) without the `piOnly` ones.
 */
export const API_KEY_PRESETS: ProviderPreset[] = [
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
  { key: 'custom', label: 'Custom', url: '', placeholder: 'Paste your key here...', searchWords: CUSTOM_SEARCH_WORDS },
  // PRV-07: a TAA build offers no Chinese-domiciled provider (DeepSeek, z.ai, Minimax, Kimi, Moonshot AI)
].filter(preset => !isProviderExcludedInEdition(preset.key))

/**
 * Makers of models that only the AI page of an organisation offers, for its shared connections, while the switch `studio.gaps.mdl` is on (BLD-1). Together with those
 * above they are the makers that the Console of a Runtime has ready to choose too (docs/agents/models.md). The engine knows the models of Nvidia and Together. Cohere
 * answers like OpenAI, so its models are listed by the organisation.
 */
export const ORG_MAKER_PRESETS: ProviderPreset[] = [
  { key: 'nvidia', label: 'Nvidia NIM', url: 'https://integrate.api.nvidia.com/v1', placeholder: 'nvapi-...', piOnly: true },
  { key: 'cohere', label: 'Cohere', url: 'https://api.cohere.ai/compatibility/v1', placeholder: 'Paste your key here...', piOnly: true },
  { key: 'together', label: 'Together', url: 'https://api.together.ai/v1', placeholder: 'Paste your key here...', piOnly: true },
]

/** Every preset that a shared connection of an organisation can have, on the page or from before a switch was turned off. */
export const ORG_PRESETS: ProviderPreset[] = [...API_KEY_PRESETS, ...ORG_MAKER_PRESETS]

/**
 * Presets without a Pi SDK provider entry that nonetheless expose a known
 * OpenAI-compatible protocol. They behave like 'custom' on submit (customEndpoint
 * gets pinned to openai-completions) but stay branded in the dropdown.
 */
export const OPENAI_COMPAT_CUSTOM_URL_PRESETS: ReadonlySet<string> = new Set(['manifest', 'opencode-go', 'cohere'])

// OpenAI provider presets - for Codex backend
// Only direct OpenAI is supported; 3PP providers (OpenRouter, Vercel, Ollama) should be
// configured via the Anthropic/Claude connection which routes through the Claude Agent SDK.
export const OPENAI_PRESETS: ProviderPreset[] = [
  { key: 'openai', label: 'OpenAI', url: '' },
]

// Pi provider presets - unified API for 20+ LLM providers
export const PI_PRESETS: ProviderPreset[] = [
  { key: 'pi', label: 'Nexgile Code Backend (Direct)', url: '' },
  { key: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/api' },
  { key: 'custom', label: 'Custom', url: '', searchWords: CUSTOM_SEARCH_WORDS },
]

// Google AI Studio preset - single endpoint, no custom URL needed
export const GOOGLE_PRESETS: ProviderPreset[] = [
  { key: 'google', label: 'Google AI Studio', url: '' },
]

/** The presets of one setup mode of the screen. */
export function presetsForProviderType(providerType: 'anthropic' | 'openai' | 'pi' | 'google' | 'pi_api_key'): ProviderPreset[] {
  if (providerType === 'pi_api_key') return API_KEY_PRESETS
  if (providerType === 'google') return GOOGLE_PRESETS
  if (providerType === 'pi') return PI_PRESETS
  if (providerType === 'openai') return OPENAI_PRESETS
  // Anthropic mode: exclude presets that only work via Pi SDK
  return API_KEY_PRESETS.filter(p => !p.piOnly)
}
