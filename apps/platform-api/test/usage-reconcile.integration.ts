/**
 * Rollup reconciliation, retention and `scripts/usage.ts` against PostgreSQL (PLT-11 steps 6 and 12): no drift after
 * duplicate deliveries; a changed, a missing and an invented rollup row of the last 3 days corrected (metric, `warn`
 * line), a day 4 days back left alone; retention of events after 400 days, rollups after 25 months, notices after 13
 * months (12,000 old rows each, more than two batches), newer rows kept; a runner-seconds catch-up interrupted after one
 * hour and run again; and the script's argument checks and runs. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { createDb, type OrgTx } from '@nexgile/db'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { insertWorkspace } from '../src/modules/runners/store.ts'
import { createUsageMetrics } from '../src/modules/usage/metrics.ts'
import { createUsageRecorder, type UsageInput } from '../src/modules/usage/record.ts'
import { reconcileRollups, runUsageRetention } from '../src/modules/usage/reconcile.ts'
import { closedHours, recordRunnerSeconds } from '../src/modules/usage/runner-seconds.ts'
import { createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person } from './helpers/two-orgs.ts'

const PKG = join(import.meta.dir, '..')
const DAY = 86_400_000
let w: OrgsWorld
const capture = createCapturingLogger({ level: 'debug' })
const registry = new MetricsRegistry()
const metrics = createUsageMetrics(registry)
const recorder = createUsageRecorder({ log: capture.logger, metrics })

beforeAll(async () => {
  w = await orgsWorld()
})
afterAll(async () => {
  await w?.close()
})

let k = 0
async function org(): Promise<{ org: OrgRef; owner: Person }> {
  const tag = `r${++k}-${Date.now().toString(36)}`
  const owner = await w.signIn(uniqueEmail(`owner-${tag}`))
  return { org: await createOrg(w, owner, `Reconcile ${tag}`, tag), owner }
}
const inOrg = <T>(orgId: string, fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(orgId, fn)
const input = (o: Partial<UsageInput> = {}): UsageInput => ({ meter: 'ai.tokens.input', quantity: 100, occurredAt: new Date(w.clock.now), source: 'test', idempotencyKey: Bun.randomUUIDv7(), ...o })
const noonOf = (daysBack: number) => {
  const d = new Date(w.clock.now - daysBack * DAY)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12))
}
const dayOf = (d: Date) => d.toISOString().slice(0, 10)
const stored = async (orgId: string, day: string, key: string) =>
  Number((await w.t.admin`select coalesce(sum(quantity), 0)::text as q from usage_daily where org_id = ${orgId} and day = ${day}::date and meter = 'ai.tokens.input' and dimension_key = ${key}`)[0].q)
const drift = () => Number(/usage_rollup_drift_total\{meter="ai\.tokens\.input"\} (\d+)/.exec(registry.render())?.[1] ?? 0)

describe('usage.reconcile', () => {
  test('the same event delivered three times leaves no drift', async () => {
    const { org: o } = await org()
    const key = `runner-event:${Bun.randomUUIDv7()}:ai.tokens.input`
    for (let i = 0; i < 3; i += 1) await inOrg(o.id, (tx) => recorder.record(tx, input({ idempotencyKey: key, dimensions: { model: 'deepseek-chat', connectionKind: 'platform' } })))
    const found = await reconcileRollups({ db: w.t.db, log: capture.logger, metrics }, new Date(w.clock.now))
    expect(found.filter((d) => d.orgId === o.id)).toEqual([])
    expect(await stored(o.id, dayOf(new Date(w.clock.now)), '')).toBe(100)
  })

  test('a database in the time zone of the company, west or east of ours, changes no sum of a day', async () => {
    const { org: o } = await org()
    // the hours at both ends of the first day that is looked at, and of the day before it
    const hours = [3, 2].flatMap((daysBack) => [-11, 11].map((hour) => new Date(noonOf(daysBack).getTime() + hour * 3_600_000)))
    for (const at of hours) await inOrg(o.id, (tx) => recorder.record(tx, input({ occurredAt: at, quantity: 10 })))
    for (const zone of ['America/Los_Angeles', 'Asia/Kolkata']) {
      await w.t.admin.unsafe(`do $$ begin execute format('alter database %I set timezone = %L', current_database(), '${zone}'); end $$`)
      const theirs = await createDb({ url: w.t.url, env: 'test', poolMax: 1 })
      try {
        const found = await reconcileRollups({ db: theirs, log: capture.logger, metrics }, new Date(w.clock.now))
        expect(found.filter((d) => d.orgId === o.id), zone).toEqual([])
      } finally {
        await theirs.close()
        await w.t.admin.unsafe(`do $$ begin execute format('alter database %I reset timezone', current_database()); end $$`)
      }
    }
    for (const daysBack of [3, 2]) expect(await stored(o.id, dayOf(noonOf(daysBack)), ''), `${daysBack} days back`).toBe(20)
  })

  test('a changed, a missing and an invented rollup of the last 3 days are corrected, counted and logged; 4 days back is left alone', async () => {
    const { org: o } = await org()
    const days = [0, 1, 2, 4].map(noonOf)
    for (const at of days) await inOrg(o.id, (tx) => recorder.record(tx, input({ occurredAt: at, quantity: 10, dimensions: { model: 'm1', connectionKind: 'platform' } })))
    const [today, yesterday, twoBack, fourBack] = days.map(dayOf) as [string, string, string, string]
    // changed: today's total; missing: yesterday's model row; invented: a model nobody used two days back; and 4 days back changed too
    await w.t.admin`update usage_daily set quantity = quantity + 5 where org_id = ${o.id} and day = ${today}::date and dimension_key = ''`
    await w.t.admin`delete from usage_daily where org_id = ${o.id} and day = ${yesterday}::date and dimension_key = 'model=m1'`
    await w.t.admin`insert into usage_daily (org_id, day, meter, dimension_key, slot, quantity) values (${o.id}, ${twoBack}::date, 'ai.tokens.input', 'model=ghost', 3, 7)`
    await w.t.admin`update usage_daily set quantity = 999 where org_id = ${o.id} and day = ${fourBack}::date and dimension_key = ''`
    const before = drift()
    const found = (await reconcileRollups({ db: w.t.db, log: capture.logger, metrics }, new Date(w.clock.now))).filter((d) => d.orgId === o.id)
    expect(found.map((d) => [d.day, d.dimensionKey, d.stored, d.computed]).sort()).toEqual(
      [
        [today, '', 15, 10],
        [yesterday, 'model=m1', 0, 10],
        [twoBack, 'model=ghost', 7, 0],
      ].sort(),
    )
    expect(drift() - before).toBe(3)
    expect(await stored(o.id, today, '')).toBe(10)
    expect(await stored(o.id, yesterday, 'model=m1')).toBe(10)
    expect((await w.t.admin`select count(*)::int as n from usage_daily where org_id = ${o.id} and dimension_key = 'model=ghost'`)[0].n).toBe(0)
    expect(await stored(o.id, fourBack, '')).toBe(999)
    const lines = capture.entries().filter((e) => e.event === 'usage_rollup_drift' && e.org_id === o.id)
    expect(lines).toHaveLength(3)
    expect(lines.every((l) => l.level === 'warn' && l.meter === 'ai.tokens.input')).toBe(true)
    // a second run finds nothing; a run over 5 days corrects the older one
    expect((await reconcileRollups({ db: w.t.db, log: capture.logger, metrics }, new Date(w.clock.now))).filter((d) => d.orgId === o.id)).toEqual([])
    expect((await reconcileRollups({ db: w.t.db, log: capture.logger, metrics }, new Date(w.clock.now), 5)).filter((d) => d.orgId === o.id).map((d) => d.day)).toEqual([fourBack])
    expect(await stored(o.id, fourBack, '')).toBe(10)
  })
})

describe('retention', () => {
  test('events after 400 days, rollups after 25 months, notices after 13 months go (12,000 each, in batches); newer rows stay', async () => {
    const { org: o, owner } = await org()
    const now = new Date(w.clock.now)
    const ago = (ms: number) => new Date(now.getTime() - ms)
    const monthsAgo = (m: number, plusDays = 0) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - m, now.getUTCDate() + plusDays))
    await w.t.admin`
      insert into usage_events (id, org_id, meter, quantity, occurred_at, rollup_keys, source, idempotency_key)
      select gen_random_uuid(), ${o.id}, 'ai.tokens.input', 1, ${ago(401 * DAY)}::timestamptz - g * interval '1 second', '{""}', 'old', 'old-' || g from generate_series(1, 12000) g`
    await w.t.admin`
      insert into usage_events (id, org_id, meter, quantity, occurred_at, rollup_keys, source, idempotency_key)
      select gen_random_uuid(), ${o.id}, 'ai.tokens.input', 1, ${ago(399 * DAY)}, '{""}', 'kept', 'kept-' || g from generate_series(1, 10) g`
    await w.t.admin`
      insert into usage_daily (org_id, day, meter, dimension_key, quantity)
      select ${o.id}, ${dayOf(monthsAgo(25, -1))}::date, 'ai.tokens.input', 'model=m' || g, 1 from generate_series(1, 12000) g`
    await w.t.admin`
      insert into usage_daily (org_id, day, meter, dimension_key, quantity)
      select ${o.id}, ${dayOf(monthsAgo(25, 1))}::date, 'ai.tokens.input', 'model=m' || g, 1 from generate_series(1, 10) g`
    await w.t.admin`
      insert into quota_notices (org_id, period_start, limit_key, threshold, sent_at)
      select ${o.id}, date '1990-01-01' + g, 'runner.seconds.monthly', 80, ${monthsAgo(13, -1)} from generate_series(1, 12000) g`
    await w.t.admin`
      insert into quota_notices (org_id, period_start, limit_key, threshold, sent_at)
      select ${o.id}, date '2020-01-01' + g, 'ai.cost_estimate_microusd.monthly', 80, ${monthsAgo(13, 1)} from generate_series(1, 10) g`
    const workspace = Bun.randomUUIDv7()
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
      values (${workspace}, ${o.id}, 'Docker', ${owner.userId}, 'interactive', 'stopped', 'stopped', ${now}, 'fake', ${now})`
    await w.t.admin`
      insert into workspace_container_days (org_id, workspace_id, day, seconds, memory_bytes, disk_bytes, packages, packages_bytes)
      select ${o.id}, ${workspace}, ${dayOf(monthsAgo(25, 1))}::date - g, 60, 0, 0, 0, 0 from generate_series(0, 6001) g`
    const r = await runUsageRetention(w.t.db, now)
    expect(r).toEqual({ events: 12000, daily: 12000, containers: 6000, notices: 12000, spend: 0 })
    const left = await w.t.admin`select
      (select count(*)::int from usage_events where org_id = ${o.id}) as events,
      (select count(*)::int from usage_daily where org_id = ${o.id}) as daily,
      (select count(*)::int from quota_notices where org_id = ${o.id}) as notices`
    expect(left[0]).toEqual({ events: 10, daily: 10, notices: 10 })
    expect(await runUsageRetention(w.t.db, now)).toEqual({ events: 0, daily: 0, containers: 0, notices: 0, spend: 0 })
  }, 120_000)
})

describe('runner seconds', () => {
  test('a catch-up interrupted after one of three hours: run again, every hour counted once', async () => {
    const { org: o, owner } = await org()
    const ws = Bun.randomUUIDv7()
    await inOrg(o.id, (tx) =>
      insertWorkspace(tx, { id: ws, name: 'rs', ownerUserId: owner.userId, kind: 'interactive', specProjectId: null, resourceClass: 'medium', idleStopMinutes: 30, timeZone: 'UTC', provider: 'fake', repositoryIds: [], ownerAccess: true, desiredReason: 'created', at: new Date(w.clock.now) }),
    )
    const base = Date.UTC(2026, 8, 9, 0, 0, 0)
    const at = (h: number, m = 0) => new Date(base + h * 3_600_000 + m * 60_000)
    const instance = Bun.randomUUIDv7()
    await w.t.admin`insert into runner_instances (id, org_id, workspace_id, resource_class, image, started_at, last_heartbeat_at, stopped_at)
      values (${instance}, ${o.id}, ${ws}, 'medium', 'test', ${at(9)}, ${at(11, 59)}, ${at(12)})`
    const deps = { db: w.t.db, recorder, log: capture.logger, metrics }
    const hours = closedHours(at(12, 5), 3)
    expect(hours.map((h) => h.toISOString().slice(11, 16))).toEqual(['09:00', '10:00', '11:00'])
    expect((await recordRunnerSeconds(deps, at(12, 5), hours.slice(0, 1))).recorded).toBe(1)
    expect((await recordRunnerSeconds(deps, at(12, 5))).recorded).toBe(2)
    const rows = (await w.t.admin`select occurred_at, quantity::int as q from usage_events where org_id = ${o.id} and meter = 'runner.seconds' order by occurred_at`) as Array<{ occurred_at: Date; q: number }>
    expect(rows.map((r) => [r.occurred_at.toISOString().slice(11, 16), r.q])).toEqual([
      ['09:00', 3600],
      ['10:00', 3600],
      ['11:00', 3600],
    ])
  })
})

describe('scripts/usage.ts', () => {
  // a throwaway key for this test's processes only (the script loads the whole configuration and uses no key)
  const MASTER_KEY = randomBytes(32).toString('base64')
  const usage = async (args: string[]) => {
    const proc = Bun.spawn(['bun', 'scripts/usage.ts', ...args], { cwd: PKG, env: { ...process.env, DATABASE_URL: w.t.url, NEXGILE_ENV: 'test', PLATFORM_MASTER_KEY: MASTER_KEY }, stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { out, err, code }
  }

  test('argument checks: not a whole hour, an open or future hour, days 0, 401 or not a number → exit 2, nothing written', async () => {
    const count = async () => (await w.t.admin`select count(*)::int as n from usage_events`)[0].n as number
    const before = await count()
    const current = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000).toISOString()
    const future = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + 2 * 3_600_000).toISOString()
    for (const args of [
      ['runner-seconds', '--hour', '10:30'],
      ['runner-seconds', '--hour', '2026-09-09T10:30:00Z'],
      ['runner-seconds', '--hour', '2026-09-09T10:00:00+02:00'],
      ['runner-seconds', '--hour', current],
      ['runner-seconds', '--hour', future],
      ['runner-seconds'],
      ['reconcile', '--days', '0'],
      ['reconcile', '--days', '401'],
      ['reconcile', '--days', 'three'],
      ['reconcile', '--days', '3', 'extra'],
      ['rollup'],
    ]) {
      const r = await usage(args)
      expect([args.join(' '), r.code]).toEqual([args.join(' '), 2])
      expect(r.err).toContain('Usage (from apps/platform-api)')
    }
    expect(await count()).toBe(before)
  }, 60_000)

  test('runner-seconds for a closed hour and reconcile --days 3 run and say what they did', async () => {
    const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 - 3_600_000).toISOString()
    const rs = await usage(['runner-seconds', '--hour', hour])
    expect([rs.code, rs.out]).toEqual([0, expect.stringContaining(`hour ${hour}:`)])
    const rc = await usage(['reconcile', '--days', '3'])
    expect([rc.code, rc.out]).toEqual([0, expect.stringContaining('reconciled the last 3 days:')])
  }, 60_000)
})
