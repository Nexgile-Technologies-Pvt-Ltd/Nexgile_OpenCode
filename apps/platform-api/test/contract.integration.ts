/**
 * Contract test (PLT-13 step 9): for each route of ROUTES, a request built by `@nexgile/platform-client` against the
 * real server process gets a response that passes the route's schema (the client validates every response). A route
 * without a fixture here is listed as skipped with its id; later issues add their fixtures to `FIXTURES`.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createPlatformClient, isPlatformApiError, ROUTES, type PlatformClient, type RouteId } from '@nexgile/platform-client'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import type { PlatformProcess } from './helpers/process.ts'
import { platformTestDb, spawnOnDb, within, type PlatformTestDb } from './helpers/platform-db.ts'

let t: PlatformTestDb
let proxy: TcpProxy
let p: PlatformProcess
let client: PlatformClient

beforeAll(async () => {
  t = await platformTestDb()
  const target = new URL(t.url)
  proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
  const url = new URL(t.url)
  url.port = String(proxy.port)
  p = spawnOnDb(url.toString(), { PLATFORM_ROLE: 'api' })
  const { publicPort } = await p.waitForListening()
  client = createPlatformClient({ baseUrl: `http://127.0.0.1:${publicPort}`, auth: { type: 'cookie' }, clientName: 'contract-test/1', retryDelaysMs: [] })
})
afterAll(async () => {
  p?.kill('SIGKILL')
  proxy?.stop()
  await t?.drop()
})

/** One call per route, with the input it needs. Later endpoint issues add a fixture for each route they add. */
const FIXTURES: Partial<Record<RouteId, (c: PlatformClient) => Promise<unknown>>> = {
  'health.live': (c) => c.call('health.live', {}),
  'health.ready': (c) => c.call('health.ready', {}),
}

describe('client against the real server', () => {
  test('every route with a fixture answers what its schema says; routes without one are listed', async () => {
    const skipped: string[] = []
    for (const id of Object.keys(ROUTES) as RouteId[]) {
      const fixture = FIXTURES[id]
      if (!fixture) {
        skipped.push(id)
        continue
      }
      // The client validates the response against the route schema and throws invalid_response otherwise.
      const out = await fixture(client)
      expect(out).toBeDefined()
    }
    console.log(`[contract] ${Object.keys(ROUTES).length - skipped.length} routes checked; skipped (no fixture yet): ${skipped.length ? skipped.join(', ') : 'none'}`)
  })

  test('health.ready is typed and answers ready with the database ok', async () => {
    const ready = await client.call('health.ready', {})
    expect(ready).toEqual({ status: 'ready', checks: { database: 'ok' } })
    const live = await client.call('health.live', {})
    expect(live.status).toBe('ok')
  })

  test('with PostgreSQL down, health.ready throws PlatformApiError 503 unavailable (not the not_ready body)', async () => {
    proxy.down()
    try {
      let error: unknown
      const ms = await within(3000, async () => {
        try {
          await client.call('health.ready', {})
          return false
        } catch (e) {
          error = e
          return true
        }
      })
      expect(ms).not.toBeNull()
      expect(isPlatformApiError(error)).toBe(true)
      expect(error).toMatchObject({ status: 503, code: 'unavailable', routeId: 'health.ready' })
    } finally {
      proxy.up()
    }
    expect(await within(5000, async () => (await client.call('health.ready', {}).catch(() => null))?.status === 'ready')).not.toBeNull()
  }, 20_000)
})
