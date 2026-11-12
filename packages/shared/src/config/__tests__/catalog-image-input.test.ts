/**
 * Computer use issue #5 (Windows Server test report): a built-in provider's text-only model
 * (DeepSeek V4 Pro) must not be taken as seeing images. The Pi catalog says which models take images.
 */
import { describe, expect, it } from 'bun:test'
import { piModelAcceptsImages } from '../models-pi.ts'
import { catalogModelSupportsImages, modelSupportsImages, registerPiModelImageInputResolver } from '../llm-connections.ts'

describe('image input from the Pi catalog', () => {
  it('knows text-only and image models, with or without the pi/ prefix', () => {
    expect(piModelAcceptsImages('deepseek-v4-pro')).toBe(false)
    expect(piModelAcceptsImages('pi/deepseek-v4-pro', 'deepseek')).toBe(false)
    expect(piModelAcceptsImages('gpt-4o')).toBe(true)
    expect(piModelAcceptsImages('no-such-model-xyz')).toBeUndefined()
  })

  it('catalogModelSupportsImages answers for built-in Pi connections only', () => {
    registerPiModelImageInputResolver(piModelAcceptsImages)
    try {
      expect(catalogModelSupportsImages({ providerType: 'pi', piAuthProvider: 'deepseek' } as any, 'pi/deepseek-v4-pro')).toBe(false)
      expect(catalogModelSupportsImages({ providerType: 'pi' } as any, 'gpt-4o')).toBe(true)
      expect(catalogModelSupportsImages({ providerType: 'pi' } as any, 'no-such-model-xyz')).toBeUndefined()
      expect(catalogModelSupportsImages({ providerType: 'pi_compat' } as any, 'deepseek-v4-pro')).toBeUndefined()
    } finally {
      registerPiModelImageInputResolver(() => undefined)
    }
  })

  it('a resolver that throws means "unknown", not a failure', () => {
    registerPiModelImageInputResolver(() => { throw new Error('catalog unavailable') })
    try {
      expect(catalogModelSupportsImages({ providerType: 'pi' } as any, 'deepseek-v4-pro')).toBeUndefined()
    } finally {
      registerPiModelImageInputResolver(() => undefined)
    }
  })

  it('modelSupportsImages itself is unchanged (custom endpoints still say yes or no)', () => {
    expect(modelSupportsImages({ providerType: 'pi_compat', models: ['m'], customEndpoint: { supportsImages: false } } as any, 'm')).toBe(false)
  })
})
