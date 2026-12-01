/**
 * PLT-18 M2: from an organisation provider's claims to the person (attribute-map.ts): the default and mapped claims,
 * when the email counts as verified, what is refused as an email, and what a test shows the owner.
 */
import { describe, expect, test } from 'bun:test'
import { mapAttributes, testAttributes } from '../attribute-map.ts'

describe('mapAttributes', () => {
  test('email and name by default; the email in lower case; email_verified only beside the default claim', () => {
    expect(mapAttributes({ sub: 's', email: 'Dev@Acme.TEST', name: 'Dev One', email_verified: true }, {})).toEqual({ email: 'dev@acme.test', name: 'Dev One', emailVerified: true })
    expect(mapAttributes({ email: 'dev@acme.test' }, {})).toEqual({ email: 'dev@acme.test', name: null, emailVerified: false })
    expect(mapAttributes({ email: 'dev@acme.test', email_verified: 'true' }, {}).emailVerified).toBe(false)
  })

  test('mapped claims (Entra ID upn, a SAML attribute with several values); a mapped email is never "verified" by the claim', () => {
    const map = { email: 'upn', name: 'displayName' }
    expect(mapAttributes({ upn: 'Dev@Acme.test', displayName: 'Dev', email: 'other@x.test', email_verified: true }, map)).toEqual({ email: 'dev@acme.test', name: 'Dev', emailVerified: false })
    expect(mapAttributes({ mail: ['first@acme.test', 'second@acme.test'] }, { email: 'mail' }).email).toBe('first@acme.test')
  })

  test('no email: missing, empty, not a string, not an address, spaces or several @', () => {
    for (const claims of [{}, { email: '' }, { email: 42 }, { email: 'not-an-address' }, { email: 'a b@acme.test' }, { email: '@acme.test' }, { email: 'a@' }, { email: ['', 'x'] }]) {
      expect(mapAttributes(claims, {}).email).toBeNull()
    }
  })

  test('a long name is cut to 200 characters', () => {
    expect(mapAttributes({ email: 'a@acme.test', name: 'n'.repeat(500) }, {}).name).toHaveLength(200)
  })
})

describe('testAttributes', () => {
  test('every claim as text, without the protocol claims, at most 50 and 512 characters each', () => {
    const claims: Record<string, unknown> = { iss: 'https://idp', aud: 'c', exp: 1, iat: 1, nonce: 'n', at_hash: 'h', sub: 's', email: 'a@acme.test', email_verified: true, groups: ['a', 'b'], long: 'x'.repeat(600) }
    const shown = testAttributes(claims)
    expect(shown).toEqual({ sub: 's', email: 'a@acme.test', email_verified: 'true', groups: '["a","b"]', long: 'x'.repeat(512) })
    const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`c${i}`, i]))
    expect(Object.keys(testAttributes(many))).toHaveLength(50)
  })
})
