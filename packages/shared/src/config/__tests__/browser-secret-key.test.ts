import { describe, expect, test } from 'bun:test'
import en from '../../i18n/locales/en.json'
import { parseSecretRef } from '../browser-project-file'
import { CLOUD_SECRET_KEY_MAX, cloudSecretKeyFor, isCloudSecretKey } from '../browser-secret-key'

/** Every `secret:<key>` a text shows as an example. */
const examples = (text: string) => [...text.matchAll(/secret:([A-Za-z0-9._/-]*[A-Za-z0-9])/g)].map(match => match[1]!)

describe('the names of test accounts the cloud can keep', () => {
  test('letters, digits, dots, dashes and underscores, at most 100', () => {
    for (const key of ['staging-admin', 'a', 'Staging_1.otp', 'k'.repeat(CLOUD_SECRET_KEY_MAX)]) expect(isCloudSecretKey(key)).toBe(true)
    for (const key of ['', 'staging/admin', 'a b', 'naïve', 'k'.repeat(CLOUD_SECRET_KEY_MAX + 1)]) expect(isCloudSecretKey(key)).toBe(false)
  })

  test('the name to write instead can always be kept', () => {
    expect(cloudSecretKeyFor('staging/admin')).toBe('staging-admin')
    expect(cloudSecretKeyFor('qa/eu/shop_1')).toBe('qa-eu-shop_1')
    expect(isCloudSecretKey(cloudSecretKeyFor(`${'x/'.repeat(60)}y`))).toBe(true)
  })

  test('the examples of Settings > Browser and of a refused reference work in the cloud too (#1233)', () => {
    const refused = parseSecretRef('secret:', 'password')
    const shown = [...examples(en['settings.browser.testAccounts.none']), ...examples(refused.ok ? '' : refused.message)]
    expect(shown).toEqual(['staging-admin', 'staging-admin'])
    for (const key of shown) expect(isCloudSecretKey(key)).toBe(true)
  })
})
