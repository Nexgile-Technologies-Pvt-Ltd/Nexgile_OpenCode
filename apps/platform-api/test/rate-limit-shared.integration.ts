/** PLATFORM_RATE_LIMIT_STORE=postgres: two instances share one limit (`{ key: 'ip', limit: 10, windowSeconds: 60 }`). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { PlatformProcess } from './helpers/process.ts'
import { getJson, platformTestDb, spawnOnDb, type PlatformTestDb } from './helpers/platform-db.ts'

let t: PlatformTestDb
const processes: PlatformProcess[] = []
beforeAll(async () => {
  t = await platformTestDb()
})
afterAll(async () => {
  for (const p of processes) p.kill('SIGKILL')
  await t?.drop()
})

async function twoInstances(store: 'memory' | 'postgres'): Promise<string[]> {
  const ports: string[] = []
  for (let i = 0; i < 2; i++) {
    const p = spawnOnDb(t.url, { PLATFORM_ROLE: 'api', PLATFORM_RATE_LIMIT_STORE: store })
    processes.push(p)
    ports.push(`http://127.0.0.1:${(await p.waitForListening()).publicPort}`)
  }
  return ports
}

describe('shared rate limits', () => {
  test('with the postgres store the 11th request across both instances within the window gets 429 rate_limited', async () => {
    await t.admin`delete from rate_limit_windows`
    const [a, b] = await twoInstances('postgres')
    const statuses: number[] = []
    for (let i = 0; i < 10; i++) statuses.push((await getJson(`${i % 2 ? b : a}/api/v1/test/limited`)).status)
    expect(statuses).toEqual(Array(10).fill(200))
    const eleventh = await fetch(`${b}/api/v1/test/limited`)
    expect(eleventh.status).toBe(429)
    expect(((await eleventh.json()) as { error: { code: string } }).error.code).toBe('rate_limited')
    expect(Number(eleventh.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await getJson(`${a}/api/v1/test/limited`)).status).toBe(429)
    const rows = await t.admin`select key, hits from rate_limit_windows`
    expect(rows.length).toBe(1)
    expect(rows[0].hits).toBe(12)
    expect(String(rows[0].key)).toEndWith('|60s')
  }, 30_000)

  test('with the memory store each instance counts alone (the control case)', async () => {
    const [a, b] = await twoInstances('memory')
    for (let i = 0; i < 10; i++) expect((await getJson(`${a}/api/v1/test/limited`)).status).toBe(200)
    expect((await getJson(`${a}/api/v1/test/limited`)).status).toBe(429)
    expect((await getJson(`${b}/api/v1/test/limited`)).status).toBe(200)
  }, 30_000)
})
