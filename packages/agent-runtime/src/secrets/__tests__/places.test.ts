/** What the settings may name as the place of a secret. */
import { expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { referenceOf, secretPlace } from '../index.ts'

test('each place becomes a source and a reference, and a file is looked for beside the settings', () => {
  const of = (place: unknown) => {
    const read = secretPlace.parse(place)
    return read === 'stored' ? read : referenceOf(read, '/etc/agents')
  }
  expect(of('stored')).toBe('stored')
  expect(of({ env: 'FINANCE_LEDGER' })).toEqual({ source: 'environment', reference: 'FINANCE_LEDGER' })
  expect(of({ file: 'keys/ledger' })).toEqual({ source: 'file', reference: resolve('/etc/agents/keys/ledger') })
  expect(of({ file: '/run/secrets/ledger' })).toEqual({ source: 'file', reference: resolve('/run/secrets/ledger') })
  expect(of({ vault: 'secret/data/finance/ledger#a.b-c' })).toEqual({ source: 'vault', reference: 'secret/data/finance/ledger#a.b-c' })
  expect(of({ aws: 'finance/ledger' })).toEqual({ source: 'aws', reference: 'finance/ledger' })
  expect(of({ aws: 'finance/ledger#key' })).toEqual({ source: 'aws', reference: 'finance/ledger#key' })
  expect(of({ azure: 'finance-ledger' })).toEqual({ source: 'azure', reference: 'finance-ledger' })
})

test('a value, two places, and a path that leads elsewhere are refused', () => {
  const wrong = [
    'a-password', '', null, {}, { stored: true }, { gcp: 'x' }, { env: 'A', file: 'b' }, { env: 'A B' }, { file: '' },
    ...['secret/data/finance/ledger', 'secret/data/finance/../hr/payroll#key', 'secret/%2e%2e/hr#key', 'secret/x?version=1#key', 'secret/x#', 'secret/x#a#b', '/secret/x#key', 'secret//x#key', `x#${'y'.repeat(201)}`].map((vault) => ({ vault })),
    ...['finance/ledger key', 'arn:aws:secretsmanager:eu-central-1:1:secret:finance/x', 'x#', '#key', 'x'.repeat(513)].map((aws) => ({ aws })),
    ...['finance-ledger/versions', 'finance_ledger', 'finance-ledger#key', ''].map((azure) => ({ azure })),
  ]
  for (const place of wrong) expect([place, secretPlace.safeParse(place).success]).toEqual([place, false])
  expect(secretPlace.safeParse('a-password').error!.message).not.toContain('a-password')
})
