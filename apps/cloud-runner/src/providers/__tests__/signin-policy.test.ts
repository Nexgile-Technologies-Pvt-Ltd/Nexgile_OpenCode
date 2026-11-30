/**
 * RUN-11 step 2: every sign-in is off until the terms review allows it, the `cloud.signin` kill switch turns them
 * all off, and a test build may turn some on.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { resetDisabledFeatures, setDisabledFeatures } from '../../disabled-features.ts'
import {
  CLOUD_SIGNIN_POLICY,
  enabledSignIns,
  isSignInOffered,
  parseTestSignIns,
  setTestEnabledSignIns,
  SIGNIN_FEATURE,
  SIGNIN_KIND,
  SIGNIN_NOT_OFFERED_MESSAGE,
  TEST_SIGNINS_ENV,
} from '../signin-policy.ts'

afterEach(() => {
  resetDisabledFeatures()
  setTestEnabledSignIns([])
})

describe('CLOUD_SIGNIN_POLICY', () => {
  it('has every sign-in off and unreviewed until the terms review allows it', () => {
    expect(CLOUD_SIGNIN_POLICY).toEqual({
      claude_subscription: { enabled: false, reviewed: null },
      chatgpt: { enabled: false, reviewed: null },
      copilot: { enabled: false, reviewed: null },
    })
    expect(Object.isFrozen(CLOUD_SIGNIN_POLICY)).toBe(true)
    expect(Object.isFrozen(CLOUD_SIGNIN_POLICY.copilot)).toBe(true)
    expect(Object.values(SIGNIN_KIND).sort()).toEqual(['chatgpt', 'claude', 'copilot'])
    expect(enabledSignIns()).toEqual(new Set())
    expect(SIGNIN_NOT_OFFERED_MESSAGE).toBe('This sign-in is not available in the cloud yet. Use an API key.')
  })

  it('offers an enabled entry, and nothing while cloud.signin is switched off', () => {
    const policy = { ...CLOUD_SIGNIN_POLICY, chatgpt: { enabled: true, reviewed: '2026-12-01' } }
    expect(enabledSignIns(policy, false)).toEqual(new Set(['chatgpt']))
    expect(enabledSignIns(policy, true)).toEqual(new Set())
    setTestEnabledSignIns(['claude', 'copilot'])
    expect(enabledSignIns()).toEqual(new Set(['claude', 'copilot']))
    expect(isSignInOffered('claude')).toBe(true)
    expect(isSignInOffered('chatgpt')).toBe(false)
    setDisabledFeatures([SIGNIN_FEATURE])
    expect(enabledSignIns()).toEqual(new Set())
    expect(isSignInOffered('claude')).toBe(false)
    setDisabledFeatures([])
    expect(isSignInOffered('claude')).toBe(true)
  })
})

describe(TEST_SIGNINS_ENV, () => {
  it('reads a comma list of sign-ins, and refuses an unknown name', () => {
    expect(parseTestSignIns(undefined)).toEqual([])
    expect(parseTestSignIns(' claude , copilot,claude ,')).toEqual(['claude', 'copilot'])
    expect(() => parseTestSignIns('claude,gemini')).toThrow('"gemini" is not claude, chatgpt or copilot')
    expect(() => parseTestSignIns('CLAUDE')).toThrow('is not claude')
  })
})
