/**
 * WEB-17 step 2: which connections an organisation can share with its cloud workspaces. The web page and
 * platform-api both refuse with these rules, so they give the same reason keys.
 */
import { describe, expect, it } from 'bun:test'
import {
  ORG_CONNECTION_UNSHAREABLE_PRESETS,
  orgConnectionPresetProblem,
  orgConnectionProblems,
  orgConnectionProviderTypes,
} from '../org-ai-connections.ts'
import { CLOUD_PROVIDER_RULES } from '../provider-availability.ts'
import { PROVIDER_CATALOG } from '../provider-catalog.ts'

const DEV_HOSTS = ['127.0.0.1:4120', 'host.docker.internal:4120']

describe('presets', () => {
  it('refuses the subscription sign-ins: they are personal', () => {
    for (const id of ['claude-max', 'chatgpt-plus', 'github-copilot', 'openai-codex']) {
      expect([id, orgConnectionPresetProblem(id)]).toEqual([id, 'web.settings.ai.notShareable'])
    }
  })

  it('refuses the presets that need more than a key, an address and models', () => {
    expect(Object.keys(ORG_CONNECTION_UNSHAREABLE_PRESETS).sort()).toEqual(['amazon-bedrock', 'microsoft-foundry', 'vertex'])
    for (const id of Object.keys(ORG_CONNECTION_UNSHAREABLE_PRESETS)) expect(orgConnectionPresetProblem(id)).toBe('web.settings.ai.notShareable')
  })

  it("keeps RUN-11's cloud refusals: a local credential file, an unknown id", () => {
    expect(orgConnectionPresetProblem('qwen-code')).toBe('cloud.ai.localCredentialFile')
    expect(orgConnectionPresetProblem('no-such-provider')).toBe('cloud.ai.unknownProvider')
    expect(orgConnectionPresetProblem('')).toBe('cloud.ai.unknownProvider')
    // Inherited object keys are no presets.
    expect(orgConnectionPresetProblem('constructor')).toBe('cloud.ai.unknownProvider')
    expect(orgConnectionPresetProblem('toString')).toBe('cloud.ai.unknownProvider')
  })

  it('accepts every API-key preset the cloud offers', () => {
    for (const [id, rule] of Object.entries(CLOUD_PROVIDER_RULES)) {
      if (rule.kind !== 'available' || id in ORG_CONNECTION_UNSHAREABLE_PRESETS) continue
      expect([id, orgConnectionPresetProblem(id)]).toEqual([id, null])
    }
  })
})

describe('provider types', () => {
  it("is the one the preset's connections use", () => {
    expect(orgConnectionProviderTypes('anthropic')).toEqual(['anthropic'])
    expect(orgConnectionProviderTypes('custom')).toEqual(['pi_compat', 'anthropic'])
    expect(orgConnectionProviderTypes('deepseek')).toEqual(['pi'])
    expect(orgConnectionProviderTypes('openrouter')).toEqual(['pi'])
    for (const p of PROVIDER_CATALOG) {
      if (p.route === 'openai-compat') expect([p.id, orgConnectionProviderTypes(p.id)]).toEqual([p.id, ['pi_compat']])
    }
  })

  it('refuses another provider type, and only once the preset itself is fine', () => {
    expect(orgConnectionProblems({ presetId: 'deepseek', providerType: 'anthropic' })).toEqual([{ field: 'providerType', reasonKey: 'web.settings.ai.providerTypeMismatch' }])
    expect(orgConnectionProblems({ presetId: 'anthropic', providerType: 'pi' })).toEqual([{ field: 'providerType', reasonKey: 'web.settings.ai.providerTypeMismatch' }])
    expect(orgConnectionProblems({ presetId: 'claude-max', providerType: 'nonsense' })).toEqual([{ field: 'presetId', reasonKey: 'web.settings.ai.notShareable' }])
  })
})

describe('addresses', () => {
  it('shares a public-endpoint preset with no address, and with an https one', () => {
    expect(orgConnectionProblems({ presetId: 'deepseek', providerType: 'pi' })).toEqual([])
    expect(orgConnectionProblems({ presetId: 'deepseek', providerType: 'pi', baseUrl: '' })).toEqual([])
    expect(orgConnectionProblems({ presetId: 'deepseek', providerType: 'pi', baseUrl: null })).toEqual([])
    expect(orgConnectionProblems({ presetId: 'deepseek', providerType: 'pi', baseUrl: 'https://api.deepseek.com/v1' })).toEqual([])
  })

  it('needs an address for OpenAI-compatible, LiteLLM and LM Studio connections', () => {
    for (const presetId of ['custom', 'litellm', 'lmstudio']) {
      const providerType = orgConnectionProviderTypes(presetId)[0]!
      expect(orgConnectionProblems({ presetId, providerType })).toEqual([{ field: 'baseUrl', reasonKey: 'cloud.ai.localAddress' }])
      expect(orgConnectionProblems({ presetId, providerType, baseUrl: 'https://llm.example.com/v1' })).toEqual([])
    }
  })

  it("refuses with RUN-11's reasons an address a runner cannot reach", () => {
    const at = (baseUrl: string) => orgConnectionProblems({ presetId: 'custom', providerType: 'pi_compat', baseUrl })
    expect(at('http://llm.example.com/v1')).toEqual([{ field: 'baseUrl', reasonKey: 'cloud.ai.url.notHttps' }])
    expect(at('https://localhost:8000/v1')).toEqual([{ field: 'baseUrl', reasonKey: 'cloud.ai.url.localAddress' }])
    expect(at('https://127.1/v1')).toEqual([{ field: 'baseUrl', reasonKey: 'cloud.ai.url.localAddress' }])
    expect(at('https://10.0.0.5/v1')).toEqual([{ field: 'baseUrl', reasonKey: 'cloud.ai.url.privateAddress' }])
    expect(at('https://169.254.169.254/latest')).toEqual([{ field: 'baseUrl', reasonKey: 'cloud.ai.url.privateAddress' }])
    expect(at('https://[::ffff:10.0.0.1]/v1')).toEqual([{ field: 'baseUrl', reasonKey: 'cloud.ai.url.privateAddress' }])
    expect(at('https://user:pass@llm.example.com/v1')).toEqual([{ field: 'baseUrl', reasonKey: 'cloud.ai.url.invalid' }])
    expect(at('not a url')).toEqual([{ field: 'baseUrl', reasonKey: 'cloud.ai.url.invalid' }])
  })

  it("lets the local stack's fake model through only with allowHosts, and only that host and port", () => {
    const local = { presetId: 'custom', providerType: 'pi_compat', baseUrl: 'http://127.0.0.1:4120/v1' }
    expect(orgConnectionProblems(local)).toEqual([{ field: 'baseUrl', reasonKey: 'cloud.ai.url.localAddress' }])
    expect(orgConnectionProblems(local, { allowHosts: DEV_HOSTS })).toEqual([])
    expect(orgConnectionProblems({ ...local, baseUrl: 'http://127.0.0.1:4121/v1' }, { allowHosts: DEV_HOSTS })).toEqual([{ field: 'baseUrl', reasonKey: 'cloud.ai.url.localAddress' }])
  })
})

describe('models', () => {
  it('needs the default model among the listed ones, when models are listed', () => {
    const base = { presetId: 'deepseek', providerType: 'pi' }
    expect(orgConnectionProblems({ ...base, models: ['deepseek-chat'], defaultModel: 'deepseek-chat' })).toEqual([])
    expect(orgConnectionProblems({ ...base, models: [], defaultModel: 'deepseek-chat' })).toEqual([])
    expect(orgConnectionProblems({ ...base, defaultModel: 'deepseek-chat' })).toEqual([])
    expect(orgConnectionProblems({ ...base, models: ['deepseek-chat'], defaultModel: 'deepseek-reasoner' })).toEqual([{ field: 'defaultModel', reasonKey: 'web.settings.ai.defaultModelNotListed' }])
  })

  it('reports every problem at once, by field', () => {
    expect(orgConnectionProblems({ presetId: 'anthropic', providerType: 'pi', baseUrl: 'http://10.0.0.1', models: ['a'], defaultModel: 'b' })).toEqual([
      { field: 'providerType', reasonKey: 'web.settings.ai.providerTypeMismatch' },
      { field: 'baseUrl', reasonKey: 'cloud.ai.url.privateAddress' },
      { field: 'defaultModel', reasonKey: 'web.settings.ai.defaultModelNotListed' },
    ])
  })
})
