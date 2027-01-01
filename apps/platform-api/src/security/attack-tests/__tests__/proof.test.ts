/** SCN-6: proof of ownership. A target must be a `.test` address the organisation owns, never a cloud's metadata service or an inner address. */
import { describe, expect, test } from 'bun:test'
import type { DomainTxtResolver } from '../../../modules/sso/dns.ts'
import type { TargetReach } from '../env.ts'
import { classifyResolved, DNS_PREFIX, FILE_PATH, isTestAddress, makeProofToken, mayBeTarget, proveOwnership } from '../proof.ts'

const TOKEN = 'nexgile-attack-test=abc123' // gitleaks:allow: a test value, not a secret (OPS-05)

function reach(opts: {
  resolve?: (host: string) => Promise<readonly string[]>
  file?: { status: number; text: string }
  txt?: string[][]
}): TargetReach {
  const txt: DomainTxtResolver = { resolveTxt: async () => opts.txt ?? [] }
  return {
    resolve: opts.resolve ?? (async () => ['93.184.216.34']),
    readText: async () => opts.file ?? { status: 404, text: '' },
    txt,
  }
}

describe('isTestAddress', () => {
  test('a name under .test is allowed, nothing else', () => {
    expect(isTestAddress('shop.acme.test')).toBe(true)
    expect(isTestAddress('acme.test')).toBe(true)
    expect(isTestAddress('shop.acme.com')).toBe(false)
    expect(isTestAddress('test')).toBe(false)
    expect(isTestAddress('10.0.0.1')).toBe(false)
    expect(isTestAddress('shop.testing')).toBe(false)
    expect(isTestAddress('evil.test.attacker.com')).toBe(false)
    expect(isTestAddress('')).toBe(false)
  })
})

describe('classifyResolved', () => {
  test('a cloud metadata address is told apart from any other inner address', () => {
    expect(classifyResolved(['169.254.169.254'])).toBe('cloud_metadata')
    for (const address of ['169.254.170.2', '169.254.170.23', '100.100.100.200', '168.63.129.16', 'fd00:ec2::254', 'fd00:ec2::23', 'fd20:ce::254']) expect(classifyResolved([address]), address).toBe('cloud_metadata')
  })
  test('loopback, private and link-local addresses are refused as inner', () => {
    expect(classifyResolved(['127.0.0.1'])).toBe('internal_address')
    expect(classifyResolved(['10.1.2.3'])).toBe('internal_address')
    expect(classifyResolved(['192.168.0.9'])).toBe('internal_address')
    expect(classifyResolved(['::1'])).toBe('internal_address')
  })
  test('a public address may be reached', () => {
    expect(classifyResolved(['93.184.216.34'])).toBeNull()
  })
  test('one bad address among good ones refuses the whole name', () => {
    expect(classifyResolved(['93.184.216.34', '169.254.169.254'])).toBe('cloud_metadata')
    expect(classifyResolved(['93.184.216.34', '10.0.0.1'])).toBe('internal_address')
  })
})

describe('mayBeTarget', () => {
  const allowed = ['staging.example.org']
  test('a name under .test always, and at or below a domain that whoever runs the installation allowed', () => {
    for (const name of ['shop.acme.test', 'staging.example.org', 'Shop.Staging.Example.Org', 'a.b.staging.example.org']) expect([name, mayBeTarget(name, allowed)]).toEqual([name, true])
  })
  test('nothing else, however near it looks', () => {
    for (const name of ['example.org', 'shop.example.org', 'evilstaging.example.org', 'staging.example.org.evil.net', 'staging.example.org:8443', 'x@staging.example.org', '..staging.example.org', '.staging.example.org', '-.staging.example.org', '10.0.0.1', '', 'org']) {
      expect([name, mayBeTarget(name, allowed)]).toEqual([name, false])
    }
  })
  test('without the setting only .test', () => {
    expect(mayBeTarget('staging.example.org', [])).toBe(false)
  })
})

describe('proveOwnership', () => {
  test('a name that the installation allows needs the same proof, and is refused inside a network too', async () => {
    const target = { address: 'shop.staging.example.org', proof: 'file' } as const
    const domains = ['staging.example.org']
    expect(await proveOwnership(reach({ file: { status: 200, text: TOKEN } }), target, TOKEN)).toEqual({ ownership: 'unproven', refusal: 'not_test_tld' })
    expect(await proveOwnership(reach({ file: { status: 200, text: TOKEN } }), target, TOKEN, domains)).toEqual({ ownership: 'proven', refusal: null })
    expect(await proveOwnership(reach({ file: { status: 404, text: '' } }), target, TOKEN, domains)).toEqual({ ownership: 'lost', refusal: 'not_owned' })
    expect(await proveOwnership(reach({ resolve: async () => ['10.0.0.5'] }), target, TOKEN, domains)).toEqual({ ownership: 'unproven', refusal: 'internal_address' })
    expect(await proveOwnership(reach({ resolve: async () => ['169.254.169.254'] }), target, TOKEN, domains)).toEqual({ ownership: 'unproven', refusal: 'cloud_metadata' })
  })

  test('refuses a target that is not a .test address, before any network', async () => {
    let touched = false
    const r: TargetReach = { resolve: async () => ((touched = true), []), readText: async () => ((touched = true), { status: 200, text: '' }), txt: { resolveTxt: async () => ((touched = true), []) } }
    expect(await proveOwnership(r, { address: 'shop.acme.com', proof: 'dns' }, TOKEN)).toEqual({ ownership: 'unproven', refusal: 'not_test_tld' })
    expect(touched).toBe(false)
  })

  test('refuses an address that resolves to the cloud metadata service', async () => {
    expect(await proveOwnership(reach({ resolve: async () => ['169.254.169.254'] }), { address: 'meta.acme.test', proof: 'file' }, TOKEN)).toEqual({ ownership: 'unproven', refusal: 'cloud_metadata' })
  })

  test('refuses an address that resolves to an inner address', async () => {
    expect(await proveOwnership(reach({ resolve: async () => ['10.0.0.5'] }), { address: 'inner.acme.test', proof: 'file' }, TOKEN)).toEqual({ ownership: 'unproven', refusal: 'internal_address' })
  })

  test('file proof: the token at the well-known path proves ownership', async () => {
    expect(await proveOwnership(reach({ file: { status: 200, text: `hello\n${TOKEN}\n` } }), { address: 'shop.acme.test', proof: 'file' }, TOKEN)).toEqual({ ownership: 'proven', refusal: null })
  })

  test('file proof: a different owner token is told apart from none', async () => {
    expect(await proveOwnership(reach({ file: { status: 200, text: 'nexgile-attack-test=someoneelse' } }), { address: 'shop.acme.test', proof: 'file' }, TOKEN)).toEqual({ ownership: 'lost', refusal: 'another_owner' })
    expect(await proveOwnership(reach({ file: { status: 200, text: 'nothing here' } }), { address: 'shop.acme.test', proof: 'file' }, TOKEN)).toEqual({ ownership: 'lost', refusal: 'not_owned' })
  })

  test('file proof: a name that does not resolve cannot be reached', async () => {
    expect(await proveOwnership(reach({ resolve: async () => [] }), { address: 'gone.acme.test', proof: 'file' }, TOKEN)).toEqual({ ownership: 'unproven', refusal: 'resolve_failed' })
  })

  test('dns proof: the TXT record proves ownership', async () => {
    const r = reach({ resolve: async () => [], txt: [[TOKEN]] })
    expect(await proveOwnership(r, { address: 'shop.acme.test', proof: 'dns' }, TOKEN)).toEqual({ ownership: 'proven', refusal: null })
  })

  test('dns proof: looks at the right name', async () => {
    let asked = ''
    const r: TargetReach = { resolve: async () => [], readText: async () => ({ status: 404, text: '' }), txt: { resolveTxt: async (name) => ((asked = name), [[TOKEN]]) } }
    await proveOwnership(r, { address: 'shop.acme.test', proof: 'dns' }, TOKEN)
    expect(asked).toBe(`${DNS_PREFIX}.shop.acme.test`)
  })

  test('dns proof: a missing record is not owned', async () => {
    expect(await proveOwnership(reach({ resolve: async () => [], txt: [] }), { address: 'shop.acme.test', proof: 'dns' }, TOKEN)).toEqual({ ownership: 'lost', refusal: 'not_owned' })
  })
})

describe('makeProofToken and the file path', () => {
  test('a token carries the mark and a random part', () => {
    const token = makeProofToken(() => 'random-part')
    expect(token).toBe('nexgile-attack-test=random-part')
    expect(FILE_PATH).toBe('/.well-known/nexgile-attack-test.txt')
  })
})
