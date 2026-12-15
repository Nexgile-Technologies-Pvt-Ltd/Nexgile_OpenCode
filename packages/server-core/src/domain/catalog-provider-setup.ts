/**
 * Connection setup for the PRV-01 catalog providers (`provider-catalog.ts`).
 *
 * Pure: turns the setup form's answer into the connection fields that route the
 * provider: backend, auth type, base URL, headers and model metadata. The setup
 * RPC applies the result on top of the generic setup logic, so a catalog provider
 * never depends on how the generic branches guess from a base URL.
 */

import type { ModelDefinition } from '@nexgile/shared/config/models'
import type { LlmConnection } from '@nexgile/shared/config'
import {
  catalogBaseUrl,
  catalogPickerModels,
  getCatalogProvider,
  parseFoundryEndpoint,
  VERTEX_DEFAULT_REGION,
  VERTEX_GEMINI_PI_PROVIDER,
  type CatalogModel,
  type CatalogProvider,
  type FoundryConnectionConfig,
  type VertexConnectionConfig,
} from '@nexgile/shared/config/provider-catalog'
import type { LlmConnectionSetup } from '@nexgile/shared/protocol'

export type CatalogConnectionUpdates = Pick<
  LlmConnection,
  'providerType' | 'authType' | 'providerPreset'
> & Partial<Pick<
  LlmConnection,
  'name' | 'baseUrl' | 'piAuthProvider' | 'customEndpoint' | 'models' | 'defaultModel' | 'modelSelectionMode' | 'vertex' | 'foundry' | 'credentialsPath'
>>

export type CatalogSetupResolution =
  | { ok: true; provider: CatalogProvider; updates: CatalogConnectionUpdates }
  | { ok: false; error: string }

/** A static-registry model as a connection model, with its prices and limits. */
export function catalogModelToDefinition(model: CatalogModel, provider: 'pi' | 'anthropic'): ModelDefinition {
  return {
    id: model.id,
    name: model.id,
    shortName: model.id,
    description: '',
    provider,
    contextWindow: model.contextWindow,
    supportsImages: model.supportsImages,
    ...(model.reasoning ? { supportsThinking: true } : {}),
    maxOutputTokens: model.maxTokens,
    pricing: {
      input: model.inputPrice,
      output: model.outputPrice,
      ...(model.cacheReadsPrice !== undefined ? { cacheRead: model.cacheReadsPrice } : {}),
      ...(model.cacheWritesPrice !== undefined ? { cacheWrite: model.cacheWritesPrice } : {}),
    },
  }
}

/**
 * The chosen models, enriched from the static registry when the provider has one.
 * Ids the registry does not list (typed by hand) stay plain strings.
 */
function resolveModels(
  provider: CatalogProvider,
  chosen: string[],
  registry: CatalogModel[] | undefined,
  backend: 'pi' | 'anthropic',
): Array<ModelDefinition | string> {
  const bare = (id: string) => (id.startsWith('pi/') ? id.slice(3) : id)
  if (!registry) return chosen
  return chosen.map(id => {
    const match = registry.find(m => m.id === bare(id))
    return match ? catalogModelToDefinition(match, backend) : id
  })
}

function uniqueIds(ids: Array<string | null | undefined>): string[] {
  const out: string[] = []
  for (const id of ids) {
    const trimmed = id?.trim()
    if (trimmed && !out.includes(trimmed)) out.push(trimmed)
  }
  return out
}

/**
 * Resolve a setup for a catalog provider, or `null` when the setup is not for one.
 * `qwenBaseUrl` is the endpoint read from the Qwen credentials file (the RPC reads it).
 */
export function resolveCatalogProviderSetup(
  setup: Pick<LlmConnectionSetup, 'providerPreset' | 'baseUrl' | 'credential' | 'models' | 'defaultModel' | 'vertex' | 'vertexCredentialsJson' | 'foundry' | 'foundryServicePrincipalJson' | 'credentialsPath' | 'customEndpoint'>,
  options: { isNewConnection: boolean; qwenBaseUrl?: string } = { isNewConnection: true },
): CatalogSetupResolution | null {
  const provider = getCatalogProvider(setup.providerPreset)
  if (!provider) return null

  const chosen = uniqueIds([setup.defaultModel, ...(setup.models ?? [])])
  const staticRegistry = provider.models.kind === 'static' ? provider.models.models : undefined
  const fallbackModel = provider.models.kind === 'static'
    ? provider.models.defaultModelId
    : provider.models.kind === 'fetch' ? provider.models.defaultModelId : undefined
  const name = options.isNewConnection ? provider.label : undefined
  const common = { providerPreset: provider.id, ...(name ? { name } : {}), modelSelectionMode: 'userDefined3Tier' as const }

  if (provider.route === 'pi') {
    if (chosen.length === 0) return { ok: false, error: `Choose a ${provider.label} model.` }
    return {
      ok: true,
      provider,
      updates: {
        ...common,
        providerType: 'pi',
        authType: 'api_key',
        piAuthProvider: provider.piAuthProvider,
        baseUrl: undefined,
        customEndpoint: undefined,
        models: chosen,
        defaultModel: chosen[0],
        vertex: undefined,
        foundry: undefined,
        credentialsPath: undefined,
      },
    }
  }

  if (provider.route === 'vertex') {
    const vertex = setup.vertex
    if (!vertex?.projectId?.trim()) return { ok: false, error: 'Enter your Google Cloud project ID.' }
    const config: VertexConnectionConfig = {
      family: vertex.family === 'gemini' ? 'gemini' : 'claude',
      projectId: vertex.projectId.trim(),
      region: vertex.region?.trim() || VERTEX_DEFAULT_REGION,
      ...(vertex.keyFile?.trim() ? { keyFile: vertex.keyFile.trim() } : {}),
      // 1M context window (Beta): Claude only
      ...(vertex.family !== 'gemini' && vertex.enable1MContext === true ? { enable1MContext: true } : {}),
    }
    const authType = setup.vertexCredentialsJson?.trim() ? 'service_account_file' as const : 'environment' as const
    if (config.family === 'gemini') {
      if (chosen.length === 0) return { ok: false, error: 'Choose a Gemini model.' }
      return {
        ok: true,
        provider,
        updates: {
          ...common,
          providerType: 'pi',
          authType,
          piAuthProvider: VERTEX_GEMINI_PI_PROVIDER,
          baseUrl: undefined,
          customEndpoint: undefined,
          models: chosen,
          defaultModel: chosen[0],
          vertex: config,
          foundry: undefined,
          credentialsPath: undefined,
        },
      }
    }
    const claude = chosen.length > 0 ? chosen : uniqueIds([fallbackModel])
    const models = resolveModels(provider, claude, staticRegistry, 'anthropic')
    return {
      ok: true,
      provider,
      updates: {
        ...common,
        providerType: 'anthropic',
        authType,
        piAuthProvider: undefined,
        baseUrl: undefined,
        customEndpoint: undefined,
        models,
        defaultModel: claude[0],
        vertex: config,
        foundry: undefined,
        credentialsPath: undefined,
      },
    }
  }

  if (provider.route === 'foundry') {
    // Claude on Microsoft Foundry (COW-03): models are the resource's deployment names.
    const endpoint = parseFoundryEndpoint(setup.foundry?.baseUrl ?? setup.foundry?.resource)
    if (!endpoint) return { ok: false, error: 'Enter your Microsoft Foundry resource name or endpoint.' }
    if (chosen.length === 0) return { ok: false, error: 'Enter the name of a Claude deployment.' }
    const auth = setup.foundry?.auth === 'entra_id' || setup.foundry?.auth === 'service_principal' ? setup.foundry.auth : 'api_key' as const
    if (auth === 'api_key' && !setup.credential?.trim() && options.isNewConnection) {
      return { ok: false, error: 'Enter your Microsoft Foundry API key, or sign in with Microsoft Entra ID.' }
    }
    // RUN-23: a pasted service principal, kept in the credential store (the RPC stores it)
    if (auth === 'service_principal' && !setup.foundryServicePrincipalJson?.trim() && options.isNewConnection) {
      return { ok: false, error: 'Paste the service principal that az ad sp create-for-rbac prints.' }
    }
    const foundry: FoundryConnectionConfig = { ...endpoint, auth }
    return {
      ok: true,
      provider,
      updates: {
        ...common,
        providerType: 'anthropic',
        authType: auth === 'api_key' ? 'api_key' : auth === 'service_principal' ? 'service_account_file' : 'environment',
        piAuthProvider: undefined,
        baseUrl: undefined,
        customEndpoint: undefined,
        models: resolveModels(provider, chosen, staticRegistry, 'anthropic'),
        defaultModel: chosen[0],
        vertex: undefined,
        foundry,
        credentialsPath: undefined,
      },
    }
  }

  const models = chosen.length > 0 ? chosen : uniqueIds([fallbackModel])
  if (models.length === 0) return { ok: false, error: `Enter a model ID or use Refresh models to list the ${provider.label} models.` }
  const resolvedModels = resolveModels(provider, models, staticRegistry, 'pi')

  if (provider.route === 'qwen-code') {
    return {
      ok: true,
      provider,
      updates: {
        ...common,
        providerType: 'pi_compat',
        // No stored secret: the token is read from the Qwen client's file at session start.
        authType: 'none',
        piAuthProvider: 'openai',
        baseUrl: options.qwenBaseUrl || catalogBaseUrl(provider),
        customEndpoint: { api: 'openai-completions' },
        models: resolvedModels,
        defaultModel: models[0],
        vertex: undefined,
        foundry: undefined,
        credentialsPath: setup.credentialsPath?.trim() || undefined,
      },
    }
  }

  // OpenAI-compatible (LM Studio, LiteLLM, Requesty, SambaNova, Unbound, Poe)
  const hasKey = !!setup.credential?.trim()
  if (provider.apiKey === 'required' && !hasKey && options.isNewConnection) {
    return { ok: false, error: `Enter your ${provider.keyName ?? provider.label} API key.` }
  }
  return {
    ok: true,
    provider,
    updates: {
      ...common,
      providerType: 'pi_compat',
      authType: hasKey || provider.apiKey === 'required' ? 'api_key_with_endpoint' : 'none',
      piAuthProvider: 'openai',
      baseUrl: catalogBaseUrl(provider, setup.baseUrl),
      customEndpoint: {
        api: 'openai-completions',
        ...(provider.headers ? { headers: { ...provider.headers } } : {}),
        // LM Studio speculative decoding: the draft model the form chose
        ...(provider.id === 'lmstudio' && setup.customEndpoint?.draftModel?.trim()
          ? { draftModel: setup.customEndpoint.draftModel.trim() }
          : {}),
      },
      models: resolvedModels,
      defaultModel: models[0],
      vertex: undefined,
      foundry: undefined,
      credentialsPath: undefined,
    },
  }
}

/** Models a catalog provider offers without a fetch, for the setup form's model pickers. */
export function catalogStaticPickerModels(providerId: string): CatalogModel[] {
  const provider = getCatalogProvider(providerId)
  return provider?.models.kind === 'static' ? catalogPickerModels(provider.models.models) : []
}
