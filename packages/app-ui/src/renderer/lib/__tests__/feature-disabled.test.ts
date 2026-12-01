/**
 * WEB-05: a call the cloud gateway refused because a kill switch is off (OPS-16) carries `FEATURE_DISABLED` as its
 * error's `code` (WsRpcClient sets it from the refusal), and the composers show `web.flags.disabled` for it.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json'
import { FEATURE_DISABLED_CODE, FEATURE_DISABLED_KEY, isFeatureDisabled } from '../feature-disabled'

describe('isFeatureDisabled', () => {
  test('an error whose code is FEATURE_DISABLED, as the client raises a gateway refusal', () => {
    const refused = Object.assign(new Error('This feature is turned off for now.'), { code: FEATURE_DISABLED_CODE })
    expect(isFeatureDisabled(refused)).toBe(true)
    expect(isFeatureDisabled({ code: 'FEATURE_DISABLED' })).toBe(true)
  })

  test('anything else is not: other codes, the words alone, the platform’s lower-case code, nothing', () => {
    expect(isFeatureDisabled(new Error('This feature is turned off for now.'))).toBe(false)
    expect(isFeatureDisabled(Object.assign(new Error('x'), { code: 'FORBIDDEN_ROLE' }))).toBe(false)
    expect(isFeatureDisabled({ code: 'feature_disabled' })).toBe(false)
    expect(isFeatureDisabled('FEATURE_DISABLED')).toBe(false)
    expect(isFeatureDisabled(null)).toBe(false)
    expect(isFeatureDisabled(undefined)).toBe(false)
  })

  test('the toast’s key is in the English catalogue', () => {
    expect((en as Record<string, string>)[FEATURE_DISABLED_KEY]).toBe('This feature is turned off for now.')
  })
})
