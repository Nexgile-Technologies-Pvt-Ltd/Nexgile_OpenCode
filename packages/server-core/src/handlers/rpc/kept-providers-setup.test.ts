/**
 * PRV-05: Groq, Cerebras, Hugging Face (retired in the reference app) and
 * OpenCode's own (➕) providers still add and list models. The setup screen's
 * model lists and the connection setup go through the real RPC handlers, with
 * the payloads the API key screen sends. No retirement list exists.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import * as sharedConfig from '@nexgile/shared/config'
import { getLlmConnection, updateLlmConnection, registerPiModelResolver, getPiModelsForAuthProvider, getAllPiModels } from '@nexgile/shared/config'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { createBuiltInConnection } from '@nexgile/server-core/domain'
import { registerLlmConnectionsHandlers } from './llm-connections'

type Handler = (ctx: unknown, ...args: any[]) => Promise<any>
const handlers = new Map<string, Handler>()

// Put config.json back: the connections added here would be a later test file's defaults (DSK-13)
const configFile = join(CONFIG_DIR, 'config.json')
const savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
})

beforeAll(() => {
  // Setup writes config.json and credentials: only into the run's throwaway config dir
  // (scripts/test-preload.ts, loaded by `bun test` from the repo root)
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  // That folder starts without a config file
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  // As the app does at startup
  registerPiModelResolver(piAuthProvider => (piAuthProvider ? getPiModelsForAuthProvider(piAuthProvider) : getAllPiModels()))
  const server = { handle: (channel: string, handler: Handler) => handlers.set(channel, handler), push: () => {}, invokeClient: async () => undefined, hasClientCapability: () => false, findClientsWithCapability: () => [] }
  const deps = {
    sessionManager: { reinitializeAuth: async () => {} },
    platform: { logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } },
    oauthFlowStore: {},
  }
  registerLlmConnectionsHandlers(server as never, deps as never)
})

const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ clientId: 'test' }, ...args)

/** Pi catalog presets of the API key screen: preset key (stored as piAuthProvider), label, preset URL. */
const KEPT_PI_PRESETS = [
  { preset: 'groq', label: 'Groq', url: 'https://api.groq.com/openai/v1' },
  { preset: 'cerebras', label: 'Cerebras', url: 'https://api.cerebras.ai/v1' },
  { preset: 'huggingface', label: 'Hugging Face', url: 'https://router.huggingface.co/v1' },
  { preset: 'azure-openai-responses', label: 'Azure OpenAI', url: 'https://kept-test.openai.azure.com/openai/v1' },
  { preset: 'cloudflare-ai-gateway', label: 'Cloudflare AI Gateway', url: 'https://gateway.ai.cloudflare.com/v1/acc123/gw456' },
  { preset: 'kimi-coding', label: 'Kimi (Coding)', url: 'https://api.kimi.com/coding' },
  { preset: 'openai-eu', label: 'OpenAI EU', url: 'https://eu.api.openai.com/v1' },
  { preset: 'openai-us', label: 'OpenAI US', url: 'https://us.api.openai.com/v1' },
  { preset: 'minimax-cn', label: 'Minimax CN', url: 'https://api.minimaxi.com/anthropic' },
  { preset: 'moonshotai-cn', label: 'Moonshot AI (CN)', url: 'https://api.moonshot.cn/v1' },
]

describe('kept providers add and list models (PRV-05)', () => {
  for (const [index, kept] of KEPT_PI_PRESETS.entries()) {
    it(`${kept.label}: the setup screen lists its models and the connection is added with them`, async () => {
      // The Best / Balanced / Fast pickers are filled from this list
      const listed = await call(RPC_CHANNELS.pi.GET_PROVIDER_MODELS, kept.preset)
      expect(listed.models.length).toBeGreaterThan(0)
      const tiers = [listed.models[0].id, listed.models[Math.min(1, listed.models.length - 1)].id, listed.models.at(-1).id]

      // What ApiKeyInput sends for a preset with model pickers
      // A new API key connection gets the next free pi-api-key-<n> slug
      const slug = `pi-api-key-${index + 2}`
      const result = await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, {
        slug,
        credential: `key-for-${kept.preset}`,
        baseUrl: kept.url,
        defaultModel: tiers[0],
        models: tiers,
        piAuthProvider: kept.preset,
        modelSelectionMode: 'userDefined3Tier',
      })
      expect(result).toEqual({ success: true })

      const connection = getLlmConnection(slug)!
      expect(connection.providerType).toBe('pi')
      expect(connection.piAuthProvider).toBe(kept.preset)
      expect(connection.name).toBe(`Nexgile Code Backend (${kept.label})`)
      const ids = (connection.models ?? []).map(m => (typeof m === 'string' ? m : m.id))
      // Each picked model once, as the startup migration stores it (PRV-08)
      expect(ids).toEqual([...new Set(tiers)])
      expect(ids).toContain(connection.defaultModel!)
      expect(await getCredentialManager().getLlmApiKey(slug)).toBe(`key-for-${kept.preset}`)
    })
  }

  it('Groq, Cerebras and Hugging Face are offered as API key providers under their labels', async () => {
    const providers: Array<{ key: string; label: string }> = await call(RPC_CHANNELS.pi.GET_API_KEY_PROVIDERS)
    for (const [key, label] of [['groq', 'Groq'], ['cerebras', 'Cerebras'], ['huggingface', 'Hugging Face']]) {
      expect(providers).toContainEqual(expect.objectContaining({ key, label }))
    }
  })

  it('GitHub Copilot and Claude Pro/Max connections are created with their models', () => {
    const copilot = createBuiltInConnection('github-copilot')
    expect(copilot).toMatchObject({ name: 'GitHub Copilot', providerType: 'pi', authType: 'oauth', piAuthProvider: 'github-copilot' })
    expect(copilot.models!.length).toBeGreaterThan(0)
    const claude = createBuiltInConnection('claude-max')
    expect(claude).toMatchObject({ name: 'Claude Max', providerType: 'anthropic', authType: 'oauth' })
    expect(claude.models!.length).toBeGreaterThan(0)
  })

  it('Manifest, OpenCode Go and an Anthropic-compatible endpoint are added as custom endpoints', async () => {
    for (const [slug, api, url, model] of [
      ['pi-api-key-40', 'openai-completions', 'https://app.manifest.build/v1', 'auto'],
      ['pi-api-key-41', 'openai-completions', 'https://opencode.ai/zen/go/v1', 'kimi-k2.6'],
      ['anthropic-api', 'anthropic-messages', 'https://llm.example.com', 'claude-opus-5-5'],
    ] as const) {
      const result = await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, {
        slug, credential: 'custom-key', baseUrl: url, defaultModel: model, models: [model],
        piAuthProvider: api === 'anthropic-messages' ? 'anthropic' : 'openai', customEndpoint: { api },
      })
      expect(result).toEqual({ success: true })
      expect(getLlmConnection(slug)).toMatchObject({ providerType: 'pi_compat', baseUrl: url, customEndpoint: { api }, defaultModel: model })
    }
  })
})

describe('the name of an endpoint of the company\'s own', () => {
  const add = (slug: string, baseUrl: string) => call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, {
    slug, credential: 'custom-key', baseUrl, defaultModel: 'bank-1', models: ['bank-1'], piAuthProvider: 'openai', customEndpoint: { api: 'openai-completions' },
  })

  it('is its host, with a number for the second one there, and a name the person gave stays', async () => {
    expect(await add('pi-api-key-50', 'https://llm.harbour-bank.example/v1')).toEqual({ success: true })
    expect(await add('pi-api-key-51', 'https://llm.harbour-bank.example/cards/v1')).toEqual({ success: true })
    expect(await add('pi-api-key-52', 'https://models.visa.example:8443/v1')).toEqual({ success: true })
    expect(['pi-api-key-50', 'pi-api-key-51', 'pi-api-key-52'].map(slug => getLlmConnection(slug)!.name))
      .toEqual(['llm.harbour-bank.example', 'llm.harbour-bank.example (2)', 'models.visa.example:8443'])
    updateLlmConnection('pi-api-key-50', { name: 'Card models' })
    expect(await add('pi-api-key-50', 'https://llm2.harbour-bank.example/v1')).toEqual({ success: true })
    expect(getLlmConnection('pi-api-key-50')).toMatchObject({ name: 'Card models', baseUrl: 'https://llm2.harbour-bank.example/v1' })
  })
})

describe('no retirement list (PRV-05)', () => {
  it('has no retired providers or retirement message', () => {
    expect(Object.keys(sharedConfig).filter(name => /retired/i.test(name))).toEqual([])
    const en = JSON.parse(readFileSync(join(import.meta.dir, '../../../../shared/src/i18n/locales/en.json'), 'utf-8')) as Record<string, string>
    // The Specs' own rules and features can be retired (`specs.rules`, and the emails about a feature): that says nothing of a provider
    expect(Object.entries(en).filter(([key, value]) => (/retired/i.test(key) && !/(^|\.)specs\./.test(key)) || /provider.*(retired|no longer supported)/i.test(value))).toEqual([])
  })
})

describe('a connection that gets another provider', () => {
  const keyOf = (slug: string) => getCredentialManager().getLlmApiKey(slug)
  const setup = (slug: string, fields: object) => call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, { slug, modelSelectionMode: 'userDefined3Tier', ...fields })
  const groq = { piAuthProvider: 'groq', baseUrl: 'https://api.groq.com/openai/v1', defaultModel: 'llama-3.3-70b-versatile', models: ['llama-3.3-70b-versatile'] }
  const requesty = { providerPreset: 'requesty', defaultModel: 'bank/one', models: ['bank/one'] }
  const own = { piAuthProvider: 'openai', baseUrl: 'https://llm.example.com/v1', customEndpoint: { api: 'openai-completions' }, defaultModel: 'own-1', models: ['own-1'] }

  it('does not keep the key of the one before', async () => {
    expect(await setup('pi-api-key-70', { ...groq, credential: 'key of Groq' })).toEqual({ success: true })
    expect(await setup('pi-api-key-70', requesty)).toEqual({ success: true })
    expect(getLlmConnection('pi-api-key-70')!.providerPreset).toBe('requesty')
    expect(await keyOf('pi-api-key-70')).toBeNull()
  })

  it('has the key that came with it', async () => {
    await setup('pi-api-key-71', { ...groq, credential: 'key of Groq' })
    expect(await setup('pi-api-key-71', { ...requesty, credential: 'key of Requesty' })).toEqual({ success: true })
    expect(await keyOf('pi-api-key-71')).toBe('key of Requesty')
  })

  it('keeps the key when the provider stays, and when the form sends the saved key back masked', async () => {
    await setup('pi-api-key-72', { ...groq, credential: 'gsk_a long key of Groq 1234' })
    expect(await setup('pi-api-key-72', { ...groq, baseUrl: 'https://proxy.example.com/v1' })).toEqual({ success: true })
    expect(await keyOf('pi-api-key-72')).toBe('gsk_a long key of Groq 1234')
    const masked = await call(RPC_CHANNELS.llmConnections.GET_API_KEY, 'pi-api-key-72')
    expect(await setup('pi-api-key-72', { ...own, credential: masked })).toEqual({ success: true })
    expect(getLlmConnection('pi-api-key-72')!.customEndpoint).toEqual({ api: 'openai-completions' })
    expect(await keyOf('pi-api-key-72')).toBe('gsk_a long key of Groq 1234')
  })

  it('leaves the key of the profile it was copied from', async () => {
    await setup('pi-api-key-73', { ...groq, credential: 'shared key' })
    const copy = await call(RPC_CHANNELS.llmConnections.DUPLICATE, 'pi-api-key-73', 'A copy')
    expect(getLlmConnection(copy.slug)!.credentialsFrom).toBe('pi-api-key-73')
    expect(await keyOf(copy.slug)).toBe('shared key')
    expect(await setup(copy.slug, requesty)).toEqual({ success: true })
    expect(getLlmConnection(copy.slug)!.credentialsFrom).toBeUndefined()
    expect(await keyOf(copy.slug)).toBeNull()
    expect(await keyOf('pi-api-key-73')).toBe('shared key')
  })
})
