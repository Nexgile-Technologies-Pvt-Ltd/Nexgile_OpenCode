import { describe, expect, it } from 'bun:test'
import {
  CATALOG_APP_HEADERS,
  PROVIDER_CATALOG,
  catalogBaseUrl,
  catalogModelsUrl,
  catalogPickerModels,
  catalogRequestHeaders,
  fetchCatalogProviderModels,
  findCatalogModel,
  getCatalogProvider,
  isCatalogProviderId,
  VERTEX_1M_CONTEXT_MODEL_IDS,
  VERTEX_DEFAULT_REGION,
  VERTEX_REGIONS,
  vertexEndpoint,
  vertexUses1MContext,
  parseFoundryServicePrincipal,
  parseProviderModelList,
} from '../provider-catalog.ts'
import { toCustomEndpointModel } from '../llm-connections.ts'

function provider(id: string) {
  const found = getCatalogProvider(id)
  if (!found) throw new Error(`missing provider ${id}`)
  return found
}

describe('PRV-01 provider catalog', () => {
  it('lists the ten providers with the reference labels, and Microsoft Foundry (COW-03)', () => {
    expect(PROVIDER_CATALOG.map(p => [p.id, p.label])).toEqual([
      ['baseten', 'Baseten'],
      ['fireworks', 'Fireworks AI'],
      ['vertex', 'GCP Vertex AI'],
      ['litellm', 'LiteLLM'],
      ['lmstudio', 'LM Studio'],
      ['microsoft-foundry', 'Microsoft Foundry'],
      ['poe', 'Poe'],
      ['qwen-code', 'Qwen Code'],
      ['requesty', 'Requesty'],
      ['sambanova', 'SambaNova'],
      ['unbound', 'Unbound'],
    ])
    expect(isCatalogProviderId('requesty')).toBe(true)
    expect(isCatalogProviderId('openrouter')).toBe(false)
    expect(isCatalogProviderId(undefined)).toBe(false)
  })

  it('gives every provider that needs a key a "Get … API Key" link', () => {
    for (const p of PROVIDER_CATALOG.filter(p => p.apiKey === 'required')) {
      expect(p.getApiKey?.url).toMatch(/^https:\/\//)
    }
    expect(provider('requesty').getApiKey?.labelKey).toBe('apiSetup.provider.getRequestyApiKey')
  })

  it('routes Fireworks and Baseten through their Pi SDK providers', () => {
    expect(provider('fireworks')).toMatchObject({ route: 'pi', piAuthProvider: 'fireworks', models: { kind: 'pi' } })
    expect(provider('baseten')).toMatchObject({ route: 'pi', piAuthProvider: 'baseten', models: { kind: 'pi' } })
  })

  it('builds the base URL each provider is called at', () => {
    expect(catalogBaseUrl(provider('lmstudio'))).toBe('http://localhost:1234/v1')
    expect(catalogBaseUrl(provider('lmstudio'), 'http://10.0.0.5:1234/')).toBe('http://10.0.0.5:1234/v1')
    expect(catalogBaseUrl(provider('lmstudio'), 'http://127.0.0.1:1234/v1')).toBe('http://127.0.0.1:1234/v1')
    expect(catalogBaseUrl(provider('litellm'))).toBe('http://localhost:4000/v1')
    expect(catalogBaseUrl(provider('poe'))).toBe('https://api.poe.com/v1')
    expect(catalogBaseUrl(provider('requesty'))).toBe('https://router.requesty.ai/v1')
    expect(catalogBaseUrl(provider('requesty'), 'https://eu.router.requesty.ai/v1/')).toBe('https://eu.router.requesty.ai/v1')
    // Fixed endpoints ignore whatever was typed
    expect(catalogBaseUrl(provider('sambanova'), 'https://elsewhere.example')).toBe('https://api.sambanova.ai/v1')
    expect(catalogBaseUrl(provider('unbound'))).toBe('https://api.getunbound.ai/v1')
    expect(catalogModelsUrl(provider('lmstudio'))).toBe('http://localhost:1234/v1/models')
  })

  it('sends the app headers to Requesty and Unbound', () => {
    expect(catalogRequestHeaders(provider('requesty'), 'rk-1')).toEqual({
      ...CATALOG_APP_HEADERS,
      Authorization: 'Bearer rk-1',
    })
    const unbound = catalogRequestHeaders(provider('unbound'), ' ub-2 ')
    expect(unbound.Authorization).toBe('Bearer ub-2')
    expect(unbound['X-Title']).toBe('Nexgile Code')
    expect(JSON.parse(unbound['X-Unbound-Metadata'] ?? '')).toEqual({ labels: [{ key: 'app', value: 'nexgile-code' }] })
    expect(catalogRequestHeaders(provider('lmstudio'))).toEqual({})
  })

  it('has static registries with prices, limits and a listed default', () => {
    for (const id of ['sambanova', 'qwen-code', 'vertex']) {
      const source = provider(id).models
      if (source.kind !== 'static') throw new Error(`${id} should be static`)
      expect(source.models.length).toBeGreaterThan(0)
      expect(source.models.some(m => m.id === source.defaultModelId)).toBe(true)
      for (const m of source.models) {
        expect(m.contextWindow).toBeGreaterThan(0)
        expect(m.maxTokens).toBeGreaterThan(0)
        expect(m.inputPrice).toBeGreaterThanOrEqual(0)
      }
    }
    expect(findCatalogModel('vertex', 'claude-opus-5')).toMatchObject({ contextWindow: 1_000_000, inputPrice: 5, outputPrice: 25 })
    expect(findCatalogModel('sambanova', 'pi/MiniMax-M3')?.id).toBe('MiniMax-M3')
    expect(findCatalogModel('lmstudio', 'anything')).toBeUndefined()
  })

  it('hides deprecated models in pickers unless all are deprecated', () => {
    const sambanova = provider('sambanova').models
    if (sambanova.kind !== 'static') throw new Error('static')
    const picker = catalogPickerModels(sambanova.models)
    expect(picker.some(m => m.deprecated)).toBe(false)
    expect(picker.length).toBeLessThan(sambanova.models.length)
    // Qwen Code: every model is deprecated (free tier discontinued), so they all stay
    const qwen = provider('qwen-code').models
    if (qwen.kind !== 'static') throw new Error('static')
    expect(catalogPickerModels(qwen.models).map(m => m.id)).toEqual(['qwen3-coder-plus', 'qwen3-coder-flash'])
  })
})

describe('current models in the static lists', () => {
  const ids = (providerId: string) => {
    const { models } = provider(providerId)
    if (models.kind !== 'static') throw new Error('static')
    return { all: models.models.map(m => m.id), offered: catalogPickerModels(models.models).map(m => m.id), defaultModelId: models.defaultModelId }
  }

  it('has Claude Opus 5.6 and Sonnet 5.6 on Vertex AI and Foundry, at Anthropic\'s prices', () => {
    for (const id of ['vertex', 'microsoft-foundry']) {
      expect(ids(id).offered).toEqual(expect.arrayContaining(['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5']))
      expect(findCatalogModel(id, 'claude-opus-5-6')).toMatchObject({ contextWindow: 1_000_000, maxTokens: 128_000, inputPrice: 4, outputPrice: 20 })
      expect(findCatalogModel(id, 'claude-sonnet-5-6')).toMatchObject({ contextWindow: 1_000_000, maxTokens: 128_000, inputPrice: 2, outputPrice: 10 })
    }
  })

  it('starts each static provider with a model it still offers', () => {
    for (const id of ['vertex', 'microsoft-foundry', 'sambanova']) {
      const { offered, defaultModelId } = ids(id)
      expect(offered, id).toContain(defaultModelId!)
    }
    // Vertex AI refuses Opus 5.6 until the project turns data sharing on.
    expect(ids('vertex').defaultModelId).toBe('claude-opus-5-5')
  })
})

describe('parseProviderModelList', () => {
  it('reads OpenAI-style lists with context windows, sorted and deduplicated', () => {
    expect(parseProviderModelList({
      data: [
        { id: 'b-model', context_length: 32_000 },
        { id: 'a-model', context_window: 128_000 },
        { id: 'a-model' },
        { id: 'c-model', max_context_length: 8192 },
        // Poe
        { id: 'd-model', context_window: { context_length: 1_000_000, max_output_tokens: 128_000 } },
        { name: 'no id' },
        { id: '' },
      ],
    })).toEqual([
      { id: 'a-model', contextWindow: 128_000 },
      { id: 'b-model', contextWindow: 32_000 },
      { id: 'c-model', contextWindow: 8192 },
      { id: 'd-model', contextWindow: 1_000_000 },
    ])
  })

  it('returns an empty list for bodies without models', () => {
    expect(parseProviderModelList({ data: [] })).toEqual([])
    expect(parseProviderModelList(null)).toEqual([])
    expect(parseProviderModelList('nope')).toEqual([])
  })
})

describe('fetchCatalogProviderModels', () => {
  it('calls <base>/models with the provider headers and the key', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ url, headers: init?.headers as Record<string, string> })
      return new Response(JSON.stringify({ data: [{ id: 'anthropic/claude-sonnet-5' }] }), { status: 200 })
    }) as unknown as typeof fetch
    const models = await fetchCatalogProviderModels(provider('requesty'), { apiKey: 'rk-1', fetchImpl })
    expect(models).toEqual([{ id: 'anthropic/claude-sonnet-5' }])
    expect(calls[0]!.url).toBe('https://router.requesty.ai/v1/models')
    expect(calls[0]!.headers.Authorization).toBe('Bearer rk-1')
    expect(calls[0]!.headers['X-Title']).toBe('Nexgile Code')
  })

  it('uses the entered base URL for local servers', async () => {
    let seen = ''
    const fetchImpl = (async (url: string) => {
      seen = url
      return new Response(JSON.stringify({ data: [] }), { status: 200 })
    }) as unknown as typeof fetch
    expect(await fetchCatalogProviderModels(provider('lmstudio'), { baseUrl: 'http://127.0.0.1:9999', fetchImpl })).toEqual([])
    expect(seen).toBe('http://127.0.0.1:9999/v1/models')
  })

  it('throws with the status when the provider refuses', async () => {
    const fetchImpl = (async () => new Response('bad key', { status: 401, statusText: 'Unauthorized' })) as unknown as typeof fetch
    await expect(fetchCatalogProviderModels(provider('poe'), { apiKey: 'x', fetchImpl })).rejects.toThrow(/401/)
  })
})

describe('toCustomEndpointModel', () => {
  it('keeps prices, output limit, context window and image support', () => {
    expect(toCustomEndpointModel({
      id: 'MiniMax-M3',
      name: 'MiniMax-M3',
      shortName: 'MiniMax-M3',
      description: '',
      provider: 'pi',
      contextWindow: 1_048_576,
      supportsImages: false,
      maxOutputTokens: 32_768,
      pricing: { input: 0.6, output: 2.4, cacheRead: 0.06 },
    })).toEqual({
      id: 'MiniMax-M3',
      contextWindow: 1_048_576,
      supportsImages: false,
      maxTokens: 32_768,
      cost: { input: 0.6, output: 2.4, cacheRead: 0.06 },
    })
  })

  it('leaves plain ids and bare definitions as ids', () => {
    expect(toCustomEndpointModel('qwen3-coder')).toBe('qwen3-coder')
    expect(toCustomEndpointModel({ id: 'm', name: 'm', shortName: 'm', description: '', provider: 'pi', contextWindow: 0 })).toBe('m')
  })
})

describe('Vertex 1M context window (Beta)', () => {
  const vertex = { family: 'claude' as const, projectId: 'p', region: 'us-east5', enable1MContext: true }
  it('lists the reference\'s Claude models, and asks for 1M only for those with the switch on', () => {
    expect([...VERTEX_1M_CONTEXT_MODEL_IDS]).toEqual(['claude-sonnet-4@20250514', 'claude-sonnet-4-5@20250929', 'claude-sonnet-4-6', 'claude-opus-4-6'])
    expect(vertexUses1MContext(vertex, 'claude-sonnet-4-5@20250929')).toBe(true)
    expect(vertexUses1MContext(vertex, 'claude-opus-4-6[1m]')).toBe(true)
    expect(vertexUses1MContext(vertex, 'claude-opus-5')).toBe(false)
    expect(vertexUses1MContext({ ...vertex, enable1MContext: false }, 'claude-sonnet-4-6')).toBe(false)
    expect(vertexUses1MContext({ ...vertex, family: 'gemini' }, 'claude-sonnet-4-6')).toBe(false)
    expect(vertexUses1MContext(undefined, 'claude-sonnet-4-6')).toBe(false)
  })
})

describe('vertexEndpoint (RUN-23)', () => {
  it('is the region\'s host and the project\'s location path; global has no region in its host', () => {
    expect(vertexEndpoint('my-project-1', 'europe-west4')).toEqual({
      host: 'europe-west4-aiplatform.googleapis.com',
      apiBase: 'https://europe-west4-aiplatform.googleapis.com/v1',
      locationBase: 'https://europe-west4-aiplatform.googleapis.com/v1/projects/my-project-1/locations/europe-west4',
      projectId: 'my-project-1',
      region: 'europe-west4',
    })
    expect(vertexEndpoint(' p ', 'global')).toMatchObject({ host: 'aiplatform.googleapis.com', locationBase: 'https://aiplatform.googleapis.com/v1/projects/p/locations/global' })
    expect(vertexEndpoint('example.com:my-project', 'us-east5')?.locationBase).toBe('https://us-east5-aiplatform.googleapis.com/v1/projects/example.com:my-project/locations/us-east5')
  })

  it('reaches the us and eu multi-regions, and has a host for every region it lists', () => {
    expect(VERTEX_DEFAULT_REGION).toBe('global')
    expect(vertexEndpoint('p', 'us')?.locationBase).toBe('https://aiplatform.us.rep.googleapis.com/v1/projects/p/locations/us')
    expect(vertexEndpoint('p', 'eu')?.host).toBe('aiplatform.eu.rep.googleapis.com')
    for (const region of VERTEX_REGIONS) expect(vertexEndpoint('p', region), region).not.toBeNull()
  })

  it('is null for a project or region that could change the host or path', () => {
    for (const region of ['us-central1.attacker.example', 'us-central1/', 'localhost', '', undefined, 'US-CENTRAL1']) {
      expect(vertexEndpoint('p', region), String(region)).toBeNull()
    }
    for (const project of ['', 'a/b', '../x', 'p?x=1', 'p#x', 'P', 'p-', undefined]) {
      expect(vertexEndpoint(project, 'us-central1'), String(project)).toBeNull()
    }
  })
})

describe('parseFoundryServicePrincipal (RUN-23)', () => {
  const SECRET = ['abc8Q', '~', 'k'.repeat(34)].join('')
  const TENANT = '3D1B2C4E-5F60-4A7B-8C9D-0E1F2A3B4C5D'
  const APP = '0f6a3c3e-1b2d-4c5e-8f90-123456789abc'

  it('reads what az ad sp create-for-rbac prints, or the same with client and tenant names', () => {
    const cli = JSON.stringify({ appId: APP, displayName: 'nexgile-foundry', password: SECRET, tenant: TENANT })
    expect(parseFoundryServicePrincipal(cli)).toEqual({ principal: { tenantId: TENANT.toLowerCase(), clientId: APP, clientSecret: SECRET } })
    expect(parseFoundryServicePrincipal(JSON.stringify({ tenantId: 'contoso.onmicrosoft.com', clientId: APP, clientSecret: SECRET }))).toEqual({ principal: { tenantId: 'contoso.onmicrosoft.com', clientId: APP, clientSecret: SECRET } })
    expect(parseFoundryServicePrincipal(`  ${JSON.stringify({ tenant_id: TENANT, client_id: APP, client_secret: SECRET })}\n`)).toMatchObject({ principal: { clientSecret: SECRET } })
  })

  it('says what is wrong without the secret', () => {
    const error = (text: string) => {
      const parsed = parseFoundryServicePrincipal(text)
      expect('error' in parsed).toBe(true)
      const message = (parsed as { error: string }).error
      expect(message).not.toContain(SECRET)
      return message
    }
    expect(error('{appId')).toContain('not valid JSON')
    expect(error('[1]')).toContain('not a JSON object')
    expect(error(JSON.stringify({ appId: APP, tenant: TENANT }))).toContain('needs its tenant, appId and password')
    expect(error(JSON.stringify({ appId: APP, password: SECRET, tenant: 'not a tenant' }))).toContain('not a directory (tenant) ID or domain')
    expect(error(JSON.stringify({ appId: 'nexgile-foundry', password: SECRET, tenant: TENANT }))).toContain('not an application (client) ID')
    expect(error(JSON.stringify({ appId: APP, password: `${SECRET} x`, tenant: TENANT }))).toContain('not a client secret')
    expect(error(JSON.stringify({ appId: APP, password: 'p'.repeat(257), tenant: TENANT }))).toContain('not a client secret')
  })
})
