/**
 * Usage recording against PostgreSQL (PLT-11 steps 3 to 5): `usage.record` (idempotency, rollups, caps, a rollback),
 * the AI-token runner sink (three deliveries count once, attribution from the credential's context), the hourly
 * runner-seconds job (twice for one hour, catching up missed hours), the members and storage gauges, grants and
 * row-level security, no personal data in the log, and the load case (1,000 events a second, 8 writers).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { createUsageMetrics } from '../src/modules/usage/metrics.ts'
import { createUsageRecorder, type UsageInput } from '../src/modules/usage/record.ts'
import { recordRunnerSeconds } from '../src/modules/usage/runner-seconds.ts'
import { recordMembers, storageUsageSink, usageRunnerEventSink } from '../src/modules/usage/sinks.ts'
import { OBJECT_CLASSES } from '../src/modules/storage/classes.ts'
import { insertWorkspace } from '../src/modules/runners/store.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
const capture = createCapturingLogger({ level: 'debug' })
const registry = new MetricsRegistry()
const metrics = createUsageMetrics(registry)
const recorder = createUsageRecorder({ log: capture.logger, metrics })

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'usage')
})
afterAll(async () => {
  await w?.close()
})

const A = () => ctx.orgA.id
const B = () => ctx.orgB.id
const inA = <T>(fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(A(), fn)
const daily = async (orgId: string, meter: string) =>
  ((await w.t.admin`select dimension_key, sum(quantity)::int as q from usage_daily where org_id = ${orgId} and meter = ${meter} group by dimension_key order by dimension_key`) as Array<{ dimension_key: string; q: number }>).map((r) => [r.dimension_key, r.q])
const input = (o: Partial<UsageInput> = {}): UsageInput => ({ meter: 'ai.tokens.input', quantity: 100, occurredAt: new Date(w.clock.now), source: 'test', idempotencyKey: Bun.randomUUIDv7(), ...o })

let n = 0
async function workspace(orgId: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  const owner = orgId === A() ? ctx.members.A.owner : ctx.members.B.owner
  await w.t.db.withOrg(orgId, (tx) =>
    insertWorkspace(tx, { id, name: `usage-${++n}`, ownerUserId: owner.userId, kind: 'interactive', specProjectId: null, resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC', provider: 'fake', repositoryIds: [], ownerAccess: true, desiredReason: 'created', at: new Date(w.clock.now) }),
  )
  return id
}

describe('usage.record', () => {
  test('a new event adds to the total and to each rollup; the same key again (other quantity) adds nothing; the key is per organisation', async () => {
    await w.t.admin`delete from usage_daily where meter = 'specs.agent_jobs'`
    const key = `job:${Bun.randomUUIDv7()}`
    expect(await inA((tx) => recorder.record(tx, input({ meter: 'specs.agent_jobs', quantity: 2, idempotencyKey: key, dimensions: { projectId: 'p-1' }, userId: ctx.members.A.editor.userId })))).toEqual({ recorded: true })
    expect(await inA((tx) => recorder.record(tx, input({ meter: 'specs.agent_jobs', quantity: 9, idempotencyKey: key })))).toEqual({ recorded: false, reason: 'duplicate' })
    expect(await daily(A(), 'specs.agent_jobs')).toEqual([
      ['', 2],
      ['projectId=p-1', 2],
      [`userId=${ctx.members.A.editor.userId}`, 2],
    ])
    expect(await w.t.db.withOrg(B(), (tx) => recorder.record(tx, input({ meter: 'specs.agent_jobs', quantity: 1, idempotencyKey: key })))).toEqual({ recorded: true })
    expect(registry.render().includes('usage_events_duplicate_total{meter="specs.agent_jobs"} 1')).toBe(true)
  })

  test('caps: exactly the cap is kept, one more is refused with a log line and a metric; fractions, negatives, unknown meters refused', async () => {
    expect((await inA((tx) => recorder.record(tx, input({ quantity: 10_000_000 })))).recorded).toBe(true)
    expect(await inA((tx) => recorder.record(tx, input({ quantity: 1_000_000_001 })))).toEqual({ recorded: false, reason: 'rejected', problem: 'over_cap' })
    expect((await inA((tx) => recorder.record(tx, input({ meter: 'runner.seconds', quantity: 3600 })))).recorded).toBe(true)
    expect(await inA((tx) => recorder.record(tx, input({ meter: 'runner.seconds', quantity: 3601 })))).toMatchObject({ problem: 'over_cap' })
    expect(await inA((tx) => recorder.record(tx, input({ quantity: 1.5 })))).toMatchObject({ problem: 'not_an_integer' })
    expect(await inA((tx) => recorder.record(tx, input({ quantity: -3 })))).toMatchObject({ problem: 'negative' })
    expect(await inA((tx) => recorder.record(tx, input({ meter: 'bogus.meter' as never })))).toMatchObject({ problem: 'unknown_meter' })
    expect(await inA((tx) => recorder.record(tx, input({ idempotencyKey: '' })))).toMatchObject({ problem: 'bad_key' })
    const lines = capture.entries().filter((e) => e.event === 'usage_event_rejected')
    expect(lines.length).toBeGreaterThanOrEqual(6)
    expect(registry.render()).toContain('usage_events_rejected_total{meter="ai.tokens.input",reason="over_cap"} 1')
  })

  test('a rollback after the insert leaves neither the event nor a rollup', async () => {
    const key = `rollback:${Bun.randomUUIDv7()}`
    await inA(async (tx) => {
      await recorder.record(tx, input({ meter: 'specs.agent_chat_turns', quantity: 5, idempotencyKey: key }))
      throw new Error('the producer failed after recording')
    }).catch(() => {})
    expect((await w.t.admin`select count(*)::int as n from usage_events where idempotency_key = ${key}`)[0].n).toBe(0)
    expect(await daily(A(), 'specs.agent_chat_turns')).toEqual([])
  })

  test('usage_events is insert-only for the app role; rows of A are invisible in B; plans can only be read', async () => {
    const key = `grant:${Bun.randomUUIDv7()}`
    await inA((tx) => recorder.record(tx, input({ idempotencyKey: key })))
    const update = await inA((tx) => tx.sql`update usage_events set quantity = 0 where idempotency_key = ${key}`).then(() => null, (e) => e)
    const remove = await inA((tx) => tx.sql`delete from usage_events where idempotency_key = ${key}`).then(() => null, (e) => e)
    for (const err of [update, remove]) expect(String(err?.message ?? err)).toMatch(/permission denied/)
    expect(await w.t.db.withOrg(B(), (tx) => tx.sql`select count(*)::int as n from usage_events where idempotency_key = ${key}`)).toEqual([{ n: 0 }])
    expect(await w.t.db.withOrg(B(), (tx) => tx.sql`select count(*)::int as n from usage_daily where org_id = ${A()}`)).toEqual([{ n: 0 }])
    expect(await inA((tx) => tx.sql`select count(*)::int as n from plans where id = 'default'`)).toEqual([{ n: 1 }])
    const write = await inA((tx) => tx.sql`update plans set name = 'x' where id = 'default'`).then(() => null, (e) => e)
    expect(String(write?.message ?? write)).toMatch(/permission denied/)
  })
})

describe('the AI-token sink', () => {
  test('the same usage.ai_tokens event delivered three times counts once; cost in millionths; zero meters write nothing; the credential decides the organisation', async () => {
    const ws = await workspace(A())
    const sink = usageRunnerEventSink(recorder)
    const event = {
      id: Bun.randomUUIDv7(),
      type: 'usage.ai_tokens',
      at: new Date(w.clock.now).toISOString(),
      userId: ctx.members.A.editor.userId,
      // ids in the data are not trusted (PLT-15 refuses them over HTTP); the sink uses its context
      data: { model: 'deepseek-chat', connectionKind: 'platform', inputTokens: 1200, outputTokens: 300, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0.0123 },
    }
    for (let i = 0; i < 3; i += 1) await inA((tx) => sink(event as never, { orgId: A(), workspaceId: ws, runnerInstanceId: 'r-1', tx }))
    const rows = (await w.t.admin`select meter, quantity::int as q, org_id, workspace_id, user_id from usage_events where idempotency_key like ${`runner-event:${event.id}:%`} order by meter`) as Array<Record<string, unknown>>
    expect(rows.map((r) => [r.meter, r.q])).toEqual([
      ['ai.cost_estimate_microusd', 12300],
      ['ai.tokens.input', 1200],
      ['ai.tokens.output', 300],
    ])
    expect(rows.every((r) => r.org_id === A() && r.workspace_id === ws && r.user_id === ctx.members.A.editor.userId)).toBe(true)
    // 0.0000004 USD rounds to 0: no cost row
    const tiny = { ...event, id: Bun.randomUUIDv7(), data: { ...event.data, inputTokens: 1, outputTokens: 0, costUsd: 0.0000004 } }
    await inA((tx) => sink(tiny as never, { orgId: A(), workspaceId: ws, runnerInstanceId: 'r-1', tx }))
    expect(((await w.t.admin`select meter from usage_events where idempotency_key like ${`runner-event:${tiny.id}:%`}`) as Array<{ meter: string }>).map((r) => r.meter)).toEqual(['ai.tokens.input'])
    // a turn over the cap is refused (logged), the others of the event are kept
    const huge = { ...event, id: Bun.randomUUIDv7(), data: { ...event.data, inputTokens: 2_000_000_000 } }
    await inA((tx) => sink(huge as never, { orgId: A(), workspaceId: ws, runnerInstanceId: 'r-1', tx }))
    expect(((await w.t.admin`select meter from usage_events where idempotency_key like ${`runner-event:${huge.id}:%`} order by meter`) as Array<{ meter: string }>).map((r) => r.meter)).toEqual(['ai.cost_estimate_microusd', 'ai.tokens.output'])
  })

  test('a long turn of many requests counts in full: the conversation is read from the cache again by each of them', async () => {
    const ws = await workspace(A())
    const event = {
      id: Bun.randomUUIDv7(),
      type: 'usage.ai_tokens',
      at: new Date(w.clock.now).toISOString(),
      userId: ctx.members.A.editor.userId,
      data: { model: 'deepseek-chat', connectionKind: 'byok', inputTokens: 310_000, outputTokens: 60_000, cacheReadTokens: 100 * 150_000, cacheCreationTokens: 0, costUsd: 0.09 },
    }
    await inA((tx) => usageRunnerEventSink(recorder)(event as never, { orgId: A(), workspaceId: ws, runnerInstanceId: 'r-1', tx }))
    const rows = (await w.t.admin`select meter, quantity::int as q from usage_events where idempotency_key like ${`runner-event:${event.id}:%`} order by meter`) as Array<{ meter: string; q: number }>
    expect(rows.map((r) => [r.meter, r.q])).toEqual([
      ['ai.cost_estimate_microusd', 90000],
      ['ai.tokens.cache_read', 15_000_000],
      ['ai.tokens.input', 310_000],
      ['ai.tokens.output', 60_000],
    ])
  })
})

describe('the runner-seconds job', () => {
  test('10:20 to 12:10 records 2400, 3600 and 600 once; running it again adds nothing; three missed hours are caught up once', async () => {
    const ws = await workspace(A())
    const base = Date.UTC(2026, 9, 5, 0, 0, 0)
    const at = (h: number, m = 0) => new Date(base + h * 3_600_000 + m * 60_000)
    const instance = Bun.randomUUIDv7()
    await w.t.admin`insert into runner_instances (id, org_id, workspace_id, resource_class, image, started_at, last_heartbeat_at, stopped_at)
      values (${instance}, ${A()}, ${ws}, 'small', 'test', ${at(10, 20)}, ${at(12, 9)}, ${at(12, 10)})`
    const deps = { db: w.t.db, recorder, log: capture.logger, metrics }
    // the job at 13:05 counts the last 6 closed hours (07:00 to 12:00)
    const first = await recordRunnerSeconds(deps, at(13, 5))
    expect(first.recorded).toBe(3)
    expect(await recordRunnerSeconds(deps, at(13, 5))).toMatchObject({ recorded: 0 })
    const rows = (await w.t.admin`select occurred_at, quantity::int as q from usage_events where idempotency_key like ${`runner:${instance}:%`} order by occurred_at`) as Array<{ occurred_at: Date; q: number }>
    expect(rows.map((r) => [r.occurred_at.toISOString().slice(11, 16), r.q])).toEqual([
      ['10:00', 2400],
      ['11:00', 3600],
      ['12:00', 600],
    ])
    // a worker that was down: an instance running 14:00 to 17:00, the job first runs at 17:05
    const later = Bun.randomUUIDv7()
    await w.t.admin`insert into runner_instances (id, org_id, workspace_id, resource_class, image, started_at, last_heartbeat_at, stopped_at)
      values (${later}, ${A()}, ${ws}, 'small', 'test', ${at(14)}, ${at(16, 59)}, ${at(17)})`
    expect((await recordRunnerSeconds(deps, at(17, 5))).recorded).toBe(3)
    expect((await recordRunnerSeconds(deps, at(18, 5))).recorded).toBe(0)
    expect((await w.t.admin`select coalesce(sum(quantity), 0)::int as s from usage_events where idempotency_key like ${`runner:${later}:%`}`)[0].s).toBe(3 * 3600)
    expect(await daily(A(), 'runner.seconds')).toContainEqual(['resourceClass=small', expect.any(Number)])
    expect(registry.render()).toContain(`usage_runner_seconds_last_hour_timestamp ${at(17).getTime() / 1000}`)
  })
})

describe('gauges', () => {
  test('members: one gauge per organisation a day, twice the same day adds nothing; storage: counted classes only, one a class a day', async () => {
    const at = new Date(Date.UTC(2026, 9, 6, 12))
    await recordMembers({ db: w.t.db, recorder }, at)
    await recordMembers({ db: w.t.db, recorder }, at)
    const members = await w.t.admin`select quantity::int as q from usage_events where org_id = ${A()} and meter = 'members' and idempotency_key = 'members:2026-10-06'`
    expect(members).toEqual([{ q: 4 }])
    const sink = storageUsageSink({ db: w.t.db, recorder, classes: OBJECT_CLASSES, now: () => at })
    const counted = Object.entries(OBJECT_CLASSES).find(([, s]) => s.countsTowardQuota)?.[0]
    const notCounted = Object.entries(OBJECT_CLASSES).find(([, s]) => !s.countsTowardQuota)?.[0]
    const report = { orgId: A(), bytes: 1000, byClass: [...(counted ? [{ class: counted, bytes: 1000, objects: 2 }] : []), ...(notCounted ? [{ class: notCounted, bytes: 99, objects: 1 }] : [])] }
    await sink(report)
    await sink(report)
    const storage = (await w.t.admin`select idempotency_key, quantity::int as q from usage_events where org_id = ${A()} and meter = 'storage.bytes' order by idempotency_key`) as Array<{ idempotency_key: string; q: number }>
    expect(storage).toEqual(counted ? [{ idempotency_key: `storage:2026-10-06:${counted}`, q: 1000 }] : [])
  })
})

describe('the log', () => {
  test('holds ids only: no email address of the seeded people', async () => {
    const text = capture.lines.join('\n')
    for (const p of Object.values(ctx.members.A)) expect(text).not.toContain(p.email)
  })
})

describe('load', () => {
  test('1,000 events a second for one organisation for 60 s with 8 writers: p95 of one record under 20 ms', async () => {
    const times: number[] = []
    const started = Date.now()
    const perWriter = 125 // 8 × 125 = 1,000 a second
    const writer = async (wid: number) => {
      for (let second = 0; second < 60; second += 1) {
        const tick = started + second * 1000
        for (let k = 0; k < perWriter; k += 1) {
          const t0 = performance.now()
          await inA((tx) => recorder.record(tx, input({ meter: 'ai.tokens.output', quantity: 1, idempotencyKey: `load:${wid}:${second}:${k}`, dimensions: { model: 'm', connectionKind: 'byok' } })))
          times.push(performance.now() - t0)
        }
        const wait = tick + 1000 - Date.now()
        if (wait > 0) await Bun.sleep(wait)
      }
    }
    await Promise.all(Array.from({ length: 8 }, (_, i) => writer(i)))
    times.sort((a, b) => a - b)
    const p95 = times[Math.ceil(times.length * 0.95) - 1]!
    const seconds = (Date.now() - started) / 1000
    console.log(`[usage-record] ${times.length} events in ${seconds.toFixed(1)} s (8 writers, one organisation): p50 ${times[Math.floor(times.length / 2)]!.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${times.at(-1)!.toFixed(1)} ms`)
    expect(times.length).toBe(60_000)
    expect(p95).toBeLessThan(20)
  }, 180_000)
})
