/**
 * safeFetch (PLT-06 step 2): every refused range (IPv4, IPv6, IPv4-mapped and NAT64 forms), the allowed CIDRs, a host
 * name with one bad address among good ones, schemes and user info, redirects, the size cap and the timeout.
 */
import { describe, expect, test } from 'bun:test'
import { blockedRange, checkTarget, embeddedIpv4, parseCidr, safeFetch, SafeFetchError } from '../safe-fetch.ts'

async function reason(p: Promise<unknown>): Promise<string> {
  try {
    await p
    return 'ok'
  } catch (e) {
    if (e instanceof SafeFetchError) return e.detail ? `${e.reason}:${e.detail}` : e.reason
    throw e
  }
}

const resolveTo = (...addresses: string[]) => async () => addresses
const answer = (status: number, body: ConstructorParameters<typeof Response>[0] = 'ok', headers: Record<string, string> = {}) => async () => new Response(body, { status, headers })

describe('blockedRange', () => {
  test('every refused IPv4 range, at its edges', () => {
    const cases: Array<[string, string | null]> = [
      ['0.0.0.0', 'unspecified'],
      ['0.255.255.255', 'unspecified'],
      ['10.0.0.0', 'private'],
      ['10.255.255.255', 'private'],
      ['100.63.255.255', null],
      ['100.64.0.0', 'carrier-grade-nat'],
      ['100.127.255.255', 'carrier-grade-nat'],
      ['100.128.0.0', null],
      ['127.0.0.1', 'loopback'],
      ['127.255.255.254', 'loopback'],
      ['169.254.169.254', 'link-local'],
      ['172.15.255.255', null],
      ['172.16.0.1', 'private'],
      ['172.31.255.255', 'private'],
      ['172.32.0.0', null],
      ['192.0.0.8', 'reserved'],
      ['192.168.1.1', 'private'],
      ['198.18.0.1', 'reserved'],
      ['224.0.0.1', 'multicast'],
      ['239.255.255.255', 'multicast'],
      ['240.0.0.1', 'reserved'],
      ['255.255.255.255', 'reserved'],
      ['8.8.8.8', null],
      ['140.82.112.3', null],
    ]
    for (const [a, want] of cases) expect([a, blockedRange(a)]).toEqual([a, want])
  })

  test('every refused IPv6 range, and the IPv4 forms inside IPv6', () => {
    const cases: Array<[string, string | null]> = [
      ['::', 'unspecified'],
      ['::1', 'loopback'],
      ['fc00::1', 'unique-local'],
      ['fdff:ffff::1', 'unique-local'],
      ['fe80::1', 'link-local'],
      ['febf::1', 'link-local'],
      ['fec0::1', 'site-local'],
      ['ff02::1', 'multicast'],
      ['100::1', 'discard'],
      ['::ffff:127.0.0.1', 'ipv4-mapped-loopback'],
      ['::ffff:7f00:1', 'ipv4-mapped-loopback'],
      ['::ffff:a9fe:a9fe', 'ipv4-mapped-link-local'],
      ['::FFFF:10.1.2.3', 'ipv4-mapped-private'],
      ['::10.1.2.3', 'ipv4-mapped-private'],
      ['64:ff9b::192.168.0.1', 'ipv4-mapped-private'],
      ['64:ff9b::a9fe:a9fe', 'ipv4-mapped-link-local'],
      ['::ffff:8.8.8.8', null],
      ['2606:4700:4700::1111', null],
      ['2a00:1450:4001:82a::200e', null],
    ]
    for (const [a, want] of cases) expect([a, blockedRange(a)]).toEqual([a, want])
    expect(embeddedIpv4('::ffff:c0a8:0101')).toBe('192.168.1.1')
    expect(embeddedIpv4('2001:db8::1')).toBeNull()
  })

  test('allowed CIDRs win over a refused range (IPv4, IPv6 and the mapped form), and only for their addresses', () => {
    expect(blockedRange('10.0.0.5', ['10.0.0.0/8'])).toBeNull()
    expect(blockedRange('::ffff:10.0.0.5', ['10.0.0.0/8'])).toBeNull()
    expect(blockedRange('10.0.0.5', ['10.0.0.0/24', '192.168.1.0/24'])).toBeNull()
    expect(blockedRange('10.0.1.5', ['10.0.0.0/24'])).toBe('private')
    expect(blockedRange('fd12:3456::7', ['fd12:3456::/32'])).toBeNull()
    expect(blockedRange('127.0.0.1', ['10.0.0.0/8'])).toBe('loopback')
    expect(blockedRange('not an address')).toBe('not-an-address')
  })

  test('parseCidr takes IPv4 and IPv6 networks and refuses the rest', () => {
    expect(parseCidr('10.0.0.0/8')).toEqual({ network: '10.0.0.0', prefix: 8, family: 'ipv4' })
    expect(parseCidr(' FD00::/8 ')).toEqual({ network: 'fd00::', prefix: 8, family: 'ipv6' })
    for (const bad of ['10.0.0.0', '10.0.0.0/33', '::/129', 'example.com/8', '10.0.0/8', '']) expect([bad, parseCidr(bad)]).toEqual([bad, null])
  })
})

describe('checkTarget and safeFetch', () => {
  test('https only, no user info, a URL at all', async () => {
    expect(await reason(checkTarget('http://gitlab.example.com', { resolve: resolveTo('8.8.8.8') }))).toBe('scheme')
    expect(await reason(checkTarget('ftp://gitlab.example.com'))).toBe('scheme')
    expect(await reason(checkTarget('https://user:pw@gitlab.example.com', { resolve: resolveTo('8.8.8.8') }))).toBe('userinfo')
    expect(await reason(checkTarget('https://user@gitlab.example.com', { resolve: resolveTo('8.8.8.8') }))).toBe('userinfo')
    expect(await reason(checkTarget('not a url'))).toBe('invalid_url')
  })

  test('IP literals are checked without DNS; a host name is refused when any of its addresses is', async () => {
    expect(await reason(checkTarget('https://127.0.0.1'))).toBe('address_blocked:loopback')
    expect(await reason(checkTarget('https://169.254.169.254/latest/meta-data'))).toBe('address_blocked:link-local')
    expect(await reason(checkTarget('https://[::1]:8443'))).toBe('address_blocked:loopback')
    expect(await reason(checkTarget('https://[::ffff:169.254.169.254]'))).toBe('address_blocked:ipv4-mapped-link-local')
    expect(await reason(checkTarget('https://0x7f000001'))).toBe('address_blocked:loopback')
    expect(await reason(checkTarget('https://gitlab.example.com', { resolve: resolveTo('10.0.0.5') }))).toBe('address_blocked:private')
    expect(await reason(checkTarget('https://gitlab.example.com', { resolve: resolveTo('8.8.8.8', '192.168.0.10') }))).toBe('address_blocked:private')
    expect(await reason(checkTarget('https://gitlab.example.com', { resolve: resolveTo('8.8.8.8', '2606:4700::1') }))).toBe('ok')
    expect(await reason(checkTarget('https://gitlab.example.com', { resolve: resolveTo('10.0.0.5'), allowAddresses: ['10.0.0.0/8'] }))).toBe('ok')
    expect(await reason(checkTarget('https://gitlab.example.com', { resolve: async () => { throw new Error('ENOTFOUND') } }))).toBe('dns_failed')
    expect(await reason(checkTarget('https://gitlab.example.com', { resolve: resolveTo() }))).toBe('dns_failed')
    expect(await reason(checkTarget('https://gitlab.example.com', { resolve: resolveTo('8.8.8.8'), allowHost: (h) => h !== 'gitlab.example.com' }))).toBe('host_not_allowed')
  })

  test('a refused target is never called', async () => {
    let called = 0
    const fetch = async () => ((called += 1), new Response('x'))
    for (const url of ['https://127.0.0.1/x', 'http://gitlab.example.com', 'https://a:b@gitlab.example.com']) await reason(safeFetch(url, { fetch, resolve: resolveTo('8.8.8.8') }))
    await reason(safeFetch('https://gitlab.example.com', { fetch, resolve: resolveTo('10.1.1.1') }))
    expect(called).toBe(0)
  })

  test('the answer: status, headers and body; redirects refused; nothing followed', async () => {
    const r = await safeFetch('https://gitlab.example.com/api/v4/x', { resolve: resolveTo('8.8.8.8'), fetch: answer(200, '{"a":1}', { 'content-type': 'application/json' }) })
    expect([r.status, r.headers.get('content-type'), r.json()]).toEqual([200, 'application/json', { a: 1 }])
    expect((await safeFetch('https://gitlab.example.com', { resolve: resolveTo('8.8.8.8'), fetch: answer(401, 'no') })).status).toBe(401)
    let init: RequestInit | undefined
    await safeFetch('https://gitlab.example.com', { resolve: resolveTo('8.8.8.8'), fetch: async (_u, i) => ((init = i), new Response('')) })
    expect(init?.redirect).toBe('manual')
    for (const status of [301, 302, 303, 307, 308]) {
      expect(await reason(safeFetch('https://gitlab.example.com', { resolve: resolveTo('8.8.8.8'), fetch: answer(status, null, { location: 'https://169.254.169.254/' }) }))).toBe(`redirect:${status}`)
    }
    expect(() => safeFetch('https://x.example', { maxRedirects: 1 as 0 })).toThrow(TypeError)
  })

  test('the size cap: by Content-Length and while streaming', async () => {
    const big = new Uint8Array(1024 * 64)
    expect(await reason(safeFetch('https://x.example', { resolve: resolveTo('8.8.8.8'), maxBytes: 1024, fetch: answer(200, big, { 'content-length': String(big.byteLength) }) }))).toBe('too_large')
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new Uint8Array(512))
      },
    })
    expect(await reason(safeFetch('https://x.example', { resolve: resolveTo('8.8.8.8'), maxBytes: 4096, fetch: answer(200, stream) }))).toBe('too_large')
    expect((await safeFetch('https://x.example', { resolve: resolveTo('8.8.8.8'), maxBytes: 4096, fetch: answer(200, new Uint8Array(4096)) })).body.byteLength).toBe(4096)
  })

  test('a host that does not answer: timeout after timeoutMs', async () => {
    const hang = (_u: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    const started = performance.now()
    expect(await reason(safeFetch('https://x.example', { resolve: resolveTo('8.8.8.8'), timeoutMs: 80, fetch: hang }))).toBe('timeout')
    expect(performance.now() - started).toBeLessThan(1000)
    expect(await reason(safeFetch('https://x.example', { resolve: resolveTo('8.8.8.8'), fetch: async () => Promise.reject(new TypeError('ECONNREFUSED')) }))).toBe('network')
  })
})
