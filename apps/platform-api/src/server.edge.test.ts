/**
 * ADR 0015: the public listener with PLATFORM_EDGE_SECRET set. A real listener (Bun.serve on a free port), because the
 * check sits in `startServers`, before the WebSocket routes and before Hono: a request without the secret reaches
 * neither, whatever it writes in `X-Forwarded-For`; the health paths answer without it; the internal listener is not
 * held to it.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { loadConfig, TEST_DUMMY_DATABASE_URL, TEST_MASTER_KEY } from './config.ts'
import type { PlatformApp } from './http/app.ts'
import type { AppEnv } from './http/context.ts'
import type { AppDeps } from './http/deps.ts'
import { EDGE_SECRET_HEADER } from './http/middleware/edge-secret.ts'
import { Lifecycle } from './lifecycle.ts'
import { createLogger } from './observability/logger.ts'
import { type RunningServers, startServers, WebSocketRouteRegistry } from './server.ts'

const SECRET = 'edge-secret-of-this-test-0123456789abcdef' // gitleaks:allow: the made-up edge secret of these tests, not a secret (#839)
const PREVIOUS = 'edge-secret-before-the-rotation-0123456789'

function start(env: Record<string, string>) {
  const config = loadConfig({
    NEXGILE_ENV: 'test',
    DATABASE_URL: TEST_DUMMY_DATABASE_URL,
    PLATFORM_MASTER_KEY: TEST_MASTER_KEY,
    PLATFORM_HOST: '127.0.0.1',
    PLATFORM_PORT: '0',
    PLATFORM_INTERNAL_PORT: '0',
    PLATFORM_TRUST_PROXY_HOPS: '2',
    ...env,
  })
  const lines: Record<string, unknown>[] = []
  const logger = createLogger({ env: 'test', version: 't', level: 'debug', format: 'json', write: (line) => void lines.push(JSON.parse(line) as Record<string, unknown>) })
  const seen: string[] = []
  const app = (name: string) => {
    const hono = new Hono<AppEnv>()
    hono.all('*', (c) => {
      seen.push(`${name} ${c.req.method} ${new URL(c.req.url).pathname}`)
      return c.json({ listener: name })
    })
    return { app: hono, listener: name, bound: [] } as unknown as PlatformApp
  }
  const upgrades: string[] = []
  const webSockets = new WebSocketRouteRegistry()
  webSockets.register({
    kind: 'edge-test',
    match: (url) => url.pathname === '/ws',
    async upgrade(req) {
      upgrades.push(new URL(req.url).pathname)
      return new Response('refused by the route', { status: 401 })
    },
    handlers: { open() {}, message() {}, close() {} },
  })
  // MCH-9: the internal listener also lets in another copy of platform-api; none is here
  const ownMachines = { peers: { mayEnter: async () => false, handlers: { message() {} } }, serve() {} }
  // WIS-1: and it asks for copies of code there
  const hostedCode = { copies: { answer: async () => new Response(null, { status: 403 }), serve() {} } }
  // CLI-7: and another copy asks there for a computer that is connected here
  const computers = { hub: { answer: async () => new Response(null, { status: 403 }), serve() {} } }
  const servers = startServers({ deps: { config, logger, lifecycle: new Lifecycle(), ownMachines, hostedCode, computers } as unknown as AppDeps, publicApp: app('public'), internalApp: app('internal'), webSockets })
  const url = (path: string) => `http://127.0.0.1:${servers.public.port}${path}`
  return { servers, lines, seen, upgrades, url, internalUrl: (path: string) => `http://127.0.0.1:${servers.internal?.port}${path}` }
}

const running: RunningServers[] = []
afterAll(() => {
  for (const servers of running) servers.forceClose()
})

describe('the public listener and the edge secret (ADR 0015)', () => {
  test('with a secret: a request without it gets 403 before any route, a forged X-Forwarded-For included; with it, the route answers', async () => {
    const s = start({ PLATFORM_EDGE_SECRET: SECRET, PLATFORM_EDGE_SECRET_PREVIOUS: PREVIOUS })
    running.push(s.servers)

    const direct = await fetch(s.url('/api/v1/me'), { headers: { 'X-Forwarded-For': '203.0.113.9, 198.51.100.7', 'X-Request-Id': 'edge-test-direct-0001' } })
    expect(direct.status).toBe(403)
    expect(((await direct.json()) as { error: { code: string } }).error.code).toBe('forbidden')
    expect(direct.headers.get('x-request-id')).toBe('edge-test-direct-0001')
    for (const wrong of ['', 'x'.repeat(SECRET.length), `${SECRET}x`]) {
      expect((await fetch(s.url('/api/v1/me'), { method: 'POST', headers: { [EDGE_SECRET_HEADER]: wrong } })).status).toBe(403)
    }
    expect(s.seen).toEqual([])
    // the access line names the socket's address, never what the caller wrote
    const refused = s.lines.filter((line) => line.event === 'edge_refused')
    expect(refused.length).toBe(4)
    expect(refused[0]).toMatchObject({ status: 403, method: 'GET', client_ip: '127.0.0.1', request_id: 'edge-test-direct-0001' })
    expect(JSON.stringify(s.lines)).not.toContain('203.0.113.9')
    expect(JSON.stringify(s.lines)).not.toContain(SECRET)

    for (const secret of [SECRET, PREVIOUS]) {
      const through = await fetch(s.url('/api/v1/me'), { headers: { [EDGE_SECRET_HEADER]: secret } })
      expect([through.status, await through.json()]).toEqual([200, { listener: 'public' }])
    }
    expect(s.seen).toEqual(['public GET /api/v1/me', 'public GET /api/v1/me'])
  })

  test('with a secret: a WebSocket route is not asked without it, and is asked with it', async () => {
    const s = start({ PLATFORM_EDGE_SECRET: SECRET })
    running.push(s.servers)
    const upgrade = { Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13' }
    expect((await fetch(s.url('/ws'), { headers: upgrade })).status).toBe(403)
    expect(s.upgrades).toEqual([])
    expect((await fetch(s.url('/ws'), { headers: { ...upgrade, [EDGE_SECRET_HEADER]: SECRET } })).status).toBe(401)
    expect(s.upgrades).toEqual(['/ws'])
  })

  test('with a secret: the health paths answer without it, and the internal listener is not held to it', async () => {
    const s = start({ PLATFORM_EDGE_SECRET: SECRET })
    running.push(s.servers)
    expect((await fetch(s.url('/healthz'))).status).toBe(200)
    expect((await fetch(s.url('/readyz'))).status).toBe(200)
    expect((await fetch(s.url('/healthz'), { method: 'POST' })).status).toBe(403)
    expect((await fetch(s.internalUrl('/metrics'))).status).toBe(200)
    expect(s.seen).toEqual(['public GET /healthz', 'public GET /readyz', 'internal GET /metrics'])
  })

  test('without a secret: every request reaches its route, as before', async () => {
    const s = start({})
    running.push(s.servers)
    expect((await fetch(s.url('/api/v1/me'))).status).toBe(200)
    expect((await fetch(s.url('/api/v1/me'), { headers: { [EDGE_SECRET_HEADER]: 'anything' } })).status).toBe(200)
    expect(s.lines.some((line) => line.event === 'edge_refused')).toBe(false)
  })
})
