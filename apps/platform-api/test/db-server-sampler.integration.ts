/**
 * OPS-04's database server sampler (database.ts `startDbServerSampler`) against PostgreSQL: the `db_server_*` gauges
 * carry the server's own numbers (client connections within `max_connections`, the database's size, the server's start
 * time, not in recovery) and DATABASE_STORAGE_LIMIT_BYTES; a failed sample logs `db_server_sample_failed` and keeps
 * the last values. The database alerts (infra/observability/alerts/database.yaml) read these. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { startDbServerSampler } from '../src/database.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'

let t: PlatformTestDb
beforeAll(async () => {
  t = await platformTestDb()
})
afterAll(async () => {
  await t?.drop()
})

const value = (text: string, name: string): number => {
  const line = text.split('\n').find((l) => l.startsWith(`${name} `))
  if (!line) throw new Error(`${name} is not exported`)
  return Number(line.split(' ')[1])
}

describe('the database server sampler', () => {
  test("reads the server's connections, max_connections, the database's size, its start time and recovery state; the storage limit is the configured one", async () => {
    const metrics = createHttpMetrics()
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const sampler = startDbServerSampler({ db: t.db, metrics: metrics.dbServer, storageLimitBytes: 100 * 1024 ** 3, lifecycle: new Lifecycle(), logger: log.logger, intervalMs: 60_000 })
    await sampler.sample()
    sampler.stop()
    const text = metrics.registry.render()
    const [server] = (await t.admin`
      select current_setting('max_connections')::int as max_connections,
        pg_database_size(current_database())::float8 as size,
        extract(epoch from pg_postmaster_start_time())::float8 as started_at,
        (select count(*) from pg_stat_activity where backend_type = 'client backend')::int as connections`) as Array<{ max_connections: number; size: number; started_at: number; connections: number }>
    expect(value(text, 'db_server_max_connections')).toBe(server!.max_connections)
    // at least the sampler's own connection and the admin's; never more than the server allows
    expect(value(text, 'db_server_connections')).toBeGreaterThanOrEqual(2)
    expect(value(text, 'db_server_connections')).toBeLessThanOrEqual(server!.max_connections)
    // the size moves only with writes; within 1 MiB of the admin's reading a moment later
    expect(Math.abs(value(text, 'db_server_database_size_bytes') - server!.size)).toBeLessThan(1024 * 1024)
    expect(value(text, 'db_server_database_size_bytes')).toBeGreaterThan(1024 * 1024)
    expect(value(text, 'db_server_start_time_seconds')).toBeCloseTo(server!.started_at, 3)
    expect(value(text, 'db_server_in_recovery')).toBe(0)
    expect(value(text, 'db_server_storage_limit_bytes')).toBe(100 * 1024 ** 3)
    expect(log.entries().filter((e) => e.event === 'db_server_sample_failed')).toEqual([])
  })

  test('a failed sample logs db_server_sample_failed and keeps the last values; without a storage limit the gauge is 0', async () => {
    const metrics = createHttpMetrics()
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    let fail = false
    const db = { system: ((task: never, fn: never, opts: never) => (fail ? Promise.reject(new Error('connection refused')) : t.db.system(task, fn, opts))) as typeof t.db.system }
    const lifecycle = new Lifecycle()
    const sampler = startDbServerSampler({ db, metrics: metrics.dbServer, storageLimitBytes: null, lifecycle, logger: log.logger, intervalMs: 60_000 })
    await sampler.sample()
    const before = value(metrics.registry.render(), 'db_server_max_connections')
    fail = true
    await sampler.sample()
    sampler.stop()
    expect(value(metrics.registry.render(), 'db_server_max_connections')).toBe(before)
    expect(value(metrics.registry.render(), 'db_server_storage_limit_bytes')).toBe(0)
    expect(log.entries().filter((e) => e.event === 'db_server_sample_failed')).toHaveLength(1)
  })
})
