/**
 * PRV-07: the TAA edition. Ported from the Coding Agent's `packages/types/src/__tests__/taa.test.ts`
 * (the registries are the Pi SDK catalogs and PRV-01's static lists here), plus:
 * - the edition is baked in by the bundler's define, and an environment variable on a
 *   standard build does not change it;
 * - in a TAA build the providers, catalog entries and models of Chinese-domiciled companies
 *   are gone, a saved connection to one is refused, and OpenRouter never routes to one.
 */

import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { getModels } from '@earendil-works/pi-ai/compat'
import {
  NEXGILE_EDITION,
  TAA_OPENROUTER_IGNORED_PROVIDERS,
  TAA_RESTRICTED_PROVIDERS,
  assertAllowedInEdition,
  connectionEditionBlock,
  editionBlockFor,
  editionBlockMessage,
  editionDefaultModelId,
  editionSentinel,
  filterModelsForEdition,
  isModelExcludedInEdition,
  isProviderExcludedInEdition,
  isTaaEdition,
  isTaaRestrictedEndpointProvider,
  isTaaRestrictedEndpointUrl,
  isTaaRestrictedModelId,
  isTaaRestrictedProvider,
} from '../taa.ts'
import { FULL_PROVIDER_CATALOG, PROVIDER_CATALOG, catalogForEdition, catalogPickerModels } from '../provider-catalog.ts'
import { FOUNDRY_CLAUDE_MODELS, QWEN_CODE_MODELS, SAMBANOVA_MODELS, VERTEX_CLAUDE_MODELS } from '../provider-catalog-models.ts'
import { applyProviderOptionsToPayload, taaOpenRouterRouting } from '../provider-options.ts'

const piIds = (provider: string): string[] => getModels(provider as Parameters<typeof getModels>[0]).map(m => m.id)

/** Pi SDK catalogs of Chinese-domiciled providers (the reference's "Chinese-native registries"). */
const CHINESE_PI_REGISTRIES = [
  'deepseek', 'moonshotai', 'moonshotai-cn', 'kimi-coding', 'minimax', 'minimax-cn', 'zai', 'zai-coding-cn',
  'qwen-token-plan', 'qwen-token-plan-cn', 'qwen-token-plan-individual',
  'xiaomi', 'xiaomi-token-plan-ams', 'xiaomi-token-plan-cn', 'xiaomi-token-plan-sgp', 'ant-ling',
]

/** Pi SDK catalogs of western labs serving only their own models. */
const WESTERN_PI_REGISTRIES = ['anthropic', 'openai', 'openai-codex', 'google', 'google-vertex', 'xai', 'meta']

const SHARED_DIR = join(import.meta.dir, '..', '..', '..')

/** Runs `code` the way a bundle of the given edition would (`bun --define`), with `env`. */
function runAsBuild(edition: 'taa' | 'standard' | null, code: string, env: Record<string, string> = {}): string {
  const args = edition ? ['--define', `__NEXGILE_EDITION__:"${edition}"`] : []
  const result = Bun.spawnSync(['bun', ...args, '-e', code], {
    cwd: SHARED_DIR,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
}

describe('PRV-07 standard edition (default)', () => {
  it('is the standard edition without a define', () => {
    expect(NEXGILE_EDITION).toBe('standard')
    expect(isTaaEdition).toBe(false)
    expect(editionSentinel).toBe('nexgile-edition:standard')
  })

  it('filters nothing and excludes no provider', () => {
    const models = ['deepseek-v4-pro', 'claude-opus-4-8']
    expect(filterModelsForEdition(models)).toBe(models)
    for (const provider of TAA_RESTRICTED_PROVIDERS) expect(isProviderExcludedInEdition(provider)).toBe(false)
    expect(isModelExcludedInEdition('kimi-k2.6')).toBe(false)
    expect(connectionEditionBlock({ piAuthProvider: 'deepseek' })).toBeNull()
    expect(() => assertAllowedInEdition({ piAuthProvider: 'zai' }, 'glm-5.2')).not.toThrow()
  })

  it('ships the full catalog and registries', () => {
    expect(PROVIDER_CATALOG).toBe(FULL_PROVIDER_CATALOG)
    expect(PROVIDER_CATALOG.map(p => p.id)).toContain('qwen-code')
    for (const provider of CHINESE_PI_REGISTRIES) expect(piIds(provider).length, provider).toBeGreaterThan(0)
  })
})

describe('isTaaRestrictedProvider', () => {
  it.each([
    // The reference's five
    'deepseek', 'moonshot', 'minimax', 'qwen-code', 'zai',
    // OpenCode's presets on those companies
    'kimi-coding', 'moonshotai', 'moonshotai-cn', 'minimax-global', 'minimax-cn', 'zai-coding-cn',
    // Pi SDK plans of other Chinese-domiciled companies
    'qwen-token-plan', 'xiaomi', 'xiaomi-token-plan-sgp', 'ant-ling',
  ])('restricts %s', provider => {
    expect(isTaaRestrictedProvider(provider)).toBe(true)
  })

  it('restricts every Chinese-domiciled provider the Pi SDK lists', () => {
    for (const provider of CHINESE_PI_REGISTRIES) expect(isTaaRestrictedProvider(provider), provider).toBe(true)
  })

  it.each([
    'anthropic', 'openai', 'openai-eu', 'openai-us', 'google', 'mistral', 'xai', 'amazon-bedrock', 'vertex',
    'openrouter', 'vercel-ai-gateway', 'groq', 'cerebras', 'huggingface', 'fireworks', 'baseten', 'sambanova',
    'litellm', 'lmstudio', 'requesty', 'unbound', 'poe', 'microsoft-foundry', 'azure-openai-responses',
    'cloudflare-ai-gateway', 'opencode-go', 'manifest', 'custom', 'github-copilot', 'openai-codex',
  ])('does not restrict %s', provider => {
    expect(isTaaRestrictedProvider(provider)).toBe(false)
  })
})

describe('isTaaRestrictedModelId pattern', () => {
  it('matches every model in the Chinese-native registries', () => {
    for (const provider of CHINESE_PI_REGISTRIES) {
      for (const id of piIds(provider)) expect(isTaaRestrictedModelId(id), `${provider}: ${id} should be restricted`).toBe(true)
    }
    for (const model of QWEN_CODE_MODELS) expect(isTaaRestrictedModelId(model.id), `qwen-code: ${model.id}`).toBe(true)
  })

  it('matches no model in the western-only registries', () => {
    for (const provider of WESTERN_PI_REGISTRIES) {
      const ids = piIds(provider)
      expect(ids.length, provider).toBeGreaterThan(0)
      for (const id of ids) expect(isTaaRestrictedModelId(id), `${provider}: ${id} should NOT be restricted`).toBe(false)
    }
    for (const model of [...VERTEX_CLAUDE_MODELS, ...FOUNDRY_CLAUDE_MODELS]) {
      expect(isTaaRestrictedModelId(model.id), model.id).toBe(false)
    }
  })

  it('matches aggregator-prefixed Chinese model ids', () => {
    const restricted = [
      'deepseek/deepseek-v4', 'deepseek/deepseek-chat-v3.1', 'moonshotai/kimi-k2-thinking', 'moonshotai/Kimi-K2.6', 'kimi-k2.6',
      'z-ai/glm-4.6', 'zai-org/GLM-5.1', 'qwen/qwen3-coder-480b', 'Qwen/Qwen3-235B-A22B-Instruct-2507', 'qwen/qwq-32b',
      'minimax/minimax-m2.7', 'deepseek.r1-v1:0', 'moonshot.kimi-k2-thinking', 'qwen.qwen3-coder-480b-a35b-v1:0',
      'deepseek-r1-0528-maas', '01-ai/yi-large', 'yi-34b-chat', 'baidu/ernie-4.5-300b-a47b', 'tencent/hunyuan-a13b-instruct',
      'baichuan-13b', 'bytedance/seed-oss-36b-instruct', 'meituan/longcat-flash-chat', 'thudm/glm-4-9b', 'chatglm3-6b',
      'internlm2-20b', 'stepfun-ai/step3', 'inclusionai/ling-1t',
      // Ollama tags and Vercel AI Gateway ids
      'qwen3-coder', 'qwen3-coder:30b', 'deepseek-r1:14b', 'glm4:9b', 'alibaba/qwen-3-235b', 'zai/glm-5.2',
      // Families the Pi SDK carries under bare names (OpenCode additions)
      'k3', 'k3-256k', 'Ling-2.6-1T', 'Ring-2.6-1T', 'hy3', 'hy4-preview', 'rednote-hilab/dots.llm1.inst', 'dots-3-note-preview:free',
    ]
    for (const id of restricted) expect(isTaaRestrictedModelId(id), `${id} should be restricted`).toBe(true)
  })

  it('matches PRC-origin families we carry no registry for', () => {
    const restricted = [
      'mimo-v2.5', 'mimo-v2.5-pro', 'MiMo-VL-7B-RL', 'XiaomiMiMo/MiMo-V2.5', 'xiaomi/mimo-7b', 'openbmb/minicpm-o-2.6',
      'minicpm3-4b', 'skywork/skywork-13b', 'sensenova-v6', 'iflytek/spark-max',
    ]
    for (const id of restricted) expect(isTaaRestrictedModelId(id), `${id} should be restricted`).toBe(true)
  })

  it('does not match western models with superficially similar names', () => {
    const allowed = [
      'claude-opus-4-8', 'claude-sonnet-4-6', 'gpt-5.5', 'gpt-4o-mini', 'openai/gpt-oss-120b', 'gpt-oss:20b',
      'accounts/fireworks/models/gpt-oss-120b', 'o3-mini', 'gemini-3.5-flash', 'gemma-4-31B-it', 'grok-4.3', 'grok-2-1212',
      'mistral-large-latest', 'ministral-8b-latest', 'magistral-medium-latest', 'Meta-Llama-3.3-70B-Instruct',
      'llama4-maverick-instruct-basic', 'meta-llama/llama-4-scout', 'amazon.nova-pro-v1:0', 'anthropic.claude-opus-4-8',
      'ai21.jamba-1-5-large-v1:0', 'cohere.command-r-plus-v1:0', 'microsoft/phi-4', 'nousresearch/hermes-3-llama-3.1-405b',
      'x-ai/grok-4.3', 'perplexity/sonar-pro', 'inkling', 'string-theory-1', 'spring-2', 'nemotron-3-ultra-550b-a55b',
    ]
    for (const id of allowed) expect(isTaaRestrictedModelId(id), `${id} should NOT be restricted`).toBe(false)
  })

  it('leaves only non-restricted entries in mixed registries', () => {
    expect(isTaaRestrictedModelId('accounts/fireworks/models/kimi-k2p6')).toBe(true)
    expect(isTaaRestrictedModelId('accounts/fireworks/models/deepseek-v4-pro')).toBe(true)
    expect(isTaaRestrictedModelId('accounts/fireworks/models/glm-5p1')).toBe(true)
    expect(isTaaRestrictedModelId('accounts/fireworks/models/minimax-m2p7')).toBe(true)
    expect(isTaaRestrictedModelId('accounts/fireworks/models/llama-v3p3-70b-instruct')).toBe(false)

    for (const provider of ['openrouter', 'vercel-ai-gateway', 'huggingface', 'fireworks', 'baseten', 'together', 'groq', 'mistral', 'amazon-bedrock', 'nvidia', 'opencode-go']) {
      const ids = piIds(provider)
      const survivors = filterModelsForEdition(ids, 'taa')
      expect(survivors.length, `${provider} should keep non-restricted models`).toBeGreaterThan(0)
      expect(survivors.length, `${provider} should lose its Chinese-origin models`).toBeLessThan(ids.length)
    }
    const sambanova = filterModelsForEdition(SAMBANOVA_MODELS, 'taa').map(m => m.id)
    expect(sambanova).toContain('gpt-oss-120b')
    expect(sambanova.some(isTaaRestrictedModelId)).toBe(false)
  })
})

describe('isTaaRestrictedEndpointProvider', () => {
  it.each(['SiliconFlow', 'Alibaba', 'Alibaba Cloud Intl', 'Novita', 'NovitaAI', 'DeepSeek', 'Moonshot AI', 'Volcengine', 'Huawei Cloud'])(
    'restricts the %s endpoint provider', name => {
      expect(isTaaRestrictedEndpointProvider(name)).toBe(true)
    },
  )

  it.each(['[default]', 'Together', 'Fireworks', 'Groq', 'Amazon Bedrock', 'Google Vertex', 'DeepInfra', 'Cerebras', 'Lambda', 'nCompass'])(
    'does not restrict the %s endpoint provider', name => {
      expect(isTaaRestrictedEndpointProvider(name)).toBe(false)
    },
  )

  it('ignores only restricted OpenRouter hosts', () => {
    for (const slug of TAA_OPENROUTER_IGNORED_PROVIDERS) expect(isTaaRestrictedEndpointProvider(slug), slug).toBe(true)
  })
})

describe('PRV-07 TAA rules (edition passed in)', () => {
  it('filters OpenRouter, Vercel AI Gateway and Ollama model lists', () => {
    const fetched = ['deepseek/deepseek-v4', 'anthropic/claude-opus-4-8', 'moonshotai/kimi-k2.6', 'kimi-k2.6', 'openai/gpt-5.5', 'qwen3-coder:30b', 'llama3.3:70b']
    expect(filterModelsForEdition(fetched, 'taa')).toEqual(['anthropic/claude-opus-4-8', 'openai/gpt-5.5', 'llama3.3:70b'])
    expect(filterModelsForEdition([{ id: 'pi/deepseek-v4-pro' }, { id: 'pi/claude-opus-4-8' }], 'taa')).toEqual([{ id: 'pi/claude-opus-4-8' }])
  })

  it('moves a default off a removed model', () => {
    expect(editionDefaultModelId('MiniMax-M3', ['MiniMax-M3', 'gpt-oss-120b'], 'taa')).toBe('gpt-oss-120b')
    expect(editionDefaultModelId('claude-opus-4-8', ['deepseek-v4'], 'taa')).toBe('claude-opus-4-8')
    expect(editionDefaultModelId('MiniMax-M3', ['MiniMax-M3'], 'standard')).toBe('MiniMax-M3')
  })

  it('drops Qwen Code from the catalog and Chinese-origin rows from the static registries', () => {
    const catalog = catalogForEdition(FULL_PROVIDER_CATALOG, 'taa')
    expect(catalog.map(p => p.id)).not.toContain('qwen-code')
    expect(catalog.length).toBe(FULL_PROVIDER_CATALOG.length - 1)
    const sambanova = catalog.find(p => p.id === 'sambanova')!
    if (sambanova.models.kind !== 'static') throw new Error('SambaNova has a static registry')
    expect(sambanova.models.models.some(m => isTaaRestrictedModelId(m.id))).toBe(false)
    expect(catalogPickerModels(sambanova.models.models).map(m => m.id)).toContain(sambanova.models.defaultModelId)
    expect(isTaaRestrictedModelId(sambanova.models.defaultModelId)).toBe(false)
    // Western static registries are untouched
    const vertex = catalog.find(p => p.id === 'vertex')!
    expect(vertex).toBe(FULL_PROVIDER_CATALOG.find(p => p.id === 'vertex')!)
  })

  it('refuses a saved connection to a restricted provider, by preset, Pi provider or endpoint', () => {
    expect(connectionEditionBlock({ piAuthProvider: 'deepseek' }, 'taa')).toEqual({ kind: 'provider', id: 'deepseek' })
    expect(connectionEditionBlock({ providerPreset: 'qwen-code' }, 'taa')).toEqual({ kind: 'provider', id: 'qwen-code' })
    expect(connectionEditionBlock({ piAuthProvider: 'minimax' }, 'taa')).toEqual({ kind: 'provider', id: 'minimax' })
    expect(connectionEditionBlock({ baseUrl: 'https://api.kimi.com/coding' }, 'taa')).toEqual({ kind: 'provider', id: 'api.kimi.com' })
    expect(connectionEditionBlock({ baseUrl: 'https://open.bigmodel.cn/api/paas/v4' }, 'taa')?.kind).toBe('provider')
    expect(connectionEditionBlock({ piAuthProvider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' }, 'taa')).toBeNull()
    expect(connectionEditionBlock({ baseUrl: 'http://localhost:11434/v1' }, 'taa')).toBeNull()
  })

  it('knows the endpoints of those providers', () => {
    for (const url of [
      'https://api.deepseek.com', 'https://api.moonshot.ai/v1', 'https://api.moonshot.cn/v1', 'https://api.kimi.com/coding',
      'https://api.minimax.io/anthropic', 'https://api.minimaxi.com/anthropic', 'https://api.z.ai/api/coding/paas/v4',
      'https://dashscope.aliyuncs.com/compatible-mode/v1', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    ]) expect(isTaaRestrictedEndpointUrl(url), url).toBe(true)
    for (const url of ['https://api.anthropic.com', 'https://openrouter.ai/api/v1', 'https://ai-gateway.vercel.sh', 'http://localhost:11434', 'https://notz.ai.example.com', 'not a url']) {
      expect(isTaaRestrictedEndpointUrl(url), url).toBe(false)
    }
  })

  it('refuses a restricted model on an allowed connection, with a clear message', () => {
    expect(editionBlockFor({ piAuthProvider: 'openrouter' }, 'pi/deepseek/deepseek-v4', 'taa')).toEqual({ kind: 'model', id: 'deepseek/deepseek-v4' })
    expect(editionBlockFor({ piAuthProvider: 'openrouter' }, 'pi/anthropic/claude-opus-4-8', 'taa')).toBeNull()
    expect(() => assertAllowedInEdition({ piAuthProvider: 'zai' }, 'glm-5.2', 'taa'))
      .toThrow('The "zai" provider is not available in this edition of Nexgile Code.')
    expect(() => assertAllowedInEdition({ piAuthProvider: 'ollama' }, 'qwen3-coder', 'taa'))
      .toThrow('The "qwen3-coder" model is not available in this edition of Nexgile Code.')
    expect(editionBlockMessage({ kind: 'provider', id: 'deepseek' })).toContain('Please choose a different connection in Settings > AI.')
  })

  it('excludes Chinese-domiciled hosts from OpenRouter routing', () => {
    const payload = { model: 'anthropic/claude-opus-4-8', messages: [] }
    const routed = applyProviderOptionsToPayload(payload, {
      provider: 'openrouter',
      providerOptions: { openRouter: { order: ['siliconflow', 'together', 'novita', 'fireworks'], allowFallbacks: false } },
      edition: 'taa',
    }) as { provider: { order: string[]; ignore: string[]; allow_fallbacks: boolean } }
    expect(routed.provider.order).toEqual(['together', 'fireworks'])
    expect(routed.provider.allow_fallbacks).toBe(false)
    expect(routed.provider.ignore).toEqual(expect.arrayContaining(['siliconflow', 'alibaba', 'novita', 'deepseek', 'moonshotai']))
    // Without routing options OpenRouter still gets the ignore list
    const plain = applyProviderOptionsToPayload(payload, { provider: 'openrouter', edition: 'taa' }) as { provider: { ignore: string[] } }
    expect(plain.provider.ignore).toEqual([...TAA_OPENROUTER_IGNORED_PROVIDERS])
    // A body that already routes keeps its own choices, minus the restricted hosts
    expect(taaOpenRouterRouting({ only: ['alibaba', 'groq'], ignore: ['azure'] })).toMatchObject({ only: ['groq'], ignore: expect.arrayContaining(['azure', 'alibaba']) })
    // The standard edition and other providers are unchanged
    expect(applyProviderOptionsToPayload(payload, { provider: 'openrouter', edition: 'standard' })).toBeUndefined()
    expect(applyProviderOptionsToPayload(payload, { provider: 'openai', edition: 'taa' })).toBeUndefined()
  })
})

describe('PRV-07 the edition is fixed at build time', () => {
  const PROBE = `
    const taa = await import('./src/config/taa.ts')
    const catalog = await import('./src/config/provider-catalog.ts')
    const pi = await import('./src/config/models-pi.ts')
    console.log(JSON.stringify({
      edition: taa.NEXGILE_EDITION,
      sentinel: taa.editionSentinel,
      catalog: catalog.PROVIDER_CATALOG.map(p => p.id),
      providers: pi.getPiApiKeyProviders().map(p => p.key),
      openrouter: pi.getPiModelsForAuthProvider('openrouter').map(m => m.id),
      deepseek: pi.getPiModelsForAuthProvider('deepseek').length,
    }))
  `
  type Probe = { edition: string; sentinel: string; catalog: string[]; providers: string[]; openrouter: string[]; deepseek: number }

  it('an environment variable on a standard build does not change the edition', () => {
    const envs: Record<string, string>[] = [{ NEXGILE_EDITION: 'taa' }, { NEXGILE_EDITION: 'taa', NEXGILE_EDITION_SOURCE: 'nexgile-build' }, { __NEXGILE_EDITION__: 'taa' }]
    for (const env of envs) {
      const standard = JSON.parse(runAsBuild('standard', PROBE, env)) as Probe
      expect(standard.edition).toBe('standard')
      expect(standard.providers).toContain('deepseek')
      const unbundled = JSON.parse(runAsBuild(null, PROBE, env)) as Probe
      expect(unbundled.edition).toBe('standard')
    }
  }, 60_000)

  it('a TAA build offers none of the restricted providers or models', () => {
    const taa = JSON.parse(runAsBuild('taa', PROBE, { NEXGILE_EDITION: 'standard' })) as Probe
    expect(taa.edition).toBe('taa')
    expect(taa.sentinel).toBe('nexgile-edition:taa')
    expect(taa.catalog).not.toContain('qwen-code')
    expect(taa.catalog).toContain('sambanova')
    for (const provider of ['deepseek', 'kimi-coding', 'moonshotai', 'moonshotai-cn', 'minimax', 'minimax-cn', 'zai', 'qwen-token-plan', 'xiaomi', 'ant-ling']) {
      expect(taa.providers).not.toContain(provider)
    }
    expect(taa.providers).toEqual(expect.arrayContaining(['anthropic', 'openai', 'openrouter', 'vercel-ai-gateway', 'mistral']))
    expect(taa.deepseek).toBe(0)
    expect(taa.openrouter.length).toBeGreaterThan(0)
    expect(taa.openrouter.some(id => isTaaRestrictedModelId(id))).toBe(false)
    expect(taa.openrouter).toContain('pi/anthropic/claude-opus-4.8')
  }, 60_000)
})
