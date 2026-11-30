/**
 * OPS-16 step 5 without a database: the gate of the first sign-in (the order of `cloud.signup`, then
 * `cloud.beta_allowlist`, then a verified email on the allow-list), the stored form of entries, and the domain of an
 * address. The queries themselves run in test/flags.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { Tx } from '@nexgile/db'
import type { FlagKey } from '@nexgile/platform-client'
import { BetaChangeError, betaSignupGate, emailDomain, normaliseAllowlistValue } from '../allowlist.ts'

function flags(off: FlagKey[], on: FlagKey[] = []) {
  return { isEnabled: (key: FlagKey) => (off.includes(key) ? false : on.includes(key) ? true : key !== 'cloud.beta_allowlist') }
}

/** A transaction that answers the allow-list check with `allowed` and records what it was asked. */
function fakeTx(allowed: boolean) {
  const asked: Array<{ name: string; values: unknown[] }> = []
  const tx = {
    named: (name: string) => async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      asked.push({ name, values })
      return [{ allowed }]
    },
  } as unknown as Tx
  return { tx, asked }
}

const NOW = new Date('2026-11-30T10:00:00Z')

describe('betaSignupGate', () => {
  test('cloud.signup off: signup_closed, before anything else and without a query', async () => {
    const { tx, asked } = fakeTx(true)
    expect(await betaSignupGate(flags(['cloud.signup'], ['cloud.beta_allowlist'])).decide(tx, { email: 'ana@acme.test', emailVerified: true }, NOW)).toBe('signup_closed')
    expect(asked).toEqual([])
  })

  test('cloud.beta_allowlist off (the default): anyone may make an account, without a query', async () => {
    const { tx, asked } = fakeTx(false)
    expect(await betaSignupGate(flags([])).decide(tx, { email: null, emailVerified: false }, NOW)).toBe('allow')
    expect(asked).toEqual([])
  })

  test('cloud.beta_allowlist on: an unverified or missing email is not_in_beta without a query; a verified one is checked', async () => {
    const gate = betaSignupGate(flags([], ['cloud.beta_allowlist']))
    const none = fakeTx(true)
    expect(await gate.decide(none.tx, { email: null, emailVerified: true }, NOW)).toBe('not_in_beta')
    expect(await gate.decide(none.tx, { email: 'ana@acme.test', emailVerified: false }, NOW)).toBe('not_in_beta')
    expect(none.asked).toEqual([])
    const listed = fakeTx(true)
    expect(await gate.decide(listed.tx, { email: ' Ana@Acme.TEST ', emailVerified: true }, NOW)).toBe('allow')
    expect(listed.asked).toEqual([{ name: 'beta.allowlist_check', values: ['ana@acme.test', 'acme.test', 'ana@acme.test', NOW] }])
    const unlisted = fakeTx(false)
    expect(await gate.decide(unlisted.tx, { email: 'bob@other.test', emailVerified: true }, NOW)).toBe('not_in_beta')
  })
})

describe('entries', () => {
  test('emailDomain: lower case, the part after the last @, null without one', () => {
    expect(emailDomain('Ana@Acme.Test')).toBe('acme.test')
    expect(emailDomain('"a@b"@c.test')).toBe('c.test')
    expect(emailDomain('nobody')).toBeNull()
    expect(emailDomain('@acme.test')).toBeNull()
    expect(emailDomain('ana@')).toBeNull()
  })

  test('normaliseAllowlistValue: emails and domains in lower case, a leading @ dropped; anything else refused', () => {
    expect(normaliseAllowlistValue('email', ' Ana@Acme.Test ')).toBe('ana@acme.test')
    expect(normaliseAllowlistValue('domain', '@Acme.Test')).toBe('acme.test')
    expect(normaliseAllowlistValue('domain', 'eu.acme.test')).toBe('eu.acme.test')
    for (const [kind, value] of [
      ['email', 'not-an-email'],
      ['email', 'ana@localhost'],
      ['email', `${'a'.repeat(250)}@b.test`],
      ['domain', 'acme'],
      ['domain', 'ana@acme.test'],
      ['domain', '-acme.test'],
    ] as const) {
      expect(() => normaliseAllowlistValue(kind, value)).toThrow(BetaChangeError)
    }
  })
})
