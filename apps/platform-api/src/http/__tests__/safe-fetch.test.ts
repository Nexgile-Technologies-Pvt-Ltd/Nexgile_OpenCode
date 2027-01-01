/**
 * safeFetch (PLT-06 step 2): every refused range (IPv4, IPv6, IPv4-mapped and NAT64 forms), the allowed CIDRs, a host
 * name with one bad address among good ones, schemes and user info, redirects (refused by default; followed and
 * checked hop by hop when the caller allows them, HND-06), the size cap and the timeout; SAG-04's PUT,
 * `sensitiveHeaders` and `readBody: false`; DOR-2's `pinned`: the address that was looked at is the one that is called, by itself
 * since LST-5, where a look-up that never ends holds nobody up either.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { setAllowedInside, setProxyResolves } from '../../modules/installation/gate.ts'
import { blockedRange, checkTarget, embeddedIpv4, fetchAt, fetchChecked, parseCidr, safeFetch as callOut, type SafeFetchOptions, SafeFetchError } from '../safe-fetch.ts'

/** A call as the product makes it; to whom it goes changes nothing but whether the installation lets it out. */
const safeFetch = (url: string | URL, options: Partial<SafeFetchOptions> = {}) => callOut(url, { out: 'addresses', ...options })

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
      ['168.63.129.15', null],
      ['168.63.129.16', 'cloud-metadata'],
      ['168.63.129.17', null],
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
      // LST-5: as `new URL` and a resolver may write them
      ['::7f00:1', 'ipv4-mapped-loopback'],
      ['::a9fe:a9fe', 'ipv4-mapped-link-local'],
      ['0:0:0:0:0:ffff:7f00:1', 'ipv4-mapped-loopback'],
      ['0000:0000:0000:0000:0000:0000:0000:0001', 'loopback'],
      ['0:0:0:0:0:0:0:0', 'unspecified'],
      ['::ffff:0:10.1.2.3', 'ipv4-mapped-private'],
      ['2002:7f00:1::', 'ipv4-mapped-loopback'],
      ['2002:a9fe:a9fe::1', 'ipv4-mapped-link-local'],
      ['64:ff9b:1::a00:1', 'local-nat64'],
      ['2001:0:53aa:64c::1', 'teredo'],
      ['fe80::1%eth0', 'link-local'],
      ['::1%lo', 'loopback'],
      ['2002:808:808::1', null],
      ['::ffff:8.8.8.8', null],
      ['2606:4700:4700::1111', null],
      ['2a00:1450:4001:82a::200e', null],
    ]
    for (const [a, want] of cases) expect([a, blockedRange(a)]).toEqual([a, want])
    expect(embeddedIpv4('::ffff:c0a8:0101')).toBe('192.168.1.1')
    expect(embeddedIpv4('2001:db8::1')).toBeNull()
    expect(embeddedIpv4('::1')).toBeNull()
    expect(embeddedIpv4('127.0.0.1')).toBeNull()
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
    expect(await reason(checkTarget('https://[::127.0.0.1]'))).toBe('address_blocked:ipv4-mapped-loopback')
    expect(await reason(checkTarget('https://[2002:a9fe:a9fe::]/latest/meta-data'))).toBe('address_blocked:ipv4-mapped-link-local')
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
    // or a redirect is the answer itself, for whoever only asks where a page is now
    const calls: string[] = []
    const moved = await safeFetch('https://gitlab.example.com/old', { answerRedirect: true, maxRedirects: 3, resolve: resolveTo('8.8.8.8'), fetch: async (u) => (calls.push(u), new Response(null, { status: 301, headers: { location: 'https://169.254.169.254/' } })) })
    expect([moved.status, moved.headers.get('location'), calls]).toEqual([301, 'https://169.254.169.254/', ['https://gitlab.example.com/old']])
    for (const maxRedirects of [-1, 6, 1.5]) await expect(safeFetch('https://x.example', { maxRedirects })).rejects.toThrow(TypeError)
  })

  describe('redirects, when the caller allows them (HND-06: client metadata documents allow 3)', () => {
    /** A fake web: each URL answers from the table; every call is recorded with its method, body and headers. */
    function web(table: Record<string, () => Response>) {
      const calls: Array<{ url: string; method: string; body: unknown; headers: Record<string, string> }> = []
      const fetch = async (u: string, init: RequestInit) => {
        calls.push({ url: u, method: String(init.method), body: init.body, headers: { ...(init.headers as Record<string, string> | undefined) } })
        const make = table[u]
        return make ? make() : new Response('missing', { status: 404 })
      }
      return { fetch, calls }
    }
    const to = (status: number, location: string) => () => new Response(null, { status, headers: { location } })
    const resolve = async (host: string) => (host === 'inside.example' ? ['10.0.0.5'] : ['8.8.8.8'])

    test('followed up to maxRedirects, each hop checked; relative locations resolve against the hop', async () => {
      const w = web({
        'https://a.example/doc': to(302, 'https://b.example/doc'),
        'https://b.example/doc': to(301, '/moved'),
        'https://b.example/moved': to(308, 'https://c.example/final'),
        'https://c.example/final': () => new Response('{"ok":true}', { status: 200 }),
      })
      const r = await safeFetch('https://a.example/doc', { resolve, fetch: w.fetch, maxRedirects: 3 })
      expect([r.status, r.json()]).toEqual([200, { ok: true }])
      expect(w.calls.map((c) => c.url)).toEqual(['https://a.example/doc', 'https://b.example/doc', 'https://b.example/moved', 'https://c.example/final'])
      expect(await reason(safeFetch('https://a.example/doc', { resolve, fetch: w.fetch, maxRedirects: 2 }))).toBe('redirect:308')
      expect(await reason(safeFetch('https://a.example/doc', { resolve, fetch: w.fetch }))).toBe('redirect:302')
    })

    test('a redirect to a refused address, scheme or user info is refused before it is called', async () => {
      for (const [location, expected] of [
        ['https://10.0.0.5/x', 'address_blocked:private'],
        ['https://127.0.0.1/x', 'address_blocked:loopback'],
        ['https://[::1]/x', 'address_blocked:loopback'],
        ['https://169.254.169.254/latest/meta-data', 'address_blocked:link-local'],
        ['https://inside.example/x', 'address_blocked:private'],
        ['http://b.example/x', 'scheme'],
        ['https://u:p@b.example/x', 'userinfo'],
        ['https://[nope/', 'invalid_url'],
      ] as const) {
        const w = web({ 'https://a.example/doc': to(302, location) })
        expect([location, await reason(safeFetch('https://a.example/doc', { resolve, fetch: w.fetch, maxRedirects: 3 }))]).toEqual([location, expected])
        expect(w.calls.length).toBe(1)
      }
      const w = web({ 'https://a.example/doc': () => new Response(null, { status: 302 }) })
      expect(await reason(safeFetch('https://a.example/doc', { resolve, fetch: w.fetch, maxRedirects: 3 }))).toBe('redirect:302')
    })

    test('303 (and 301/302 after a POST) continue as GET without a body; 307 keeps both; another origin loses Authorization and Cookie', async () => {
      const w = web({
        'https://a.example/post': to(307, 'https://a.example/again'),
        'https://a.example/again': to(303, 'https://b.example/get'),
        'https://b.example/get': () => new Response('done'),
      })
      await safeFetch('https://a.example/post', { resolve, fetch: w.fetch, maxRedirects: 3, method: 'POST', body: 'x=1', headers: { authorization: 'Bearer t', cookie: 'c=1', accept: 'application/json' } })
      expect(w.calls.map((c) => [c.method, c.body ?? null, Object.keys(c.headers).sort().join(',')])).toEqual([
        ['POST', 'x=1', 'accept,authorization,cookie'],
        ['POST', 'x=1', 'accept,authorization,cookie'],
        ['GET', null, 'accept'],
      ])
      const w2 = web({ 'https://a.example/post': to(302, 'https://a.example/get'), 'https://a.example/get': () => new Response('done') })
      await safeFetch('https://a.example/post', { resolve, fetch: w2.fetch, maxRedirects: 1, method: 'POST', body: 'x=1' })
      expect(w2.calls.map((c) => [c.method, c.body ?? null])).toEqual([
        ['POST', 'x=1'],
        ['GET', null],
      ])
    })

    test('SAG-04: PUT keeps its method and body through a 302; sensitiveHeaders are dropped on another origin; readBody false reads nothing', async () => {
      const w = web({
        'https://a.example/put': to(302, 'https://a.example/same'),
        'https://a.example/same': to(307, 'https://b.example/other'),
        'https://b.example/other': () => new Response(new Uint8Array(65_537), { status: 201 }),
      })
      const r = await safeFetch('https://a.example/put', {
        resolve,
        fetch: w.fetch,
        maxRedirects: 3,
        method: 'PUT',
        body: '{}',
        headers: { 'X-Api-Key': 'k', 'X-Plain': 'p' },
        sensitiveHeaders: ['x-api-key'],
        maxBytes: 1024,
        readBody: false,
      })
      expect([r.status, r.body.byteLength, r.text()]).toEqual([201, 0, ''])
      expect(w.calls.map((c) => [c.method, c.body ?? null, Object.keys(c.headers).sort().join(',')])).toEqual([
        ['PUT', '{}', 'X-Api-Key,X-Plain'],
        ['PUT', '{}', 'X-Api-Key,X-Plain'],
        ['PUT', '{}', 'X-Plain'],
      ])
    })

    test('the size cap and the timeout cover the final answer and every hop together', async () => {
      const big = web({ 'https://a.example/doc': to(302, 'https://b.example/doc'), 'https://b.example/doc': () => new Response(new Uint8Array(65_537)) })
      expect(await reason(safeFetch('https://a.example/doc', { resolve, fetch: big.fetch, maxRedirects: 3, maxBytes: 65_536 }))).toBe('too_large')
      let hops = 0
      const slow = async (u: string, init: RequestInit) => {
        hops += 1
        await new Promise((r) => setTimeout(r, 40))
        if (init.signal?.aborted) throw new Error('aborted')
        return new Response(null, { status: 302, headers: { location: `${u}x` } })
      }
      expect(await reason(safeFetch('https://a.example/', { resolve, fetch: slow, maxRedirects: 5, timeoutMs: 100 }))).toBe('timeout')
      expect(hops).toBeLessThan(5)
    })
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

  describe('stream: true', () => {
    const at = (fetch: NonNullable<Parameters<typeof safeFetch>[1]>['fetch'], more: Parameters<typeof safeFetch>[1] = {}) => safeFetch('https://x.example', { resolve: resolveTo('8.8.8.8'), stream: true, fetch, ...more })
    const slow = (parts: number, everyMs: number, signal?: AbortSignal | null) =>
      new ReadableStream<Uint8Array>({
        async pull(c) {
          if (parts-- <= 0) return c.close()
          await Bun.sleep(everyMs)
          if (signal?.aborted) return c.error(new Error('aborted'))
          c.enqueue(new Uint8Array(1024))
        },
      })

    test('a 2xx answer comes as a stream of any size, which outlives timeoutMs; an empty one is an empty stream', async () => {
      const r = await at(async () => new Response(slow(6, 30), { status: 200 }), { timeoutMs: 60, maxBytes: 100 })
      expect([r.status, r.body.byteLength, r.text()]).toEqual([200, 0, ''])
      expect((await new Response(r.stream).bytes()).byteLength).toBe(6 * 1024)
      expect((await new Response((await at(async () => new Response(null, { status: 204 }))).stream).bytes()).byteLength).toBe(0)
    })

    test('any other answer is read whole, with the cap', async () => {
      const r = await at(answer(404, new TextEncoder().encode('{"a":1}')))
      expect([r.status, r.stream, r.json()]).toEqual([404, undefined, { a: 1 }])
      expect(await reason(at(answer(500, new Uint8Array(2048)), { maxBytes: 1024 }))).toBe('too_large')
    })

    test('no answer within timeoutMs is a timeout, and the signal of the caller ends the body', async () => {
      const hang = (_u: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
      expect(await reason(at(hang, { timeoutMs: 50 }))).toBe('timeout')
      const stop = new AbortController()
      const r = await at(async (_u, init) => new Response(slow(1000, 5, init.signal)), { signal: stop.signal })
      setTimeout(() => stop.abort(), 30)
      expect(await new Response(r.stream).bytes().then(() => 'read', () => 'ended')).toBe('ended')
    })

    test('a private address and a redirect are refused as ever', async () => {
      expect(await reason(safeFetch('https://x.example', { resolve: resolveTo('10.0.0.1'), stream: true, fetch: answer(200, 'x') }))).toBe('address_blocked:private')
      expect(await reason(at(async () => new Response(null, { status: 302, headers: { location: 'https://y.example/' } })))).toBe('redirect:302')
    })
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

describe('pinned (DOR-2)', () => {
  const proxies = ['HTTPS_PROXY', 'https_proxy'] as const
  const before = proxies.map((name) => process.env[name])
  beforeEach(() => {
    for (const name of proxies) delete process.env[name]
  })
  afterEach(() => {
    for (const [i, name] of proxies.entries()) {
      if (before[i] === undefined) delete process.env[name]
      else process.env[name] = before[i]
    }
  })
  const called: Array<{ url: string; host: string | undefined; name: string | undefined }> = []
  beforeEach(() => void (called.length = 0))
  /** Answers at each address as `at` says: a status, or the code of an error. */
  const net = (at: Record<string, number | string>) => async (url: string, init: RequestInit) => {
    called.push({ url, host: (init.headers as Record<string, string> | undefined)?.Host, name: (init as { tls?: { serverName?: string } }).tls?.serverName })
    const answers = at[new URL(url).hostname]
    if (typeof answers === 'number') return new Response('ok', { status: answers })
    throw Object.assign(new Error('no way'), { code: answers })
  }

  test('the call goes to the address that was looked at, with the name for the server and its certificate', async () => {
    let looked = 0
    const resolve = async () => (looked++ === 0 ? ['93.184.216.34'] : ['127.0.0.1'])
    const got = await safeFetch('https://ci.example.com:8443/a?b=c', { method: 'POST', body: '{}', headers: { 'x-a': '1' }, pinned: true, resolve, fetch: net({ '93.184.216.34': 204 }) })
    expect([got.status, looked]).toEqual([204, 1])
    expect(called).toEqual([{ url: 'https://93.184.216.34:8443/a?b=c', host: 'ci.example.com:8443', name: 'ci.example.com' }])
  })

  test('the next address only when no connection was made: nothing is sent twice', async () => {
    const resolve = resolveTo('2606:2800:220:1::1', '93.184.216.34', '93.184.216.35')
    const go = (at: Record<string, number | string>) => reason(safeFetch('https://ci.example.com/', { method: 'POST', body: '{}', pinned: true, resolve, fetch: net(at) }))
    expect(await go({ '93.184.216.34': 'ConnectionRefused', '93.184.216.35': 200 })).toBe('ok')
    expect(called.map((c) => new URL(c.url).hostname)).toEqual(['93.184.216.34', '93.184.216.35'])
    called.length = 0
    expect(await go({ '93.184.216.34': 'ECONNRESET', '93.184.216.35': 200 })).toBe('network')
    expect(called.length).toBe(1)
    called.length = 0
    expect(await go({ '93.184.216.34': 'ConnectionRefused', '93.184.216.35': 'ConnectionRefused', '[2606:2800:220:1::1]': 200 })).toBe('ok')
    expect(called.at(-1)!.url).toBe('https://[2606:2800:220:1::1]/')
  })

  test('one private address among the good ones and nothing is called; an address of numbers is called as it is', async () => {
    expect(await reason(safeFetch('https://ci.example.com/', { pinned: true, resolve: resolveTo('93.184.216.34', '10.0.0.1'), fetch: net({ '93.184.216.34': 200 }) }))).toBe('address_blocked:private')
    expect(called).toEqual([])
    expect(await reason(safeFetch('https://93.184.216.34/', { pinned: true, fetch: net({ '93.184.216.34': 200 }) }))).toBe('ok')
    expect(called).toEqual([{ url: 'https://93.184.216.34/', host: undefined, name: undefined }])
  })

  test('is so without being asked for, and `fetch` itself never looks a name up', async () => {
    const real = spyOn(globalThis, 'fetch').mockImplementation(net({ '93.184.216.34': 200 }) as unknown as typeof fetch)
    try {
      const resolve = resolveTo('93.184.216.34')
      expect(await reason(safeFetch('https://ci.example.com/a', { resolve }))).toBe('ok')
      expect((await fetchChecked('https://git.example.com./b', { headers: new Headers({ 'x-a': '1' }) }, { resolve })).status).toBe(200)
      expect(called).toEqual([
        { url: 'https://93.184.216.34/a', host: 'ci.example.com', name: 'ci.example.com' },
        { url: 'https://93.184.216.34/b', host: 'git.example.com.', name: 'git.example.com' },
      ])
      const asked = real.mock.calls.at(-1)![1]!
      expect([(asked.headers as Record<string, string>)['x-a'], asked.redirect]).toEqual(['1', 'manual'])
      expect(await reason(fetchChecked('https://git.example.com/', {}, { resolve: resolveTo('93.184.216.34', '10.0.0.1') }))).toBe('address_blocked:private')
      expect(await reason(fetchChecked('http://git.example.com/', {}, { resolve }))).toBe('scheme')
      expect(called.length).toBe(2)
      // and a `fetch` of the caller's own gets the name, as a made-up network has names only
      expect(await reason(safeFetch('https://ci.example.com/', { resolve, fetch: net({ 'ci.example.com': 200 }) }))).toBe('ok')
      expect((await fetchChecked('https://ci.example.com/', {}, { resolve, fetch: net({ 'ci.example.com': 204 }) })).status).toBe(204)
    } finally {
      real.mockRestore()
    }
  })

  test('keeps the authority that the caller trusts for this server', async () => {
    const tls: unknown[] = []
    await fetchAt(['93.184.216.34'], new URL('https://db.example.com/'), { tls: { ca: 'theirs', serverName: 'other' } } as RequestInit, async (_url, init) => { tls.push((init as { tls?: unknown }).tls); return new Response() })
    expect(tls).toEqual([{ ca: 'theirs', serverName: 'db.example.com' }])
  })

  test('a name whose server never answers takes no longer than the call may, on each hop, and ends with its caller', async () => {
    const silent = () => new Promise<never>(() => {})
    expect(await reason(safeFetch('https://silent.example.com/', { resolve: silent, timeoutMs: 20 }))).toBe('timeout')
    expect(await reason(safeFetch('https://silent.example.com/', { resolve: silent, timeoutMs: 20, stream: true }))).toBe('timeout')
    const hop = (host: string) => (host === 'first.example.com' ? Promise.resolve(['93.184.216.34']) : silent())
    const fetch = async () => new Response(null, { status: 302, headers: { location: 'https://silent.example.com/' } })
    expect(await reason(safeFetch('https://first.example.com/', { resolve: hop, fetch, maxRedirects: 1, timeoutMs: 20 }))).toBe('timeout')
    const ends = new AbortController()
    const call = reason(safeFetch('https://silent.example.com/', { resolve: silent, signal: ends.signal }))
    ends.abort()
    expect(await call).toBe('network')
    await expect(fetchChecked('https://silent.example.com/', { signal: AbortSignal.timeout(20) }, { resolve: silent })).rejects.toThrow('timed out')
    await expect(fetchChecked('https://silent.example.com/', { signal: AbortSignal.abort(new Error('gone')) }, { resolve: silent })).rejects.toThrow('gone')
  })

  test('behind a proxy the call goes by its name: the proxy looks it up', async () => {
    process.env.HTTPS_PROXY = 'http://proxy.example:3128'
    expect(await reason(safeFetch('https://ci.example.com/', { pinned: true, resolve: resolveTo('93.184.216.34'), fetch: net({ 'ci.example.com': 200 }) }))).toBe('ok')
    expect(called.map((c) => c.url)).toEqual(['https://ci.example.com/'])
  })

  test('a name that is not known here goes to the proxy as it is only where that is said (CTL-10), and one that leads inside is refused there too', async () => {
    const inside = async (host: string) => reason(safeFetch(`https://${host}/`, { fetch: net({ [host]: 200 }) }))
    process.env.HTTPS_PROXY = 'http://proxy.example:3128'
    expect(await inside('only-the-proxy-knows.invalid')).toBe('dns_failed')
    setProxyResolves(true)
    try {
      expect(await inside('only-the-proxy-knows.invalid')).toBe('ok')
      expect(await inside('localhost')).toBe('address_blocked:loopback')
      expect(await reason(safeFetch('https://10.0.0.1/', { fetch: net({ '10.0.0.1': 200 }) }))).toBe('address_blocked:private')
      delete process.env.HTTPS_PROXY
      expect(await inside('only-the-proxy-knows.invalid')).toBe('dns_failed')
    } finally {
      setProxyResolves(false)
    }
  })

  test('a part of the own network that the installation allows for one kind of calls counts for that kind alone, on each hop, with or without the lookup', async () => {
    const at = (out: SafeFetchOptions['out'], address: string, more: Partial<SafeFetchOptions> = {}) =>
      reason(callOut('https://jira.inside.test/', { out, resolve: resolveTo(address), fetch: net({ 'jira.inside.test': 200 }), ...more }))
    expect(await at('sources', '10.20.0.16')).toBe('address_blocked:private')
    setAllowedInside({ sources: ['10.20.0.0/24'] })
    try {
      expect(await at('sources', '10.20.0.16')).toBe('ok')
      for (const out of ['addresses', 'git_host', 'chat'] as const) expect(await at(out, '10.20.0.16')).toBe('address_blocked:private')
      expect(await at('sources', '10.20.1.16')).toBe('address_blocked:private')
      expect(await at('sources', '169.254.169.254')).toBe('address_blocked:link-local')
      // what a caller allows itself comes on top
      expect(await at('sources', '10.30.0.1', { allowAddresses: ['10.30.0.0/24'] })).toBe('ok')
      expect(await at('sources', '10.20.0.16', { allowAddresses: ['10.30.0.0/24'] })).toBe('ok')
      // an answer that sends on to an address beside it
      const on = async () => new Response(null, { status: 302, headers: { location: 'https://10.20.1.16/' } })
      expect(await at('sources', '10.20.0.16', { maxRedirects: 1, fetch: on })).toBe('address_blocked:private')
    } finally {
      setAllowedInside({})
    }
    expect(await at('sources', '10.20.0.16')).toBe('address_blocked:private')
  })
})
