/**
 * Integration tests on real listeners (Bun.serve on port 0): headers, health, metrics, 404 and 405 bodies, operator
 * routes, WebSocket routes, streamed bodies, and the shutdown sequence of the real process (spawned).
 */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { defineRoute, HEALTH_ROUTES, ROUTES } from '@nexgile/platform-client'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { HandlerDef } from '../src/http/bind-routes.ts'
import type { Principal } from '../src/http/context.ts'
import { WebSocketRouteRegistry } from '../src/server.ts'
import { baseEnv, spawnPlatform, type PlatformProcess } from './helpers/process.ts'
import { RawHttpConnection } from './helpers/raw-http.ts'
import { publicHandler, thingsCreate } from './helpers/routes.ts'
import { startTestServer, type TestServer } from './helpers/test-app.ts'

const running: TestServer[] = []
const processes: PlatformProcess[] = []
afterEach(() => {
  for (const s of running.splice(0)) s.stop()
})
afterAll(() => {
  for (const p of processes.splice(0)) p.kill('SIGKILL')
})

function serve(options: Parameters<typeof startTestServer>[0] = {}): TestServer {
  const s = startTestServer(options)
  running.push(s)
  return s
}

/** The JSON body of a test answer (the tests check its shape with expect). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (res: Response): Promise<any> => res.json()

function expectSecurityHeaders(res: Response): void {
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  expect(res.headers.get('referrer-policy')).toBe('no-referrer')
  expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin')
  expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'")
  expect(res.headers.get('x-request-id')).toMatch(/^[A-Za-z0-9-]{8,64}$/)
}

describe('real listeners', () => {
  test('GET /healthz answers 200 { status: ok, version } with the security headers; /readyz is ready', async () => {
    const s = serve()
    const res = await fetch(`${s.publicUrl}/healthz`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(await json(res)).toEqual({ status: 'ok', version: 'dev' })
    expectSecurityHeaders(res)
    const ready = await fetch(`${s.publicUrl}/readyz`)
    expect(ready.status).toBe(200)
    expect((await json(ready)).status).toBe('ready')
  })

  // Makes a certificate and starts the server: 5.1 s once on the Windows runner (main's Tests run 48791720588)
  test('with PLATFORM_INTERNAL_TLS_CERT and _KEY the internal listener serves HTTPS only (PLT-15 step 9)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'platform-api-tls-'))
    try {
      const certFile = join(dir, 'cert.pem')
      const keyFile = join(dir, 'key.pem')
      const made = Bun.spawnSync(
        ['openssl', 'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', keyFile, '-out', certFile, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1'],
        { stdout: 'ignore', stderr: 'ignore' },
      )
      if (made.exitCode !== 0) {
        console.warn('skipped: openssl could not make a test certificate')
        return
      }
      const s = serve({ config: { internalTls: { certFile, keyFile } } })
      const port = s.servers.internal?.port
      const ca = readFileSync(certFile, 'utf8')
      const res = await fetch(`https://127.0.0.1:${port}/metrics`, { tls: { ca } } as RequestInit)
      expect(res.status).toBe(200)
      expect(await res.text()).toContain('http_requests_total')
      // An unknown CA is refused, and plain HTTP gets no answer from the TLS port.
      await expect(fetch(`https://127.0.0.1:${port}/metrics`)).rejects.toThrow()
      const plain = await fetch(`http://127.0.0.1:${port}/metrics`, { signal: AbortSignal.timeout(2000) }).then(
        (r) => r.status,
        () => 'refused',
      )
      expect(plain === 'refused' || plain === 400).toBe(true)
      // The public listener stays plain HTTP.
      expect((await fetch(`${s.publicUrl}/healthz`)).status).toBe(200)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)

  test('the internal listener serves Prometheus text with http_requests_total; the public one has no /metrics', async () => {
    const s = serve()
    await fetch(`${s.publicUrl}/healthz`)
    const metrics = await fetch(`${s.internalUrl}/metrics`)
    expect(metrics.status).toBe(200)
    expect(metrics.headers.get('content-type')).toContain('text/plain; version=0.0.4')
    const text = await metrics.text()
    expect(text).toContain('# TYPE http_requests_total counter')
    expect(text).toContain('http_requests_total{route="health.live",method="GET",status="200"} 1')
    expect(text).toContain('http_request_duration_seconds_bucket')
    expect(text).toContain('process_resident_memory_bytes')
    expect((await fetch(`${s.publicUrl}/metrics`)).status).toBe(404)
  })

  test('with a metrics token, /metrics answers 401 without it and the metrics with it', async () => {
    const s = serve({ config: { metricsToken: 't' } })
    const denied = await fetch(`${s.internalUrl}/metrics`)
    expect(denied.status).toBe(401)
    expect((await json(denied)).error.code).toBe('unauthenticated')
    expect((await fetch(`${s.internalUrl}/metrics`, { headers: { Authorization: 'Bearer wrong' } })).status).toBe(401)
    const ok = await fetch(`${s.internalUrl}/metrics`, { headers: { Authorization: 'Bearer t' } })
    expect(ok.status).toBe(200)
    expect(await ok.text()).toContain('http_requests_total')
  })

  test('GET /api/v1/nope answers 404 not_found and POST /healthz 405, both with the error body and security headers', async () => {
    const s = serve()
    const missing = await fetch(`${s.publicUrl}/api/v1/nope`)
    expect(missing.status).toBe(404)
    const body = await json(missing)
    expect(body.error.code).toBe('not_found')
    expect(typeof body.error.message).toBe('string')
    expect(body.error.requestId).toBe(missing.headers.get('x-request-id'))
    expectSecurityHeaders(missing)

    const wrong = await fetch(`${s.publicUrl}/healthz`, { method: 'POST' })
    expect(wrong.status).toBe(405)
    expect((await json(wrong)).error.code).toBe('method_not_allowed')
    expect(wrong.headers.get('allow')).toContain('GET')
    expectSecurityHeaders(wrong)
  })

  test('X-Request-Id: abc12345-x comes back unchanged; <script> is replaced', async () => {
    const s = serve()
    const kept = await fetch(`${s.publicUrl}/healthz`, { headers: { 'X-Request-Id': 'abc12345-x' } })
    expect(kept.headers.get('x-request-id')).toBe('abc12345-x')
    expect(s.logs().some((l) => l.event === 'request' && l.request_id === 'abc12345-x')).toBe(true)
    const replaced = await fetch(`${s.publicUrl}/healthz`, { headers: { 'X-Request-Id': '<script>' } })
    expect(replaced.headers.get('x-request-id')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/)
  })

  test('a request with a Cookie gets Cache-Control: no-store from the real listener', async () => {
    const s = serve()
    const res = await fetch(`${s.publicUrl}/healthz`, { headers: { Cookie: 'a=b' } })
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})

describe('operator routes', () => {
  const ping = defineRoute({
    id: 'ops.ping',
    method: 'GET',
    path: '/internal/v1/ops/ping',
    response: z.strictObject({ operator: z.string().max(64) }),
    auth: 'operator',
    scope: 'none',
  })
  const pingHandler: HandlerDef = {
    authz: async (ctx) => (ctx.principal.kind === 'operator' ? 'allow' : 'deny'),
    rateLimit: { key: 'ip', limit: 100, windowSeconds: 60 },
    audit: null,
    handle: async (ctx) => ({ operator: (ctx.principal as Extract<Principal, { kind: 'operator' }>).name }),
  }
  const withPing = (operatorToken: string | null) => {
    const s = serve({
      config: { operatorToken },
      routes: { ...ROUTES, 'ops.ping': ping },
      extraHandlers: () => ({ 'ops.ping': pingHandler }),
    })
    return s
  }

  test('401 without the token, 400 without X-Nexgile-Operator, 200 with both, 404 on the public port', async () => {
    const s = withPing('o')
    const url = `${s.internalUrl}/internal/v1/ops/ping`
    const none = await fetch(url)
    expect(none.status).toBe(401)
    expect(none.headers.get('www-authenticate')).toBe('Bearer')
    expect((await fetch(url, { headers: { Authorization: 'Bearer x' } })).status).toBe(401)
    expect((await fetch(url, { headers: { Authorization: 'Bearer oo' } })).status).toBe(401)
    expect((await fetch(url, { headers: { Authorization: 'Basic bzpv' } })).status).toBe(401)
    const noName = await fetch(url, { headers: { Authorization: 'Bearer o' } })
    expect(noName.status).toBe(400)
    expect((await json(noName)).error.code).toBe('bad_request')
    expect((await fetch(url, { headers: { Authorization: 'Bearer o', 'X-Nexgile-Operator': 'Not Valid!' } })).status).toBe(400)
    const ok = await fetch(url, { headers: { Authorization: 'Bearer o', 'X-Nexgile-Operator': 'alice' } })
    expect(ok.status).toBe(200)
    expect(await json(ok)).toEqual({ operator: 'alice' })
    expect((await fetch(`${s.publicUrl}/internal/v1/ops/ping`, { headers: { Authorization: 'Bearer o', 'X-Nexgile-Operator': 'alice' } })).status).toBe(404)
    // the token never reaches the log
    expect(s.lines.join('\n')).not.toContain('Bearer o')
  })

  test('with PLATFORM_OPERATOR_TOKEN unset the route answers 404', async () => {
    const s = withPing(null)
    const res = await fetch(`${s.internalUrl}/internal/v1/ops/ping`, { headers: { Authorization: 'Bearer o', 'X-Nexgile-Operator': 'alice' } })
    expect(res.status).toBe(404)
    expect((await json(res)).error.code).toBe('not_found')
  })
})

describe('WebSocket routes', () => {
  function registry() {
    const ws = new WebSocketRouteRegistry()
    ws.register<{ user: string }>({
      kind: 'test-echo',
      match: (url) => url.pathname === '/ws/echo',
      upgrade: async (req) => ({ data: { user: new URL(req.url).searchParams.get('user') ?? 'anon' } }),
      handlers: {
        open(socket) {
          socket.send(`hello ${socket.data.user} via ${socket.data.kind}`)
        },
        message(socket, message) {
          if (String(message) === 'boom') throw new Error('handler failure')
          socket.send(`echo:${String(message)}`)
        },
        close() {},
      },
    })
    ws.register({
      kind: 'test-deny',
      match: (url) => url.pathname === '/ws/deny',
      upgrade: async () => new Response(JSON.stringify({ error: { code: 'forbidden' } }), { status: 403, headers: { 'content-type': 'application/json' } }),
      handlers: { open() {}, message() {}, close() {} },
    })
    ws.register({
      kind: 'test-throws',
      match: (url) => url.pathname === '/ws/throws',
      upgrade: async () => {
        throw new Error('upgrade exploded')
      },
      handlers: { open() {}, message() {}, close() {} },
    })
    return ws
  }

  function openSocket(url: string): Promise<{ socket: WebSocket; messages: string[]; closed: Promise<CloseEvent>; next(): Promise<string> }> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url)
      const messages: string[] = []
      const waiting: Array<(m: string) => void> = []
      socket.onmessage = (e) => {
        const text = String(e.data)
        const w = waiting.shift()
        if (w) w(text)
        else messages.push(text)
      }
      const closed = new Promise<CloseEvent>((r) => {
        socket.onclose = (e) => r(e)
      })
      socket.onerror = () => reject(new Error('socket error'))
      socket.onopen = () =>
        resolve({
          socket,
          messages,
          closed,
          next: () => {
            const m = messages.shift()
            return m !== undefined ? Promise.resolve(m) : new Promise((r) => waiting.push(r))
          },
        })
    })
  }

  test('a test route upgrades and echoes; ws.data carries kind, request id and client IP', async () => {
    const s = serve({ webSockets: registry() })
    const c = await openSocket(`${s.publicUrl.replace('http', 'ws')}/ws/echo?user=dana`)
    expect(await c.next()).toBe('hello dana via test-echo')
    c.socket.send('ping')
    expect(await c.next()).toBe('echo:ping')
    expect(s.servers.openSockets()).toBe(1)
    const upgraded = s.logs().find((l) => l.event === 'websocket_upgraded')
    expect(upgraded?.kind).toBe('test-echo')
    expect(upgraded?.client_ip).toBe('127.0.0.1')
    expect(upgraded?.request_id).toBeString()
    c.socket.close(1000)
    await c.closed
  })

  test('a handler that throws closes the socket with 1011 and logs the failure', async () => {
    const s = serve({ webSockets: registry() })
    const c = await openSocket(`${s.publicUrl.replace('http', 'ws')}/ws/echo`)
    await c.next()
    c.socket.send('boom')
    const closed = await c.closed
    expect(closed.code).toBe(1011)
    expect(s.logs().some((l) => l.event === 'websocket_handler_failed' && l.kind === 'test-echo')).toBe(true)
  })

  test('stopping the server closes open sockets with 1001 (read from the raw close frame)', async () => {
    // Bun 1.3.10's WebSocket client reports 1001 as 1000, so read the frame the server sends.
    const s = startTestServer({ webSockets: registry() })
    const socket = connect({ port: Number(new URL(s.publicUrl).port), host: '127.0.0.1' })
    await new Promise((r) => socket.once('connect', r))
    let bytes = Buffer.alloc(0)
    socket.on('data', (d: Buffer) => {
      bytes = Buffer.concat([bytes, d])
    })
    socket.write('GET /ws/echo HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n')
    for (let i = 0; i < 100 && !bytes.toString('latin1').includes('hello anon'); i++) await Bun.sleep(10)
    expect(bytes.toString('latin1')).toStartWith('HTTP/1.1 101')
    expect(s.servers.openSockets()).toBe(1)
    bytes = Buffer.alloc(0)
    s.stop()
    for (let i = 0; i < 100 && bytes.length < 4; i++) await Bun.sleep(10)
    socket.destroy()
    // an unmasked close frame from the server: 0x88, payload length, then the code
    expect(bytes[0]).toBe(0x88)
    expect(bytes.readUInt16BE(2)).toBe(1001)
    expect(bytes.subarray(4, 2 + (bytes[1] ?? 0)).toString()).toBe('server shutting down')
  })

  test('an upgrade that returns a 403 Response is answered 403 with no upgrade', async () => {
    const s = serve({ webSockets: registry() })
    const res = await fetch(`${s.publicUrl}/ws/deny`, {
      headers: { Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13' },
    })
    expect(res.status).toBe(403)
    expect((await json(res)).error.code).toBe('forbidden')
    expectSecurityHeaders(res)
    expect(s.servers.openSockets()).toBe(0)
    const refused = await new Promise<string>((resolve) => {
      const socket = new WebSocket(`${s.publicUrl.replace('http', 'ws')}/ws/deny`)
      socket.onopen = () => resolve('opened')
      socket.onerror = () => resolve('error')
      socket.onclose = () => resolve('closed')
    })
    expect(refused).not.toBe('opened')
    expect(s.logs().some((l) => l.event === 'websocket_refused' && l.status === 403)).toBe(true)
  })

  test('an upgrade that throws answers 500 internal without details; a plain GET to a WebSocket path answers 400', async () => {
    const s = serve({ webSockets: registry() })
    const res = await fetch(`${s.publicUrl}/ws/throws`)
    expect(res.status).toBe(500)
    const body = await json(res)
    expect(body.error.code).toBe('internal')
    expect(JSON.stringify(body)).not.toContain('exploded')
    expectSecurityHeaders(res)
    const plain = await fetch(`${s.publicUrl}/ws/echo`)
    expect(plain.status).toBe(400)
    expect((await json(plain)).error.code).toBe('bad_request')
  })

  test('while draining, an upgrade answers 503 unavailable, /readyz answers 503 not_ready and HTTP answers carry Connection: close', async () => {
    const s = serve({ webSockets: registry() })
    s.deps.lifecycle.draining = true
    const res = await fetch(`${s.publicUrl}/ws/echo`, {
      headers: { Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13' },
    })
    expect(res.status).toBe(503)
    expect((await json(res)).error.code).toBe('unavailable')
    const conn = await RawHttpConnection.open(Number(new URL(s.publicUrl).port))
    const health = await conn.request('GET', '/healthz')
    conn.close()
    expect(health.status).toBe(200)
    expect(health.headers.connection).toBe('close')
    const probe = await RawHttpConnection.open(Number(new URL(s.publicUrl).port))
    const ready = await probe.request('GET', '/readyz')
    probe.close()
    expect(ready.status).toBe(503)
    expect(JSON.parse(ready.body)).toEqual({ status: 'not_ready', checks: { shutdown: 'failed' } })
    expect(ready.headers.connection).toBe('close')
  })

  test('a path no route matches reaches Hono and answers 404 not_found', async () => {
    const s = serve({ webSockets: registry() })
    const res = await fetch(`${s.publicUrl}/ws/nothing-here`)
    expect(res.status).toBe(404)
    expect((await json(res)).error.code).toBe('not_found')
  })

  test('a second route with the same kind throws naming the kind', () => {
    const ws = registry()
    expect(() => ws.register({ kind: 'test-echo', match: () => false, upgrade: async () => new Response(null, { status: 404 }), handlers: { open() {}, message() {}, close() {} } })).toThrow(
      'WebSocket route kind registered twice: "test-echo"',
    )
  })
})

describe('streamed request bodies on the real listener', () => {
  test('a chunked body without Content-Length that grows past maxBodyBytes answers 413 and the handler never runs', async () => {
    let calls = 0
    const s = serve({
      config: { maxBodyBytes: 1024 },
      routes: { ...HEALTH_ROUTES, 'things.create': thingsCreate },
      extraHandlers: () => ({
        'things.create': publicHandler({
          audit: 'org.created',
          handle: async () => {
            calls++
            return { ok: true, name: 'x' }
          },
        }),
      }),
    })
    const conn = await RawHttpConnection.open(Number(new URL(s.publicUrl).port))
    conn.write('POST /api/v1/things HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n')
    const chunk = `{"name":"${'a'.repeat(400)}`
    for (let i = 0; i < 5; i++) {
      conn.write(`${Buffer.byteLength(chunk).toString(16)}\r\n${chunk}\r\n`)
      await Bun.sleep(10)
    }
    const res = await conn.readResponse()
    conn.close()
    expect(res.status).toBe(413)
    expect(JSON.parse(res.body).error.code).toBe('payload_too_large')
    expect(calls).toBe(0)
  })

  test('a declared Content-Length over the limit answers 413 before any body byte is sent', async () => {
    const s = serve({ config: { maxBodyBytes: 1024 }, routes: { ...HEALTH_ROUTES, 'things.create': thingsCreate }, extraHandlers: () => ({ 'things.create': publicHandler({ audit: 'org.created' }) }) })
    const conn = await RawHttpConnection.open(Number(new URL(s.publicUrl).port))
    conn.write('POST /api/v1/things HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 999999\r\n\r\n')
    const res = await conn.readResponse()
    conn.close()
    expect(res.status).toBe(413)
  })

  test('a caller that goes away in the middle of its body is no failure of the service: 400 in the log, no error line', async () => {
    const s = serve({ routes: { ...HEALTH_ROUTES, 'things.create': thingsCreate }, extraHandlers: () => ({ 'things.create': publicHandler({ audit: 'org.created' }) }) })
    const conn = await RawHttpConnection.open(Number(new URL(s.publicUrl).port))
    conn.write('POST /api/v1/things HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 500\r\n\r\n{"name":"')
    await Bun.sleep(50)
    conn.close()
    const line = () => s.logs().find((l) => l.event === 'request' && l.route === 'things.create')
    for (let i = 0; i < 100 && !line(); i++) await Bun.sleep(20)
    expect(line()).toMatchObject({ status: 400, level: 'info' })
    expect(s.logs().filter((l) => l.event === 'caller_gone')).toHaveLength(1)
    expect(s.logs().filter((l) => l.event === 'request_failed')).toEqual([])
  })

  test('a small chunked JSON body is accepted', async () => {
    const s = serve({
      routes: { ...HEALTH_ROUTES, 'things.create': thingsCreate },
      extraHandlers: () => ({ 'things.create': publicHandler({ audit: 'org.created', handle: async (_c, input) => ({ ok: true, name: (input.body as { name: string }).name }) }) }),
    })
    const conn = await RawHttpConnection.open(Number(new URL(s.publicUrl).port))
    conn.write('POST /api/v1/things HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n')
    for (const part of ['{"na', 'me":"x', 'y"}']) conn.write(`${part.length.toString(16)}\r\n${part}\r\n`)
    conn.write('0\r\n\r\n')
    const res = await conn.readResponse()
    conn.close()
    expect(res.status).toBe(201)
    expect(JSON.parse(res.body)).toEqual({ ok: true, name: 'xy' })
  })
})

/** The service has thousands of files to read when it starts from its source: about ten seconds of a processor, and more than twice that beside other tests. */
const STARTS_MS = 90_000

describe('the real process', () => {
  const fixture = ['bun', 'test/fixtures/platform-process.ts']
  // Windows has no signals between processes: kill('SIGTERM') ends the process at once
  // (TerminateProcess), so the graceful shutdown cannot be reached there (docs/ci.md, DSK-06).
  // The service runs in Linux containers.
  const signalTest = test.skipIf(process.platform === 'win32')

  signalTest(
    'after SIGTERM an idle keep-alive connection closes within 100 ms, new connections are refused, a request running for 2 s completes with 200, and the process exits 0 before the grace time',
    async () => {
      const p = spawnPlatform(fixture, { env: baseEnv({ PLATFORM_SHUTDOWN_GRACE_MS: '10000' }) })
      processes.push(p)
      const { publicPort, internalPort } = await p.waitForListening()
      expect(publicPort).toBeGreaterThan(0)
      expect(internalPort).toBeGreaterThan(0)

      const keepAlive = await RawHttpConnection.open(publicPort)
      expect((await keepAlive.request('GET', '/readyz')).status).toBe(200)

      const slowStarted = Date.now()
      const slow = fetch(`http://127.0.0.1:${publicPort}/api/v1/test/slow?ms=2000`)
      await p.waitFor((e) => e.event === 'slow_started', 5000)

      const signalled = Date.now()
      p.kill('SIGTERM')
      await p.waitFor((e) => e.event === 'shutdown_started', 2000)
      // the idle keep-alive connection is closed at once (Bun 1.4 closes idle connections when the listener stops, as
      // Node's server.close() does), so a load balancer's next probe opens a new connection, which is refused
      expect(await keepAlive.waitClosed(100)).toBe(true)
      expect(Date.now() - signalled).toBeLessThan(150)

      // new connections are refused while draining
      const fresh = await fetch(`http://127.0.0.1:${publicPort}/healthz`).then(
        (r) => r.status,
        () => 'refused',
      )
      expect(fresh).toBe('refused')

      const res = await slow
      expect(res.status).toBe(200)
      expect(await json(res)).toEqual({ ok: true })
      expect(Date.now() - slowStarted).toBeGreaterThanOrEqual(1900)

      const code = await p.exited
      const elapsed = Date.now() - signalled
      expect(code).toBe(0)
      expect(elapsed).toBeLessThan(10_000)
      const done = p.entries().find((e) => e.event === 'shutdown_done')
      expect(done).toBeDefined()
      expect(p.entries().find((e) => e.event === 'shutdown_started')?.reason).toBe('SIGTERM')
      // the worker role's shutdown hook ran inside the sequence, before shutdown_done
      const events = p.entries().map((e) => e.event)
      expect(events.indexOf('worker_stopped')).toBeGreaterThan(events.indexOf('shutdown_started'))
      expect(events.indexOf('worker_stopped')).toBeLessThan(events.indexOf('shutdown_done'))
    },
    STARTS_MS,
  )

  signalTest(
    'a second SIGTERM during the grace time exits 1 at once',
    async () => {
      const p = spawnPlatform(fixture, { env: baseEnv({ PLATFORM_SHUTDOWN_GRACE_MS: '15000' }) })
      processes.push(p)
      const { publicPort } = await p.waitForListening()
      const slow = fetch(`http://127.0.0.1:${publicPort}/api/v1/test/slow?ms=10000`).catch(() => null)
      // the request has to be there, or the process has nothing to wait for and exits 0
      await p.waitFor((e) => e.event === 'slow_started', 5000)
      p.kill('SIGTERM')
      await p.waitFor((e) => e.event === 'shutdown_started', 2000)
      const second = Date.now()
      p.kill('SIGTERM')
      const code = await p.exited
      expect(code).toBe(1)
      expect(Date.now() - second).toBeLessThan(1000)
      expect(p.entries().some((e) => e.event === 'shutdown_forced')).toBe(true)
      await slow
    },
    STARTS_MS,
  )

  signalTest('SIGINT shuts down the same way', async () => {
    const p = spawnPlatform(fixture)
    processes.push(p)
    await p.waitForListening()
    p.kill('SIGINT')
    expect(await p.exited).toBe(0)
    expect(p.entries().find((e) => e.event === 'shutdown_started')?.reason).toBe('SIGINT')
  }, STARTS_MS)

  test('an unknown PLATFORM_FOO=1 stops startup with a fatal line naming it and opens no port', async () => {
    const p = spawnPlatform(fixture, { env: baseEnv({ PLATFORM_FOO: '1' }) })
    processes.push(p)
    expect(await p.exited).toBe(1)
    const fatal = p.entries().find((e) => e.level === 'fatal')
    expect(fatal?.event).toBe('config_invalid')
    expect(JSON.stringify(fatal)).toContain('PLATFORM_FOO')
    expect(p.entries().some((e) => e.event === 'listening')).toBe(false)
  }, STARTS_MS)

  test('staging without a metrics token and production with an http public URL stop startup', async () => {
    const staging = spawnPlatform(fixture, { env: baseEnv({ NEXGILE_ENV: 'staging' }) })
    const production = spawnPlatform(fixture, { env: baseEnv({ NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'http://example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }) })
    processes.push(staging, production)
    expect(await staging.exited).toBe(1)
    // the whole sentence: a word after `…_TOKEN:` would be masked like a token
    expect(JSON.stringify(staging.entries().find((e) => e.level === 'fatal'))).toContain('PLATFORM_METRICS_TOKEN - required in staging')
    expect(await production.exited).toBe(1)
    expect(JSON.stringify(production.entries().find((e) => e.level === 'fatal'))).toContain('PLATFORM_PUBLIC_URL')
  }, STARTS_MS)

  test('production with the internal listener on 0.0.0.0 and plain HTTP stops startup naming the variables (PLT-15)', async () => {
    const p = spawnPlatform(fixture, {
      env: baseEnv({ NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32), PLATFORM_INTERNAL_HOST: '0.0.0.0' }),
    })
    processes.push(p)
    expect(await p.exited).toBe(1)
    const fatal = JSON.stringify(p.entries().find((e) => e.level === 'fatal'))
    expect(fatal).toContain('PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES=1')
    expect(fatal).toContain('PLATFORM_INTERNAL_TLS_CERT, PLATFORM_INTERNAL_TLS_KEY')
    expect(fatal).toContain('PLATFORM_INTERNAL_PLAINTEXT_OK=1')
    expect(p.entries().some((e) => e.event === 'listening')).toBe(false)
  }, STARTS_MS)

  test('a worker-only process still serves /healthz, /readyz and /metrics', async () => {
    const p = spawnPlatform(fixture, { env: baseEnv({ PLATFORM_ROLE: 'worker' }) })
    processes.push(p)
    const { publicPort, internalPort } = await p.waitForListening()
    expect((await fetch(`http://127.0.0.1:${publicPort}/healthz`)).status).toBe(200)
    expect((await fetch(`http://127.0.0.1:${publicPort}/readyz`)).status).toBe(200)
    expect((await fetch(`http://127.0.0.1:${internalPort}/metrics`)).status).toBe(200)
    expect(p.entries().some((e) => e.event === 'worker_started')).toBe(true)
    p.kill('SIGTERM')
    // A graceful exit needs a signal, which Windows does not send (see signalTest above)
    const code = await p.exited
    if (process.platform !== 'win32') expect(code).toBe(0)
  }, STARTS_MS)
})
