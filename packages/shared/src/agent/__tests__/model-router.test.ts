import { describe, expect, it } from 'bun:test'
import { ANTHROPIC_MODELS, getModelDisplayName } from '../../config/models.ts'
import { resolveModelForProvider } from '../backend/factory.ts'
import {
  AUTO_MODEL_ID,
  isAutoModel,
  modelBeside,
  modelCapabilityRank,
  resolveAutoModelTiers,
  routeTurnModel,
  tierForDemand,
  withoutAutoModel,
  type RoutableConnection,
} from '../model-router.ts'

const anthropic: RoutableConnection = { providerType: 'anthropic', models: ANTHROPIC_MODELS, defaultModel: 'claude-opus-5-6' }
const custom = (models: string[], extra: Partial<RoutableConnection> = {}): RoutableConnection =>
  ({ providerType: 'pi_compat', models, defaultModel: models[0], customEndpoint: { api: 'openai-completions' }, ...extra })

describe('Auto model id', () => {
  it('is recognised and resolves to the connection default everywhere a real model is needed', () => {
    expect(isAutoModel(AUTO_MODEL_ID)).toBe(true)
    expect(isAutoModel('claude-opus-5-5')).toBe(false)
    expect(withoutAutoModel(AUTO_MODEL_ID)).toBeUndefined()
    expect(resolveModelForProvider('anthropic', AUTO_MODEL_ID, { defaultModel: 'claude-sonnet-5-5' } as never)).toBe('claude-sonnet-5-5')
    expect(resolveModelForProvider('pi', AUTO_MODEL_ID, { defaultModel: 'fake-pro', models: ['fake-pro', 'fake-mini'] } as never)).toBe('fake-pro')
    expect(getModelDisplayName(AUTO_MODEL_ID)).toBe('Auto')
  })
})

describe('modelCapabilityRank', () => {
  it('reads the size class from the name', () => {
    expect(modelCapabilityRank('claude-haiku-5-5')).toBe(1)
    expect(modelCapabilityRank('gpt-5-mini')).toBe(1)
    expect(modelCapabilityRank('gemini-2.5-flash')).toBe(1)
    expect(modelCapabilityRank('claude-sonnet-5-5')).toBe(2)
    expect(modelCapabilityRank('gemini-2.5-pro')).toBe(3)
    expect(modelCapabilityRank('claude-fable-5-1')).toBe(4)
    expect(modelCapabilityRank('llama-3.1-8b')).toBe(1)
    expect(modelCapabilityRank('qwen-72b')).toBe(3)
    // Google's names since Gemini 4: Helium and Hydrogen are mid-sized, Neon and up are large.
    expect(modelCapabilityRank('gemini-helium')).toBe(2)
    expect(modelCapabilityRank('gemini-4-hydrogen')).toBe(2)
    expect(modelCapabilityRank('gemini-4-neon')).toBe(3)
    // "gemini" is not "mini"
    expect(modelCapabilityRank('gemini-exp')).toBeUndefined()
  })
})

describe('resolveAutoModelTiers', () => {
  it('uses Haiku, the newest Sonnet and the default for Anthropic', () => {
    expect(resolveAutoModelTiers(anthropic)).toEqual({ fast: 'claude-haiku-5-5', balanced: 'claude-sonnet-5-6', strong: 'claude-opus-5-6' })
  })

  it('never goes above the default model the user picked', () => {
    expect(resolveAutoModelTiers({ ...anthropic, defaultModel: 'claude-sonnet-5-5' })?.strong).toBe('claude-sonnet-5-5')
  })

  it('uses the small and the large model of a custom endpoint', () => {
    expect(resolveAutoModelTiers(custom(['fake-pro', 'fake-mini']))).toEqual({ fast: 'fake-mini', balanced: null, strong: 'fake-pro' })
    // A small default with a larger model listed: the larger one does the hard work.
    expect(resolveAutoModelTiers(custom(['fake-mini', 'fake-pro']))).toEqual({ fast: 'fake-mini', balanced: null, strong: 'fake-pro' })
    // Unnamed sizes follow the documented order: first is the default, last the utility model.
    expect(resolveAutoModelTiers(custom(['llama3', 'qwen2']))).toEqual({ fast: 'qwen2', balanced: null, strong: 'llama3' })
  })

  it('follows the Best / Balanced / Fast picks of a Pi connection', () => {
    expect(resolveAutoModelTiers({ providerType: 'pi', piAuthProvider: 'openrouter', modelSelectionMode: 'userDefined3Tier', models: ['pi/a-best', 'pi/b-mid', 'pi/c-fast'], defaultModel: 'pi/a-best' }))
      .toEqual({ strong: 'pi/a-best', balanced: 'pi/b-mid', fast: 'pi/c-fast' })
  })

  it('has nothing to choose with a single model', () => {
    expect(resolveAutoModelTiers(custom(['only-model']))).toBeNull()
    expect(resolveAutoModelTiers(custom(['m', 'm']))).toBeNull()
  })

  it('prefers models that read images when the message has some', () => {
    const conn = custom(['big-pro', 'small-mini'], { models: [{ id: 'big-pro', name: 'big-pro', shortName: 'big', description: '', provider: 'pi', contextWindow: 1, supportsImages: true }, 'small-mini'] })
    expect(resolveAutoModelTiers(conn, { needsImages: true })).toBeNull()
    expect(routeTurnModel(conn, { demand: 0, source: 'heuristic' }, { needsImages: true })?.model).toBe('big-pro')
  })
})

describe('routeTurnModel', () => {
  it('maps demand to a tier', () => {
    expect([0, 1, 2, 3].map(d => tierForDemand(d as 0 | 1 | 2 | 3))).toEqual(['fast', 'balanced', 'strong', 'strong'])
  })

  it('routes simple turns to the fast model and complex ones to the strongest', () => {
    expect(routeTurnModel(anthropic, { demand: 0, source: 'heuristic', reasons: ['small-talk'] }))
      .toEqual({ model: 'claude-haiku-5-5', tier: 'fast', source: 'heuristic', reasons: ['small-talk'] })
    expect(routeTurnModel(anthropic, { demand: 1, source: 'decision' })?.model).toBe('claude-sonnet-5-6')
    expect(routeTurnModel(anthropic, { demand: 3, source: 'decision' })?.model).toBe('claude-opus-5-6')
  })

  it('sends balanced turns to the strong model when there is no mid-sized one', () => {
    expect(routeTurnModel(custom(['fake-pro', 'fake-mini']), { demand: 1, source: 'heuristic' })).toMatchObject({ model: 'fake-pro', tier: 'balanced' })
  })

  it('falls back to the only model', () => {
    expect(routeTurnModel(custom(['only-model']), { demand: 0, source: 'heuristic' })).toEqual({ model: 'only-model', tier: 'strong', source: 'single' })
    expect(routeTurnModel({ providerType: 'pi_compat', models: [] }, { demand: 0, source: 'heuristic' })).toBeNull()
  })
})

/** CWK-3: whoever checks the work is asked with another model than the one that wrote it, where there is one that can judge it. */
describe('modelBeside', () => {
  it('is the strong model for a builder on the mid-sized one, and the mid-sized one for a builder on the strong one', () => {
    expect(modelBeside(anthropic, 'claude-sonnet-5-6')).toBe('claude-opus-5-6')
    expect(modelBeside(anthropic, 'claude-opus-5-6')).toBe('claude-sonnet-5-6')
    expect(modelBeside(anthropic, 'claude-haiku-5-5')).toBe('claude-opus-5-6')
    expect(modelBeside(anthropic, undefined)).toBe('claude-opus-5-6')
  })

  it('is never a small one, nor one whose size nobody knows: then the builder\'s own is asked', () => {
    expect(modelBeside(custom(['fake-pro', 'fake-mini']), 'fake-pro')).toBeUndefined()
    expect(modelBeside(custom(['fake-pro', 'fake-mini']), 'fake-mini')).toBe('fake-pro')
    expect(modelBeside(custom(['fake-pro', 'something', 'fake-mini']), 'fake-pro')).toBeUndefined()
  })

  it('is another one of at least that size when the connection names no family, the strongest and newest first', () => {
    expect(modelBeside(custom(['vendor-pro-2', 'other-pro-3', 'other-pro-4', 'fake-mini']), 'vendor-pro-2')).toBe('other-pro-4')
  })

  it('is none on a connection of one model or of none', () => {
    expect(modelBeside(custom(['only-model']), 'only-model')).toBeUndefined()
    expect(modelBeside({ providerType: 'pi_compat', models: [] }, undefined)).toBeUndefined()
  })
})
