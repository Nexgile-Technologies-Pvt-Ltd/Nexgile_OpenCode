/**
 * WEB-05: a call the cloud gateway refused because a kill switch is off (OPS-16) carries `FEATURE_DISABLED` as its
 * error's `code` (WsRpcClient sets it from the refusal), and the composers show `web.flags.disabled` for it. A
 * viewer's change refused by RUN-10's guard carries `FORBIDDEN_ROLE`, which the web host announces itself.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json'
import { FEATURE_DISABLED_CODE, FEATURE_DISABLED_KEY, FORBIDDEN_ROLE_CODE, isFeatureDisabled, isForbiddenRole } from '../feature-disabled'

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

describe('isForbiddenRole', () => {
  test('an error whose code is FORBIDDEN_ROLE, as the client raises the runner’s refusal', () => {
    expect(isForbiddenRole(Object.assign(new Error('Viewers cannot do this.'), { code: FORBIDDEN_ROLE_CODE }))).toBe(true)
    expect(isForbiddenRole({ code: 'FORBIDDEN_ROLE' })).toBe(true)
  })

  test('anything else is not: FEATURE_DISABLED, the platform’s lower-case code, the words alone, nothing', () => {
    expect(isForbiddenRole(Object.assign(new Error('x'), { code: FEATURE_DISABLED_CODE }))).toBe(false)
    expect(isForbiddenRole({ code: 'forbidden_role' })).toBe(false)
    expect(isForbiddenRole(new Error('FORBIDDEN_ROLE'))).toBe(false)
    expect(isForbiddenRole('FORBIDDEN_ROLE')).toBe(false)
    expect(isForbiddenRole(null)).toBe(false)
    expect(isForbiddenRole(undefined)).toBe(false)
  })
})
