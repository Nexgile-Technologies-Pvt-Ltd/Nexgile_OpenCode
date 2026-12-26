import { describe, expect, it } from 'bun:test'
import { API_KEY_PRESETS, CATALOG_PRESETS } from '@config/provider-presets'
import {
  getPresetForUrl,
  keyForNextPreset,
  resolveCustomEndpointPayload,
  resolvePiAuthProviderForSubmit,
  resolvePresetStateForBaseUrlChange,
} from '../submit-helpers'
import { pickTierDefaults, providerTierDefaults, resolveTierModels } from '../tier-models'

const MODELS = [
  { id: 'pi/zai-best', name: 'Best', costInput: 10, costOutput: 20, contextWindow: 200000, reasoning: true },
  { id: 'pi/zai-balanced', name: 'Balanced', costInput: 5, costOutput: 10, contextWindow: 200000, reasoning: true },
  { id: 'pi/zai-fast', name: 'Fast', costInput: 1, costOutput: 2, contextWindow: 128000, reasoning: false },
]

describe('ApiKeyInput tier hydration helpers', () => {
  it('resolveTierModels keeps saved tier selections when all are valid', () => {
    const saved = ['pi/zai-fast', 'pi/zai-balanced', 'pi/zai-best']
    const resolved = resolveTierModels(MODELS, saved)

    expect(resolved).toEqual({
      best: 'pi/zai-fast',
      default_: 'pi/zai-balanced',
      cheap: 'pi/zai-best',
    })
  })

  it('resolveTierModels preserves duplicate tiers when saved models are valid', () => {
    const saved = ['pi/zai-best', 'pi/zai-best', 'pi/zai-fast']
    const resolved = resolveTierModels(MODELS, saved)

    expect(resolved).toEqual({
      best: 'pi/zai-best',
      default_: 'pi/zai-best',
      cheap: 'pi/zai-fast',
    })
  })

  it('resolveTierModels falls back per-slot for invalid/missing saved values', () => {
    const resolved = resolveTierModels(MODELS, ['pi/zai-best', 'pi/not-real'])
    const defaults = pickTierDefaults(MODELS)

    expect(resolved).toEqual({
      best: 'pi/zai-best',
      default_: defaults.default_,
      cheap: defaults.cheap,
    })
  })

  it('starts a provider with its preferred and utility models, not the most and least expensive ones', () => {
    const model = (id: string, cost: number) => ({ id: `pi/${id}`, name: id, costInput: cost, costOutput: cost * 5, contextWindow: 1_000_000, reasoning: true })
    const openai = [model('gpt-5.5-pro', 30), model('gpt-6.3-astra-healthcare', 5), model('gpt-6.3-astra', 5), model('gpt-6.2-sol', 2), model('gpt-6-luna', 0.1), model('gpt-5-nano', 0.05)]
    const defaults = { best: 'pi/gpt-6.3-astra', default_: 'pi/gpt-6.3-astra', cheap: 'pi/gpt-6-luna' }
    expect(providerTierDefaults(openai, 'openai')).toEqual(defaults)
    expect(resolveTierModels(openai, undefined, 'openai')).toEqual(defaults)
    // A saved choice wins; a provider without a preferred list is sorted by price as before.
    expect(resolveTierModels(openai, ['pi/gpt-6.2-sol'], 'openai')).toEqual({ ...defaults, best: 'pi/gpt-6.2-sol' })
    expect(providerTierDefaults(MODELS, 'provider-without-preferences')).toEqual(pickTierDefaults(MODELS))
    expect(providerTierDefaults(MODELS, 'openai')).toEqual(pickTierDefaults(MODELS))
  })
})

describe('resolvePiAuthProviderForSubmit', () => {
  it('preserves the last non-custom provider when custom endpoint mode is selected', () => {
    expect(resolvePiAuthProviderForSubmit('custom', 'openai')).toBe('openai')
  })

  it('defaults custom endpoint mode to anthropic routing when none was selected yet', () => {
    expect(resolvePiAuthProviderForSubmit('custom', null)).toBe('anthropic')
  })

  it('passes through non-custom presets unchanged', () => {
    expect(resolvePiAuthProviderForSubmit('google', 'anthropic')).toBe('google')
  })
})

describe('resolvePresetStateForBaseUrlChange', () => {
  it('updates the remembered provider when the typed URL matches a known preset', () => {
    expect(resolvePresetStateForBaseUrlChange({
      matchedPreset: 'openrouter',
      activePreset: 'custom',
      activePresetHasEmptyUrl: true,
      lastNonCustomPreset: 'anthropic',
    })).toEqual({
      activePreset: 'openrouter',
      lastNonCustomPreset: 'openrouter',
    })
  })

  it('preserves provider routing when editing a provider with an empty default URL', () => {
    expect(resolvePresetStateForBaseUrlChange({
      matchedPreset: 'custom',
      activePreset: 'azure-openai-responses',
      activePresetHasEmptyUrl: true,
      lastNonCustomPreset: 'azure-openai-responses',
    })).toEqual({
      activePreset: 'azure-openai-responses',
      lastNonCustomPreset: 'azure-openai-responses',
    })
  })

  it('falls back to custom while keeping the most recent matched provider', () => {
    expect(resolvePresetStateForBaseUrlChange({
      matchedPreset: 'custom',
      activePreset: 'openrouter',
      activePresetHasEmptyUrl: false,
      lastNonCustomPreset: 'openrouter',
    })).toEqual({
      activePreset: 'custom',
      lastNonCustomPreset: 'openrouter',
    })
  })
})

describe('getPresetForUrl', () => {
  const presets = [...API_KEY_PRESETS, ...CATALOG_PRESETS]

  it('names the preset whose fixed address was typed', () => {
    const openRouter = API_KEY_PRESETS.find(p => p.key === 'openrouter')!
    expect(getPresetForUrl(openRouter.url, presets)).toBe('openrouter')
  })

  it('names custom for any other address, and for an emptied field (never a preset without a fixed address, WEB-06)', () => {
    expect(API_KEY_PRESETS.some(p => p.key !== 'custom' && p.url === '')).toBe(true)
    expect(getPresetForUrl('', presets)).toBe('custom')
    expect(getPresetForUrl('   ', presets)).toBe('custom')
    expect(getPresetForUrl('https://llm.example.com/v1', presets)).toBe('custom')
  })

  it('never guesses a catalog provider from its address', () => {
    const lmStudio = CATALOG_PRESETS.find(p => p.key === 'lmstudio')
    expect(lmStudio?.url).toBeTruthy()
    expect(getPresetForUrl(lmStudio!.url, presets)).toBe('custom')
  })
})

describe('resolveCustomEndpointPayload', () => {
  const BRANDED = new Set(['manifest', 'opencode-go'])

  it('routes branded openai-compat presets through openai-completions regardless of toggle', () => {
    expect(resolveCustomEndpointPayload({
      activePreset: 'manifest',
      baseUrl: 'https://app.manifest.build/v1',
      customApi: 'anthropic-messages',
      brandedOpenAiCompatPresets: BRANDED,
      fallbackPiAuthProvider: undefined,
    })).toEqual({
      customEndpoint: { api: 'openai-completions' },
      piAuthProvider: 'openai',
    })
  })

  it('pins OpenCode Go to openai-completions (branded openai-compat preset)', () => {
    expect(resolveCustomEndpointPayload({
      activePreset: 'opencode-go',
      baseUrl: 'https://opencode.ai/zen/go/v1',
      customApi: 'anthropic-messages',
      brandedOpenAiCompatPresets: BRANDED,
      fallbackPiAuthProvider: undefined,
    })).toEqual({
      customEndpoint: { api: 'openai-completions' },
      piAuthProvider: 'openai',
    })
  })

  it('honors the protocol toggle for the generic custom preset', () => {
    expect(resolveCustomEndpointPayload({
      activePreset: 'custom',
      baseUrl: 'https://my-endpoint.example.com',
      customApi: 'anthropic-messages',
      brandedOpenAiCompatPresets: BRANDED,
      fallbackPiAuthProvider: undefined,
    })).toEqual({
      customEndpoint: { api: 'anthropic-messages' },
      piAuthProvider: 'anthropic',
    })
  })

  it('returns no customEndpoint for a standard preset, passing through the fallback piAuth', () => {
    expect(resolveCustomEndpointPayload({
      activePreset: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      customApi: 'openai-completions',
      brandedOpenAiCompatPresets: BRANDED,
      fallbackPiAuthProvider: 'openrouter',
    })).toEqual({
      customEndpoint: undefined,
      piAuthProvider: 'openrouter',
    })
  })

  it('treats branded preset with empty URL as non-custom (no customEndpoint)', () => {
    expect(resolveCustomEndpointPayload({
      activePreset: 'manifest',
      baseUrl: '',
      customApi: 'openai-completions',
      brandedOpenAiCompatPresets: BRANDED,
      fallbackPiAuthProvider: undefined,
    })).toEqual({
      customEndpoint: undefined,
      piAuthProvider: undefined,
    })
  })
})

describe('the key when another provider is chosen', () => {
  it('is not sent to the next provider, but stays for a custom endpoint', () => {
    expect(keyForNextPreset('a key of DeepSeek', 'openai')).toBe('')
    expect(keyForNextPreset('a key of DeepSeek', 'custom')).toBe('a key of DeepSeek')
  })

  it('is the saved one again when the edited connection goes back to its own provider', () => {
    const saved = { preset: 'requesty' as const, key: 'rq-live••••••••1234' }
    expect(keyForNextPreset(saved.key, 'sambanova', saved)).toBe('')
    expect(keyForNextPreset('typed for SambaNova', 'requesty', saved)).toBe(saved.key)
    expect(keyForNextPreset(saved.key, 'custom', saved)).toBe(saved.key)
  })
})
