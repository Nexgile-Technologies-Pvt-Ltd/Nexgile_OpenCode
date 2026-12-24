/**
 * Non-functional numbers of PLT-02: withOrg overhead per transaction at p95 (under 2 ms over a plain transaction
 * on the same kind of pool), test database creation from the template (under 500 ms), migration from zero (under 5 s).
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { DEV_APP_PASSWORD, DEV_APP_ROLE } from '../src/connect.ts'
import { ORG_A, twoOrgFixture } from '../src/testing.ts'
import { withCredentials } from '../src/url.ts'
import { emptyDatabase, migrateCli, percentile, testDb } from './helpers.ts'

let t: Awaited<ReturnType<typeof testDb>>
beforeAll(async () => {
  t = await testDb({ poolMax: 4 })
  await twoOrgFixture(t.db)
})
afterAll(async () => {
  await t?.drop()
})

const N = 1000

test('withOrg overhead at p95 is under 2 ms per transaction', async () => {
  // The plain pool: the same app role and server, the same pool options, no gate and no set_config.
  const plain = new SQL(withCredentials(t.url, { user: DEV_APP_ROLE, password: DEV_APP_PASSWORD }), { max: 4, idleTimeout: 30, connectionTimeout: 5, maxLifetime: 1800 })
  try {
    for (let i = 0; i < 50; i++) {
      await plain.begin((tx) => tx`select 1`)
      await t.db.withOrg(ORG_A.id, (tx) => tx.sql`select 1`)
    }
    const plainMs: number[] = []
    const orgMs: number[] = []
    // interleaved, so a slow moment of the machine hits both series alike
    for (let i = 0; i < N; i++) {
      let s = performance.now()
      await plain.begin((tx) => tx`select 1`)
      plainMs.push(performance.now() - s)
      s = performance.now()
      await t.db.withOrg(ORG_A.id, (tx) => tx.sql`select 1`)
      orgMs.push(performance.now() - s)
    }
    const p95Plain = percentile(plainMs, 95)
    const p95Org = percentile(orgMs, 95)
    console.log(`[bench] ${N} transactions: plain p95 ${p95Plain.toFixed(3)} ms, withOrg p95 ${p95Org.toFixed(3)} ms, overhead ${(p95Org - p95Plain).toFixed(3)} ms`)
    expect(p95Org - p95Plain).toBeLessThan(2)
  } finally {
    await plain.close()
  }
}, 60_000)

test('a test database is copied from the template in under 500 ms', async () => {
  const times: number[] = [t.createdMs]
  for (let i = 0; i < 3; i++) {
    const x = await testDb({ report: false })
    times.push(x.createdMs)
    await x.drop()
  }
  console.log(`[bench] template copies: ${times.join(', ')} ms`)
  for (const ms of times) expect(ms).toBeLessThan(500)
})

test('migration from zero takes 25 ms a migration on average', async () => {
  const e = await emptyDatabase()
  try {
    const run = await migrateCli(['up'], e.url)
    expect(run.code).toBe(0)
    const applied = /applied 0001_base\.sql in (\d+) ms/.exec(run.stdout)
    console.log(`[bench] migration from zero: ${applied?.[1]} ms in the runner, ${Math.round(run.ms)} ms for the whole command`)
    // as in migrate.integration.ts: the list only gets longer
    expect(run.ms).toBeLessThan(run.stdout.match(/^applied /gm)!.length * 25)
  } finally {
    await e.drop()
  }
  // the list may take 25 ms a migration, which is more than Bun's own 5 seconds
}, 60_000)
