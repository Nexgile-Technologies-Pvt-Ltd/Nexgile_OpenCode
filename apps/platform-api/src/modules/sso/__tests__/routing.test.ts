/**
 * PLT-18 M2: which domain an email leads to (sign-in.ts `emailDomainOf`), the first step of routing a sign-in to an
 * organisation's provider; the lookup of the verified domain itself is in sso-oidc.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { emailDomainOf, ssoCallbackUrl } from '../sign-in.ts'

describe('emailDomainOf', () => {
  test('the part after the last @, in lower case, without a final dot', () => {
    expect(emailDomainOf('Dev@Acme.TEST')).toBe('acme.test')
    expect(emailDomainOf('dev@eu.acme.test.')).toBe('eu.acme.test')
    expect(emailDomainOf('"a@b"@acme.test')).toBe('acme.test')
  })

  test('nothing for what is not an email with a domain', () => {
    for (const value of [null, undefined, '', 'dev', '@acme.test', 'dev@', 'dev@localhost', 'dev@acme_test.test', 'dev@acme.test/x', `dev@${'a'.repeat(254)}.test`]) {
      expect(emailDomainOf(value)).toBeNull()
    }
  })
})

test('the callback of every organisation provider is one URL', () => {
  expect(ssoCallbackUrl('https://app.nexgile.test')).toBe('https://app.nexgile.test/api/v1/auth/sso/oidc/callback')
})
