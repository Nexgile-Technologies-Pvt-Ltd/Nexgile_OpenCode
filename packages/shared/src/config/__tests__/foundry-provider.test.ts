/**
 * COW-03: Claude on Microsoft Foundry. The catalog entry, the endpoint the form accepts, the
 * env the Claude Agent SDK reads (`CLAUDE_CODE_USE_FOUNDRY`, resource or base URL, key or
 * Entra ID), and that a Foundry connection's env is put back before another connection runs.
 */

import { afterEach, describe, expect, it } from 'bun:test'
import type { LlmConnection } from '../llm-connections.ts'
import { resetClaudeFoundryEnvVars, resetManagedAnthropicAuthEnvVars, resolveAuthEnvVars } from '../llm-connections.ts'
import { findCatalogModel, foundryEndpointUrl, getCatalogProvider, parseFoundryEndpoint, PROVIDER_CATALOG } from '../provider-catalog.ts'
import { FOUNDRY_CLAUDE_MODELS } from '../provider-catalog-models.ts'
import { StoredConfigSchema } from '../validators.ts'

const FOUNDRY_KEYS = [
  'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_FOUNDRY_RESOURCE', 'ANTHROPIC_FOUNDRY_BASE_URL', 'ANTHROPIC_FOUNDRY_API_KEY',
  'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL',
] as const
const ALIASES = (opus: string, sonnet: string, haiku: string) => ({
  ANTHROPIC_DEFAULT_OPUS_MODEL: opus, ANTHROPIC_DEFAULT_SONNET_MODEL: sonnet, ANTHROPIC_DEFAULT_HAIKU_MODEL: haiku,
})
const saved = new Map(FOUNDRY_KEYS.map(key => [key, process.env[key]]))

afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

function connection(overrides: Partial<LlmConnection> = {}): LlmConnection {
  return {
    slug: 'microsoft-foundry',
    name: 'Microsoft Foundry',
    providerType: 'anthropic',
    authType: 'api_key',
    providerPreset: 'microsoft-foundry',
    foundry: { resource: 'contoso-ai', auth: 'api_key' },
    models: ['claude-sonnet-5'],
    defaultModel: 'claude-sonnet-5',
    createdAt: 0,
    ...overrides,
  } as LlmConnection
}

const keys = (key: string | null) => ({
  getLlmApiKey: async () => key,
  getLlmServiceAccount: async () => { throw new Error('Foundry never reads a service account') },
}) as any

describe('Microsoft Foundry catalog entry', () => {
  it('is a Claude provider on its own route, listed between LM Studio and Poe', () => {
    const provider = getCatalogProvider('microsoft-foundry')
    expect(provider).toMatchObject({ label: 'Microsoft Foundry', route: 'foundry', apiKey: 'required', keyName: 'Foundry' })
    const labels = PROVIDER_CATALOG.map(p => p.label)
    expect(labels.indexOf('Microsoft Foundry')).toBe(labels.indexOf('LM Studio') + 1)
    expect(labels.indexOf('Poe')).toBe(labels.indexOf('Microsoft Foundry') + 1)
  })

  it('knows the Claude models Foundry serves under their deployment names', () => {
    expect(FOUNDRY_CLAUDE_MODELS.every(m => !m.id.includes('@') && !m.id.startsWith('claude-3'))).toBe(true)
    expect(findCatalogModel('microsoft-foundry', 'claude-sonnet-4-5')).toMatchObject({ inputPrice: 3, outputPrice: 15 })
    expect(findCatalogModel('microsoft-foundry', 'claude-opus-5-5')).toMatchObject({ contextWindow: 1_000_000 })
    expect(findCatalogModel('microsoft-foundry', 'my-claude')).toBeUndefined()
  })
})

describe('parseFoundryEndpoint', () => {
  it('keeps a resource name', () => {
    expect(parseFoundryEndpoint(' contoso-ai ')).toEqual({ resource: 'contoso-ai' })
    expect(foundryEndpointUrl({ resource: 'contoso-ai' })).toBe('https://contoso-ai.services.ai.azure.com/anthropic')
  })

  it('takes the endpoint as entered, without the API path', () => {
    expect(parseFoundryEndpoint('https://contoso-ai.services.ai.azure.com/anthropic/')).toEqual({ baseUrl: 'https://contoso-ai.services.ai.azure.com/anthropic' })
    expect(parseFoundryEndpoint('https://contoso-ai.services.ai.azure.com/anthropic/v1/messages')).toEqual({ baseUrl: 'https://contoso-ai.services.ai.azure.com/anthropic' })
    expect(parseFoundryEndpoint('https://contoso-ai.services.ai.azure.com')).toEqual({ baseUrl: 'https://contoso-ai.services.ai.azure.com/anthropic' })
    expect(parseFoundryEndpoint('https://apim.contoso.com/claude/v1')).toEqual({ baseUrl: 'https://apim.contoso.com/claude' })
    expect(foundryEndpointUrl({ baseUrl: 'https://apim.contoso.com/claude' })).toBe('https://apim.contoso.com/claude')
  })

  it('refuses what is neither', () => {
    for (const bad of ['', '  ', '-contoso', 'contoso_ai', 'ftp://contoso/anthropic', 'https://x.example/a?key=1', 'not a url']) {
      expect(parseFoundryEndpoint(bad)).toBeNull()
    }
  })
})

describe('resolveAuthEnvVars for Claude on Microsoft Foundry', () => {
  it('routes the SDK to the resource with its key', async () => {
    expect(await resolveAuthEnvVars(connection(), 'microsoft-foundry', keys('foundry-key'), async () => ({}))).toEqual({
      success: true,
      envVars: {
        CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_RESOURCE: 'contoso-ai', ANTHROPIC_FOUNDRY_API_KEY: 'foundry-key',
        ...ALIASES('claude-sonnet-5', 'claude-sonnet-5', 'claude-sonnet-5'),
      },
    })
  })

  it('uses the endpoint as entered, never ANTHROPIC_BASE_URL or ANTHROPIC_API_KEY', async () => {
    const result = await resolveAuthEnvVars(
      connection({ foundry: { baseUrl: 'https://apim.contoso.com/claude', auth: 'api_key' } }),
      'microsoft-foundry', keys('k'), async () => ({}),
    )
    expect(result.envVars).toMatchObject({ CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_BASE_URL: 'https://apim.contoso.com/claude', ANTHROPIC_FOUNDRY_API_KEY: 'k' })
    expect(result.envVars.ANTHROPIC_BASE_URL).toBeUndefined()
    expect(result.envVars.ANTHROPIC_API_KEY).toBeUndefined()
  })

  it('signs in with Microsoft Entra ID without a key', async () => {
    const result = await resolveAuthEnvVars(
      connection({ authType: 'environment', foundry: { resource: 'contoso-ai', auth: 'entra_id' } }),
      'microsoft-foundry', keys('stale-key'), async () => ({}),
    )
    expect(result).toEqual({ success: true, envVars: { CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_RESOURCE: 'contoso-ai', ...ALIASES('claude-sonnet-5', 'claude-sonnet-5', 'claude-sonnet-5') } })
  })

  // The CLI's own requests (memory selection on the Sonnet alias, subagents) must reach a deployment
  it('points the opus, sonnet and haiku aliases at the best, balanced and fast deployments', async () => {
    const three = await resolveAuthEnvVars(
      connection({ models: ['team-opus', { id: 'team-sonnet' } as any, 'team-haiku'], defaultModel: 'team-opus' }),
      'microsoft-foundry', keys('k'), async () => ({}),
    )
    expect(three.envVars).toMatchObject(ALIASES('team-opus', 'team-sonnet', 'team-haiku'))
    const two = await resolveAuthEnvVars(
      connection({ models: ['team-opus', 'team-haiku'], defaultModel: 'team-opus' }),
      'microsoft-foundry', keys('k'), async () => ({}),
    )
    expect(two.envVars).toMatchObject(ALIASES('team-opus', 'team-opus', 'team-haiku'))
  })

  it('fails without a key or a resource', async () => {
    expect(await resolveAuthEnvVars(connection(), 'microsoft-foundry', keys(null), async () => ({})))
      .toMatchObject({ success: false, warning: 'No API key found for: microsoft-foundry' })
    expect(await resolveAuthEnvVars(connection({ foundry: { auth: 'api_key' } }), 'microsoft-foundry', keys('k'), async () => ({})))
      .toMatchObject({ success: false, warning: 'No Microsoft Foundry resource for: microsoft-foundry' })
  })
})

describe('Foundry env between connections', () => {
  it('is put back to what the app started with', () => {
    for (const key of FOUNDRY_KEYS) process.env[key] = 'set-by-a-foundry-session'
    resetClaudeFoundryEnvVars()
    for (const key of FOUNDRY_KEYS) expect(process.env[key]).toBe(saved.get(key))
    for (const key of FOUNDRY_KEYS) process.env[key] = 'again'
    resetManagedAnthropicAuthEnvVars()
    for (const key of FOUNDRY_KEYS) expect(process.env[key]).toBe(saved.get(key))
  })
})

describe('stored Foundry connection', () => {
  it('passes the config schema', () => {
    const config = (c: LlmConnection) => ({ workspaces: [], activeWorkspaceId: null, activeSessionId: null, llmConnections: [c] })
    expect(StoredConfigSchema.safeParse(config(connection())).success).toBe(true)
    expect(StoredConfigSchema.safeParse(config(connection({ foundry: { resource: 'x', auth: 'passwordless' } as any }))).success).toBe(false)
  })
})
