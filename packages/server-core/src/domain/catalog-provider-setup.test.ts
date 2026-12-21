import { describe, expect, it } from 'bun:test'
import { CATALOG_APP_HEADERS } from '@nexgile/shared/config/provider-catalog'
import { catalogStaticPickerModels, resolveCatalogProviderSetup } from './catalog-provider-setup'

type Setup = Parameters<typeof resolveCatalogProviderSetup>[0]

function resolve(setup: Setup, options?: Parameters<typeof resolveCatalogProviderSetup>[1]) {
  const result = resolveCatalogProviderSetup(setup, options)
  if (!result) throw new Error('not a catalog provider')
  return result
}

function updates(setup: Setup, options?: Parameters<typeof resolveCatalogProviderSetup>[1]) {
  const result = resolve(setup, options)
  if (!result.ok) throw new Error(result.error)
  return result.updates
}

describe('resolveCatalogProviderSetup', () => {
  it('ignores setups that are not for a catalog provider', () => {
    expect(resolveCatalogProviderSetup({ providerPreset: undefined })).toBeNull()
    expect(resolveCatalogProviderSetup({ providerPreset: 'openrouter' })).toBeNull()
    // COW-03: Azure OpenAI keeps its own (Pi) setup; Microsoft Foundry is a separate provider
    expect(resolveCatalogProviderSetup({ providerPreset: 'azure-openai-responses' })).toBeNull()
  })

  it('Fireworks AI and Baseten use their Pi SDK providers', () => {
    expect(updates({ providerPreset: 'fireworks', credential: 'fw_1', models: ['pi/accounts/fireworks/models/kimi-k2'] })).toMatchObject({
      providerType: 'pi',
      authType: 'api_key',
      piAuthProvider: 'fireworks',
      providerPreset: 'fireworks',
      name: 'Fireworks AI',
      models: ['pi/accounts/fireworks/models/kimi-k2'],
      defaultModel: 'pi/accounts/fireworks/models/kimi-k2',
      baseUrl: undefined,
      customEndpoint: undefined,
    })
    expect(updates({ providerPreset: 'baseten', credential: 'k', defaultModel: 'pi/a', models: ['pi/a', 'pi/b'] })).toMatchObject({
      piAuthProvider: 'baseten',
      models: ['pi/a', 'pi/b'],
    })
    expect(resolve({ providerPreset: 'baseten', credential: 'k' })).toEqual({ ok: false, error: 'Choose a Baseten model.' })
  })

  it('SambaNova goes to its fixed endpoint with the registry prices', () => {
    const u = updates({ providerPreset: 'sambanova', credential: 'sn', models: ['MiniMax-M3', 'typed-by-hand'] })
    expect(u).toMatchObject({
      providerType: 'pi_compat',
      authType: 'api_key_with_endpoint',
      piAuthProvider: 'openai',
      baseUrl: 'https://api.sambanova.ai/v1',
      customEndpoint: { api: 'openai-completions' },
      defaultModel: 'MiniMax-M3',
    })
    expect(u.models?.[0]).toMatchObject({
      id: 'MiniMax-M3',
      contextWindow: 1_048_576,
      maxOutputTokens: 32_768,
      pricing: { input: 0.6, output: 2.4, cacheRead: 0.06 },
    })
    expect(u.models?.[1]).toBe('typed-by-hand')
  })

  it('SambaNova falls back to the reference default model', () => {
    expect(updates({ providerPreset: 'sambanova', credential: 'sn' }).defaultModel).toBe('MiniMax-M3.1-Flash')
  })

  it('Requesty and Unbound send the app headers', () => {
    const requesty = updates({ providerPreset: 'requesty', credential: 'rk', models: ['anthropic/claude-sonnet-5'] })
    expect(requesty).toMatchObject({
      baseUrl: 'https://router.requesty.ai/v1',
      customEndpoint: { api: 'openai-completions', headers: { ...CATALOG_APP_HEADERS } },
      models: ['anthropic/claude-sonnet-5'],
    })
    expect(updates({ providerPreset: 'requesty', credential: 'rk', baseUrl: 'https://eu.router.requesty.ai/v1/' }).baseUrl)
      .toBe('https://eu.router.requesty.ai/v1')
    const unbound = updates({ providerPreset: 'unbound', credential: 'ub' })
    expect(unbound.baseUrl).toBe('https://api.getunbound.ai/v1')
    expect(unbound.defaultModel).toBe('anthropic/claude-sonnet-5')
    expect(unbound.customEndpoint?.headers?.['X-Unbound-Metadata']).toContain('nexgile-code')
  })

  it('needs the key of providers that require one, only for a new connection', () => {
    expect(resolve({ providerPreset: 'poe', models: ['Claude-Sonnet-5'] })).toEqual({ ok: false, error: 'Enter your Poe API key.' })
    expect(resolve({ providerPreset: 'poe', models: ['Claude-Sonnet-5'] }, { isNewConnection: false }).ok).toBe(true)
  })

  it('Poe has no default model, so one must be chosen', () => {
    expect(resolve({ providerPreset: 'poe', credential: 'pk' })).toEqual({
      ok: false,
      error: 'Enter a model ID or use Refresh models to list the Poe models.',
    })
    expect(updates({ providerPreset: 'poe', credential: 'pk', models: ['GPT-5'] })).toMatchObject({
      baseUrl: 'https://api.poe.com/v1',
      authType: 'api_key_with_endpoint',
    })
  })

  it('LM Studio is keyless and takes the server root', () => {
    expect(updates({ providerPreset: 'lmstudio', baseUrl: 'http://127.0.0.1:1234', models: ['qwen/qwen3-coder-30b'] })).toMatchObject({
      providerType: 'pi_compat',
      authType: 'none',
      baseUrl: 'http://127.0.0.1:1234/v1',
      models: ['qwen/qwen3-coder-30b'],
    })
    expect(updates({ providerPreset: 'lmstudio' })).toMatchObject({
      baseUrl: 'http://localhost:1234/v1',
      defaultModel: 'mistralai/devstral-small-2505',
    })
  })

  it('LM Studio keeps the speculative decoding draft model; other providers never get one', () => {
    const lm = updates({
      providerPreset: 'lmstudio',
      models: ['qwen/qwen3-coder-30b'],
      customEndpoint: { api: 'openai-completions', draftModel: ' qwen/qwen3-0.6b ' },
    })
    expect(lm.customEndpoint).toEqual({ api: 'openai-completions', draftModel: 'qwen/qwen3-0.6b' })
    // Turned off (no draft model sent): the saved one is cleared
    expect(updates({ providerPreset: 'lmstudio', models: ['m'], customEndpoint: { api: 'openai-completions' } }).customEndpoint)
      .toEqual({ api: 'openai-completions' })
    expect(updates({ providerPreset: 'litellm', models: ['m'], customEndpoint: { api: 'openai-completions', draftModel: 'd' } }).customEndpoint)
      .toEqual({ api: 'openai-completions' })
  })

  it('LiteLLM works with or without a key', () => {
    expect(updates({ providerPreset: 'litellm' })).toMatchObject({ authType: 'none', baseUrl: 'http://localhost:4000/v1', defaultModel: 'claude-sonnet-5-6' })
    expect(updates({ providerPreset: 'litellm', credential: 'sk-litellm', baseUrl: 'https://llm.corp.example' })).toMatchObject({
      authType: 'api_key_with_endpoint',
      baseUrl: 'https://llm.corp.example/v1',
    })
  })

  it('Qwen Code reads its token from the OAuth file', () => {
    expect(updates({ providerPreset: 'qwen-code', credentialsPath: ' ~/.qwen/oauth_creds.json ' }, { isNewConnection: true, qwenBaseUrl: 'https://portal.qwen.ai/v1' })).toMatchObject({
      providerType: 'pi_compat',
      authType: 'none',
      piAuthProvider: 'openai',
      baseUrl: 'https://portal.qwen.ai/v1',
      customEndpoint: { api: 'openai-completions' },
      credentialsPath: '~/.qwen/oauth_creds.json',
      defaultModel: 'qwen3-coder-plus',
    })
    expect(updates({ providerPreset: 'qwen-code' }).baseUrl).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1')
  })

  it('Claude on Vertex runs on the Claude Agent SDK with the registry models', () => {
    const u = updates({
      providerPreset: 'vertex',
      vertex: { family: 'claude', projectId: ' proj-1 ', region: '', keyFile: ' /keys/sa.json ' },
      models: ['claude-opus-5', 'claude-haiku-5-5'],
    })
    expect(u).toMatchObject({
      providerType: 'anthropic',
      authType: 'environment',
      piAuthProvider: undefined,
      baseUrl: undefined,
      vertex: { family: 'claude', projectId: 'proj-1', region: 'global', keyFile: '/keys/sa.json' },
      defaultModel: 'claude-opus-5',
      name: 'GCP Vertex AI',
    })
    expect(u.models?.[0]).toMatchObject({ id: 'claude-opus-5', provider: 'anthropic', pricing: { input: 5, output: 25 } })
    expect(updates({ providerPreset: 'vertex', vertex: { family: 'claude', projectId: 'p', region: 'global' } }).defaultModel).toBe('claude-opus-5-5')
  })

  it('Vertex keeps "Enable 1M context window (Beta)" for Claude, never for Gemini', () => {
    expect(updates({ providerPreset: 'vertex', vertex: { family: 'claude', projectId: 'p', region: 'us-east5', enable1MContext: true } }).vertex)
      .toEqual({ family: 'claude', projectId: 'p', region: 'us-east5', enable1MContext: true })
    expect(updates({ providerPreset: 'vertex', vertex: { family: 'claude', projectId: 'p', region: 'us-east5', enable1MContext: false } }).vertex)
      .toEqual({ family: 'claude', projectId: 'p', region: 'us-east5' })
    expect(updates({ providerPreset: 'vertex', vertex: { family: 'gemini', projectId: 'p', region: 'us-east5', enable1MContext: true }, models: ['pi/gemini-3-pro'] }).vertex)
      .toEqual({ family: 'gemini', projectId: 'p', region: 'us-east5' })
  })

  it('a pasted credentials JSON makes Vertex use the stored service account', () => {
    expect(updates({
      providerPreset: 'vertex',
      vertex: { family: 'claude', projectId: 'p', region: 'us-east5' },
      vertexCredentialsJson: '{"type":"service_account"}',
    }).authType).toBe('service_account_file')
  })

  it('Gemini on Vertex runs on the Pi google-vertex provider', () => {
    expect(updates({
      providerPreset: 'vertex',
      vertex: { family: 'gemini', projectId: 'p', region: 'europe-west4' },
      models: ['pi/gemini-3-pro'],
    })).toMatchObject({
      providerType: 'pi',
      piAuthProvider: 'google-vertex',
      models: ['pi/gemini-3-pro'],
      vertex: { family: 'gemini', projectId: 'p', region: 'europe-west4' },
    })
    expect(resolve({ providerPreset: 'vertex', vertex: { family: 'gemini', projectId: 'p', region: 'us-east5' } }))
      .toEqual({ ok: false, error: 'Choose a Gemini model.' })
  })

  it('Vertex needs a project id', () => {
    expect(resolve({ providerPreset: 'vertex', vertex: { family: 'claude', projectId: ' ', region: 'us-east5' } }))
      .toEqual({ ok: false, error: 'Enter your Google Cloud project ID.' })
  })

  // COW-03: Claude deployments of a Microsoft Foundry resource, on the Claude Agent SDK
  it('Microsoft Foundry runs Claude deployments on the Claude Agent SDK with a key', () => {
    expect(updates({
      providerPreset: 'microsoft-foundry',
      credential: 'foundry-key',
      models: ['claude-opus-5-5', 'team-sonnet'],
      foundry: { resource: 'contoso-ai', auth: 'api_key' },
    })).toMatchObject({
      providerType: 'anthropic',
      authType: 'api_key',
      providerPreset: 'microsoft-foundry',
      name: 'Microsoft Foundry',
      piAuthProvider: undefined,
      baseUrl: undefined,
      customEndpoint: undefined,
      vertex: undefined,
      foundry: { resource: 'contoso-ai', auth: 'api_key' },
      defaultModel: 'claude-opus-5-5',
      // A deployment named after a model gets its limits and prices; another name stays as typed
      models: [
        expect.objectContaining({ id: 'claude-opus-5-5', provider: 'anthropic', contextWindow: 1_000_000, pricing: expect.objectContaining({ input: 4, output: 20 }) }),
        'team-sonnet',
      ],
    })
  })

  it('Microsoft Foundry signs in with Entra ID without a key, and takes an endpoint URL', () => {
    expect(updates({
      providerPreset: 'microsoft-foundry',
      models: ['claude-sonnet-5'],
      foundry: { baseUrl: 'https://contoso-ai.services.ai.azure.com/anthropic/v1/messages', auth: 'entra_id' },
    })).toMatchObject({
      providerType: 'anthropic',
      authType: 'environment',
      foundry: { baseUrl: 'https://contoso-ai.services.ai.azure.com/anthropic', auth: 'entra_id' },
    })
  })

  it('Microsoft Foundry needs a resource, a deployment, and a key for a new key connection', () => {
    const base = { providerPreset: 'microsoft-foundry', credential: 'k', models: ['claude-sonnet-5'] }
    expect(resolve({ ...base, foundry: { resource: 'not a name', auth: 'api_key' } }))
      .toEqual({ ok: false, error: 'Enter your Microsoft Foundry resource name or endpoint.' })
    expect(resolve({ ...base, models: [], foundry: { resource: 'contoso-ai', auth: 'api_key' } }))
      .toEqual({ ok: false, error: 'Enter the name of a Claude deployment.' })
    expect(resolve({ ...base, credential: undefined, foundry: { resource: 'contoso-ai', auth: 'api_key' } }))
      .toEqual({ ok: false, error: 'Enter your Microsoft Foundry API key, or sign in with Microsoft Entra ID.' })
    // Editing keeps the stored key
    expect(resolve({ ...base, credential: undefined, foundry: { resource: 'contoso-ai', auth: 'api_key' } }, { isNewConnection: false }).ok).toBe(true)
  })

  it('Microsoft Foundry with a service principal (RUN-23): kept as a pasted credential; a new connection needs one', () => {
    const base = { providerPreset: 'microsoft-foundry', models: ['claude-sonnet-5'], foundry: { resource: 'contoso-ai', auth: 'service_principal' as const } }
    expect(updates({ ...base, foundryServicePrincipalJson: '{"appId":"a","password":"p","tenant":"t"}' })).toMatchObject({
      providerType: 'anthropic',
      authType: 'service_account_file',
      foundry: { resource: 'contoso-ai', auth: 'service_principal' },
    })
    expect(resolve(base)).toEqual({ ok: false, error: 'Paste the service principal that az ad sp create-for-rbac prints.' })
    // Editing keeps the stored principal
    expect(resolve(base, { isNewConnection: false }).ok).toBe(true)
  })

  it('other routes clear the Foundry settings', () => {
    expect(updates({ providerPreset: 'lmstudio', models: ['m'] })).toMatchObject({ foundry: undefined })
    expect(updates({ providerPreset: 'vertex', vertex: { family: 'claude', projectId: 'p', region: 'us-east5' } })).toMatchObject({ foundry: undefined })
  })

  it('keeps the name of an edited connection and clears fields of other routes', () => {
    const u = updates({ providerPreset: 'lmstudio', models: ['m'] }, { isNewConnection: false })
    expect('name' in u).toBe(false)
    expect(u).toMatchObject({ vertex: undefined, credentialsPath: undefined, modelSelectionMode: 'userDefined3Tier' })
  })
})

describe('catalogStaticPickerModels', () => {
  it('lists the static registries without deprecated rows', () => {
    expect(catalogStaticPickerModels('vertex').some(m => m.id === 'claude-opus-5')).toBe(true)
    expect(catalogStaticPickerModels('sambanova').every(m => !m.deprecated)).toBe(true)
    expect(catalogStaticPickerModels('lmstudio')).toEqual([])
    expect(catalogStaticPickerModels('openrouter')).toEqual([])
  })
})
