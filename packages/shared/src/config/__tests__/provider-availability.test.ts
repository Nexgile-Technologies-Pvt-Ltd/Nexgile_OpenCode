/**
 * RUN-11 step 4: one availability table for the cloud, used by the runner to refuse and by WEB-06 to hide.
 */
import { describe, expect, it } from 'bun:test'
import {
  CLOUD_PROVIDER_RULES,
  cloudDefaultBaseUrl,
  cloudProviderRule,
  providerAvailability,
  providerAvailabilityOfSetup,
  providerInputOfSetup,
  signInOfSlug,
  type CloudSignInKind,
} from '../provider-availability.ts'
import { GOOGLE_PRESETS, OPENAI_PRESETS, ORG_PRESETS, PI_PRESETS } from '../provider-presets.ts'
import { PROVIDER_CATALOG } from '../provider-catalog.ts'

const ALL_SIGN_INS: ReadonlySet<CloudSignInKind> = new Set(['claude', 'chatgpt', 'copilot'])

/** Every provider id the setup screen and an organisation's AI page offer (the standard edition offers them all). */
function offeredIds(): string[] {
  return [...new Set([
    ...ORG_PRESETS.map(p => p.key),
    ...OPENAI_PRESETS.map(p => p.key),
    ...PI_PRESETS.map(p => p.key),
    ...GOOGLE_PRESETS.map(p => p.key),
    ...PROVIDER_CATALOG.map(p => p.id),
    'claude-max',
    'chatgpt-plus',
    'github-copilot',
  ])]
}

describe('the cloud table classifies every provider', () => {
  it('has a row for every preset, catalog id and sign-in, and no row for an id that does not exist', () => {
    const offered = offeredIds()
    const missing = offered.filter(id => !Object.prototype.hasOwnProperty.call(CLOUD_PROVIDER_RULES, id))
    expect(missing).toEqual([])
    const stale = Object.keys(CLOUD_PROVIDER_RULES).filter(id => !offered.includes(id))
    expect(stale).toEqual([])
  })

  it('answers available for everything on the desktop', () => {
    for (const id of [...offeredIds(), 'made-up']) {
      for (const authType of [undefined, 'environment', 'profile', 'entra_id', 'oauth']) {
        expect(providerAvailability({ preset: id, host: 'desktop', ...(authType ? { authType } : {}) })).toEqual({ available: true })
      }
    }
  })

  it('follows the issue\'s table in the cloud', () => {
    const cloud = (preset: string, extra: object = {}) => providerAvailability({ preset, host: 'cloud', ...extra })
    for (const id of ['anthropic', 'openai', 'openai-eu', 'openai-us', 'google', 'mistral', 'xai', 'deepseek', 'groq', 'cerebras', 'openrouter',
      'vercel-ai-gateway', 'huggingface', 'kimi-coding', 'moonshotai', 'minimax-global', 'zai', 'opencode-go', 'requesty', 'unbound', 'poe',
      'sambanova', 'fireworks', 'baseten', 'azure-openai-responses', 'amazon-bedrock', 'microsoft-foundry', 'vertex']) {
      expect(cloud(id)).toEqual({ available: true })
    }
    // OpenAI-compatible, custom, LiteLLM, LM Studio: with a public address only
    for (const id of ['custom', 'litellm', 'lmstudio']) {
      expect(cloud(id, { hasBaseUrl: true })).toEqual({ available: true })
      expect(cloud(id, { hasBaseUrl: false })).toEqual({ available: false, reasonKey: 'cloud.ai.localAddress' })
    }
    // Bedrock with an AWS profile or the environment, Foundry with Entra ID
    expect(cloud('amazon-bedrock', { authType: 'profile' })).toEqual({ available: false, reasonKey: 'cloud.ai.environmentAuth' })
    expect(cloud('amazon-bedrock', { authType: 'environment' })).toEqual({ available: false, reasonKey: 'cloud.ai.environmentAuth' })
    expect(cloud('amazon-bedrock', { authType: 'api_key' })).toEqual({ available: true })
    expect(cloud('amazon-bedrock', { authType: 'iam_credentials' })).toEqual({ available: true })
    expect(providerAvailability({ catalogId: 'microsoft-foundry', authType: 'entra_id', host: 'cloud' })).toEqual({ available: false, reasonKey: 'cloud.ai.environmentAuth' })
    expect(cloud('qwen-code')).toEqual({ available: false, reasonKey: 'cloud.ai.localCredentialFile' })
    expect(cloud('made-up')).toEqual({ available: false, reasonKey: 'cloud.ai.unknownProvider' })
    expect(providerAvailability({ host: 'cloud' })).toEqual({ available: false, reasonKey: 'cloud.ai.unknownProvider' })
  })

  it('offers a sign-in only when the policy lists it', () => {
    for (const [slug, kind] of [['claude-max', 'claude'], ['chatgpt-plus', 'chatgpt'], ['github-copilot', 'copilot']] as const) {
      expect(providerAvailability({ preset: slug, host: 'cloud' })).toEqual({ available: false, reasonKey: 'cloud.ai.signInNotOffered' })
      expect(providerAvailability({ preset: slug, host: 'cloud', enabledSignIns: new Set() })).toEqual({ available: false, reasonKey: 'cloud.ai.signInNotOffered' })
      expect(providerAvailability({ preset: slug, host: 'cloud', enabledSignIns: new Set([kind]) })).toEqual({ available: true })
      const others = new Set([...ALL_SIGN_INS].filter(k => k !== kind))
      expect(providerAvailability({ preset: slug, host: 'cloud', enabledSignIns: others })).toEqual({ available: false, reasonKey: 'cloud.ai.signInNotOffered' })
    }
  })

  it('leaves out what the edition leaves out, as the desktop does', () => {
    expect(providerAvailability({ preset: 'deepseek', host: 'cloud', edition: 'taa' })).toEqual({ available: false, reasonKey: 'cloud.ai.notInEdition' })
    expect(providerAvailability({ catalogId: 'qwen-code', host: 'cloud', edition: 'taa' })).toEqual({ available: false, reasonKey: 'cloud.ai.notInEdition' })
    expect(providerAvailability({ preset: 'openai', host: 'cloud', edition: 'taa' })).toEqual({ available: true })
  })

  it('reads the aliases a stored connection uses', () => {
    expect(cloudProviderRule('minimax')).toEqual(CLOUD_PROVIDER_RULES['minimax-global'])
    expect(cloudProviderRule('azure')).toEqual(CLOUD_PROVIDER_RULES['azure-openai-responses'])
    expect(cloudProviderRule('openai-codex')).toEqual({ kind: 'sign-in', signIn: 'chatgpt' })
    expect(cloudProviderRule('constructor')).toBeUndefined()
    expect(cloudProviderRule(undefined)).toBeUndefined()
  })
})

describe('the setup request and the pre-filled address', () => {
  it('derives the row from a setup request', () => {
    expect(providerInputOfSetup({ slug: 'pi-api-key', piAuthProvider: 'deepseek', baseUrl: 'https://api.deepseek.com' })).toEqual({ hasBaseUrl: true, preset: 'deepseek' })
    expect(providerInputOfSetup({ slug: 'lmstudio', providerPreset: 'lmstudio', baseUrl: '' })).toEqual({ hasBaseUrl: false, catalogId: 'lmstudio' })
    expect(providerInputOfSetup({ slug: 'claude-max-2' })).toEqual({ hasBaseUrl: false, preset: 'claude-max' })
    expect(providerInputOfSetup({ slug: 'pi-api-key', piAuthProvider: 'openai-codex' })).toEqual({ hasBaseUrl: false, preset: 'openai-codex' })
    expect(providerInputOfSetup({ slug: 'anthropic-api', baseUrl: 'https://gw.example.com', customEndpoint: { api: 'anthropic-messages' } })).toEqual({ hasBaseUrl: true, preset: 'custom' })
    expect(providerInputOfSetup({ slug: 'anthropic-api' })).toEqual({ hasBaseUrl: false, preset: 'anthropic' })
    expect(providerInputOfSetup({ slug: 'pi-api-key-3' })).toEqual({ hasBaseUrl: false, preset: 'pi' })
    expect(providerInputOfSetup({ slug: 'x', credentialsPath: '~/.qwen/oauth_creds.json' })).toEqual({ hasBaseUrl: false, preset: 'qwen-code' })
    expect(providerInputOfSetup({ slug: 'pi-api-key', piAuthProvider: 'amazon-bedrock', bedrockAuthMethod: 'profile' })).toEqual({ hasBaseUrl: false, authType: 'profile', preset: 'amazon-bedrock' })
    expect(providerInputOfSetup({ slug: 'f', providerPreset: 'microsoft-foundry', foundry: { auth: 'entra_id' } })).toEqual({ hasBaseUrl: false, authType: 'entra_id', catalogId: 'microsoft-foundry' })
  })

  it('answers for a setup request with the same function', () => {
    expect(providerAvailabilityOfSetup({ slug: 'github-copilot' }, 'cloud')).toEqual({ available: false, reasonKey: 'cloud.ai.signInNotOffered' })
    expect(providerAvailabilityOfSetup({ slug: 'github-copilot' }, 'cloud', new Set(['copilot']))).toEqual({ available: true })
    expect(providerAvailabilityOfSetup({ slug: 'github-copilot' }, 'desktop')).toEqual({ available: true })
    expect(providerAvailabilityOfSetup({ slug: 'lmstudio', providerPreset: 'lmstudio' }, 'cloud')).toEqual({ available: false, reasonKey: 'cloud.ai.localAddress' })
    expect(providerAvailabilityOfSetup({ slug: 'lmstudio', providerPreset: 'lmstudio', baseUrl: 'https://lm.example.com/v1' }, 'cloud')).toEqual({ available: true })
  })

  it('names the sign-in of a built-in slug only', () => {
    expect(signInOfSlug('claude-max')).toBe('claude')
    expect(signInOfSlug('chatgpt-plus-2')).toBe('chatgpt')
    expect(signInOfSlug('github-copilot')).toBe('copilot')
    expect(signInOfSlug('anthropic-api')).toBeUndefined()
    expect(signInOfSlug('openai-codex')).toBeUndefined()
    expect(signInOfSlug(undefined)).toBeUndefined()
  })

  it('pre-fills no local address in the cloud', () => {
    const litellm = PROVIDER_CATALOG.find(p => p.id === 'litellm')!.defaultBaseUrl
    const lmstudio = PROVIDER_CATALOG.find(p => p.id === 'lmstudio')!.defaultBaseUrl
    expect(cloudDefaultBaseUrl(litellm, 'cloud')).toBeUndefined()
    expect(cloudDefaultBaseUrl(lmstudio, 'cloud')).toBeUndefined()
    expect(cloudDefaultBaseUrl(litellm, 'desktop')).toBe(litellm)
    expect(cloudDefaultBaseUrl('https://api.poe.com/v1', 'cloud')).toBe('https://api.poe.com/v1')
    expect(cloudDefaultBaseUrl(undefined, 'cloud')).toBeUndefined()
    // Every catalog default that is not the person's own computer stays
    for (const provider of PROVIDER_CATALOG) {
      if (provider.defaultBaseUrl && !/localhost/.test(provider.defaultBaseUrl)) expect(cloudDefaultBaseUrl(provider.defaultBaseUrl, 'cloud')).toBe(provider.defaultBaseUrl)
    }
  })
})
