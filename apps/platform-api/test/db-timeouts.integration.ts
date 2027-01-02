/** Pool and statement timeouts through HTTP: both answer 503 `unavailable` with their log event. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { PlatformProcess } from './helpers/process.ts'
import { expectNoPassword, getJson, platformTestDb, spawnOnDb, type PlatformTestDb } from './helpers/platform-db.ts'

let t: PlatformTestDb
const processes: PlatformProcess[] = []
beforeAll(async () => {
  t = await platformTestDb()
})
afterAll(async () => {
  for (const p of processes) p.kill('SIGKILL')
  await t?.drop()
})

/** Each test starts the service: 5 seconds on a quiet machine, 25 when four test files run beside it. */
const STARTS_MS = 90_000

describe('database timeouts', () => {
  test('DATABASE_POOL_MAX=1 with the only connection held: a second request answers 503 after about 5 s with db_pool_timeout', async () => {
    const p = spawnOnDb(t.url, { PLATFORM_ROLE: 'api', DATABASE_POOL_MAX: '1' })
    processes.push(p)
    const { publicPort } = await p.waitForListening()
    const base = `http://127.0.0.1:${publicPort}`
    const holder = getJson(`${base}/api/v1/test/db-sleep?s=8`)
    await Bun.sleep(300)
    const started = performance.now()
    const second = await getJson(`${base}/api/v1/test/db-sleep?s=0`)
    const waited = performance.now() - started
    console.log(`[timeouts] pool timeout answered after ${Math.round(waited)} ms`)
    expect(second.status).toBe(503)
    expect((second.body.error as { code: string }).code).toBe('unavailable')
    expect(waited).toBeGreaterThan(4700)
    expect(waited).toBeLessThan(7000)
    const line = await p.waitFor((e) => e.event === 'db_pool_timeout', 1000)
    expect(line).toMatchObject({ level: 'warn', route: 'test.db_sleep', query: 'test.db_sleep' })
    // the readiness check has its own connection: still ready while the pool is busy
    expect((await getJson(`${base}/readyz`)).status).toBe(200)
    expect((await holder).status).toBe(200)
    expect((await getJson(`${base}/api/v1/test/db-sleep?s=0`)).status).toBe(200)
    expectNoPassword(p, t.url)
  }, STARTS_MS)

  test('DATABASE_STATEMENT_TIMEOUT_MS=500: select pg_sleep(2) answers 503 with db_statement_timeout naming the query', async () => {
    const p = spawnOnDb(t.url, { PLATFORM_ROLE: 'api', DATABASE_STATEMENT_TIMEOUT_MS: '500' })
    processes.push(p)
    const { publicPort } = await p.waitForListening()
    const started = performance.now()
    const res = await getJson(`http://127.0.0.1:${publicPort}/api/v1/test/db-sleep?s=2`)
    const ms = performance.now() - started
    expect(res.status).toBe(503)
    expect((res.body.error as { code: string }).code).toBe('unavailable')
    expect(ms).toBeLessThan(1800)
    const line = await p.waitFor((e) => e.event === 'db_statement_timeout', 1000)
    expect(line).toMatchObject({ level: 'warn', query: 'test.db_sleep' })
    expect((await getJson(`http://127.0.0.1:${publicPort}/api/v1/test/db-sleep?s=0.1`)).status).toBe(200)
  }, STARTS_MS)
})
