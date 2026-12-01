/**
 * PLT-18 M1 unit tests: domain name rules, the public email domain list, token hashing and record matching, the two
 * DNS resolvers (the system one against a DNS server on this machine, so Bun's c-ares path runs for real) and the
 * configuration of PLATFORM_SSO_DNS_RESOLVER and PLATFORM_SSO_DNS_SERVERS.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import dgram from 'node:dgram'
import { ConfigError, isDnsServer, loadConfig, TEST_DUMMY_DATABASE_URL, TEST_MASTER_KEY } from '../../../config.ts'
import { DnsUnavailableError, devTestTldResolver, resolverFor, systemResolver } from '../dns.ts'
import { domainRecord, newDomainToken, normaliseDomain, recordsMatch, tokenHash } from '../domains.ts'
import { isPublicEmailDomain, PUBLIC_EMAIL_DOMAINS } from '../public-email-domains.ts'

const ok = (input: string) => {
  const r = normaliseDomain(input)
  if (!('domain' in r)) throw new Error(`${input}: ${r.problem.message}`)
  return r.domain
}
const problem = (input: string) => {
  const r = normaliseDomain(input)
  if ('domain' in r) throw new Error(`${input} was accepted as ${r.domain}`)
  return r.problem.code
}

describe('domain names', () => {
  test('accepted: lower-cased, trailing dot dropped, subdomains, .test, international names in punycode', () => {
    expect(ok('Acme.COM')).toBe('acme.com')
    expect(ok('  acme.com.  ')).toBe('acme.com')
    expect(ok('eu.mail.acme.co.uk')).toBe('eu.mail.acme.co.uk')
    expect(ok('acme.test')).toBe('acme.test')
    expect(ok('Bücher.de')).toBe('xn--bcher-kva.de')
    expect(ok('xn--bcher-kva.de')).toBe('xn--bcher-kva.de')
    expect(ok('a-b.example')).toBe('a-b.example')
    // a public email domain inside another name is not one
    expect(ok('gmail.com.acme.com')).toBe('gmail.com.acme.com')
  })

  test('refused with validation_failed: IP addresses, wildcards, single labels, bad labels, special-use names, bare public suffixes, addresses and URLs', () => {
    for (const bad of [
      '1.2.3.4',
      '10.0.0.5',
      '::1',
      '[::1]',
      '2001:db8::1',
      '*.acme.com',
      'acme',
      'com',
      'a..b',
      '-acme.com',
      'acme-.com',
      'ac_me.com',
      `${'a'.repeat(64)}.com`,
      `${'a.'.repeat(126)}com`,
      'acme.123',
      'localhost',
      'printer.local',
      'x.invalid',
      'site.onion',
      '1.0.0.127.in-addr.arpa',
      'corp.internal',
      'co.uk',
      'github.io',
      'me@acme.com',
      'https://acme.com',
      'acme.com/path',
      'ac me.com',
      '',
      '.',
    ]) {
      expect([bad, problem(bad)]).toEqual([bad, 'validation_failed'])
    }
  })

  test('a name of exactly 253 characters is accepted; 254 is refused', () => {
    const name = (n: number) => `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(n - 63 * 3 - 3)}`
    expect(ok(name(253))).toHaveLength(253)
    expect(problem(`${name(253)}x`)).toBe('validation_failed')
  })

  test('public email domains, and names under them, are domain_not_allowed', () => {
    for (const d of ['gmail.com', 'GMAIL.com', 'googlemail.com', 'hotmail.co.uk', 'outlook.com', 'icloud.com', 'proton.me', 'mail.gmail.com', 'yahoo.co.jp']) {
      expect([d, problem(d)]).toEqual([d, 'domain_not_allowed'])
    }
    expect(isPublicEmailDomain('gmail.com')).toBe(true)
    expect(isPublicEmailDomain('eu.gmail.com')).toBe(true)
    expect(isPublicEmailDomain('notgmail.com')).toBe(false)
    expect(isPublicEmailDomain('com')).toBe(false)
  })

  test('the public list holds lower-case names that the rules accept as names', () => {
    for (const d of PUBLIC_EMAIL_DOMAINS) {
      expect(d).toBe(d.toLowerCase())
      expect(d.split('.').length).toBeGreaterThanOrEqual(2)
    }
    expect(PUBLIC_EMAIL_DOMAINS.size).toBeGreaterThan(50)
  })
})

describe('tokens and records', () => {
  test('a token is 32 random bytes in base64url; only its SHA-256 is kept', () => {
    const a = newDomainToken()
    const b = newDomainToken()
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(a.token, 'base64url')).toHaveLength(32)
    expect(a.token).not.toBe(b.token)
    expect(a.hash).toHaveLength(32)
    expect(Buffer.from(a.hash).toString('hex')).toBe(createHash('sha256').update(a.token).digest('hex'))
    expect(tokenHash(a.token)).toEqual(a.hash)
  })

  test('the record: _nexgile-verification.<domain> with nexgile-domain-verification=<token>, short enough for one TXT string', () => {
    const { token } = newDomainToken()
    const r = domainRecord('acme.com', token)
    expect(r).toEqual({ type: 'TXT', name: '_nexgile-verification.acme.com', value: `nexgile-domain-verification=${token}` })
    expect(r.value.length).toBeLessThanOrEqual(255)
  })

  test('matching: the value among other records, padded, split over strings (joined, or as Bun answers each string)', () => {
    const { token, hash } = newDomainToken()
    const value = `nexgile-domain-verification=${token}`
    expect(recordsMatch([[value]], hash)).toBe(true)
    expect(recordsMatch([['v=spf1 -all'], ['google-site-verification=abc'], [value]], hash)).toBe(true)
    expect(recordsMatch([[` ${value} `]], hash)).toBe(true)
    // one record of two strings, as Node answers it, and as Bun 1.3.10 answers it (each string a record)
    expect(recordsMatch([[value.slice(0, 30), value.slice(30)]], hash)).toBe(true)
    expect(recordsMatch([[value.slice(0, 30)], [value.slice(30)]], hash)).toBe(false)
  })

  test('no match: another token, another prefix, the bare token, nothing', () => {
    const { token, hash } = newDomainToken()
    expect(recordsMatch([[`nexgile-domain-verification=${newDomainToken().token}`]], hash)).toBe(false)
    expect(recordsMatch([[`other-verification=${token}`]], hash)).toBe(false)
    expect(recordsMatch([[token]], hash)).toBe(false)
    expect(recordsMatch([], hash)).toBe(false)
    expect(recordsMatch([[]], hash)).toBe(false)
  })
})

/** A DNS server on 127.0.0.1 that answers TXT queries by name (its own minimal encoder: header, question, answers). */
function startDnsServer(): Promise<{ port: number; records: Map<string, string[][]>; close(): void }> {
  const records = new Map<string, string[][]>()
  const server = dgram.createSocket('udp4')
  const qname = (msg: Buffer): [string, number] => {
    const parts: string[] = []
    let off = 12
    while (msg[off] !== 0) {
      const len = msg[off] as number
      parts.push(msg.subarray(off + 1, off + 1 + len).toString())
      off += len + 1
    }
    return [parts.join('.'), off + 1]
  }
  server.on('message', (msg, rinfo) => {
    const [name, end] = qname(msg)
    if (name.startsWith('drop.')) return
    const rcode = name.startsWith('servfail.') ? 2 : name.startsWith('nx.') ? 3 : 0
    const answers = (records.get(name) ?? []).map((strings) => {
      const rdata = Buffer.concat(strings.map((s) => Buffer.concat([Buffer.from([s.length]), Buffer.from(s)])))
      const rr = Buffer.alloc(12)
      rr.writeUInt16BE(0xc00c, 0)
      rr.writeUInt16BE(16, 2)
      rr.writeUInt16BE(1, 4)
      rr.writeUInt32BE(60, 6)
      rr.writeUInt16BE(rdata.length, 10)
      return Buffer.concat([rr, rdata])
    })
    const header = Buffer.alloc(12)
    header.writeUInt16BE(msg.readUInt16BE(0), 0)
    header.writeUInt16BE(0x8180 | rcode, 2)
    header.writeUInt16BE(1, 4)
    header.writeUInt16BE(answers.length, 6)
    server.send(Buffer.concat([header, msg.subarray(12, end + 4), ...answers]), rinfo.port, rinfo.address)
  })
  return new Promise((resolve) =>
    server.bind(0, '127.0.0.1', () => resolve({ port: (server.address() as { port: number }).port, records, close: () => server.close() })),
  )
}

describe('the system resolver against a DNS server (c-ares, as in production)', () => {
  let dns: Awaited<ReturnType<typeof startDnsServer>>
  beforeAll(async () => {
    dns = await startDnsServer()
  })
  afterAll(() => dns.close())

  test('records come back; NXDOMAIN and a name without TXT data are no record; SERVFAIL and a silent server are unavailable', async () => {
    const { token, hash } = newDomainToken()
    dns.records.set('_nexgile-verification.acme.test', [['v=spf1 -all'], [`nexgile-domain-verification=${token}`]])
    const r = systemResolver([`127.0.0.1:${dns.port}`], { tryTimeoutMs: 300, tries: 1, totalTimeoutMs: 2_000 })
    const found = await r.resolveTxt('_nexgile-verification.acme.test')
    expect(found).toContainEqual([`nexgile-domain-verification=${token}`])
    expect(recordsMatch(found, hash)).toBe(true)
    expect(await r.resolveTxt('_nexgile-verification.empty.test')).toEqual([])
    expect(await r.resolveTxt('nx.acme.test')).toEqual([])
    const unavailable = async (name: string) => r.resolveTxt(name).then(() => 'answered', (e: unknown) => (e instanceof DnsUnavailableError ? e.code : String(e)))
    expect(await unavailable('servfail.acme.test')).toBe('ESERVFAIL')
    expect(await unavailable('drop.acme.test')).toBe('ETIMEOUT')
  })

  test('the overall deadline holds even when c-ares would keep trying', async () => {
    const r = systemResolver([`127.0.0.1:${dns.port}`], { tryTimeoutMs: 5_000, tries: 3, totalTimeoutMs: 300 })
    const started = performance.now()
    const code = await r.resolveTxt('drop.acme.test').then(() => 'answered', (e: unknown) => (e instanceof DnsUnavailableError ? e.code : String(e)))
    expect(code).toBe('ETIMEOUT')
    expect(performance.now() - started).toBeLessThan(2_000)
  })
})

describe('the dev-test-tld resolver', () => {
  test('answers the expected value for names under .test only, and nothing without one', async () => {
    const r = devTestTldResolver()
    expect(await r.resolveTxt('_nexgile-verification.acme.test', 'nexgile-domain-verification=x')).toEqual([['nexgile-domain-verification=x']])
    expect(await r.resolveTxt('_nexgile-verification.ACME.TEST.', 'v')).toEqual([['v']])
    expect(await r.resolveTxt('_nexgile-verification.acme.com', 'v')).toEqual([])
    expect(await r.resolveTxt('_nexgile-verification.acme.testing', 'v')).toEqual([])
    expect(await r.resolveTxt('_nexgile-verification.acme.test')).toEqual([])
  })

  test('resolverFor picks it only when configured', async () => {
    expect(await resolverFor({ dnsResolver: 'dev-test-tld', dnsServers: [] }).resolveTxt('_nexgile-verification.a.test', 'v')).toEqual([['v']])
  })
})

describe('configuration', () => {
  const load = (env: Record<string, string>) => loadConfig({ NEXGILE_ENV: 'test', DATABASE_URL: TEST_DUMMY_DATABASE_URL, PLATFORM_MASTER_KEY: TEST_MASTER_KEY, ...env })
  const problems = (env: Record<string, string>) => {
    try {
      load(env)
      return []
    } catch (err) {
      if (err instanceof ConfigError) return err.problems.filter((p) => p.startsWith('PLATFORM_SSO_'))
      throw err
    }
  }

  test('defaults: the system resolver on the system servers', () => {
    expect(load({}).sso).toEqual({ dnsResolver: 'system', dnsServers: [], enforcementOff: false })
  })

  test('dev-test-tld in test; servers as IP, IPv4:port or [IPv6]:port', () => {
    expect(load({ PLATFORM_SSO_DNS_RESOLVER: 'dev-test-tld' }).sso.dnsResolver).toBe('dev-test-tld')
    expect(load({ PLATFORM_SSO_DNS_SERVERS: '1.1.1.1, 9.9.9.9:53,[2606:4700:4700::1111]:53,::1' }).sso.dnsServers).toEqual(['1.1.1.1', '9.9.9.9:53', '[2606:4700:4700::1111]:53', '::1'])
  })

  test('refused: dev-test-tld outside development and test, servers that are not addresses, servers with dev-test-tld, an unknown resolver', () => {
    const production = () => {
      try {
        loadConfig({ NEXGILE_ENV: 'production', PLATFORM_SSO_DNS_RESOLVER: 'dev-test-tld' })
        return []
      } catch (err) {
        return err instanceof ConfigError ? err.problems.filter((p) => p.startsWith('PLATFORM_SSO_')) : [String(err)]
      }
    }
    expect(production()).toEqual(['PLATFORM_SSO_DNS_RESOLVER: dev-test-tld is refused in production (it verifies any .test domain without DNS; for development and tests only)'])
    expect(problems({ PLATFORM_SSO_DNS_SERVERS: 'dns.google,1.1.1.1:99999' })).toEqual([
      'PLATFORM_SSO_DNS_SERVERS: "dns.google" is not an IP address, <IPv4>:<port> or [<IPv6>]:<port>',
      'PLATFORM_SSO_DNS_SERVERS: "1.1.1.1:99999" is not an IP address, <IPv4>:<port> or [<IPv6>]:<port>',
    ])
    expect(problems({ PLATFORM_SSO_DNS_RESOLVER: 'dev-test-tld', PLATFORM_SSO_DNS_SERVERS: '1.1.1.1' })).toEqual(['PLATFORM_SSO_DNS_SERVERS: only used with PLATFORM_SSO_DNS_RESOLVER=system'])
    expect(problems({ PLATFORM_SSO_DNS_RESOLVER: 'doh' })).toHaveLength(1)
  })

  test('isDnsServer', () => {
    for (const good of ['8.8.8.8', '8.8.8.8:5353', '::1', '[::1]:53', '2001:db8::53']) expect([good, isDnsServer(good)]).toEqual([good, true])
    for (const bad of ['', 'localhost', '8.8.8', '8.8.8.8:0', '[8.8.8.8]:53', '::1:53x', '[::1]', 'https://1.1.1.1']) expect([bad, isDnsServer(bad)]).toEqual([bad, false])
  })
})
