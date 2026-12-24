/**
 * Centralized Model Registry
 *
 * Single source of truth for all model definitions across the application.
 * All model metadata, capabilities, and costs are defined here.
 *
 * When adding a new model or provider:
 * 1. Add the model(s) to MODEL_REGISTRY
 * 2. The convenience exports (ANTHROPIC_MODELS, OPENAI_MODELS) auto-update
 * 3. Update llm-connections.ts if adding a new built-in connection
 */
// Bedrock-native → bare Anthropic ID reverse mapping.
// Duplicated from llm-connections.ts to avoid circular imports (llm-connections imports models).
// Must stay in sync with BEDROCK_MODEL_MAP in llm-connections.ts.
const BEDROCK_TO_BARE: Record<string, string> = {
  // US inference profile IDs (primary)
  'us.anthropic.claude-opus-5-6': 'claude-opus-5-6',
  'us.anthropic.claude-opus-5-5': 'claude-opus-5-5',
  'us.anthropic.claude-opus-5': 'claude-opus-5',
  'us.anthropic.claude-opus-4-8': 'claude-opus-4-8',
  'us.anthropic.claude-fable-5-2': 'claude-fable-5-2',
  'us.anthropic.claude-fable-5-1': 'claude-fable-5-1',
  'us.anthropic.claude-fable-5': 'claude-fable-5',
  'us.anthropic.claude-opus-4-7': 'claude-opus-4-7',
  // Compatibility alias for an earlier incorrect 4.7 mapping.
  'us.anthropic.claude-opus-4-7-v1': 'claude-opus-4-7',
  'us.anthropic.claude-sonnet-5-6': 'claude-sonnet-5-6',
  'us.anthropic.claude-sonnet-5-5': 'claude-sonnet-5-5',
  'us.anthropic.claude-sonnet-5': 'claude-sonnet-5',
  'us.anthropic.claude-haiku-5-5': 'claude-haiku-5-5',
  'us.anthropic.claude-sonnet-4-6': 'claude-sonnet-4-6',
  'us.anthropic.claude-haiku-4-5-20251001-v1:0': 'claude-haiku-4-5-20251001',
  'us.anthropic.claude-opus-4-6-v1': 'claude-opus-4-6',
  'us.anthropic.claude-opus-4-5-20251101-v1:0': 'claude-opus-4-5-20251101',
  'us.anthropic.claude-sonnet-4-5-20250929-v1:0': 'claude-sonnet-4-5-20250929',
  // EU inference profile IDs
  'eu.anthropic.claude-opus-5-5': 'claude-opus-5-5',
  'eu.anthropic.claude-opus-5': 'claude-opus-5',
  'eu.anthropic.claude-opus-4-8': 'claude-opus-4-8',
  'eu.anthropic.claude-fable-5-2': 'claude-fable-5-2',
  'eu.anthropic.claude-fable-5-1': 'claude-fable-5-1',
  'eu.anthropic.claude-fable-5': 'claude-fable-5',
  'eu.anthropic.claude-opus-4-7': 'claude-opus-4-7',
  'eu.anthropic.claude-opus-4-7-v1': 'claude-opus-4-7',
  'eu.anthropic.claude-sonnet-5-5': 'claude-sonnet-5-5',
  'eu.anthropic.claude-sonnet-5': 'claude-sonnet-5',
  'eu.anthropic.claude-haiku-5-5': 'claude-haiku-5-5',
  'eu.anthropic.claude-sonnet-4-6': 'claude-sonnet-4-6',
  'eu.anthropic.claude-haiku-4-5-20251001-v1:0': 'claude-haiku-4-5-20251001',
  'eu.anthropic.claude-opus-4-6-v1': 'claude-opus-4-6',
  'eu.anthropic.claude-opus-4-5-20251101-v1:0': 'claude-opus-4-5-20251101',
  'eu.anthropic.claude-sonnet-4-5-20250929-v1:0': 'claude-sonnet-4-5-20250929',
  // Global inference profile IDs
  'global.anthropic.claude-opus-5-6': 'claude-opus-5-6',
  'global.anthropic.claude-opus-5-5': 'claude-opus-5-5',
  'global.anthropic.claude-opus-5': 'claude-opus-5',
  'global.anthropic.claude-opus-4-8': 'claude-opus-4-8',
  'global.anthropic.claude-fable-5-2': 'claude-fable-5-2',
  'global.anthropic.claude-fable-5-1': 'claude-fable-5-1',
  'global.anthropic.claude-fable-5': 'claude-fable-5',
  'global.anthropic.claude-opus-4-7': 'claude-opus-4-7',
  'global.anthropic.claude-opus-4-7-v1': 'claude-opus-4-7',
  'global.anthropic.claude-sonnet-5-6': 'claude-sonnet-5-6',
  'global.anthropic.claude-sonnet-5-5': 'claude-sonnet-5-5',
  'global.anthropic.claude-sonnet-5': 'claude-sonnet-5',
  'global.anthropic.claude-haiku-5-5': 'claude-haiku-5-5',
  'global.anthropic.claude-sonnet-4-6': 'claude-sonnet-4-6',
  'global.anthropic.claude-haiku-4-5-20251001-v1:0': 'claude-haiku-4-5-20251001',
  'global.anthropic.claude-opus-4-6-v1': 'claude-opus-4-6',
  // Base IDs (no region prefix)
  'anthropic.claude-opus-5-6': 'claude-opus-5-6',
  'anthropic.claude-opus-5-5': 'claude-opus-5-5',
  'anthropic.claude-opus-5': 'claude-opus-5',
  'anthropic.claude-opus-4-8': 'claude-opus-4-8',
  'anthropic.claude-fable-5-2': 'claude-fable-5-2',
  'anthropic.claude-fable-5-1': 'claude-fable-5-1',
  'anthropic.claude-fable-5': 'claude-fable-5',
  'anthropic.claude-opus-4-7': 'claude-opus-4-7',
  'anthropic.claude-opus-4-7-v1': 'claude-opus-4-7',
  'anthropic.claude-sonnet-5-6': 'claude-sonnet-5-6',
  'anthropic.claude-sonnet-5-5': 'claude-sonnet-5-5',
  'anthropic.claude-sonnet-5': 'claude-sonnet-5',
  'anthropic.claude-haiku-5-5': 'claude-haiku-5-5',
  'anthropic.claude-sonnet-4-6': 'claude-sonnet-4-6',
  'anthropic.claude-haiku-4-5-20251001-v1:0': 'claude-haiku-4-5-20251001',
  'anthropic.claude-opus-4-6-v1': 'claude-opus-4-6',
  'anthropic.claude-opus-4-5-20251101-v1:0': 'claude-opus-4-5-20251101',
  'anthropic.claude-sonnet-4-5-20250929-v1:0': 'claude-sonnet-4-5-20250929',
};
function bedrockToBareId(modelId: string): string {
  return BEDROCK_TO_BARE[modelId] ?? modelId;
}

const DEPRECATED_MODEL_REPLACEMENTS: Record<string, string> = {
  'claude-opus-4-5-20251101': 'claude-opus-4-8',
  'anthropic.claude-opus-4-5-20251101-v1:0': 'anthropic.claude-opus-4-8',
  'anthropic.claude-opus-4-7-v1': 'anthropic.claude-opus-4-7',
  'us.anthropic.claude-opus-4-5-20251101-v1:0': 'us.anthropic.claude-opus-4-8',
  'us.anthropic.claude-opus-4-7-v1': 'us.anthropic.claude-opus-4-7',
  'eu.anthropic.claude-opus-4-5-20251101-v1:0': 'eu.anthropic.claude-opus-4-8',
  'eu.anthropic.claude-opus-4-7-v1': 'eu.anthropic.claude-opus-4-7',
  'global.anthropic.claude-opus-4-7-v1': 'global.anthropic.claude-opus-4-7',
  // DeepSeek retired the v4 Flash aliases; pi 0.86+ catalogs only list `deepseek-flash`.
  'deepseek-v4-flash': 'deepseek-flash',
  'deepseek-v4-flash-vision-exp': 'deepseek-flash',
};

/** Normalize deprecated built-in model IDs to the current supported replacement. */
export function normalizeDeprecatedModelId(modelId: string): string {
  if (modelId.startsWith('pi/')) {
    const normalized = normalizeDeprecatedModelId(modelId.slice(3));
    return normalized === modelId.slice(3) ? modelId : `pi/${normalized}`;
  }
  return DEPRECATED_MODEL_REPLACEMENTS[modelId] ?? modelId;
}

/**
 * Session model id for the "Auto" model choice (see agent/model-router.ts): the model is picked
 * per turn from the connection's models. Never sent to a provider.
 */
export const AUTO_MODEL_ID = 'nexgile-auto';

// ============================================
// TYPES
// ============================================

/**
 * Provider identifier for AI backends.
 */
export type ModelProvider = 'anthropic' | 'pi';

/**
 * Full model definition with capabilities and costs.
 * Used throughout the application for model selection and display.
 */
export interface ModelDefinition {
  /** Model identifier (e.g., 'claude-sonnet-4-6', 'gpt-5.3-codex') */
  id: string;
  /** Human-readable name (e.g., 'Sonnet 4.6', 'Codex') */
  name: string;
  /** Short display name for compact UI (e.g., 'Sonnet', 'Codex') */
  shortName: string;
  /** Brief description of the model's strengths */
  description: string;
  /** Translation key for the description (for built-in static models only).
   *  UI should resolve: t(descriptionKey) if set, otherwise fall back to description. */
  descriptionKey?: string;
  /** Provider that offers this model */
  provider: ModelProvider;
  /** Maximum context window in tokens */
  contextWindow: number;
  /** Whether this model supports thinking/reasoning effort. Defaults to true when undefined. */
  supportsThinking?: boolean;
  /** Whether the model takes the `minimal` reasoning effort (PRV-04). Unknown = by model id. */
  supportsMinimalReasoning?: boolean;
  /** Explicit per-model image input capability hint, primarily for custom endpoints. */
  supportsImages?: boolean;
  /**
   * Adaptive thinking is always on and the Messages API rejects
   * `thinking: { type: 'disabled' }` (Fable/Mythos, Claude 5.5 and later). Thinking depth is
   * steered with `effort` only; see isAdaptiveThinkingAlwaysOnModel().
   */
  thinkingAlwaysOn?: boolean;
  /** Output-token cap, when known (PRV-01 catalog models). */
  maxOutputTokens?: number;
  /** USD per million tokens, when known (PRV-01 catalog models). */
  pricing?: ModelPricing;
}

/** USD per million tokens. */
export interface ModelPricing {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

// ============================================
// MODEL REGISTRY (Single Source of Truth)
// ============================================

/**
 * All available models across all providers.
 * This is the authoritative list - all other model arrays derive from this.
 */
export const MODEL_REGISTRY: ModelDefinition[] = [
  // ----------------------------------------
  // Anthropic Claude Models
  // ----------------------------------------
  {
    id: 'claude-opus-5-6',
    name: 'Opus 5.6',
    // First 'Opus' entry: findModelIdByShortName('Opus') resolves to it, which
    // makes it DEFAULT_MODEL for new Anthropic connections. Existing connections
    // keep their pinned model - nothing migrates to 5.6. Accounts where the model
    // is off (Opus 5.6 needs 30-day data retention) get the first model /v1/models
    // lists for them instead (drivers/anthropic.ts).
    shortName: 'Opus',
    description: 'Most capable for complex work',
    descriptionKey: 'model.opusDesc',
    provider: 'anthropic',
    contextWindow: 1_000_000,
    // The API returns 400 for `thinking: { type: 'disabled' }` since Opus 5.5.
    thinkingAlwaysOn: true,
  },
  {
    id: 'claude-opus-5-5',
    name: 'Opus 5.5',
    shortName: 'Opus',
    description: 'Previous Opus generation',
    descriptionKey: 'model.opusDesc',
    provider: 'anthropic',
    contextWindow: 1_000_000,
    thinkingAlwaysOn: true,
  },
  {
    id: 'claude-opus-5',
    name: 'Opus 5',
    shortName: 'Opus',
    description: 'Previous Opus generation',
    descriptionKey: 'model.opusDesc',
    provider: 'anthropic',
    contextWindow: 1_000_000,
  },
  {
    id: 'claude-opus-4-8',
    name: 'Opus 4.8',
    shortName: 'Opus',
    description: 'Previous Opus generation',
    descriptionKey: 'model.opusDesc',
    provider: 'anthropic',
    contextWindow: 1_000_000,
  },
  {
    id: 'claude-opus-4-7',
    name: 'Opus 4.7',
    shortName: 'Opus',
    description: 'Previous Opus generation',
    descriptionKey: 'model.opusDesc',
    provider: 'anthropic',
    contextWindow: 1_000_000,
  },
  // TODO(opus-4.6-sunset): remove this entry when Opus 4.6 is deprecated by
  // Anthropic. Also drop the related 4.6 pieces in llm-connections.ts
  // PI_PREFERRED_DEFAULTS and the restoreOpus46ToAnthropicConnections
  // migration in storage.ts (grep for TODO(opus-4.6-sunset) to find them all).
  {
    id: 'claude-opus-4-6',
    name: 'Opus 4.6',
    // shortName intentionally collides with the newer Opus entries. Those are
    // listed first, so findModelIdByShortName('Opus') keeps returning the
    // current default for callers that reference "Opus" abstractly.
    shortName: 'Opus',
    description: 'Previous Opus release',
    descriptionKey: 'model.opusDesc',
    provider: 'anthropic',
    contextWindow: 200_000,
  },
  {
    id: 'claude-sonnet-5-6',
    name: 'Sonnet 5.6',
    // First 'Sonnet' entry: findModelIdByShortName('Sonnet') resolves to it.
    shortName: 'Sonnet',
    description: 'Best combination of speed and intelligence',
    descriptionKey: 'model.sonnetDesc',
    provider: 'anthropic',
    contextWindow: 1_000_000,
    thinkingAlwaysOn: true,
  },
  {
    id: 'claude-sonnet-5-5',
    name: 'Sonnet 5.5',
    shortName: 'Sonnet',
    description: 'Previous Sonnet generation',
    descriptionKey: 'model.sonnetDesc',
    provider: 'anthropic',
    contextWindow: 1_000_000,
    // The 5.5 family is adaptive-only (Pi catalog: no `off` level, forced adaptive).
    thinkingAlwaysOn: true,
  },
  {
    id: 'claude-sonnet-5',
    name: 'Sonnet 5',
    shortName: 'Sonnet',
    description: 'Previous Sonnet generation',
    descriptionKey: 'model.sonnetDesc',
    provider: 'anthropic',
    contextWindow: 1_000_000,
  },
  {
    id: 'claude-sonnet-4-6',
    name: 'Sonnet 4.6',
    shortName: 'Sonnet',
    description: 'Previous Sonnet generation',
    descriptionKey: 'model.sonnetDesc',
    provider: 'anthropic',
    contextWindow: 200_000,
  },
  {
    id: 'claude-haiku-5-5',
    name: 'Haiku 5.5',
    // First 'Haiku' entry: getDefaultSummarizationModel() resolves to it.
    shortName: 'Haiku',
    description: 'Fastest for quick answers',
    descriptionKey: 'model.haikuDesc',
    provider: 'anthropic',
    contextWindow: 1_000_000,
    thinkingAlwaysOn: true,
  },
  {
    id: 'claude-haiku-4-5-20251001',
    name: 'Haiku 4.5',
    shortName: 'Haiku',
    description: 'Previous Haiku generation',
    descriptionKey: 'model.haikuDesc',
    provider: 'anthropic',
    contextWindow: 200_000,
  },
  {
    id: 'claude-fable-5-2',
    name: 'Fable 5.2',
    // First 'Fable' entry: findModelIdByShortName('Fable') resolves to it.
    shortName: 'Fable',
    description: 'Next-generation model for complex work',
    descriptionKey: 'model.fableDesc',
    provider: 'anthropic',
    contextWindow: 1_000_000,
    thinkingAlwaysOn: true,
  },
  {
    id: 'claude-fable-5-1',
    name: 'Fable 5.1',
    shortName: 'Fable',
    description: 'Previous Fable generation',
    descriptionKey: 'model.fableDesc',
    provider: 'anthropic',
    contextWindow: 1_000_000,
    thinkingAlwaysOn: true,
  },
  {
    id: 'claude-fable-5',
    name: 'Fable 5',
    // shortName intentionally collides with the newer Fables, which are listed
    // first, so findModelIdByShortName('Fable') resolves to the newest Fable.
    shortName: 'Fable',
    description: 'Previous Fable generation',
    descriptionKey: 'model.fableDesc',
    provider: 'anthropic',
    contextWindow: 1_000_000,
    thinkingAlwaysOn: true,
  },

  // ----------------------------------------
  // Pi Models
  // No hardcoded entries — models are discovered dynamically:
  //   - Pi: getModels(provider) from @earendil-works/pi-ai SDK
  // See ModelRefreshService in apps/electron/src/main/model-fetchers/
  // ----------------------------------------
];

// ============================================
// PROVIDER-FILTERED EXPORTS
// ============================================

/**
 * Get models filtered by provider.
 */
export function getModelsByProvider(provider: ModelProvider): ModelDefinition[] {
  return MODEL_REGISTRY.filter(m => m.provider === provider);
}

/** All Anthropic Claude models */
export const ANTHROPIC_MODELS = getModelsByProvider('anthropic');


/**
 * Legacy compatibility export.
 * Used by existing code that imports MODELS (expects Claude models only).
 * @deprecated Use ANTHROPIC_MODELS or MODEL_REGISTRY instead
 */
export const MODELS = ANTHROPIC_MODELS;

// ============================================
// MODEL ID HELPERS (Derived from Registry)
// ============================================

/** Get the first model ID matching a short name, or undefined if not found */
function findModelIdByShortName(shortName: string): string | undefined {
  return MODEL_REGISTRY.find(m => m.shortName === shortName)?.id;
}

/** Get the first model ID matching a short name (throws if not found) */
export function getModelIdByShortName(shortName: string): string {
  const id = findModelIdByShortName(shortName);
  if (!id) throw new Error(`Model not found: ${shortName}`);
  return id;
}

// ============================================
// CONNECTION DEFAULTS
// Used ONLY when writing defaults to LLM connection config (not as runtime fallbacks).
// ============================================

/** Default model for Anthropic connections (used when creating/backfilling connections) */
export const DEFAULT_MODEL = getModelIdByShortName('Opus');


// ============================================
// UTILITY MODELS
// ============================================

/**
 * Get the default summarization model ID (Haiku).
 * Used as fallback when no connection context is available
 * (e.g., url-validator, mcp/validation, summarize.ts without modelOverride).
 *
 * For connection-aware summarization model resolution, use
 * getSummarizationModel(connection) from llm-connections.ts instead.
 */
export function getDefaultSummarizationModel(): string {
  return findModelIdByShortName('Haiku') ?? DEFAULT_MODEL;
}

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Get a model by ID from the registry.
 * Also handles Bedrock-native IDs (e.g. "anthropic.claude-opus-4-8")
 * by reverse-mapping to the bare Anthropic ID for lookup.
 */
export function getModelById(modelId: string): ModelDefinition | undefined {
  // A picker's 1M context entry (`<model>[1m]`, COW-04) is the same model
  const normalized = normalizeDeprecatedModelId(modelId.endsWith('[1m]') ? modelId.slice(0, -4) : modelId);
  return MODEL_REGISTRY.find(m => m.id === normalized)
    ?? MODEL_REGISTRY.find(m => m.id === bedrockToBareId(normalized));
}

/**
 * Get display name for a model ID (full name with version).
 */
export function getModelDisplayName(modelId: string): string {
  if (modelId === AUTO_MODEL_ID) return 'Auto';
  // `pi/` names the engine that runs the model, not the model
  if (modelId.startsWith('pi/')) return getModelDisplayName(modelId.slice('pi/'.length));
  const model = getModelById(modelId);
  if (model) return model.name;
  // Fallback: normalize deprecated/Bedrock-native IDs, then strip prefix and date suffix
  // e.g., "claude-sonnet-3-5-20241022" → "Sonnet 3.5"
  return humanizeModelId(modelId);
}

/**
 * A readable name for a model id the registry doesn't know: the `claude-` prefix and a Claude model's date
 * suffix go, the first word is capitalized, consecutive numbers join with dots and other parts
 * with spaces ("claude-sonnet-3-5" → "Sonnet 3.5", "llama-3.1-70b-instruct" → "Llama 3.1 70b instruct").
 * Any other model keeps the eight digits at its end: a provider that offers two dated versions of one model
 * would otherwise list the same name twice ("qwen-max-20250125" → "Qwen max 2025-01-25").
 */
function humanizeModelId(modelId: string): string {
  const normalized = bedrockToBareId(normalizeDeprecatedModelId(modelId));
  const [, undated = normalized, stamp] = normalized.match(/^(.+)-(\d{8})$/) ?? [];
  const name = humanizeWords(undated.replace('claude-', ''));
  if (!name) return modelId;
  if (!stamp || normalized.startsWith('claude-')) return name;
  const date = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6)}`;
  return `${name} ${/^20\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(date) ? date : stamp}`;
}

/** The words of an id without its date, as a name; empty when it starts with a dash. */
function humanizeWords(id: string): string {
  const parts = id.split('-');
  const first = parts[0];
  if (!first) return '';
  let rest = '';
  let previousNumeric = false;
  for (const part of parts.slice(1)) {
    if (!part) continue;
    const numeric = /^\d+$/.test(part);
    rest += rest === '' ? part : (numeric && previousNumeric ? `.${part}` : ` ${part}`);
    previousNumeric = numeric;
  }
  const name = first.charAt(0).toUpperCase() + first.slice(1);
  return rest ? `${name} ${rest}` : name;
}

/**
 * Get short display name for a model ID (without version number).
 */
export function getModelShortName(modelId: string): string {
  if (modelId === AUTO_MODEL_ID) return 'Auto';
  const model = getModelById(modelId);
  if (model) return model.shortName;
  // For provider-prefixed IDs (e.g. "openai/gpt-5"), show just the model part
  if (modelId.includes('/')) {
    return modelId.split('/').pop() || modelId;
  }
  // Fallback: normalize deprecated/Bedrock-native IDs, then humanize (same logic as getModelDisplayName)
  return humanizeModelId(modelId);
}

/**
 * Get known context window size for a model ID.
 */
export function getModelContextWindow(modelId: string): number | undefined {
  // The 1M context entry (COW-04) runs with the 1M window
  if (modelId.endsWith('[1m]')) return 1_000_000;
  return getModelById(modelId)?.contextWindow;
}

/**
 * Check if model is an Opus model (for cache TTL decisions).
 */
export function isOpusModel(modelId: string): boolean {
  return modelId.includes('opus');
}

/**
 * Check if a model ID refers to a Claude model.
 * Handles direct Anthropic IDs (e.g. "claude-sonnet-4-6"),
 * provider-prefixed IDs (e.g. "anthropic/claude-sonnet-4" via OpenRouter),
 * and Bedrock-native IDs (e.g. "anthropic.claude-opus-4-8").
 */
export function isClaudeModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return lower.startsWith('claude-') || lower.includes('/claude') || lower.includes('.claude');
}

/**
 * Models where adaptive thinking is ALWAYS ON and `thinking: { type: 'disabled' }`
 * is rejected by the Messages API (Claude Fable 5 / 5.1 / 5.2, Mythos, Claude 5.5 and 5.6).
 * Callers must use adaptive thinking + the `effort` parameter to control depth on
 * these models — there is no way to turn thinking off. Opus 5 and earlier,
 * Sonnet and Haiku still accept `disabled`.
 *
 * Source of truth is the registry flag `thinkingAlwaysOn`, resolved for bare,
 * pi/-prefixed and Bedrock-native id forms (mapped or region-prefixed). A pattern
 * fallback covers ids that are not registered: the Fable/Mythos family (e.g.
 * limited-availability Mythos snapshots) and any other Opus/Sonnet/Haiku 5.5+ variant, such as
 * a dated snapshot listed by /v1/models, a provider-prefixed id or the dotted spelling of
 * gateways (`claude-opus-5.6`). Every Claude released since 5.5 takes adaptive thinking, so
 * erring towards adaptive + low is always safe.
 */
export function isAdaptiveThinkingAlwaysOnModel(modelId: string): boolean {
  const bare = modelId.startsWith('pi/') ? modelId.slice(3) : modelId;
  const known = getModelById(bare)
    ?? MODEL_REGISTRY.find(m => m.thinkingAlwaysOn && bare.endsWith(`.${m.id}`));
  if (known?.thinkingAlwaysOn !== undefined) return known.thinkingAlwaysOn;
  return /claude-(fable|mythos)|claude-(opus|sonnet|haiku)-5[-.][5-9]\b/i.test(modelId);
}


/**
 * Get the provider for a model ID.
 */
export function getModelProvider(modelId: string): ModelProvider | undefined {
  return getModelById(modelId)?.provider;
}
