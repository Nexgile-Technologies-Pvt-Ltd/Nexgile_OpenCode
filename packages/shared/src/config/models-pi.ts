/**
 * Pi Model & Provider Discovery (from SDK)
 *
 * Separated from models.ts because @earendil-works/pi-ai transitively pulls in
 * @aws-sdk/client-bedrock-runtime → @smithy/node-http-handler → Node.js `stream`,
 * which breaks the Vite renderer build (browser context, no Node.js modules).
 *
 * This file should ONLY be imported from:
 *   - Main process code (Electron main, IPC handlers)
 *   - Server-side code (build scripts, CLI)
 *   - Registration calls (e.g., registerPiModelResolver)
 *
 * NEVER import this file from renderer components or from files that the renderer imports.
 */

import { getProviders, getModels } from '@earendil-works/pi-ai/compat';
import type { Model, Api } from '@earendil-works/pi-ai';
import type { ModelDefinition } from './models.ts';
import { rightCost } from './list-prices.ts';
import { withCatalogAdditions } from './pi-catalog-additions.ts';
import { fromPiProviderId, toPiProviderId } from './pi-provider-ids.ts';
import { isModelExcludedInEdition, isProviderExcludedInEdition } from './taa.ts';

// ============================================
// PI MODEL DISCOVERY
// ============================================

/**
 * A provider's models: the Pi SDK catalog plus what it does not list yet (pi-catalog-additions.ts), at the prices of the
 * provider's own page where the catalog has others (list-prices.ts).
 * Takes Craft's provider id or Pi's; throws or returns nothing for an unknown provider, as `getModels`.
 */
export function getPiCatalogModels(provider: string): Model<Api>[] {
  const piProvider = toPiProviderId(provider);
  const listed = getModels(piProvider as Parameters<typeof getModels>[0]) as Model<Api>[];
  return withCatalogAdditions(piProvider, listed.map(m => {
    const cost = rightCost(piProvider, m.id, m.cost);
    return cost === m.cost ? m : { ...m, cost };
  }));
}

const costs = new Map<string, ReadonlyMap<string, Model<Api>['cost']>>();
/** What the list says that a model costs at its provider (Craft's id or Pi's), by its name there; undefined when nobody lists it. */
export function listCostOf(provider: string | undefined, model: string | undefined): Model<Api>['cost'] | undefined {
  if (!provider || !model) return undefined;
  let known = costs.get(provider);
  if (!known) {
    let models: Model<Api>[] = [];
    try {
      models = getPiCatalogModels(provider) ?? [];
    } catch {
      // no provider of the catalog
    }
    costs.set(provider, known = new Map(models.map(m => [m.id, m.cost])));
  }
  return known.get(model.replace(/^pi\//, ''));
}

/**
 * Convert a Pi SDK Model to our ModelDefinition format.
 */
function piModelToDefinition(m: Model<Api>): ModelDefinition {
  const lastPart = m.name.split(/[\s-]/).pop() ?? m.name;
  const shortName = m.name.length > 20 ? lastPart : m.name;

  return {
    id: `pi/${m.id}`,
    name: m.name,
    shortName,
    description: `${m.provider} model via Nexgile Code Backend`,
    provider: 'pi',
    contextWindow: m.contextWindow,
    supportsThinking: m.reasoning,
    // PRV-04: the catalog sends `minimal` as is only where it maps to itself
    supportsMinimalReasoning: !!m.reasoning && typeof m.thinkingLevelMap?.minimal === 'string' && m.thinkingLevelMap.minimal.toLowerCase() === 'minimal',
  };
}

/**
 * Models to EXCLUDE from the Pi model list.
 * Temporary workaround for models that are broken in the current Pi SDK version.
 * e.g., gemini-1.5-flash fails with "not found for API version v1beta"
 */
const PI_EXCLUDED_MODELS: Set<string> = new Set([
  // Unsupported 1.5 models
  'gemini-1.5-flash',
  'gemini-1.5-flash-8b',
  'gemini-1.5-pro',

  // Unsupported 2.0 models
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',

  // Stale alias exposed by some SDK catalogs; fails at runtime in OpenAI API-key flow
  'codex-mini-latest',
]);

/**
 * Prefixes to EXCLUDE from the Pi model list.
 * Keep this list narrow and intentional.
 */
const PI_EXCLUDED_MODEL_PREFIXES: string[] = [
  // Requested cleanup: hide legacy GPT-4 family variants (gpt-4, gpt-4.1, gpt-4o, ...)
  'gpt-4',
];

function isExcludedPiModel(modelId: string): boolean {
  if (PI_EXCLUDED_MODELS.has(modelId)) return true;
  // PRV-07: a TAA build leaves out Chinese-origin models of every catalog (OpenRouter, Vercel AI Gateway, …)
  if (isModelExcludedInEdition(modelId)) return true;
  return PI_EXCLUDED_MODEL_PREFIXES.some(prefix => modelId.startsWith(prefix));
}

/**
 * Check if a Bedrock model ID is a bare Claude model without a region prefix.
 * Bare IDs like `anthropic.claude-opus-4-8` are rejected by Bedrock which
 * requires inference profile IDs with a region prefix (`us.`, `eu.`, `global.`).
 * The Pi SDK catalog includes proper regional variants, so filtering bare models
 * doesn't remove any usable entries.
 */
function isBareBedrockClaudeModel(modelId: string): boolean {
  return modelId.startsWith('anthropic.claude-');
}

/**
 * Get Pi models for a specific auth provider directly from the Pi SDK.
 */
export function getPiModelsForAuthProvider(piAuthProvider: string): ModelDefinition[] {
  // PRV-07: a provider the edition leaves out has no models
  if (isProviderExcludedInEdition(piAuthProvider)) return [];
  try {
    const models = getPiCatalogModels(piAuthProvider);
    if (models.length > 0) {
      return models
        .filter(m => !isExcludedPiModel(m.id))
        // Bedrock: exclude bare Claude models without region prefix — they're
        // always rejected by Bedrock which requires inference profiles (us.*/eu.*/global.*).
        // Regional variants from the same catalog are kept.
        .filter(m => piAuthProvider !== 'amazon-bedrock' || !isBareBedrockClaudeModel(m.id))
        .map(piModelToDefinition);
    }
  } catch {
    // Provider not recognized by SDK — fall through
  }
  return [];
}

/**
 * Get all Pi models across all providers from the SDK.
 */
export function getAllPiModels(): ModelDefinition[] {
  const allModels: ModelDefinition[] = [];
  for (const provider of getProviders()) {
    if (isProviderExcludedInEdition(fromPiProviderId(provider))) continue;
    try {
      const models = getPiCatalogModels(provider);
      allModels.push(...models
        .filter(m => !isExcludedPiModel(m.id))
        .map(piModelToDefinition)
      );
    } catch {
      // Skip providers that fail
    }
  }
  return allModels;
}

// ============================================
// PI PROVIDER DISCOVERY
// ============================================

/**
 * Display metadata for Pi SDK providers.
 *
 * Keep this keyed by string instead of `KnownProvider` so the UI metadata can
 * stay ahead of or lag behind the SDK's exact provider union without blocking
 * typecheck/commits when providers are added or renamed upstream.
 */
const PI_PROVIDER_DISPLAY: Partial<Record<string, { label: string; placeholder: string }>> = {
  'anthropic':              { label: 'Anthropic',          placeholder: 'sk-ant-...' },
  'google':                 { label: 'Google AI Studio',   placeholder: 'AIza...' },
  'openai':                 { label: 'OpenAI',             placeholder: 'sk-...' },
  'openrouter':             { label: 'OpenRouter',         placeholder: 'sk-or-...' },
  'groq':                   { label: 'Groq',               placeholder: 'gsk_...' },
  'mistral':                { label: 'Mistral',            placeholder: 'Paste your key here...' },
  'deepseek':               { label: 'DeepSeek',           placeholder: 'sk-...' },
  'xai':                    { label: 'xAI (Grok)',         placeholder: 'xai-...' },
  'cerebras':               { label: 'Cerebras',           placeholder: 'csk-...' },
  'amazon-bedrock':         { label: 'Amazon Bedrock',     placeholder: 'AKIA...' },
  'azure-openai-responses': { label: 'Azure OpenAI',       placeholder: 'Paste your key here...' },
  'vercel-ai-gateway':      { label: 'Vercel AI Gateway',  placeholder: 'Paste your key here...' },
  'cloudflare-ai-gateway':  { label: 'Cloudflare AI Gateway', placeholder: 'Cloudflare API token' },
  'huggingface':            { label: 'Hugging Face',       placeholder: 'hf_...' },
  'minimax':                { label: 'Minimax',            placeholder: 'Paste your key here...' },
  'kimi-coding':            { label: 'Kimi (Coding)',      placeholder: 'sk-kimi-...' },
  'moonshotai':             { label: 'Moonshot AI',        placeholder: 'sk-...' },
  'moonshotai-cn':          { label: 'Moonshot AI (CN)',   placeholder: 'sk-...' },
  'zai':                    { label: 'z.ai (GLM)',         placeholder: 'Paste your key here...' },
  'meta':                   { label: 'Meta (Muse)',        placeholder: 'Paste your key here...' },
  'nvidia':                 { label: 'NVIDIA NIM',         placeholder: 'nvapi-...' },
};

/**
 * Providers to EXCLUDE from the Pi API key dropdown: signed in or configured another way, or
 * without chat models (`typesafe` serves decision models only).
 */
const PI_EXCLUDED_PROVIDERS: Set<string> = new Set([
  'github-copilot',
  'openai-codex',
  'google-vertex',
  'google-ai-ultra',
  'radius',
  'typesafe',
]);

/** Info for a Pi provider available in the API key flow. */
export interface PiProviderInfo {
  key: string;
  label: string;
  placeholder: string;
}

/** Convert 'vercel-ai-gateway' → 'Vercel Ai Gateway' etc. */
function formatProviderName(key: string): string {
  return key.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/**
 * Get all Pi providers available for API key authentication.
 */
export function getPiApiKeyProviders(): PiProviderInfo[] {
  return getProviders()
    .map(fromPiProviderId)
    .filter(p => !PI_EXCLUDED_PROVIDERS.has(p))
    // PRV-07: not offered in a TAA build
    .filter(p => !isProviderExcludedInEdition(p))
    .map(p => {
      const display = PI_PROVIDER_DISPLAY[p];
      return {
        key: p,
        label: display?.label ?? formatProviderName(p),
        placeholder: display?.placeholder ?? 'sk-...',
      };
    })
    .sort((a, b) => {
      const priority = ['anthropic', 'google', 'openai'];
      const ai = priority.indexOf(a.key);
      const bi = priority.indexOf(b.key);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.label.localeCompare(b.label);
    });
}

/**
 * Get the base URL for a Pi SDK provider (e.g. 'anthropic' → 'https://api.anthropic.com').
 */
export function getPiProviderBaseUrl(provider: string): string | undefined {
  try {
    const models = getPiCatalogModels(provider);
    return models[0]?.baseUrl || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Every base URL the Pi SDK calls a provider's models at (RUN-20: the hosts and paths the cloud runner's key proxy
 * lets that provider's grant reach). Empty for an unknown provider.
 */
export function getPiProviderBaseUrls(provider: string): string[] {
  try {
    const models = getPiCatalogModels(provider);
    return [...new Set(models.map(m => m.baseUrl).filter((url): url is string => !!url))];
  } catch {
    return [];
  }
}

/**
 * THR-17: a model's prices (USD per million tokens) from the Pi SDK catalog, looked up by id
 * (`pi/` prefix or not) in the connection's Pi provider, else in every provider; undefined when
 * the catalog has no price for it.
 */
export function piModelPricing(modelId: string, piAuthProvider?: string): import('./models.ts').ModelPricing | undefined {
  const id = modelId.replace(/^pi\//, '');
  const providers = piAuthProvider ? [toPiProviderId(piAuthProvider), ...getProviders()] : getProviders();
  for (const provider of providers) {
    let models: Model<Api>[] = [];
    try {
      models = getPiCatalogModels(provider);
    } catch {
      continue;
    }
    const model = models.find(m => m.id === id);
    const cost = model?.cost;
    if (!cost || (cost.input === undefined && cost.output === undefined)) continue;
    if (!cost.input && !cost.output) continue;
    return {
      input: cost.input ?? 0,
      output: cost.output ?? 0,
      ...(cost.cacheRead !== undefined ? { cacheRead: cost.cacheRead } : {}),
      ...(cost.cacheWrite !== undefined ? { cacheWrite: cost.cacheWrite } : {}),
    };
  }
  return undefined;
}

/**
 * Whether the Pi SDK catalog lists the model as taking images (`input` includes "image"), looked up
 * by id (`pi/` prefix or not) in the connection's Pi provider first, then in every provider;
 * undefined when no catalog entry says.
 */
export function piModelAcceptsImages(modelId: string, piAuthProvider?: string): boolean | undefined {
  const id = modelId.replace(/^pi\//, '');
  const providers = piAuthProvider ? [toPiProviderId(piAuthProvider), ...getProviders()] : getProviders();
  for (const provider of providers) {
    let models: Model<Api>[] = [];
    try {
      models = getPiCatalogModels(provider);
    } catch {
      continue;
    }
    const model = models.find(m => m.id === id);
    if (model && Array.isArray(model.input)) return model.input.includes('image');
  }
  return undefined;
}
