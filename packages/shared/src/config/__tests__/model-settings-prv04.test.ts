import { describe, expect, it } from 'bun:test'
import {
  priceBilledTokens,
  profileModelPrices,
  profileModelSettingsForm,
  profileModelSettingsFromForm,
} from '../profile-settings.ts'
import {
  THINKING_LEVELS,
  THINKING_LEVEL_IDS,
  THINKING_TO_EFFORT,
  getThinkingTokens,
  normalizeThinkingLevel,
  supportsMinimalReasoning,
  thinkingLevelsForModel,
} from '../../agent/thinking-levels.ts'
import { THINKING_TO_PI } from '../../agent/backend/pi/constants.ts'
import { createRequestRateLimiter } from '../../agent/core/request-rate-limit.ts'
import { StoredConfigSchema } from '../validators.ts'
import en from '../../i18n/locales/en.json'

describe('PRV-04 thinking levels', () => {
  it('adds Minimal and labels off as None', () => {
    expect(THINKING_LEVEL_IDS).toEqual(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
    expect((en as Record<string, string>)['thinking.off']).toBe('None')
    expect((en as Record<string, string>)['thinking.minimal']).toBe('Minimal')
    expect(normalizeThinkingLevel('minimal')).toBe('minimal')
    // Pi sends it as is (and clamps it on models without it); Claude has no minimal: its lowest effort
    expect(THINKING_TO_PI.minimal).toBe('minimal')
    expect(THINKING_TO_EFFORT.minimal).toBe('low')
    expect(getThinkingTokens('minimal', 'claude-sonnet-4-6')).toBe(1024)
  })

  it('offers Minimal only for models that take it', () => {
    const ids = (model: Parameters<typeof thinkingLevelsForModel>[0]) => thinkingLevelsForModel(model).map(l => l.id)
    expect(ids('pi/gpt-5')).toContain('minimal')
    expect(ids('openai/gpt-5-nano')).toContain('minimal')
    expect(ids('pi/gemini-3.5-flash')).toContain('minimal')
    expect(ids('pi/gpt-5.5')).not.toContain('minimal')
    expect(ids('claude-opus-5-5')).not.toContain('minimal')
    expect(ids(undefined)).not.toContain('minimal')
    // The catalog flag wins over the id
    expect(ids({ id: 'custom-model', supportsMinimalReasoning: true })).toContain('minimal')
    expect(ids({ id: 'pi/gpt-5', supportsMinimalReasoning: false })).not.toContain('minimal')
    expect(supportsMinimalReasoning({ id: 'pi/gpt-5', supportsThinking: false })).toBe(false)
    expect(thinkingLevelsForModel('pi/gpt-5')).toBe(THINKING_LEVELS)
  })

  it('stored configs accept minimal as a profile effort and a default', () => {
    const parsed = StoredConfigSchema.safeParse({
      workspaces: [], activeWorkspaceId: null, activeSessionId: null,
      llmConnections: [{ slug: 'p', name: 'P', providerType: 'pi', authType: 'api_key', createdAt: 1, modelSettings: { reasoningEffort: 'minimal' } }],
    })
    expect(parsed.success).toBe(true)
  })
})

describe('PRV-04 custom prices', () => {
  it('uses the profile prices only when it sets one, empty ones at 0', () => {
    expect(profileModelPrices(undefined)).toBeUndefined()
    expect(profileModelPrices({ customModelInfo: { maxTokens: 10 } })).toBeUndefined()
    expect(profileModelPrices({ customModelInfo: { inputPrice: 3, outputPrice: 15 } })).toEqual({ input: 3, output: 15, cacheReads: 0, cacheWrites: 0 })
  })

  it('prices the billed tokens per million', () => {
    const cost = priceBilledTokens({ input: 1_000_000, output: 500_000, cacheRead: 2_000_000, cacheWrite: 100_000 }, { input: 3, output: 15, cacheReads: 0.3, cacheWrites: 3.75 })
    expect(cost).toBeCloseTo(3 + 7.5 + 0.6 + 0.375, 10)
  })
})

describe('PRV-04 Model Settings form', () => {
  it('round-trips a profile\'s settings and keeps its reasoning effort', () => {
    const settings = {
      reasoningEffort: 'minimal' as const,
      verbosity: 'low' as const,
      temperature: 0.4,
      rateLimitSeconds: 10,
      consecutiveMistakeLimit: 3,
      customModelInfo: { maxTokens: 4096, contextWindow: 64000, supportsImages: true, inputPrice: 1, outputPrice: 2, cacheReadsPrice: 0.1, cacheWritesPrice: 1.25 },
    }
    const form = profileModelSettingsForm(settings)
    expect(form.useCustomTemperature).toBe(true)
    expect(form.rateLimitSeconds).toBe('10')
    expect(profileModelSettingsFromForm(form, 'minimal')).toEqual({ ok: true, settings })
  })

  it('leaves empty fields unset and an empty form stores nothing', () => {
    expect(profileModelSettingsFromForm(profileModelSettingsForm(undefined), undefined)).toEqual({ ok: true, settings: undefined })
    const form = { ...profileModelSettingsForm(undefined), consecutiveMistakeLimit: '0' }
    expect(profileModelSettingsFromForm(form, undefined)).toEqual({ ok: true, settings: { consecutiveMistakeLimit: 0 } })
  })

  it('names the first field that is not a usable number', () => {
    const base = profileModelSettingsForm(undefined)
    expect(profileModelSettingsFromForm({ ...base, rateLimitSeconds: '-1' }, undefined)).toEqual({ ok: false, error: { field: 'rateLimitSeconds', needs: 'number' } })
    expect(profileModelSettingsFromForm({ ...base, consecutiveMistakeLimit: '1.5' }, undefined)).toEqual({ ok: false, error: { field: 'consecutiveMistakeLimit', needs: 'whole' } })
    expect(profileModelSettingsFromForm({ ...base, useCustomTemperature: true, temperature: '3' }, undefined)).toEqual({ ok: false, error: { field: 'temperature', needs: 'number' } })
    expect(profileModelSettingsFromForm({ ...base, contextWindow: '0' }, undefined)).toEqual({ ok: false, error: { field: 'contextWindow', needs: 'tokens', min: 4096, max: 100_000_000 } })
    expect(profileModelSettingsFromForm({ ...base, outputPrice: 'abc' }, undefined)).toEqual({ ok: false, error: { field: 'outputPrice', needs: 'number' } })
  })
})

describe('PRV-04 request rate limiter', () => {
  it('spaces request starts by the limit, from the recorded start', async () => {
    let clock = 1000
    const limiter = createRequestRateLimiter(() => 0.05, () => clock)
    await limiter.wait()
    clock += 10
    const t0 = Date.now()
    await limiter.wait()
    // 50 ms limit, 10 ms passed on the fake clock: about 40 ms of real waiting
    expect(Date.now() - t0).toBeGreaterThanOrEqual(35)
  })

  it('can let the caller record the start (Claude)', async () => {
    const limiter = createRequestRateLimiter(() => 0.05)
    await limiter.wait(undefined, false)
    const t0 = Date.now()
    await limiter.wait(undefined, false)
    expect(Date.now() - t0).toBeLessThan(30)
    limiter.markStart()
    await limiter.wait(undefined, false)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(45)
  })
})
