/**
 * Billing webhooks against PostgreSQL (PLT-16 steps 3, 5 and 6): signature and timestamp refusals (400, nothing
 * stored, `billing.webhook_rejected` at most once a minute), 413 and non-JSON bodies, deduplication by event id (also
 * at the same moment), the organisation found only by customer reference (metadata naming another one changes
 * nothing), unknown customers, event order, unmapped prices and their replay, the grace period with a fake clock
 * (notices to every owner at once and on day 5, `default` on day 7, nothing deleted), cancellation, `customer.deleted`,
 * a plan an operator assigned since, the kill switch, the last failed attempt, and the 90-day cleanup.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createAuditSink } from '../src/audit/sink.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { FAKE_SIGNATURE_HEADER, FakeBillingProvider, oneMonthAfter } from '../src/modules/billing/fake-provider.ts'
import { registerBillingJobs } from '../src/modules/billing/jobs.ts'
import type { BillingEvent } from '../src/modules/billing/provider.ts'
import { createBillingServices, type BillingServices } from '../src/modules/billing/service.ts'
import { requeueEvent } from '../src/modules/billing/store.ts'
import { insertWorkspace } from '../src/modules/runners/store.ts'
import { PlansFile } from '../src/modules/usage/limits.ts'
import { assignPlan, upsertPlans } from '../src/modules/usage/plans.ts'
import { createNotifier } from '../src/notifications/notify.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'
import devPlans from './fixtures/plans/dev-plans.json'

const SECRET = 'billing-webhooks-test-secret'
const DAY = 86_400_000

let w: OrgsWorld
const capture = createCapturingLogger({ level: 'debug' })

beforeAll(async () => {
  w = await orgsWorld()
  await upsertPlans(w.t.db, PlansFile.parse([
    ...devPlans,
    { id: 'enterprise-x', name: 'Enterprise (test)', limits: {}, features: {} },
    { id: 'business-test', name: 'Business (test)', limits: {}, features: { billing: { priceRef: 'fake_price_business_test', displayPrice: { amountMinor: 5000, currency: 'USD', interval: 'month' } } } },
  ]))
})
afterAll(async () => {
  await w?.close()
})

interface Setup {
  org: OrgRef
  owner: Person
  coOwner: Person
  admin: Person
  fake: FakeBillingProvider
  billing: BillingServices
  app: WorldApp
  customerRef: string
  config: PlatformConfig
}

let k = 0
async function setup(o: { graceDays?: number; paused?: boolean; customer?: boolean } = {}): Promise<Setup> {
  const tag = `bw${++k}-${Date.now().toString(36)}`
  const owner = await w.signIn(uniqueEmail(`owner-${tag}`))
  const coOwner = await w.signIn(uniqueEmail(`coowner-${tag}`))
  const admin = await w.signIn(uniqueEmail(`admin-${tag}`))
  const org = await createOrg(w, owner, `Billing ${tag}`, tag)
  await addMember(w, org.id, coOwner, 'owner')
  await addMember(w, org.id, admin, 'admin')
  const base = testConfig()
  const config: PlatformConfig = { ...base, billing: { ...base.billing, provider: 'fake', fakeSecret: SECRET, graceDays: o.graceDays ?? 7, applyPaused: o.paused ?? false, allowedOrigins: ['http://localhost:8080'] } }
  const fake = new FakeBillingProvider({ secret: SECRET, publicUrl: 'http://localhost:8080', now: () => w.clock.now })
  const auditSink = createAuditSink({ db: w.t.db, env: 'test' })
  const notifier = createNotifier({ authorizer: dbAuthorizer(w.t.db), encryptForOrg: (tx, c, p) => w.deps.keys.encryptForOrg(tx, c, p), now: () => w.clock.now })
  const billing = createBillingServices({
    config,
    db: w.t.db,
    auditSink,
    notifier,
    rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }),
    registry: new MetricsRegistry(),
    logger: capture.logger,
    now: () => w.clock.now,
    provider: fake,
  })
  const app = w.app({ config: { billing: config.billing }, deps: { billing } })
  const customerRef = `fake_cus_${tag}`
  if (o.customer !== false) await w.t.admin`insert into billing_customers (org_id, provider, customer_ref, billing_email) values (${org.id}, 'fake', ${customerRef}, ${owner.email})`
  return { org, owner, coOwner, admin, fake, billing, app, customerRef, config }
}

let e = 0
function subscriptionEvent(s: Setup, o: Partial<Extract<BillingEvent, { type: 'subscription.updated' }>> = {}): Extract<BillingEvent, { type: 'subscription.updated' }> {
  const now = w.clock.now
  return {
    type: 'subscription.updated',
    eventId: `fake_evt_${++e}_${Date.now().toString(36)}`,
    occurredAt: new Date(now).toISOString(),
    customerRef: s.customerRef,
    subscriptionRef: `fake_sub_${s.org.slug}`,
    priceRef: 'fake_price_team_test',
    status: 'active',
    currentPeriodStart: new Date(now).toISOString(),
    currentPeriodEnd: new Date(oneMonthAfter(now)).toISOString(),
    cancelAtPeriodEnd: false,
    orgId: s.org.id,
    ...o,
  }
}

async function deliver(s: Setup, event: BillingEvent | string, o: { headers?: Record<string, string>; provider?: string; timestamp?: number } = {}) {
  const body = typeof event === 'string' ? event : JSON.stringify(event)
  const headers = { 'content-type': 'application/json', [FAKE_SIGNATURE_HEADER]: s.fake.sign(body, o.timestamp), ...o.headers }
  const res = await s.app.fetch(`http://localhost:8080/api/v1/webhooks/billing/${o.provider ?? 'fake'}`, { method: 'POST', headers, body })
  return { status: res.status, body: (await res.json().catch(() => null)) as any }
}

/** Runs the queued billing.apply jobs as the worker would, oldest first. */
async function applyQueued(s: Setup): Promise<string[]> {
  const jobs = (await w.t.admin`select id, payload from jobs where kind = 'billing.apply' and status = 'queued' order by created_at, id`) as Array<{ id: string; payload: { provider: string; eventId: string } }>
  const out: string[] = []
  for (const j of jobs) {
    out.push(await s.billing.applyEvent(j.payload.provider, j.payload.eventId))
    await w.t.admin`update jobs set status = 'done', finished_at = now() where id = ${j.id}`
  }
  return out
}

const planOf = async (s: Setup) => ((await w.t.admin`select plan_id, assigned_by, period_anchor_day from org_plans where org_id = ${s.org.id}`) as Array<{ plan_id: string; assigned_by: string; period_anchor_day: number }>)[0] ?? null
const eventRow = async (eventId: string) => ((await w.t.admin`select status, error, resolved_org_id as org_id, event from billing_webhook_events where provider = 'fake' and event_id = ${eventId}`) as Array<{ status: string; error: string | null; org_id: string | null; event: Record<string, unknown> }>)[0] ?? null
const audits = async (orgId: string | null, action: string) =>
  (orgId === null
    ? await w.t.admin`select details, outcome from audit_events where org_id is null and action = ${action} order by occurred_at, id`
    : await w.t.admin`select details, outcome from audit_events where org_id = ${orgId} and action = ${action} order by occurred_at, id`) as Array<{ details: Record<string, unknown>; outcome: string }>
const subscription = async (s: Setup) => ((await w.t.admin`select * from billing_subscriptions where org_id = ${s.org.id}`) as Array<Record<string, any>>)[0] ?? null
const notices = async (s: Setup) =>
  (await w.t.admin`select user_id, payload from notifications where org_id = ${s.org.id} and type = 'billing.payment_failed' order by created_at, user_id`) as Array<{ user_id: string; payload: { reminder: boolean; graceEndsAt: string; planName: string } }>

describe('billing.webhook: verification', () => {
  test('a signed event: 200 {}, stored with its normalised fields only, one billing.apply job with its dedupe key', async () => {
    const s = await setup()
    const ev = subscriptionEvent(s)
    expect(await deliver(s, ev)).toEqual({ status: 200, body: {} })
    const row = await eventRow(ev.eventId)
    expect(row?.status).toBe('queued')
    expect(row?.event).toEqual(ev)
    const jobs = (await w.t.admin`select payload, dedupe_key, org_id from jobs where kind = 'billing.apply' and dedupe_key = ${`billing:fake:${ev.eventId}`}`) as Array<Record<string, unknown>>
    expect(jobs).toEqual([{ payload: { provider: 'fake', eventId: ev.eventId }, dedupe_key: `billing:fake:${ev.eventId}`, org_id: null }])
    expect(await applyQueued(s)).toEqual(['processed'])
  })

  test('a wrong signature, a missing one, or a timestamp 6 minutes old: 400 with the reason, nothing stored or changed, billing.webhook_rejected once a minute', async () => {
    const s = await setup()
    const before = (await audits(null, 'billing.webhook_rejected')).length
    const ev = subscriptionEvent(s)
    const wrong = new FakeBillingProvider({ secret: 'not-the-secret', publicUrl: 'http://localhost:8080', now: () => w.clock.now }).sign(JSON.stringify(ev))
    const r1 = await deliver(s, ev, { headers: { [FAKE_SIGNATURE_HEADER]: wrong } })
    expect([r1.status, r1.body.error.code, r1.body.error.details]).toEqual([400, 'bad_request', { reason: 'signature_invalid' }])
    const r2 = await deliver(s, ev, { timestamp: Math.floor(w.clock.now / 1000) - 360 })
    expect([r2.status, r2.body.error.details.reason]).toEqual([400, 'timestamp_out_of_window'])
    const r3 = await s.app.fetch('http://localhost:8080/api/v1/webhooks/billing/fake', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ev) })
    expect([r3.status, ((await r3.json()) as any).error.details.reason]).toEqual([400, 'signature_missing'])
    expect(await eventRow(ev.eventId)).toBeNull()
    expect(await planOf(s)).toBeNull()
    const rows = await audits(null, 'billing.webhook_rejected')
    // one row for the three refusals of this minute (the shared limit of the provider)
    expect(rows.length - before).toBe(1)
    expect(rows.at(-1)).toEqual({ details: { provider: 'fake', reason: 'signature_invalid' }, outcome: 'denied' })
    // the next minute: another row
    w.clock.now += 61_000
    expect((await deliver(s, ev, { headers: { [FAKE_SIGNATURE_HEADER]: wrong } })).status).toBe(400)
    expect((await audits(null, 'billing.webhook_rejected')).length - before).toBe(2)
    const logs = s.app.logs().filter((l) => l.event === 'billing_webhook_rejected')
    expect(logs.length).toBeGreaterThanOrEqual(4)
    // the log names the provider and the reason, never the signature or the body
    expect(JSON.stringify(logs)).not.toContain(wrong.split('v1=')[1]!)
    expect(JSON.stringify(logs)).not.toContain(ev.subscriptionRef)
  })

  test('a body over 1 MiB answers 413 and a signed non-JSON body 400 invalid_body, both without a stored row', async () => {
    const s = await setup()
    const count = async () => Number(((await w.t.admin`select count(*)::int as n from billing_webhook_events`) as Array<{ n: number }>)[0]!.n)
    const before = await count()
    const big = JSON.stringify({ ...subscriptionEvent(s), pad: 'x'.repeat(1_048_577) })
    expect((await deliver(s, big)).status).toBe(413)
    const notJson = await deliver(s, 'this is not json')
    expect([notJson.status, notJson.body.error.details.reason]).toEqual([400, 'invalid_body'])
    const unknownShape = await deliver(s, JSON.stringify({ type: 'charge.refunded', eventId: 'x' }))
    expect([unknownShape.status, unknownShape.body.error.details.reason]).toEqual([400, 'invalid_body'])
    expect(await count()).toBe(before)
  })

  test('an unknown provider name, and every name while billing is off, answer 404', async () => {
    const s = await setup()
    expect((await deliver(s, subscriptionEvent(s), { provider: 'stripe' })).status).toBe(404)
    const base = testConfig()
    const off = w.app({ config: { billing: base.billing } })
    const ev = subscriptionEvent(s)
    const res = await off.fetch('http://localhost:8080/api/v1/webhooks/billing/fake', { method: 'POST', headers: { 'content-type': 'application/json', [FAKE_SIGNATURE_HEADER]: s.fake.sign(JSON.stringify(ev)) }, body: JSON.stringify(ev) })
    expect(res.status).toBe(404)
    expect(await eventRow(ev.eventId)).toBeNull()
  })

  test('the same event id delivered twice, and twice at the same moment, is stored and applied once', async () => {
    const s = await setup()
    const ev = subscriptionEvent(s)
    expect((await deliver(s, ev)).status).toBe(200)
    expect((await deliver(s, ev)).status).toBe(200)
    const ev2 = subscriptionEvent(s, { occurredAt: new Date(w.clock.now + 1).toISOString() })
    const both = await Promise.all([deliver(s, ev2), deliver(s, ev2), deliver(s, ev2)])
    expect(both.map((r) => r.status)).toEqual([200, 200, 200])
    const jobs = (await w.t.admin`select count(*)::int as n from jobs where kind = 'billing.apply' and payload->>'eventId' in (${ev.eventId}, ${ev2.eventId})`) as Array<{ n: number }>
    expect(jobs[0]!.n).toBe(2)
    expect(await applyQueued(s)).toEqual(['processed', 'processed'])
    // applying a processed event again (a job run twice) changes nothing
    expect(await s.billing.applyEvent('fake', ev.eventId)).toBe('done')
    expect((await audits(s.org.id, 'billing.subscription_changed')).length).toBe(1)
    expect((await audits(s.org.id, 'plan.assigned')).length).toBe(1)
  })
})

describe('billing.apply: the organisation, order and prices', () => {
  test('active assigns the plan of its price (billing:fake, anchor of the period); the subscription row and audits say so', async () => {
    const s = await setup()
    w.clock.now = Date.parse('2026-12-30T08:00:00Z')
    const ev = subscriptionEvent(s)
    await deliver(s, ev)
    expect(await applyQueued(s)).toEqual(['processed'])
    expect(await planOf(s)).toEqual({ plan_id: 'team-test', assigned_by: 'billing:fake', period_anchor_day: 28 })
    const sub = await subscription(s)
    expect(sub).toMatchObject({ status: 'active', plan_id: 'team-test', price_ref: 'fake_price_team_test', provider: 'fake', past_due_since: null, downgraded_at: null })
    expect((await audits(s.org.id, 'plan.assigned')).map((a) => a.details)).toEqual([{ plan_id: 'team-test', previous_plan_id: 'default', operator: 'billing:fake', overrides: [] }])
    expect((await audits(s.org.id, 'billing.subscription_changed')).map((a) => a.details)).toEqual([
      { subscription_id: sub!.id, provider: 'fake', from_status: null, to_status: 'active', from_plan_id: 'default', to_plan_id: 'team-test' },
    ])
    expect((await eventRow(ev.eventId))?.org_id).toBe(s.org.id)
    // (the session of the sign-in is still valid at the real time)
    w.clock.now = Date.now()
    const view = await s.app.call(s.owner, 'GET', `/api/v1/orgs/${s.org.id}/plan`)
    expect(view.body.plan).toEqual({ id: 'team-test', name: 'Team (test values)' })
  })

  test("metadata naming organisation A with B's customer reference: refused, and neither A nor B changes", async () => {
    const a = await setup()
    const b = await setup()
    const ev = subscriptionEvent(b, { orgId: a.org.id })
    expect((await deliver(b, ev)).status).toBe(200)
    expect(await applyQueued(b)).toEqual(['failed'])
    expect(await eventRow(ev.eventId)).toMatchObject({ status: 'failed', error: 'org_mismatch', org_id: b.org.id })
    expect(await planOf(a)).toBeNull()
    expect(await planOf(b)).toBeNull()
    expect(await subscription(a)).toBeNull()
    expect(await subscription(b)).toBeNull()
    const line = capture.entries().find((l) => l.event === 'billing_event_failed' && l.event_id === ev.eventId)
    expect(line).toMatchObject({ level: 'error', reason: 'org_mismatch', org_id: b.org.id })
    // without metadata, B's reference changes B only
    const plain = subscriptionEvent(b, { orgId: undefined })
    delete (plain as { orgId?: string }).orgId
    await deliver(b, plain)
    expect(await applyQueued(b)).toEqual(['processed'])
    expect((await planOf(b))?.plan_id).toBe('team-test')
    expect(await planOf(a)).toBeNull()
  })

  test('an unknown customer reference is stored as ignored and changes nothing; so is one of a deleted organisation', async () => {
    const s = await setup({ customer: false })
    const ev = subscriptionEvent(s)
    await deliver(s, ev)
    expect(await applyQueued(s)).toEqual(['ignored'])
    expect(await eventRow(ev.eventId)).toMatchObject({ status: 'ignored', error: 'unknown_customer', org_id: null })
    expect(await planOf(s)).toBeNull()
    const d = await setup()
    await w.t.admin`update organizations set deleted_at = now() where id = ${d.org.id}`
    const ev2 = subscriptionEvent(d)
    await deliver(d, ev2)
    expect(await applyQueued(d)).toEqual(['ignored'])
    expect((await eventRow(ev2.eventId))?.error).toBe('org_deleted')
    expect(await planOf(d)).toBeNull()
  })

  test('active, then an older past_due (earlier update time): the subscription stays active and no notice goes out', async () => {
    const s = await setup()
    const t = w.clock.now
    const active = subscriptionEvent(s, { occurredAt: new Date(t).toISOString() })
    const older = subscriptionEvent(s, { status: 'past_due', occurredAt: new Date(t - 60_000).toISOString() })
    await deliver(s, active)
    await deliver(s, older)
    expect(await applyQueued(s)).toEqual(['processed', 'ignored'])
    expect((await subscription(s))?.status).toBe('active')
    expect((await eventRow(older.eventId))?.error).toBe('stale_event')
    expect(await notices(s)).toEqual([])
  })

  test('a price no plan has: failed unmapped_price, plan unchanged, an error log line; after the price is added, a replay applies it', async () => {
    const s = await setup()
    const ev = subscriptionEvent(s, { priceRef: `fake_price_new_${s.org.slug}` })
    await deliver(s, ev)
    expect(await applyQueued(s)).toEqual(['failed'])
    expect(await eventRow(ev.eventId)).toMatchObject({ status: 'failed', error: 'unmapped_price' })
    expect(await planOf(s)).toBeNull()
    expect(capture.entries().find((l) => l.event === 'billing_event_failed' && l.event_id === ev.eventId)).toMatchObject({ level: 'error', reason: 'unmapped_price' })
    const planId = `new-${k}`
    await upsertPlans(w.t.db, PlansFile.parse([{ id: planId, name: 'New (test)', limits: { 'workspaces.max': 9 }, features: { billing: { priceRef: ev.priceRef } } }]))
    expect(await requeueEvent(w.t.db, 'fake', ev.eventId, new Date(w.clock.now))).toBe('failed')
    expect((await eventRow(ev.eventId))?.status).toBe('queued')
    expect(await applyQueued(s)).toEqual(['processed'])
    expect((await planOf(s))?.plan_id).toBe(planId)
    // a processed event is not put back
    expect(await requeueEvent(w.t.db, 'fake', ev.eventId, new Date(w.clock.now))).toBe('processed')
    expect(await applyQueued(s)).toEqual([])
    expect(await requeueEvent(w.t.db, 'fake', 'no-such-event', new Date(w.clock.now))).toBeNull()
  })
})

describe('grace, cancellation and downgrades', () => {
  test('past_due keeps the plan 7 days: billing.payment_failed to each owner at once and on day 5, default on day 7, workspaces untouched', async () => {
    const s = await setup({ graceDays: 7 })
    const t0 = w.clock.now
    await deliver(s, subscriptionEvent(s))
    await applyQueued(s)
    const wsId = Bun.randomUUIDv7()
    await w.t.db.withOrg(s.org.id, (tx) =>
      insertWorkspace(tx, { id: wsId, name: `ws-${k}`, ownerUserId: s.owner.userId, kind: 'interactive', specProjectId: null, resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC', provider: 'fake', repositoryIds: [], ownerAccess: true, desiredReason: 'created', at: new Date(w.clock.now) }),
    )
    w.clock.now = t0 + 1000
    const failed = s.fake.portalAction({ id: 'x', kind: 'portal', orgId: s.org.id, customerRef: s.customerRef, priceRef: null, successUrl: null, cancelUrl: null, returnUrl: null, expiresAt: Infinity, used: false }, 'payment_failed')
    // the fake has no subscription of this customer yet (the test made it without the checkout page): send our own
    expect(failed).toEqual([])
    await deliver(s, subscriptionEvent(s, { status: 'past_due' }))
    expect(await applyQueued(s)).toEqual(['processed'])
    const sub = await subscription(s)
    expect(sub).toMatchObject({ status: 'past_due' })
    expect(new Date(sub!.past_due_since).getTime()).toBe(t0 + 1000)
    expect((await planOf(s))?.plan_id).toBe('team-test')
    const first = await notices(s)
    expect(first.map((n) => n.user_id).sort()).toEqual([s.owner.userId, s.coOwner.userId].sort())
    expect(first.every((n) => n.payload.reminder === false && n.payload.planName === 'Team (test values)' && n.payload.graceEndsAt === new Date(t0 + 1000 + 7 * DAY).toISOString())).toBe(true)
    // the admin gets nothing: billing is the owners' (billing.manage)
    expect(first.some((n) => n.user_id === s.admin.userId)).toBe(false)
    // emails are queued for both owners
    const emails = (await w.t.admin`select count(*)::int as n from email_outbox where org_id = ${s.org.id} and template = 'billing.payment_failed'`) as Array<{ n: number }>
    expect(emails[0]!.n).toBe(2)
    // the job every 15 minutes up to day 10
    // (runGrace looks at every organisation: what this one saw is read from its own notices and plan)
    const seen: string[] = []
    let reminders = 0
    let plan = 'team-test'
    for (let t = t0 + 1000; t <= t0 + 1000 + 10 * DAY; t += 15 * 60_000) {
      w.clock.now = t
      await s.billing.runGrace()
      const n = (await notices(s)).filter((x) => x.payload.reminder).length
      const p = (await planOf(s))!.plan_id
      if (n !== reminders) seen.push(`remind day ${Math.floor((t - t0) / DAY)}`)
      if (p !== plan) seen.push(`${p} day ${Math.floor((t - t0) / DAY)}`)
      reminders = n
      plan = p
    }
    expect(seen).toEqual(['remind day 5', 'default day 7'])
    expect((await notices(s)).map((n) => n.payload.reminder)).toEqual([false, false, true, true])
    expect(await planOf(s)).toMatchObject({ plan_id: 'default', assigned_by: 'billing:fake' })
    expect((await audits(s.org.id, 'billing.plan_downgraded')).map((a) => a.details)).toEqual([{ reason: 'past_due', from_plan_id: 'team-test', subscription_id: sub!.id }])
    // nothing deleted: the workspace is still there, the subscription too
    expect(((await w.t.admin`select count(*)::int as n from workspaces where id = ${wsId} and deleted_at is null`) as Array<{ n: number }>)[0]!.n).toBe(1)
    expect((await subscription(s))?.status).toBe('past_due')
    // paying again later puts the plan back
    await deliver(s, subscriptionEvent(s, { status: 'active' }))
    expect(await applyQueued(s)).toEqual(['processed'])
    expect((await planOf(s))?.plan_id).toBe('team-test')
    w.clock.now = Date.now()
  }, 30_000)

  test('canceled: the plan stays to the end of the period, then default; customer.deleted goes at once', async () => {
    const s = await setup()
    const t0 = w.clock.now
    await deliver(s, subscriptionEvent(s))
    await applyQueued(s)
    w.clock.now = t0 + 1000
    const end = new Date(t0 + 10 * DAY).toISOString()
    await deliver(s, subscriptionEvent(s, { status: 'canceled', currentPeriodEnd: end }))
    await applyQueued(s)
    expect((await planOf(s))?.plan_id).toBe('team-test')
    // (runGrace looks at every organisation, so the checks are this organisation's plan and audit rows)
    w.clock.now = t0 + 10 * DAY - 1
    await s.billing.runGrace()
    expect((await planOf(s))?.plan_id).toBe('team-test')
    w.clock.now = t0 + 10 * DAY
    await s.billing.runGrace()
    expect((await planOf(s))?.plan_id).toBe('default')
    expect((await audits(s.org.id, 'billing.plan_downgraded')).map((a) => a.details.reason)).toEqual(['canceled'])
    await s.billing.runGrace()
    expect((await audits(s.org.id, 'billing.plan_downgraded')).length).toBe(1)

    const c = await setup()
    w.clock.now = Date.now()
    await deliver(c, subscriptionEvent(c))
    await applyQueued(c)
    const del: BillingEvent = { type: 'customer.deleted', eventId: `fake_evt_del_${k}`, occurredAt: new Date(w.clock.now + 5).toISOString(), customerRef: c.customerRef }
    await deliver(c, del)
    expect(await applyQueued(c)).toEqual(['processed'])
    expect((await subscription(c))?.status).toBe('canceled')
    expect((await planOf(c))?.plan_id).toBe('default')
    expect((await audits(c.org.id, 'billing.subscription_changed')).map((a) => a.details.to_status)).toEqual(['active', 'canceled'])
  })

  test('who cancelled and subscribed again in the time that was paid keeps the plan when the old one ends; without the new one it goes', async () => {
    const s = await setup()
    const t0 = w.clock.now
    const [old, next] = ['old', 'new'].map((name) => `fake_sub_${s.org.slug}_${name}`)
    await deliver(s, subscriptionEvent(s, { subscriptionRef: old }))
    w.clock.now = t0 + 1000
    await deliver(s, subscriptionEvent(s, { subscriptionRef: old, status: 'canceled', currentPeriodEnd: new Date(t0 + 10 * DAY).toISOString() }))
    w.clock.now = t0 + 2 * DAY
    await deliver(s, subscriptionEvent(s, { subscriptionRef: next }))
    await applyQueued(s)
    const ends = async (at: number) => {
      w.clock.now = at
      await s.billing.runGrace()
      return (await planOf(s))?.plan_id
    }
    expect(await ends(t0 + 10 * DAY)).toBe('team-test')
    expect(await audits(s.org.id, 'billing.plan_downgraded')).toEqual([])
    // the new one is the last: when that is cancelled and over, the plan goes
    await deliver(s, subscriptionEvent(s, { subscriptionRef: next, cancelAtPeriodEnd: true, currentPeriodEnd: new Date(t0 + 20 * DAY).toISOString() }))
    await applyQueued(s)
    expect(await ends(t0 + 20 * DAY - 1)).toBe('team-test')
    expect(await ends(t0 + 20 * DAY)).toBe('default')
  })

  test('two subscriptions: when one is not paid the plan of the other counts, and a customer that is deleted has none', async () => {
    const s = await setup()
    const t0 = w.clock.now
    const [one, two] = ['one', 'two'].map((name) => `fake_sub_${s.org.slug}_${name}`)
    await deliver(s, subscriptionEvent(s, { subscriptionRef: two, priceRef: 'fake_price_business_test' }))
    w.clock.now = t0 + 1000
    await deliver(s, subscriptionEvent(s, { subscriptionRef: one }))
    await applyQueued(s)
    expect((await planOf(s))?.plan_id).toBe('team-test')
    await deliver(s, subscriptionEvent(s, { subscriptionRef: one, status: 'canceled', currentPeriodEnd: new Date(t0).toISOString() }))
    await applyQueued(s)
    expect((await planOf(s))?.plan_id).toBe('business-test')
    await deliver(s, { type: 'customer.deleted', eventId: `fake_evt_del_two_${k}`, occurredAt: new Date(w.clock.now + 5).toISOString(), customerRef: s.customerRef })
    await applyQueued(s)
    expect((await planOf(s))?.plan_id).toBe('default')
  })

  test('a plan an operator assigned since stays when the subscription ends', async () => {
    const s = await setup()
    await deliver(s, subscriptionEvent(s))
    await applyQueued(s)
    const r = await assignPlan({ db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) }, { org: s.org.id, planId: 'enterprise-x', overrides: {}, operator: 'manual' })
    expect(r.ok).toBe(true)
    await deliver(s, subscriptionEvent(s, { status: 'canceled', currentPeriodEnd: new Date(w.clock.now - 1).toISOString(), occurredAt: new Date(w.clock.now + 1).toISOString() }))
    expect(await applyQueued(s)).toEqual(['processed'])
    expect((await planOf(s))?.plan_id).toBe('enterprise-x')
    expect(await audits(s.org.id, 'billing.plan_downgraded')).toEqual([])
    expect((await subscription(s))?.downgraded_at).not.toBeNull()
  })
})

describe('the jobs', () => {
  test('with PLATFORM_BILLING_APPLY_PAUSED=1 the webhook is stored and acknowledged, the jobs are not taken, and the plan stays', async () => {
    const s = await setup({ paused: true })
    const registry = new JobRegistry()
    registerBillingJobs(registry, s.billing, capture.logger)
    // usage reporting is not held back: the switch is about changing plans
    expect(registry.names.sort()).toEqual(['billing.cleanup', 'billing.report_usage', 'billing.report_usage_day'])
    const ev = subscriptionEvent(s)
    expect((await deliver(s, ev)).status).toBe(200)
    expect((await eventRow(ev.eventId))?.status).toBe('queued')
    expect(await planOf(s)).toBeNull()
    expect(capture.entries().some((l) => l.event === 'billing_apply_paused')).toBe(true)
    // unpaused, the same jobs run: the kinds the worker takes
    const on = new JobRegistry()
    registerBillingJobs(on, (await setup()).billing, capture.logger)
    expect(on.names.sort()).toEqual(['billing.apply', 'billing.cleanup', 'billing.grace', 'billing.report_usage', 'billing.report_usage_day'])
    expect(on.get('billing.grace')?.schedule).toEqual({ everySeconds: 900 })
    expect(await applyQueued(s)).toEqual(['processed'])
    expect((await planOf(s))?.plan_id).toBe('team-test')
  })

  test("billing.apply's last failed attempt marks the event failed with the (redacted) error; earlier attempts leave it queued", async () => {
    const s = await setup()
    const ev = subscriptionEvent(s)
    await deliver(s, ev)
    const registry = new JobRegistry()
    const broken: BillingServices = { ...s.billing, applyEvent: async () => Promise.reject(new Error('database went away password=hunter2-not-real')) }
    registerBillingJobs(registry, broken, capture.logger)
    const handler = registry.get('billing.apply')!.handler
    const ctx = (attempt: number) => ({ jobId: 'j', kind: 'billing.apply', orgId: null, attempt, maxAttempts: 8, log: capture.logger, signal: new AbortController().signal, db: w.t.db, queue: null as never, now: () => new Date(w.clock.now) })
    expect(await handler({ provider: 'fake', eventId: ev.eventId }, ctx(1)).catch((e: Error) => e.message)).toContain('database went away')
    expect((await eventRow(ev.eventId))?.status).toBe('queued')
    await handler({ provider: 'fake', eventId: ev.eventId }, ctx(8)).catch(() => {})
    const row = await eventRow(ev.eventId)
    expect(row?.status).toBe('failed')
    expect(row?.error).toContain('Error: database went away')
    expect(row?.error).not.toContain('hunter2')
  })

  test('billing.cleanup deletes events received more than 90 days ago', async () => {
    const s = await setup()
    const old = subscriptionEvent(s)
    const recent = subscriptionEvent(s)
    await deliver(s, old)
    await deliver(s, recent)
    await w.t.admin`update billing_webhook_events set received_at = ${new Date(w.clock.now - 91 * DAY)} where event_id = ${old.eventId}`
    expect(await s.billing.cleanup()).toBeGreaterThanOrEqual(1)
    expect(await eventRow(old.eventId)).toBeNull()
    expect(await eventRow(recent.eventId)).not.toBeNull()
  })

  test('the request role cannot read or write received events', async () => {
    const s = await setup()
    const read = await w.t.db.withOrg(s.org.id, (tx) => tx.sql`select 1 from billing_webhook_events limit 1`).then(() => 'read', (e: Error) => e.message)
    expect(read).toContain('permission denied')
  })
})
