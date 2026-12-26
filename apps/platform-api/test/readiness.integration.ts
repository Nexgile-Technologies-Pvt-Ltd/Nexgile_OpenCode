/** GET /readyz follows the database: 503 within 3 s of PostgreSQL stopping, 200 within 5 s of it coming back. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import type { PlatformProcess } from './helpers/process.ts'
import { expectNoPassword, getJson, platformTestDb, spawnOnDb, within, type PlatformTestDb } from './helpers/platform-db.ts'

let t: PlatformTestDb
let proxy: TcpProxy
let p: PlatformProcess
let base = ''
let proxiedUrl = ''

beforeAll(async () => {
  t = await platformTestDb()
  const target = new URL(t.url)
  proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
  const url = new URL(t.url)
  url.port = String(proxy.port)
  proxiedUrl = url.toString()
  p = spawnOnDb(proxiedUrl, { PLATFORM_ROLE: 'api' })
  const { publicPort } = await p.waitForListening()
  base = `http://127.0.0.1:${publicPort}`
}, 60_000)
afterAll(async () => {
  p?.kill('SIGKILL')
  proxy?.stop()
  await t?.drop()
})

describe('/readyz and the database', () => {
  test('ready with the database ok', async () => {
    expect(await getJson(`${base}/readyz`)).toEqual({ status: 200, body: { status: 'ready', checks: { database: 'ok', object_storage: 'ok' } } })
  })

  test('503 with database failed or timeout within 3 s after PostgreSQL stops, 200 within 5 s after it is back', async () => {
    proxy.down()
    let downBody: Record<string, unknown> = {}
    const downMs = await within(3000, async () => {
      const r = await getJson(`${base}/readyz`)
      downBody = r.body
      return r.status === 503
    })
    console.log(`[readyz] 503 after ${downMs === null ? 'never' : Math.round(downMs)} ms`)
    expect(downMs).not.toBeNull()
    expect(downBody.status).toBe('not_ready')
    expect(['failed', 'timeout']).toContain((downBody.checks as Record<string, string>).database)

    // a request that needs the database answers 503 unavailable, not 500
    const during = await getJson(`${base}/api/v1/test/db-sleep?s=0`)
    expect(during.status).toBe(503)
    expect((during.body.error as { code: string }).code).toBe('unavailable')

    proxy.up()
    const upMs = await within(5000, async () => (await getJson(`${base}/readyz`)).status === 200)
    console.log(`[readyz] 200 again after ${upMs === null ? 'never' : Math.round(upMs)} ms`)
    expect(upMs).not.toBeNull()
    expect(await getJson(`${base}/readyz`)).toEqual({ status: 200, body: { status: 'ready', checks: { database: 'ok', object_storage: 'ok' } } })
    expect((await getJson(`${base}/api/v1/test/db-sleep?s=0`)).status).toBe(200)
  }, 20_000)

  test('the log holds no database password', () => {
    expectNoPassword(p, proxiedUrl, t.url)
    expect(p.entries().some((e) => e.event === 'readiness_failed' && e.kind === 'database')).toBe(true)
  })
})
