/**
 * Usage reporting to the billing provider against PostgreSQL (PLT-16 step 7): the hourly sweep enqueues one job per
 * organisation, metered meter and day (yesterday only from 02:00 UTC; the day before as a catch-up; never a day before
 * the subscription), each day is sent once with its total and the key `<org>:<meter>:<day>` however often the sweep
 * and its jobs run, plans without metered meters and ended subscriptions report nothing, and a day still failing after
 * its 8th attempt is logged at error and counted.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createAuditSink } from '../src/audit/sink.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { FakeBillingProvider } from '../src/modules/billing/fake-provider.ts'
import { REPORT_JOB, registerBillingJobs } from '../src/modules/billing/jobs.ts'
import type { BillingEvent } from '../src/modules/billing/provider.ts'
import { createBillingServices, REPORT_DAY_JOB, type BillingServices } from '../src/modules/billing/service.ts'
import { storeEvent } from '../src/modules/billing/store.ts'
import { PlansFile } from '../src/modules/usage/limits.ts'
import { upsertPlans } from '../src/modules/usage/plans.ts'
import { createNotifier } from '../src/notifications/notify.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld } from './helpers/two-orgs.ts'

const SECRET = 'billing-usage-test-secret'
const DAY = 86_400_000
/** 2026-12-10 at 01:00 and 03:00 UTC: before and after yesterday may be reported. */
const D = Date.UTC(2026, 11, 10)

let w: OrgsWorld
const capture = createCapturingLogger({ level: 'debug' })

beforeAll(async () => {
  w = await orgsWorld()
  await upsertPlans(
    w.t.db,
    PlansFile.parse([
      { id: 'metered-test', name: 'Metered (test)', limits: {}, features: { billing: { priceRef: 'fake_price_metered', meteredMeters: ['runner.seconds', 'ai.tokens.input'] } } },
      { id: 'flat-test', name: 'Flat (test)', limits: {}, features: { billing: { priceRef: 'fake_price_flat' } } },
    ]),
  )
})
afterAll(async () => {
  await w?.close()
})

interface Setup {
  org: OrgRef
  fake: FakeBillingProvider
  billing: BillingServices
  registry: MetricsRegistry
}

let k = 0
function services(fake: FakeBillingProvider | null, registry = new MetricsRegistry()): BillingServices {
  const base = testConfig()
  const config: PlatformConfig = fake ? { ...base, billing: { ...base.billing, provider: 'fake', fakeSecret: SECRET, allowedOrigins: ['http://localhost:8080'] } } : base
  return createBillingServices({
    config,
    db: w.t.db,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    notifier: createNotifier({ authorizer: dbAuthorizer(w.t.db), encryptForOrg: (tx, c, p) => w.deps.keys.encryptForOrg(tx, c, p), now: () => w.clock.now }),
    rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }),
    registry,
    logger: capture.logger,
    now: () => w.clock.now,
    ...(fake ? { provider: fake } : {}),
  })
}

/** An organisation subscribed (for 10 days) to `price`, with runner seconds and input tokens on the days before D. */
async function setup(price = 'fake_price_metered', status: 'active' | 'past_due' | 'canceled' = 'active'): Promise<Setup> {
  const tag = `bu${++k}-${Date.now().toString(36)}`
  const owner = await w.signIn(uniqueEmail(`owner-${tag}`))
  const org = await createOrg(w, owner, `Usage ${tag}`, tag)
  const fake = new FakeBillingProvider({ secret: SECRET, publicUrl: 'http://localhost:8080', now: () => w.clock.now })
  const registry = new MetricsRegistry()
  const billing = services(fake, registry)
  const customerRef = `fake_cus_${tag}`
  await w.t.admin`insert into billing_customers (org_id, provider, customer_ref, billing_email) values (${org.id}, 'fake', ${customerRef}, ${owner.email})`
  w.clock.now = D - 10 * DAY
  const event: BillingEvent = {
    type: 'subscription.updated',
    eventId: `fake_evt_${tag}`,
    occurredAt: new Date(w.clock.now).toISOString(),
    customerRef,
    subscriptionRef: `fake_sub_${tag}`,
    priceRef: price,
    status,
    currentPeriodStart: new Date(w.clock.now).toISOString(),
    currentPeriodEnd: new Date(w.clock.now + 30 * DAY).toISOString(),
    cancelAtPeriodEnd: false,
  }
  await storeEvent(w.t.db, 'fake', event, new Date(w.clock.now))
  expect(await billing.applyEvent('fake', event.eventId)).toBe('processed')
  await w.t.admin`update billing_subscriptions set created_at = ${new Date(D - 10 * DAY)} where org_id = ${org.id}`
  for (const [day, seconds, tokens] of [[D - 2 * DAY, 3600, 1200], [D - DAY, 7200, 3400], [D, 150, 50]] as const) {
    const d = new Date(day).toISOString().slice(0, 10)
    // two slots of the total row (readers sum the slots), and a dimension row that is not the total
    await w.t.admin`insert into usage_daily (org_id, day, meter, dimension_key, slot, quantity) values
      (${org.id}, ${d}::date, 'runner.seconds', '', 0, ${seconds - 100}), (${org.id}, ${d}::date, 'runner.seconds', '', 7, 100),
      (${org.id}, ${d}::date, 'runner.seconds', 'resourceClass=small', 0, ${seconds}),
      (${org.id}, ${d}::date, 'ai.tokens.input', '', 3, ${tokens})`
  }
  return { org, fake, billing, registry }
}

const jobsOf = async (orgId: string) =>
  (await w.t.admin`select payload, dedupe_key, status, max_attempts from jobs where kind = ${REPORT_DAY_JOB} and org_id = ${orgId} order by dedupe_key`) as Array<{ payload: Record<string, string>; dedupe_key: string; status: string; max_attempts: number }>

/** Runs the queued day jobs of the organisation as the worker would (each twice: delivery is at least once). */
async function runDays(s: Setup): Promise<string[]> {
  const out: string[] = []
  for (const j of (await jobsOf(s.org.id)).filter((x) => x.status === 'queued')) {
    const input = { orgId: j.payload.orgId!, meter: j.payload.meter!, day: j.payload.day!, subscriptionRef: j.payload.subscriptionRef! }
    out.push(`${input.meter}:${input.day}:${await s.billing.reportUsageDay(input)}`)
    out.push(`${input.meter}:${input.day}:${await s.billing.reportUsageDay(input)}`)
    await w.t.admin`update jobs set status = 'done', finished_at = now() where dedupe_key = ${j.dedupe_key}`
  }
  return out
}

describe('billing.report_usage', () => {
  test('each metered day is sent once with its total, however often the sweep and its jobs run; yesterday only from 02:00 UTC', async () => {
    const s = await setup()
    w.clock.now = D + 3_600_000 // 01:00
    for (let i = 0; i < 3; i++) await s.billing.enqueueUsageReports()
    expect((await jobsOf(s.org.id)).map((j) => [j.dedupe_key, j.max_attempts])).toEqual([
      [`billing.usage:${s.org.id}:ai.tokens.input:2026-12-08`, 8],
      [`billing.usage:${s.org.id}:runner.seconds:2026-12-08`, 8],
    ])
    expect(await runDays(s)).toEqual(['ai.tokens.input:2026-12-08:reported', 'ai.tokens.input:2026-12-08:skipped', 'runner.seconds:2026-12-08:reported', 'runner.seconds:2026-12-08:skipped'])
    w.clock.now = D + 3 * 3_600_000 // 03:00
    for (let i = 0; i < 3; i++) await s.billing.enqueueUsageReports()
    expect((await jobsOf(s.org.id)).length).toBe(4)
    expect(await runDays(s)).toEqual(['ai.tokens.input:2026-12-09:reported', 'ai.tokens.input:2026-12-09:skipped', 'runner.seconds:2026-12-09:reported', 'runner.seconds:2026-12-09:skipped'])
    for (let i = 0; i < 3; i++) await s.billing.enqueueUsageReports()
    expect(await runDays(s)).toEqual([])
    // the provider got each key once, with the day's total (both slots of the total row, never the dimension row)
    for (const [meter, day, quantity] of [['runner.seconds', '2026-12-08', 3600], ['runner.seconds', '2026-12-09', 7200], ['ai.tokens.input', '2026-12-08', 1200], ['ai.tokens.input', '2026-12-09', 3400]] as const) {
      const key = `${s.org.id}:${meter}:${day}`
      expect([key, s.fake.callCount('report_usage', key), s.fake.usageReports.get(key)]).toEqual([key, 1, { subscriptionRef: `fake_sub_${s.org.slug}`, meter, quantity, day }])
    }
    expect(s.fake.usageReports.size).toBe(4)
    // today is never reported, and the rows say what was sent
    expect([...s.fake.usageReports.keys()].some((x) => x.endsWith('2026-12-10'))).toBe(false)
    expect(((await w.t.admin`select meter, day::text as day, quantity::int as quantity from billing_usage_reports where org_id = ${s.org.id} order by meter, day`) as unknown[])).toEqual([
      { meter: 'ai.tokens.input', day: '2026-12-08', quantity: 1200 },
      { meter: 'ai.tokens.input', day: '2026-12-09', quantity: 3400 },
      { meter: 'runner.seconds', day: '2026-12-08', quantity: 3600 },
      { meter: 'runner.seconds', day: '2026-12-09', quantity: 7200 },
    ])
  })

  test('a past-due subscription still reports; a plan without metered meters, a cancelled subscription and billing off report nothing; nothing before the subscription', async () => {
    const pastDue = await setup('fake_price_metered', 'past_due')
    const flat = await setup('fake_price_flat')
    const ended = await setup('fake_price_metered', 'canceled')
    const young = await setup()
    await w.t.admin`update billing_subscriptions set created_at = ${new Date(D - DAY + 3600_000)} where org_id = ${young.org.id}`
    w.clock.now = D + 3 * 3_600_000
    await pastDue.billing.enqueueUsageReports()
    expect((await jobsOf(pastDue.org.id)).length).toBe(4)
    expect(await jobsOf(flat.org.id)).toEqual([])
    expect(await jobsOf(ended.org.id)).toEqual([])
    // subscribed during 2026-12-09: that day is reported, the day before is not
    expect((await jobsOf(young.org.id)).map((j) => j.payload.day)).toEqual(['2026-12-09', '2026-12-09'])
    expect(await services(null).enqueueUsageReports()).toBe(0)
  })

  test('the job kinds: an hourly sweep, and day jobs that log and count a day still failing after the 8th attempt', async () => {
    const s = await setup()
    const registry = new JobRegistry()
    registerBillingJobs(registry, s.billing, capture.logger)
    expect(registry.get(REPORT_JOB)?.schedule).toEqual({ everySeconds: 3600 })
    w.clock.now = D + 3 * 3_600_000
    await registry.get(REPORT_JOB)!.handler({}, { jobId: 'sweep', kind: REPORT_JOB, orgId: null, attempt: 1, maxAttempts: 3, log: capture.logger, signal: new AbortController().signal, db: w.t.db, queue: null as never, now: () => new Date(w.clock.now) })
    const [job] = (await jobsOf(s.org.id)).filter((j) => j.payload.meter === 'runner.seconds' && j.payload.day === '2026-12-09')
    expect(job).toBeDefined()
    s.fake.failNext('report_usage', 8)
    const handler = registry.get(REPORT_DAY_JOB)!.handler
    const outcomes: string[] = []
    for (let attempt = 1; attempt <= 8; attempt++) {
      outcomes.push(await handler(job!.payload, { jobId: 'day', kind: REPORT_DAY_JOB, orgId: s.org.id, attempt, maxAttempts: 8, log: capture.logger, signal: new AbortController().signal, db: w.t.db, queue: null as never, now: () => new Date(w.clock.now) }).then(() => 'ok', (e: Error) => e.name))
    }
    expect(outcomes).toEqual(Array(8).fill('BillingUnavailableError'))
    const failed = capture.entries().filter((l) => l.event === 'billing_usage_report_failed' && l.org_id === s.org.id)
    expect(failed.map((l) => [l.level, l.meter, l.day])).toEqual([['error', 'runner.seconds', '2026-12-09']])
    expect(s.registry.render()).toMatch(/billing_usage_report_failures_total 1\b/)
    expect(((await w.t.admin`select count(*)::int as n from billing_usage_reports where org_id = ${s.org.id} and meter = 'runner.seconds' and day = '2026-12-09'`) as Array<{ n: number }>)[0]!.n).toBe(0)
    // the provider works again: the next attempt (an operator's retry) reports it once
    await handler(job!.payload, { jobId: 'day', kind: REPORT_DAY_JOB, orgId: s.org.id, attempt: 1, maxAttempts: 8, log: capture.logger, signal: new AbortController().signal, db: w.t.db, queue: null as never, now: () => new Date(w.clock.now) })
    expect(s.fake.usageReports.get(`${s.org.id}:runner.seconds:2026-12-09`)?.quantity).toBe(7200)
  })
})
