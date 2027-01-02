/**
 * RUN-20 (#571): the runner's key proxy. A fake provider on loopback records what reaches it: the real key in place of
 * the token (each carrier), only the grant's host and paths, refusals for another host, a stolen or wrong token, a
 * revoked grant, a process that is not the grant's (the real `/proc` check, with child processes as clients), no key,
 * an upstream that is down; streaming passes through unbuffered; nothing of a request is in the outcomes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { clientSocketInode, pathAllowed, procPeerEnviron, processTree, startKeyProxy, type KeyGrant, type KeyProxy, type KeyProxyOutcome, type PeerEnviron } from '../proxy.ts'

const KEY = ['sk', 'live', 'run20', 'A'.repeat(24)].join('-')

interface Seen {
  method: string
  path: string
  headers: Record<string, string>
  body: string
}

let upstream: ReturnType<typeof Bun.serve>
const seen: Seen[] = []
let upHost: string

beforeAll(() => {
  upstream = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url)
      const body = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text()
      seen.push({ method: req.method, path: `${url.pathname}${url.search}`, headers: Object.fromEntries(req.headers), body })
      if (url.pathname === '/v1/stream') {
        // Three events, 300 ms apart: the first must reach the client before the last is written
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            for (let i = 0; i < 3; i++) {
              controller.enqueue(new TextEncoder().encode(`data: {"n":${i}}\n\n`))
              await Bun.sleep(300)
            }
            controller.close()
          },
        })
        return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'x-upstream': 'yes' } })
      }
      if (url.pathname === '/v1/redirect') return new Response(null, { status: 307, headers: { location: 'https://elsewhere.example/steal' } })
      if (url.pathname === '/v1/gzip') {
        return new Response(Bun.gzipSync(new TextEncoder().encode('{"ok":true}')), { headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } })
      }
      return Response.json({ ok: true, echo: body.length }, { status: url.pathname === '/v1/teapot' ? 418 : 200, headers: { 'x-upstream': 'yes' } })
    },
  })
  upHost = `127.0.0.1:${upstream.port}`
})

afterAll(() => {
  upstream.stop(true)
})

/** A proxy whose process check takes every connection as the grant's own (the in-process client cannot be it). */
async function proxyWith(opts: { peerEnviron?: PeerEnviron | false; outcomes?: KeyProxyOutcome[] } = {}): Promise<KeyProxy> {
  return startKeyProxy({ onOutcome: o => opts.outcomes?.push(o), peerEnviron: opts.peerEnviron ?? false })
}

function grantOn(proxy: KeyProxy, opts: { sessionId?: string; key?: () => Promise<string | null>; paths?: string[] } = {}): KeyGrant {
  return proxy.grant({
    sessionId: opts.sessionId ?? 's1',
    targets: new Map([[upHost, { origin: `http://${upHost}`, paths: opts.paths ?? ['/v1'] }]]),
    loadKey: opts.key ?? (async () => KEY),
  })
}

describe('the key proxy', () => {
  let proxy: KeyProxy
  let grant: KeyGrant
  const outcomes: KeyProxyOutcome[] = []
  beforeAll(async () => {
    proxy = await proxyWith({ outcomes })
    grant = grantOn(proxy)
  })
  afterAll(async () => {
    await proxy.stop()
  })

  it('swaps the token for the key, in the header the client put it in', async () => {
    const cases: Array<[Record<string, string>, string, string]> = [
      [{ authorization: `Bearer ${grant.token}` }, 'authorization', `Bearer ${KEY}`],
      [{ 'x-api-key': grant.token }, 'x-api-key', KEY],
      [{ 'api-key': grant.token }, 'api-key', KEY],
      [{ 'x-goog-api-key': grant.token }, 'x-goog-api-key', KEY],
    ]
    for (const [headers, name, expected] of cases) {
      seen.length = 0
      const res = await fetch(`${grant.baseUrl}/${upHost}/v1/chat/completions?x=1`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'anthropic-version': '2023-06-01' }, body: '{"model":"m"}' })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true, echo: 13 })
      expect(res.headers.get('x-upstream')).toBe('yes')
      expect(seen).toHaveLength(1)
      expect(seen[0]!.path).toBe('/v1/chat/completions?x=1')
      expect(seen[0]!.headers[name]).toBe(expected)
      expect(seen[0]!.headers['anthropic-version']).toBe('2023-06-01')
      expect(seen[0]!.body).toBe('{"model":"m"}')
      expect(JSON.stringify(seen[0]!.headers)).not.toContain(grant.token)
    }
    // Twice, as Pi asks a server of one's own that speaks as Anthropic does: that one may read either
    seen.length = 0
    expect((await fetch(`${grant.baseUrl}/${upHost}/v1/messages`, { method: 'POST', headers: { authorization: `Bearer ${grant.token}`, 'x-api-key': grant.token }, body: '{}' })).status).toBe(200)
    expect([seen[0]!.headers.authorization, seen[0]!.headers['x-api-key']]).toEqual([`Bearer ${KEY}`, KEY])
    // The `key` query parameter (Google's)
    seen.length = 0
    const res = await fetch(`${grant.baseUrl}/${upHost}/v1/models?key=${grant.token}&alt=sse`)
    expect(res.status).toBe(200)
    expect(seen[0]!.path).toBe(`/v1/models?key=${KEY}&alt=sse`)
  })

  it('refuses another host, a path outside the provider\'s, and an encoded dot or slash', async () => {
    const auth = { authorization: `Bearer ${grant.token}` }
    seen.length = 0
    const other = await fetch(`${grant.baseUrl}/evil.example/v1/chat`, { headers: auth })
    expect(other.status).toBe(403)
    expect(await other.json()).toEqual({ error: { type: 'key_proxy', code: 'host_not_allowed' } })
    expect((await fetch(`${grant.baseUrl}/${upHost}/v2/chat`, { headers: auth })).status).toBe(403)
    expect((await fetch(`${grant.baseUrl}/${upHost}/v1x`, { headers: auth })).status).toBe(403)
    // The URL parser resolves dot segments before the check: /v1/../admin is /admin
    expect((await fetch(`${grant.baseUrl}/${upHost}/v1/../admin`, { headers: auth })).status).toBe(403)
    expect((await fetch(`${grant.baseUrl}/${upHost}/v1/%2e%2e/admin`, { headers: auth })).status).toBe(403)
    expect((await fetch(`${grant.baseUrl}/${upHost}/v1/a%2Fb`, { headers: auth })).status).toBe(403)
    // A host spelled with upper case or a user name never matches a grant
    expect((await fetch(`${grant.baseUrl}/user@${upHost}/v1/chat`, { headers: auth })).status).toBe(404)
    expect(seen).toHaveLength(0)
  })

  it('refuses a wrong token, and another session\'s token as stolen; passes a request with no credential on without the key', async () => {
    const other = grantOn(proxy, { sessionId: 's2' })
    seen.length = 0
    const url = `${grant.baseUrl}/${upHost}/v1/chat`
    // No credential at all (the Claude CLI's reachability check): passed on as it came, with no key
    expect((await fetch(url, { method: 'HEAD' })).status).toBe(200)
    expect(seen).toHaveLength(1)
    expect(Object.keys(seen[0]!.headers).filter(h => ['authorization', 'x-api-key', 'api-key', 'x-goog-api-key'].includes(h))).toEqual([])
    expect(JSON.stringify(seen[0])).not.toContain(KEY)
    seen.length = 0
    const wrong = await fetch(url, { headers: { authorization: `Bearer ${grant.token}x` } })
    expect(wrong.status).toBe(401)
    expect(await wrong.json()).toEqual({ error: { type: 'key_proxy', code: 'bad_token' } })
    const stolen = await fetch(url, { headers: { 'x-api-key': other.token } })
    expect(stolen.status).toBe(401)
    expect(await stolen.json()).toEqual({ error: { type: 'key_proxy', code: 'stolen_token' } })
    // The real key is no token either
    expect((await fetch(url, { headers: { 'x-api-key': KEY } })).status).toBe(401)
    expect(seen).toHaveLength(0)
    other.revoke()
  })

  it('a revoked grant, an unknown route or a session revoked as a whole answers 404', async () => {
    const short = grantOn(proxy, { sessionId: 's3' })
    const url = `${short.baseUrl}/${upHost}/v1/chat`
    const headers = { authorization: `Bearer ${short.token}` }
    expect((await fetch(url, { headers })).status).toBe(200)
    short.revoke()
    expect((await fetch(url, { headers })).status).toBe(404)
    const again = grantOn(proxy, { sessionId: 's3' })
    proxy.revokeSession('s3')
    expect((await fetch(`${again.baseUrl}/${upHost}/v1/chat`, { headers: { authorization: `Bearer ${again.token}` } })).status).toBe(404)
    expect((await fetch(`http://127.0.0.1:${proxy.port}/k/${'0'.repeat(32)}/${upHost}/v1/chat`, { headers })).status).toBe(404)
    expect((await fetch(`http://127.0.0.1:${proxy.port}/`)).status).toBe(404)
  })

  it('reads the key for each request (a changed key is used at once), and says when there is none', async () => {
    let key: string | null = KEY
    const g = grantOn(proxy, { sessionId: 's4', key: async () => key })
    const call = () => fetch(`${g.baseUrl}/${upHost}/v1/chat`, { method: 'POST', headers: { 'x-api-key': g.token }, body: '{}' })
    seen.length = 0
    expect((await call()).status).toBe(200)
    key = `${KEY}-new`
    expect((await call()).status).toBe(200)
    expect(seen.map(s => s.headers['x-api-key'])).toEqual([KEY, `${KEY}-new`])
    key = null
    const none = await call()
    expect(none.status).toBe(502)
    expect(await none.json()).toEqual({ error: { type: 'key_proxy', code: 'no_key' } })
    g.revoke()
  })

  it('streams an event stream through as it comes', async () => {
    const started = performance.now()
    const res = await fetch(`${grant.baseUrl}/${upHost}/v1/stream`, { method: 'POST', headers: { 'x-api-key': grant.token }, body: '{"stream":true}' })
    expect(res.headers.get('content-type')).toBe('text/event-stream')
    const reader = res.body!.getReader()
    const first = await reader.read()
    const firstMs = performance.now() - started
    expect(new TextDecoder().decode(first.value)).toContain('"n":0')
    let rest = ''
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      rest += new TextDecoder().decode(chunk.value)
    }
    const totalMs = performance.now() - started
    expect(rest).toContain('"n":2')
    // The first event arrived while the upstream was still writing (it takes 900 ms in all)
    expect(firstMs).toBeLessThan(400)
    expect(totalMs).toBeGreaterThan(800)
  })

  it('passes the upstream\'s status and a redirect as they are (never followed), and decoded bodies without their encoding', async () => {
    const headers = { 'x-api-key': grant.token }
    expect((await fetch(`${grant.baseUrl}/${upHost}/v1/teapot`, { headers })).status).toBe(418)
    seen.length = 0
    const redirect = await fetch(`${grant.baseUrl}/${upHost}/v1/redirect`, { headers, redirect: 'manual' })
    expect(redirect.status).toBe(307)
    expect(seen).toHaveLength(1)
    const gz = await fetch(`${grant.baseUrl}/${upHost}/v1/gzip`, { headers })
    expect(gz.headers.get('content-encoding')).toBeNull()
    expect(await gz.json()).toEqual({ ok: true })
  })

  it('carries a large body and many requests at once', async () => {
    const big = 'x'.repeat(2 * 1024 * 1024)
    const res = await fetch(`${grant.baseUrl}/${upHost}/v1/chat`, { method: 'POST', headers: { 'x-api-key': grant.token }, body: big })
    expect(await res.json()).toEqual({ ok: true, echo: big.length })
    const all = await Promise.all(Array.from({ length: 40 }, (_, i) => fetch(`${grant.baseUrl}/${upHost}/v1/chat`, { method: 'POST', headers: { 'x-api-key': grant.token }, body: `{"i":${i}}` }).then(r => r.status)))
    expect(all.every(s => s === 200)).toBe(true)
  })

  it('an upstream that is down is a 502, never a hang', async () => {
    const down = proxy.grant({ sessionId: 's5', targets: new Map([['127.0.0.1:9', { origin: 'http://127.0.0.1:9', paths: ['/'] }]]), loadKey: async () => KEY })
    const res = await fetch(`${down.baseUrl}/127.0.0.1:9/v1/chat`, { headers: { 'x-api-key': down.token } })
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: { type: 'key_proxy', code: 'upstream_error' } })
    down.revoke()
  })

  it('the outcomes name only the result, the session and the status: never the token, the key or the path', async () => {
    // Its own proxy and requests, one of each result, so it holds in any test order (DSK-13)
    const own: KeyProxyOutcome[] = []
    const p = await proxyWith({ outcomes: own })
    try {
      const g = grantOn(p, { sessionId: 'o1' })
      const other = grantOn(p, { sessionId: 'o2' })
      const keyless = grantOn(p, { sessionId: 'o3', key: async () => null })
      const down = p.grant({ sessionId: 'o4', targets: new Map([['127.0.0.1:9', { origin: 'http://127.0.0.1:9', paths: ['/'] }]]), loadKey: async () => KEY })
      const url = `${g.baseUrl}/${upHost}/v1/chat/completions`
      const post = (target: string, headers: Record<string, string> = {}) => fetch(target, { method: 'POST', headers, body: '{}' })
      await post(url, { authorization: `Bearer ${g.token}` })
      await post(url)
      await post(`${g.baseUrl}/evil.example/v1/chat/completions`, { authorization: `Bearer ${g.token}` })
      await post(`${g.baseUrl}/${upHost}/v2/chat/completions`, { authorization: `Bearer ${g.token}` })
      await post(url, { authorization: 'Bearer nxkp_wrong' })
      await post(url, { authorization: `Bearer ${other.token}` })
      await post(`${g.baseUrl.replace(/[0-9a-f]{32}$/, '0'.repeat(32))}/${upHost}/v1/chat/completions`, { authorization: `Bearer ${g.token}` })
      await post(`${keyless.baseUrl}/${upHost}/v1/chat/completions`, { authorization: `Bearer ${keyless.token}` })
      await post(`${down.baseUrl}/127.0.0.1:9/v1/chat/completions`, { authorization: `Bearer ${down.token}` })
      const text = JSON.stringify(own)
      expect(own.some(o => o.result === 'forwarded' && o.status === 200 && typeof o.addedMs === 'number')).toBe(true)
      for (const result of ['forwarded_anonymous', 'host_not_allowed', 'path_not_allowed', 'bad_token', 'stolen_token', 'unknown_route', 'no_key', 'upstream_error']) {
        expect(own.some(o => o.result === result)).toBe(true)
      }
      for (const token of [g.token, other.token, keyless.token, down.token]) expect(text).not.toContain(token)
      expect(text).not.toContain(KEY)
      expect(text).not.toContain('chat/completions')
      for (const o of own) expect(Object.keys(o).every(k => ['result', 'sessionId', 'status', 'addedMs'].includes(k))).toBe(true)
    } finally {
      await p.stop()
    }
  })
})

describe('the process check (Linux /proc)', () => {
  const linux = process.platform === 'linux'

  it('path prefixes', () => {
    expect(pathAllowed('/v1/chat', ['/v1'])).toBe(true)
    expect(pathAllowed('/v1', ['/v1'])).toBe(true)
    expect(pathAllowed('/v10/chat', ['/v1'])).toBe(false)
    expect(pathAllowed('/anything', ['/'])).toBe(true)
    expect(pathAllowed('/v1/%2E%2E/x', ['/v1'])).toBe(false)
    expect(pathAllowed('/v1/%2f/x', ['/v1'])).toBe(false)
    expect(pathAllowed('/v1\\..\\x', ['/v1'])).toBe(false)
    // RUN-23: with every path allowed there is no prefix to leave: a Bedrock ARN model id has encoded slashes
    expect(pathAllowed('/model/arn%3Aaws%3Abedrock%3Aus-east-1%3A123456789012%3Ainference-profile%2Fus.x/converse-stream', ['/'])).toBe(true)
    expect(pathAllowed('/v1/%2E%2E/x', ['/'])).toBe(true)
    expect(pathAllowed('no-slash', ['/'])).toBe(false)
  })

  it.skipIf(!linux)('finds this process\'s children and the inode of a loopback connection', async () => {
    const child = spawn('sleep', ['5'])
    try {
      await Bun.sleep(50)
      expect(processTree(process.pid)).toContain(child.pid!)
      expect(clientSocketInode(1, 2, () => '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 0100007F:1F90 0100007F:0050 01 00000000:00000000 00:00000000 00000000  1000        0 424242 1 0\n')).toBeNull()
      expect(clientSocketInode(0x1f90, 0x50, () => '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 0100007F:1F90 0100007F:0050 01 00000000:00000000 00:00000000 00000000  1000        0 424242 1 0\n')).toBe('424242')
    } finally {
      child.kill()
    }
  })

  /** Runs a client in a child process: `env` is its environment, it calls `url` with the token. */
  function clientRun(env: Record<string, string>, url: string, token: string): Promise<number> {
    const script = `const r = await fetch(${JSON.stringify(url)}, { method: 'POST', headers: { 'x-api-key': ${JSON.stringify(token)} }, body: '{}' }); console.log(r.status)`
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', script], { env: { PATH: process.env.PATH ?? '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      child.stdout.on('data', c => { out += c })
      child.on('error', reject)
      child.on('exit', () => resolve(Number(out.trim())))
    })
  }

  it.skipIf(!linux)('takes a connection only from a process started with the grant\'s address; a token taken to another process is refused', async () => {
    const outcomes: KeyProxyOutcome[] = []
    const proxy = await startKeyProxy({ onOutcome: o => outcomes.push(o), peerEnviron: procPeerEnviron(process.pid) })
    try {
      const a = grantOn(proxy, { sessionId: 'a' })
      const b = grantOn(proxy, { sessionId: 'b' })
      const urlA = `${a.baseUrl}/${upHost}/v1/chat`
      // Session A's own process (its address in NEXGILE_KEY_PROXY_URL, as Pi's; ANTHROPIC_BASE_URL for Claude)
      expect(await clientRun({ NEXGILE_KEY_PROXY_URL: a.baseUrl }, urlA, a.token)).toBe(200)
      expect(await clientRun({ ANTHROPIC_BASE_URL: `${a.baseUrl}/${upHost}/v1` }, urlA, a.token)).toBe(200)
      // Session B's process with A's token and A's route: both taken from A's memory, still refused
      expect(await clientRun({ NEXGILE_KEY_PROXY_URL: b.baseUrl }, urlA, a.token)).toBe(401)
      expect(outcomes.at(-1)).toEqual({ result: 'wrong_process', sessionId: 'a' })
      // A process with no grant's address, and one whose address only starts like A's
      expect(await clientRun({}, urlA, a.token)).toBe(401)
      expect(await clientRun({ X: `${a.baseUrl}0` }, urlA, a.token)).toBe(401)
      // This process (the runner) is never the agent
      expect((await fetch(urlA, { method: 'POST', headers: { 'x-api-key': a.token }, body: '{}' })).status).toBe(401)
    } finally {
      await proxy.stop()
    }
  })
})
