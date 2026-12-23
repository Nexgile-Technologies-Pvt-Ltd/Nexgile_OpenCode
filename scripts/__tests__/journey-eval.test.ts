/** The flags and the model settings of `bun run eval:journey`; the run itself needs Docker and a paid model. */
import { describe, expect, it } from 'bun:test'
import { modelEnv, parseJourneyFlags } from '../journey-eval.ts'

describe('eval:journey', () => {
  it('reads one scenario and its flags', () => {
    expect(parseJourneyFlags([], ['discount-codes'])).toEqual({ scenario: 'discount-codes', baseline: false, headed: false, help: false })
    expect(parseJourneyFlags(['other', '--baseline', '--headed'], ['discount-codes', 'other'])).toEqual({ scenario: 'other', baseline: true, headed: true, help: false })
    expect(parseJourneyFlags(['-h'], []).help).toBe(true)
  })

  it('refuses what it does not know', () => {
    expect(() => parseJourneyFlags(['nope'], ['discount-codes'])).toThrow('there is discount-codes')
    expect(() => parseJourneyFlags(['--fast'], ['discount-codes'])).toThrow('--fast')
    expect(() => parseJourneyFlags(['a', 'b'], ['a', 'b'])).toThrow('one scenario')
  })

  it("takes the suite's own model settings first, then DeepSeek's key, and nothing without a key", () => {
    expect(modelEnv({ NEXGILE_E2E_MODEL_PROVIDER: 'openai', NEXGILE_E2E_MODEL_API_KEY: 'k1', DEEPSEEK_API_KEY: 'k2' })).toEqual({ NEXGILE_E2E_MODEL_PROVIDER: 'openai', NEXGILE_E2E_MODEL_API_KEY: 'k1' })
    expect(modelEnv({ DEEPSEEK_API_KEY: 'k2' })).toEqual({ NEXGILE_E2E_MODEL_PROVIDER: 'deepseek', NEXGILE_E2E_MODEL_API_KEY: 'k2' })
    // DeepSeek's key is no key of another provider
    expect(modelEnv({ NEXGILE_E2E_MODEL_PROVIDER: 'openai', DEEPSEEK_API_KEY: 'k2' })).toBeNull()
    expect(modelEnv({})).toBeNull()
  })
})
