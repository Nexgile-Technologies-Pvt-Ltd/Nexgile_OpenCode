/** Which keys the steps of a package name (STP-1), and what does not go together in one of them. */
import { describe, expect, test } from 'bun:test'
import { keysOfPackage, protectProblemsOf } from '../index.ts'
import { fixture, fixtureNames } from './fixtures.ts'

describe('the keys of a package', () => {
  test('each with what it is for, also those beside the first one', () => {
    const all = keysOfPackage(fixture('salaries')).map(({ workflow, step, key, purpose, way }) => `${workflow}/${step}: ${key} ${purpose} ${way}`)
    expect(all).toEqual(expect.arrayContaining([
      'take-salaries/open: salary-pgp lock openpgp', 'take-salaries/open: provider-pgp sign openpgp',
      'take-salaries/for-bank: bank-pgp lock openpgp', 'take-salaries/for-bank: audit-pgp lock openpgp', 'take-salaries/for-bank: salary-pgp sign openpgp',
      'take-salaries/sign: our-signature sign ed25519', 'take-receipt/is-right: bank-signature sign hmac-sha256', 'take-receipt/open: bank-box lock aes-256-gcm',
    ]))
    expect(new Set(all).size).toBe(all.length)
  })
  test('a package without such a step has none', () => {
    for (const name of fixtureNames.filter((one) => one !== 'salaries')) expect([name, keysOfPackage(fixture(name))]).toEqual([name, []])
  })
})

test('what does not go together in a step is said in the words of the check, also outside of a package', () => {
  const step = { do: 'encrypt', way: 'aes-256-gcm', key: 'our-key', value: '${input}' }
  expect(protectProblemsOf(step)).toEqual([])
  expect(protectProblemsOf({ ...step, way: 'ed25519' })).toEqual([expect.stringContaining('"ed25519" signs, and encrypts nothing.')])
  expect(protectProblemsOf({ ...step, sign_with: 'a', more_keys: ['b'] })).toHaveLength(2)
  expect(protectProblemsOf({ ...step, key: 'Not a name' }).length).toBeGreaterThan(0)
  expect(protectProblemsOf({ ...step, password: 'x' }).length).toBeGreaterThan(0)
  expect(protectProblemsOf(null).length).toBeGreaterThan(0)
})
