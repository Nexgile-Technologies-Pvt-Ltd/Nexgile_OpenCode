/**
 * The runner's `#url` (follow-up to RUN-10): public addresses only, checked on every redirect.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import type { HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import { setLogWriters } from '../log.ts'
import {
  directHostEntries,
  guardedFetch,
  ipv6ToBigInt,
  isLocalAddress,
  matchesHostEntry,
  proxiedByEnv,
  urlContextOverride,
  urlRefusal,
  UrlRefusedError,
  type UrlGuardOptions,
} from '../url-guard.ts'

const PUBLIC_V4 = '93.184.215.14'

/** Names resolve from this map; anything else does not resolve. */
function fakeDns(map: Record<string, string[]>): (host: string) => Promise<string[]> {
  return async host => {
    const found = map[host]
    if (!found) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' })
    return found
  }
}

const noDirect: UrlGuardOptions = { directHosts: () => [], proxied: () => false }

describe('isLocalAddress', () => {
  it('refuses every IPv4 range that is not public', () => {
    for (const ip of ['0.0.0.0', '0.1.2.3', '10.0.0.1', '10.255.255.255', '100.64.0.1', '100.127.255.255', '127.0.0.1', '127.255.255.254',
      '169.254.169.254', '169.254.0.1', '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.0.2.1', '192.88.99.1', '192.168.0.1',
      '192.168.255.255', '198.18.0.1', '198.19.255.255', '198.51.100.7', '203.0.113.9', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255']) {
      expect(isLocalAddress(ip), ip).toBe(true)
    }
  })

  it('allows public IPv4, including the neighbours of each private range', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', PUBLIC_V4, '9.255.255.255', '11.0.0.0', '100.63.255.255', '100.128.0.0', '126.255.255.255',
      '128.0.0.1', '169.253.255.255', '169.255.0.0', '172.15.255.255', '172.32.0.0', '192.167.255.255', '192.169.0.0', '198.17.255.255',
      '198.20.0.0', '223.255.255.255']) {
      expect(isLocalAddress(ip), ip).toBe(false)
    }
  })

  it('refuses IPv6 loopback, unspecified, unique local, link-local, multicast and documentation, in any spelling', () => {
    for (const ip of ['::1', '0:0:0:0:0:0:0:1', '0000:0000:0000:0000:0000:0000:0000:0001', '[::1]', '::', 'fe80::1', 'fe80::1%eth0', 'FE80::ABCD',
      'febf::1', 'fc00::1', 'fd12:3456:789a::1', 'fdff:ffff::', 'ff02::1', 'fec0::1', '2001:db8::1', '100::1', '64:ff9b:1::1']) {
      expect(isLocalAddress(ip), ip).toBe(true)
    }
  })

  it('reads IPv4 inside IPv6: mapped, compatible, translated, NAT64 and 6to4', () => {
    for (const ip of ['::ffff:127.0.0.1', '::ffff:7f00:1', '::FFFF:7F00:0001', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe',
      '::127.0.0.1', '::ffff:0:127.0.0.1', '64:ff9b::a9fe:a9fe', '64:ff9b::127.0.0.1', '2002:7f00:1::1', '2002:a9fe:a9fe::', '2002:c0a8:101::42']) {
      expect(isLocalAddress(ip), ip).toBe(true)
    }
    for (const ip of ['::ffff:8.8.8.8', '::ffff:808:808', '64:ff9b::808:808', '2002:808:808::1', '2606:4700:4700::1111', '2001:4860:4860::8888', '2a00:1450:4001::200e']) {
      expect(isLocalAddress(ip), ip).toBe(false)
    }
  })

  it('counts anything that is not an IP address as local', () => {
    for (const value of ['', 'example.com', '1.2.3', '1.2.3.4.5', '256.1.1.1', '1::2::3', 'gggg::1', ':::']) expect(isLocalAddress(value), value).toBe(true)
  })

  it('parses IPv6 as 128 bits', () => {
    expect(ipv6ToBigInt('::1')).toBe(1n)
    expect(ipv6ToBigInt('::ffff:127.0.0.1')).toBe(0xffff7f000001n)
    expect(ipv6ToBigInt('1:2:3:4:5:6:7:8')).toBe(0x00010002000300040005000600070008n)
    expect(ipv6ToBigInt('1:2:3:4:5:6:7:8:9')).toBeNull()
    expect(ipv6ToBigInt('1:2:3:4::5:6:7:8')).toBeNull()
    expect(ipv6ToBigInt('::ffff:1.2.3')).toBeNull()
  })
})

describe('matchesHostEntry and the direct hosts', () => {
  it('reads NO_PROXY entries as curl does', () => {
    const cases: Array<[string, string, boolean]> = [
      ['platform-api', 'platform-api', true],
      ['platform-api.internal', 'platform-api.internal', true],
      ['api.platform.internal', 'platform.internal', true],
      ['api.platform.internal', '.platform.internal', true],
      ['platform.internal', '.platform.internal', true],
      ['api.platform.internal', '*.platform.internal', true],
      ['notplatform.internal', 'platform.internal', false],
      ['platform.internal.evil.com', 'platform.internal', false],
      ['platform-api', 'platform-api:4101', true],
      ['::1', '[::1]:80', true],
      ['10.1.2.3', '10.0.0.0/8', true],
      ['11.0.0.1', '10.0.0.0/8', false],
      ['10.1.2.3', '10.0.0.0/33', false],
      ['example.com', '*', false],
      ['example.com', '', false],
      ['example.com', '.', false],
      ['PLATFORM-API'.toLowerCase(), ' Platform-API ', true],
    ]
    for (const [host, entry, expected] of cases) expect(matchesHostEntry(host, entry), `${host} ~ ${entry}`).toBe(expected)
  })

  it('names the platform URL, the JWKS URL, the OpenTelemetry endpoint and every NO_PROXY entry', () => {
    expect(directHostEntries({
      NEXGILE_PLATFORM_URL: 'http://platform-api.internal:4101',
      NEXGILE_RUNNER_JWKS_URL: 'https://keys.example.net/internal/v1/jwks.json',
      NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://otel-collector:4318',
      NO_PROXY: 'localhost, .svc.cluster.local,platform-api.internal',
      no_proxy: '10.0.0.0/8',
    })).toEqual(['platform-api.internal', 'keys.example.net', 'otel-collector', 'localhost', '.svc.cluster.local', '10.0.0.0/8'])
    expect(directHostEntries({ NEXGILE_PLATFORM_URL: 'not a url' })).toEqual([])
  })

  it('tells whether a proxy applies by scheme', () => {
    expect(proxiedByEnv(new URL('https://a.example/'), { HTTPS_PROXY: 'http://gw:3128' })).toBe(true)
    expect(proxiedByEnv(new URL('http://a.example/'), { HTTPS_PROXY: 'http://gw:3128' })).toBe(false)
    expect(proxiedByEnv(new URL('http://a.example/'), { http_proxy: 'http://gw:3128' })).toBe(true)
    expect(proxiedByEnv(new URL('https://a.example/'), { HTTPS_PROXY: ' ' })).toBe(false)
  })
})

describe('urlRefusal', () => {
  const dns = fakeDns({
    'public.example': [PUBLIC_V4],
    'mixed.example': [PUBLIC_V4, '10.0.0.5'],
    'mapped.example': ['::ffff:127.0.0.1'],
    'v6.example': ['2606:4700:4700::1111'],
    '127.0.0.1.nip.io': ['127.0.0.1'],
    'meta.example': ['169.254.169.254'],
  })
  const refusal = (url: string, options: UrlGuardOptions = {}) => urlRefusal(new URL(url), { lookup: dns, ...noDirect, ...options })

  it('allows a public name and a public address', async () => {
    expect(await refusal('https://public.example/docs')).toBeNull()
    expect(await refusal('https://v6.example/')).toBeNull()
    expect(await refusal(`http://${PUBLIC_V4}:8080/`)).toBeNull()
    expect(await refusal('http://[2606:4700:4700::1111]/')).toBeNull()
  })

  it('refuses other schemes', async () => {
    for (const url of ['ftp://public.example/', 'file:///etc/passwd', 'data:text/plain,hi', 'gopher://public.example/']) expect(await refusal(url), url).toBe('scheme')
  })

  it('refuses localhost names and the metadata name before any lookup', async () => {
    let lookups = 0
    const counting = async (host: string) => { lookups++; return dns(host) }
    for (const url of ['http://localhost:9101/ready', 'http://LOCALHOST./', 'http://api.localhost/', 'http://metadata.google.internal/computeMetadata/v1/']) {
      expect(await refusal(url, { lookup: counting }), url).toBe('local_name')
    }
    expect(lookups).toBe(0)
  })

  it('refuses typed private addresses in every spelling the URL parser accepts', async () => {
    for (const url of ['http://127.0.0.1:9101/ready', 'http://[::1]/', 'http://0x7f000001/', 'http://2130706433/', 'http://017700000001/', 'http://127.1/',
      'http://0/', 'http://[::ffff:127.0.0.1]/', 'http://169.254.169.254/latest/meta-data/', 'http://[fd00::1]/', 'http://10.0.0.1./']) {
      expect(await refusal(url), url).toBe('private_address')
    }
  })

  it('refuses a name when any of its addresses is private', async () => {
    expect(await refusal('http://mixed.example/')).toBe('private_address')
    expect(await refusal('http://mapped.example/')).toBe('private_address')
    expect(await refusal('http://127.0.0.1.nip.io/')).toBe('private_address')
    expect(await refusal('http://meta.example/')).toBe('private_address')
  })

  it('refuses the hosts reached without the gateway by name, whatever they resolve to', async () => {
    const directHosts = () => ['platform-api.internal', '.svc.cluster.local', 'public.example:4101']
    expect(await refusal('http://platform-api.internal:4101/internal/v1/jwks.json', { directHosts })).toBe('direct_host')
    expect(await refusal('http://collector.monitoring.svc.cluster.local/', { directHosts })).toBe('direct_host')
    expect(await refusal('https://public.example/', { directHosts })).toBe('direct_host')
    expect(await refusal('https://v6.example/', { directHosts })).toBeNull()
  })

  it('leaves a name that does not resolve here to the proxy, and refuses it without one', async () => {
    expect(await refusal('https://unknown.example/', { proxied: () => true })).toBeNull()
    expect(await refusal('https://unknown.example/', { proxied: () => false })).toBe('unresolved')
    expect(await refusal('https://empty.example/', { lookup: async () => [], proxied: () => false })).toBe('unresolved')
    // A proxy does not make a private answer acceptable
    expect(await refusal('http://mixed.example/', { proxied: () => true })).toBe('private_address')
  })
})

describe('guardedFetch', () => {
  const dns = fakeDns({ 'a.example': [PUBLIC_V4], 'b.example': ['8.8.8.8'], 'inner.example': ['10.1.2.3'] })

  /** A fake fetch that answers by URL, recording each request and its init. */
  function fakeFetch(routes: Record<string, () => Response>) {
    const seen: Array<{ url: string; init?: RequestInit }> = []
    const impl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      seen.push({ url, init })
      const route = routes[url]
      return route ? route() : new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    return { impl, seen }
  }
  const redirect = (location: string, status = 302) => () => new Response(null, { status, headers: { location } })

  it('requests with redirect manual and passes the rest of init', async () => {
    const { impl, seen } = fakeFetch({ 'https://a.example/': () => new Response('hello') })
    const response = await guardedFetch({ fetchImpl: impl, lookup: dns, ...noDirect })('https://a.example/', { redirect: 'follow', headers: { Accept: 'text/html' } })
    expect(await response.text()).toBe('hello')
    expect(seen[0]!.init?.redirect).toBe('manual')
    expect(seen[0]!.init?.headers).toEqual({ Accept: 'text/html' })
  })

  it('follows public redirects, absolute and relative, checking each host', async () => {
    const looked: string[] = []
    const { impl, seen } = fakeFetch({
      'https://a.example/start': redirect('https://b.example/next', 301),
      'https://b.example/next': redirect('/final?x=1', 307),
      'https://b.example/final?x=1': () => new Response('done'),
    })
    const lookup = async (host: string) => { looked.push(host); return dns(host) }
    const response = await guardedFetch({ fetchImpl: impl, lookup, ...noDirect })('https://a.example/start')
    expect(await response.text()).toBe('done')
    expect(seen.map(s => s.url)).toEqual(['https://a.example/start', 'https://b.example/next', 'https://b.example/final?x=1'])
    expect(looked).toEqual(['a.example', 'b.example', 'b.example'])
  })

  it('refuses a redirect to a private address without requesting it', async () => {
    for (const target of ['http://127.0.0.1:9101/ready', 'http://inner.example/meta', 'http://[::1]/', 'http://localhost/', 'file:///etc/passwd']) {
      const { impl, seen } = fakeFetch({ 'https://a.example/r': redirect(target) })
      const error = await guardedFetch({ fetchImpl: impl, lookup: dns, ...noDirect })('https://a.example/r').catch(e => e)
      expect(error, target).toBeInstanceOf(UrlRefusedError)
      expect(seen.map(s => s.url), target).toEqual(['https://a.example/r'])
    }
  })

  it('refuses the first address before any request', async () => {
    const { impl, seen } = fakeFetch({})
    const error = await guardedFetch({ fetchImpl: impl, lookup: dns, ...noDirect })('http://169.254.169.254/latest/meta-data/').catch(e => e)
    expect(error).toBeInstanceOf(UrlRefusedError)
    expect((error as UrlRefusedError).reason).toBe('private_address')
    expect(seen).toEqual([])
  })

  it('stops after 5 redirects, and returns a redirect without Location as it is', async () => {
    const routes: Record<string, () => Response> = {}
    for (let i = 0; i < 10; i++) routes[`https://a.example/${i}`] = redirect(`/${i + 1}`)
    const { impl, seen } = fakeFetch(routes)
    const error = await guardedFetch({ fetchImpl: impl, lookup: dns, ...noDirect })('https://a.example/0').catch(e => e)
    expect(String(error)).toContain('more than 5 redirects')
    expect(seen).toHaveLength(6)
    const bare = fakeFetch({ 'https://a.example/': () => new Response(null, { status: 303 }) })
    expect((await guardedFetch({ fetchImpl: bare.impl, lookup: dns, ...noDirect })('https://a.example/')).status).toBe(303)
  })
})

describe('Bun fetch with the guard, against a real server', () => {
  // The server listens on loopback; the guard sees it as `site.example` (public), and the fetch below
  // sends `site.example` requests to it. A redirect to the loopback address itself must be refused.
  let server: ReturnType<typeof Bun.serve>
  const hits: string[] = []
  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(req) {
        const url = new URL(req.url)
        hits.push(url.pathname)
        if (url.pathname === '/to-loopback') return new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${server.port}/meta` } })
        if (url.pathname === '/to-page') return new Response(null, { status: 302, headers: { location: '/page' } })
        if (url.pathname === '/meta') return Response.json({ AccessKeyId: 'FAKE-INTERNAL-ONLY' })
        if (url.pathname === '/page') return new Response('<html><head><title>A public page</title></head><body><h1>A public page</h1><p>Hello from the page.</p></body></html>', { headers: { 'content-type': 'text/html' } })
        return new Response('nope', { status: 404 })
      },
    })
  })
  afterAll(() => server.stop(true))

  const options = (): UrlGuardOptions & { fetchImpl: typeof fetch } => ({
    lookup: fakeDns({ 'site.example': [PUBLIC_V4] }),
    ...noDirect,
    fetchImpl: ((input: string | URL | Request, init?: RequestInit) => fetch(String(input).replace('http://site.example', `http://127.0.0.1:${server.port}`), init)) as unknown as typeof fetch,
  })

  it('sees Bun\'s own 302 with redirect manual and refuses the loopback hop', async () => {
    hits.length = 0
    const error = await guardedFetch(options())('http://site.example/to-loopback').catch(e => e)
    expect(error).toBeInstanceOf(UrlRefusedError)
    expect(hits).toEqual(['/to-loopback'])
  })

  it('resolves #url through the override: a public page is added, a loopback redirect is refused and logged', async () => {
    const lines: string[] = []
    const restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
    try {
      let coreCalls = 0
      const core: HandlerFn = async () => { coreCalls++; return { ok: true, item: { label: 'core', body: '' } } }
      const handler = urlContextOverride(options())(core)
      const ctx = { principal: { sub: 'user-1' } } as unknown as RequestContext

      const page = await handler(ctx, { provider: 'url', argument: 'http://site.example/to-page' }) as { ok: boolean; item?: { label: string; body: string; attrs?: Record<string, string> } }
      expect(page.ok).toBe(true)
      expect(page.item!.label).toBe('A public page')
      expect(page.item!.body).toContain('Hello from the page.')
      expect(page.item!.attrs?.url).toContain('/page')

      hits.length = 0
      const refused = await handler(ctx, { provider: 'url', argument: 'http://site.example/to-loopback' }) as { ok: boolean; error?: string }
      expect(refused.ok).toBe(false)
      expect(refused.error).toContain('in the cloud, #url fetches public web pages only (it is a local or private address)')
      expect(refused.error).not.toContain('FAKE-INTERNAL-ONLY')
      expect(hits).toEqual(['/to-loopback'])
      const logged = lines.filter(l => l.includes(' rpc.url_refused '))
      expect(logged).toHaveLength(1)
      expect(logged[0]).toContain('"reason":"private_address"')
      expect(logged[0]).toContain('"sub":"user-1"')
      expect(logged[0]).not.toContain('site.example')

      // Other providers go to core; a missing link is #url's own error, not a refusal
      expect(await handler(ctx, { provider: 'folder', argument: '.' })).toEqual({ ok: true, item: { label: 'core', body: '' } })
      expect(coreCalls).toBe(1)
      const empty = await handler(ctx, { provider: 'url', argument: '  ' }) as { ok: boolean; error?: string }
      expect(empty.ok).toBe(false)
      expect(empty.error).toContain('Add a link after #url')
      expect(lines.filter(l => l.includes(' rpc.url_refused '))).toHaveLength(1)
    } finally {
      restore()
    }
  })
})
