/**
 * Billing routes against PostgreSQL (PLT-16 steps 2, 4, 6, 8): the checkout through the fake provider's pages to the
 * plan (applied by a real worker within 5 s), the portal (payment failed, resume, cancel), roles (only owners), signed
 * out, CSRF, another organisation's owner, billing off, checkout refusals, Idempotency-Key, one customer under
 * concurrency, a provider that hangs (503 before 11 s), the billing address, the kill switch and a restart, the
 * deletion of an organisation (cancelSubscription once; twice failing, then done), and a scan of every answer and
 * stored row for card numbers (Luhn on 13 to 19 digit runs).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { ROUTES } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import type { AppDeps } from '../src/http/deps.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { startWorker, type WorkerHandle } from '../src/jobs/worker.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { FAKE_BILLING_ROUTES, fakeBillingHandlers } from '../src/modules/billing/dev-pages.ts'
import { FakeBillingProvider } from '../src/modules/billing/fake-provider.ts'
import { registerBillingJobs, registerBillingOrgHooks } from '../src/modules/billing/jobs.ts'
import { createBillingServices, type BillingServices } from '../src/modules/billing/service.ts'
import { storeEvent } from '../src/modules/billing/store.ts'
import { registerOrgJobs } from '../src/modules/orgs/jobs.ts'
import { PlansFile } from '../src/modules/usage/limits.ts'
import { upsertPlans } from '../src/modules/usage/plans.ts'
import { createNotifier } from '../src/notifications/notify.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import devPlans from './fixtures/plans/dev-plans.json'
import { addMember, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

// a test of the script starts it up to six times, each a process of its own
setDefaultTimeout(60_000)

const SECRET = 'billing-integration-test-secret'
const ORIGIN = 'http://localhost:8080'

let w: OrgsWorld
const capture = createCapturingLogger({ level: 'debug' })
/** Every answer and page of this file, for the card number scan. */
const seen: string[] = []
const workers: WorkerHandle[] = []

beforeAll(async () => {
  w = await orgsWorld()
  await upsertPlans(w.t.db, PlansFile.parse([...devPlans, { id: 'old-team', name: 'Old team', limits: {}, features: { billing: { priceRef: 'fake_price_old_team' } } }]))
  await w.t.admin`update plans set archived_at = now() where id = 'old-team'`
})
afterAll(async () => {
  for (const wk of workers) await wk.stop()
  await w?.close()
})

interface Setup {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  viewer: Person
  fake: FakeBillingProvider
  billing: BillingServices
  app: WorldApp
  config: PlatformConfig
}

let k = 0
function services(config: PlatformConfig, fake: FakeBillingProvider): BillingServices {
  const notifier = createNotifier({ authorizer: dbAuthorizer(w.t.db), encryptForOrg: (tx, c, p) => w.deps.keys.encryptForOrg(tx, c, p), now: () => w.clock.now })
  return createBillingServices({
    config,
    db: w.t.db,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    notifier,
    rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }),
    registry: new MetricsRegistry(),
    logger: capture.logger,
    now: () => w.clock.now,
    provider: fake,
  })
}

function appFor(billing: BillingServices, config: PlatformConfig, withPages = true): WorldApp {
  const app = w.app({
    config: { billing: config.billing },
    deps: { billing },
    ...(withPages ? { routes: { ...ROUTES, ...FAKE_BILLING_ROUTES }, handlers: fakeBillingHandlers({ billing, db: w.t.db } as AppDeps) } : {}),
  })
  // the fake pages post their webhooks to this app, as main.ts's own listener would get them
  billing.setFakeDelivery(async (req) => app.fetch(`${ORIGIN}${new URL(req.url).pathname}`, { method: req.method, headers: req.headers, body: await req.text() }))
  return app
}

async function setup(o: { provider?: 'fake' | 'none'; paused?: boolean; graceDays?: number } = {}): Promise<Setup> {
  const tag = `bi${++k}-${Date.now().toString(36)}`
  const owner = await w.signIn(uniqueEmail(`owner-${tag}`))
  const admin = await w.signIn(uniqueEmail(`admin-${tag}`))
  const editor = await w.signIn(uniqueEmail(`editor-${tag}`))
  const viewer = await w.signIn(uniqueEmail(`viewer-${tag}`))
  const org = await createOrg(w, owner, `Billing ${tag}`, tag)
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, editor, 'editor')
  await addMember(w, org.id, viewer, 'viewer')
  const base = testConfig()
  const config: PlatformConfig = {
    ...base,
    publicUrl: ORIGIN,
    billing: o.provider === 'none' ? base.billing : { provider: 'fake', fakeSecret: SECRET, graceDays: o.graceDays ?? 7, applyPaused: o.paused ?? false, allowedOrigins: [ORIGIN] },
  }
  const fake = new FakeBillingProvider({ secret: SECRET, publicUrl: ORIGIN, now: () => w.clock.now })
  const billing = o.provider === 'none' ? services({ ...config }, fake) : services(config, fake)
  const none = o.provider === 'none' ? createBillingServices({ config, db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), notifier: w.deps.notifier, rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0 }), registry: new MetricsRegistry(), logger: capture.logger, now: () => w.clock.now }) : null
  const app = appFor(none ?? billing, config, o.provider !== 'none')
  return { org, owner, admin, editor, viewer, fake, billing: none ?? billing, app, config }
}

/** A worker that takes only the billing jobs of this setup (and the organisation deletion job), as main.ts's would. */
function worker(s: Setup, extra?: (r: JobRegistry) => void): WorkerHandle {
  const registry = new JobRegistry()
  registerBillingJobs(registry, s.billing, capture.logger)
  extra?.(registry)
  const wk = startWorker({ logger: capture.logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 50, concurrency: 2, lockSeconds: 30 }, registry })
  workers.push(wk)
  return wk
}

async function call(s: Setup, who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer> {
  const a = await s.app.call(who, method, path, body, headers)
  seen.push(a.text)
  return a
}

async function page(s: Setup, url: string): Promise<{ status: number; text: string; headers: Headers }> {
  const res = await s.app.fetch(url, { method: 'GET' })
  const text = await res.text()
  seen.push(text)
  return { status: res.status, text, headers: res.headers }
}

async function press(s: Setup, path: string, session: string, action: string): Promise<{ status: number; location: string | null; text: string }> {
  const res = await s.app.fetch(`${ORIGIN}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN }, body: new URLSearchParams({ session, action }).toString() })
  const text = await res.text()
  seen.push(text)
  return { status: res.status, location: res.headers.get('location'), text }
}

const sessionOf = (url: string) => new URL(url).searchParams.get('session')!
const billingPath = (s: Setup, rest = '') => `/api/v1/orgs/${s.org.id}/billing${rest}`
const planOf = async (s: Setup) => ((await w.t.admin`select plan_id, assigned_by from org_plans where org_id = ${s.org.id}`) as Array<{ plan_id: string; assigned_by: string }>)[0] ?? null
const audits = async (s: Setup, action: string) => (await w.t.admin`select details, actor_type from audit_events where org_id = ${s.org.id} and action = ${action} order by occurred_at, id`) as Array<{ details: Record<string, unknown>; actor_type: string }>

async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 5000): Promise<{ value: T; ms: number }> {
  const started = performance.now()
  let value = await fn()
  while (!ok(value) && performance.now() - started < ms) {
    await Bun.sleep(25)
    value = await fn()
  }
  return { value, ms: performance.now() - started }
}

/** `fn`, except that each call waits, once it has its answer, until `n` calls have one, and then all return at once. */
function together<A extends unknown[], R>(n: number, fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  let arrived = 0
  const all = Promise.withResolvers<void>()
  return async (...args) => {
    const r = await fn(...args)
    if (++arrived === n) all.resolve()
    await all.promise
    return r
  }
}

/** Checkout of team-test and "Pay"; returns when the webhook was received (not yet applied). */
async function payTeamTest(s: Setup): Promise<{ checkoutUrl: string; location: string | null }> {
  const r = await call(s, s.owner, 'POST', billingPath(s, '/checkout'), { planId: 'team-test' }, { 'Idempotency-Key': crypto.randomUUID() })
  expect(r.status).toBe(200)
  const paid = await press(s, '/api/v1/dev/billing/fake-checkout', sessionOf(r.body.url), 'pay')
  return { checkoutUrl: r.body.url, location: paid.location }
}

describe('checkout and the fake pages', () => {
  test("an owner's checkout of team-test and the payment: the plan is team-test within 5 s of the webhook, GET billing says active, the browser lands on the billing settings", async () => {
    const s = await setup()
    const view = await call(s, s.owner, 'GET', billingPath(s))
    const [u] = (await w.t.admin`select primary_email, email_verified from users where id = ${s.owner.userId}`) as Array<{ primary_email: string; email_verified: boolean }>
    expect(view.body).toEqual({
      provider: 'fake',
      enabled: true,
      status: null,
      plan: { id: 'default', name: 'Default' },
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      graceEndsAt: null,
      billingEmail: u!.email_verified ? u!.primary_email : null,
      allowedRedirectOrigins: [ORIGIN],
    })
    expect(view.headers.get('cache-control')).toBe('no-store')

    const plans = await call(s, s.owner, 'GET', billingPath(s, '/plans'))
    const byId = Object.fromEntries((plans.body.items as Array<{ id: string; limits: Record<string, unknown> }>).map((p) => [p.id, p]))
    expect(byId.default).toMatchObject({ purchasable: false, displayPrice: null, current: true })
    expect(byId['team-test']).toMatchObject({ name: 'Team (test values)', purchasable: true, current: false, displayPrice: { amountMinor: 2000, currency: 'USD', interval: 'month' } })
    expect(byId['team-test'].limits).toMatchObject({ 'workspaces.max': 3, 'members.max': 10 })
    expect(byId['old-team']).toBeUndefined()
    expect(plans.body.items[0].id).toBe('default')

    const key = crypto.randomUUID()
    const first = await call(s, s.owner, 'POST', billingPath(s, '/checkout'), { planId: 'team-test' }, { 'Idempotency-Key': key })
    expect(first.status).toBe(200)
    expect(first.body.url).toMatch(/^http:\/\/localhost:8080\/api\/v1\/dev\/billing\/fake-checkout\?session=[A-Za-z0-9_-]{43}$/)
    // the same key again: the same answer, replayed
    const again = await call(s, s.owner, 'POST', billingPath(s, '/checkout'), { planId: 'team-test' }, { 'Idempotency-Key': key })
    expect(again.body.url).toBe(first.body.url)
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect((await audits(s, 'billing.checkout_started')).map((a) => [a.details, a.actor_type])).toEqual([[{ plan_id: 'team-test' }, 'user']])

    const shown = await page(s, first.body.url)
    expect(shown.status).toBe(200)
    expect(shown.headers.get('content-type')).toContain('text/html')
    expect(shown.headers.get('content-security-policy')).toContain("form-action 'self'")
    expect(shown.text).toContain('Team (test values)')
    expect(shown.text).toContain('20.00 USD a month')
    expect(shown.text).toContain('value="pay"')
    expect(shown.text).not.toMatch(/name="(card|number|cvc|pan)/i)

    const wk = worker(s)
    const paid = await press(s, '/api/v1/dev/billing/fake-checkout', sessionOf(first.body.url), 'pay')
    expect(paid.status).toBe(302)
    expect(paid.location).toBe(`${ORIGIN}/o/${s.org.slug}/settings/billing?checkout=success`)
    const applied = await until(() => planOf(s), (p) => p?.plan_id === 'team-test')
    expect(applied.value).toEqual({ plan_id: 'team-test', assigned_by: 'billing:fake' })
    expect(applied.ms).toBeLessThan(5000)
    console.log(`[billing] team-test assigned ${Math.round(applied.ms)} ms after the webhook was acknowledged`)
    await wk.stop()
    const after = await call(s, s.owner, 'GET', billingPath(s))
    expect(after.body).toMatchObject({ status: 'active', plan: { id: 'team-test' }, cancelAtPeriodEnd: false })
    expect(after.body.currentPeriodEnd).toMatch(/Z$/)

    // a used session: "Session expired" with 404, on its page and when pressed again
    const used = await page(s, first.body.url)
    expect(used.status).toBe(404)
    expect(used.text).toContain('Session expired')
    const twice = await press(s, '/api/v1/dev/billing/fake-checkout', sessionOf(first.body.url), 'pay')
    expect(twice.status).toBe(302)
    expect((await page(s, `${ORIGIN}${twice.location}`)).status).toBe(404)
    expect((await page(s, `${ORIGIN}/api/v1/dev/billing/fake-checkout?session=unknown-session`)).text).toContain('Session expired')
    // subscribed: no second checkout
    const sub = await call(s, s.owner, 'POST', billingPath(s, '/checkout'), { planId: 'team-test' }, { 'Idempotency-Key': crypto.randomUUID() })
    expect([sub.status, sub.body.error.code, sub.body.error.details]).toEqual([409, 'conflict', { reason: 'already_subscribed' }])
  })

  test('cancel on the checkout page goes to the cancel URL and changes nothing', async () => {
    const s = await setup()
    const r = await call(s, s.owner, 'POST', billingPath(s, '/checkout'), { planId: 'team-test' }, { 'Idempotency-Key': crypto.randomUUID() })
    const cancelled = await press(s, '/api/v1/dev/billing/fake-checkout', sessionOf(r.body.url), 'cancel')
    expect([cancelled.status, cancelled.location]).toEqual([302, `${ORIGIN}/o/${s.org.slug}/settings/billing?checkout=cancelled`])
    expect(((await w.t.admin`select count(*)::int as n from billing_subscriptions where org_id = ${s.org.id}`) as Array<{ n: number }>)[0]!.n).toBe(0)
    expect((await press(s, '/api/v1/dev/billing/fake-checkout', 'x', 'steal')).status).toBe(400)
  })

  test('the portal: payment failed makes it past_due and emails the owner; resume makes it active; cancel keeps the plan to the period end', async () => {
    const s = await setup()
    const wk = worker(s)
    await payTeamTest(s)
    await until(() => planOf(s), (p) => p?.plan_id === 'team-test')
    const portal = await call(s, s.owner, 'POST', billingPath(s, '/portal'))
    expect(portal.status).toBe(200)
    expect(portal.body.url).toMatch(/^http:\/\/localhost:8080\/api\/v1\/dev\/billing\/fake-portal\?session=/)
    expect((await audits(s, 'billing.portal_opened')).length).toBe(1)
    const shown = await page(s, portal.body.url)
    expect(shown.text).toContain('Subscription: active (Team (test values))')
    const failed = await press(s, '/api/v1/dev/billing/fake-portal', sessionOf(portal.body.url), 'payment_failed')
    expect([failed.status, failed.location]).toEqual([302, `${ORIGIN}/o/${s.org.slug}/settings/billing`])
    const pd = await until(() => call(s, s.owner, 'GET', billingPath(s)), (a) => a.body.status === 'past_due')
    expect(pd.value.body.status).toBe('past_due')
    // the page says until when the plan stays: 7 days from the failed payment
    expect(Math.round((Date.parse(pd.value.body.graceEndsAt as string) - Date.now()) / 86_400_000)).toBe(7)
    expect((await planOf(s))?.plan_id).toBe('team-test')
    const mail = await until(
      async () => (await w.t.admin`select to_address from email_outbox where org_id = ${s.org.id} and template = 'billing.payment_failed'`) as Array<{ to_address: string }>,
      (rows) => rows.length > 0,
    )
    expect(mail.value.map((r) => r.to_address)).toEqual([s.owner.email.toLowerCase()])
    const resume = await call(s, s.owner, 'POST', billingPath(s, '/portal'))
    await press(s, '/api/v1/dev/billing/fake-portal', sessionOf(resume.body.url), 'resume')
    expect((await until(() => call(s, s.owner, 'GET', billingPath(s)), (a) => a.body.status === 'active')).value.body.status).toBe('active')
    const cancel = await call(s, s.owner, 'POST', billingPath(s, '/portal'))
    await press(s, '/api/v1/dev/billing/fake-portal', sessionOf(cancel.body.url), 'cancel')
    expect((await until(() => call(s, s.owner, 'GET', billingPath(s)), (a) => a.body.status === 'canceled')).value.body.status).toBe('canceled')
    // the period has a month to run: the plan stays until then
    expect((await planOf(s))?.plan_id).toBe('team-test')
    await wk.stop()
  })
})

describe('who may', () => {
  test('admins, editors and viewers get 403 on every billing route; signed out 401; no CSRF token 403; an extra field 400', async () => {
    const s = await setup()
    const routes: Array<[string, string, unknown?]> = [
      ['GET', billingPath(s)],
      ['GET', billingPath(s, '/plans')],
      ['POST', billingPath(s, '/checkout'), { planId: 'team-test' }],
      ['POST', billingPath(s, '/portal')],
      ['PUT', billingPath(s, '/email'), { billingEmail: 'x@acme.test' }],
    ]
    for (const who of [s.admin, s.editor, s.viewer]) {
      for (const [method, path, body] of routes) expect([method, path, (await call(s, who, method, path, body, method === 'POST' && path.endsWith('checkout') ? { 'Idempotency-Key': crypto.randomUUID() } : {})).status]).toEqual([method, path, 403])
    }
    for (const [method, path, body] of routes) expect([method, path, (await call(s, null, method, path, body)).status]).toEqual([method, path, 401])
    // a signed-in owner without the CSRF token
    for (const [method, path, body] of routes.filter(([m]) => m !== 'GET')) {
      const res = await s.app.fetch(`${ORIGIN}${path}`, { method, headers: { cookie: s.owner.cookie, origin: ORIGIN, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
      expect([method, path, res.status]).toEqual([method, path, 403])
    }
    expect((await call(s, s.owner, 'POST', billingPath(s, '/checkout'), { planId: 'team-test', successUrl: 'https://evil.example' }, { 'Idempotency-Key': crypto.randomUUID() })).status).toBe(400)
    expect((await call(s, s.owner, 'PUT', billingPath(s, '/email'), { billingEmail: 'a@acme.test', extra: 1 })).status).toBe(400)
    // and nothing was created by any of them
    expect(((await w.t.admin`select count(*)::int as n from billing_customers where org_id = ${s.org.id}`) as Array<{ n: number }>)[0]!.n).toBe(0)
  })

  test("the owner of organisation B gets 404 on A's billing routes", async () => {
    const a = await setup()
    const b = await setup()
    for (const [method, path, body] of [
      ['GET', billingPath(a)],
      ['GET', billingPath(a, '/plans')],
      ['POST', billingPath(a, '/checkout'), { planId: 'team-test' }],
      ['POST', billingPath(a, '/portal')],
      ['PUT', billingPath(a, '/email'), { billingEmail: 'x@acme.test' }],
    ] as Array<[string, string, unknown?]>) {
      expect([method, path, (await call(a, b.owner, method, path, body, path.endsWith('/checkout') ? { 'Idempotency-Key': crypto.randomUUID() } : {})).status]).toEqual([method, path, 404])
    }
  })
})

describe('refusals', () => {
  test('billing off: checkout, portal and the address 409 billing_disabled; GET says enabled false; the fake pages and the webhook 404', async () => {
    const s = await setup({ provider: 'none' })
    const view = await call(s, s.owner, 'GET', billingPath(s))
    expect(view.body).toMatchObject({ provider: 'none', enabled: false, status: null, allowedRedirectOrigins: [] })
    const plans = await call(s, s.owner, 'GET', billingPath(s, '/plans'))
    expect((plans.body.items as Array<{ purchasable: boolean }>).every((p) => p.purchasable === false)).toBe(true)
    for (const [method, path, body] of [
      ['POST', billingPath(s, '/checkout'), { planId: 'team-test' }],
      ['POST', billingPath(s, '/portal')],
      ['PUT', billingPath(s, '/email'), { billingEmail: 'x@acme.test' }],
    ] as Array<[string, string, unknown?]>) {
      const r = await call(s, s.owner, method, path, body, path.endsWith('/checkout') ? { 'Idempotency-Key': crypto.randomUUID() } : {})
      expect([path, r.status, r.body.error.details]).toEqual([path, 409, { reason: 'billing_disabled' }])
    }
    expect((await page(s, `${ORIGIN}/api/v1/dev/billing/fake-checkout?session=abc`)).status).toBe(404)
    expect((await page(s, `${ORIGIN}/api/v1/dev/billing/fake-portal?session=abc`)).status).toBe(404)
  })

  test('checkout: an unknown or archived plan 404, default 409 plan_not_purchasable', async () => {
    const s = await setup()
    const post = (planId: string) => call(s, s.owner, 'POST', billingPath(s, '/checkout'), { planId }, { 'Idempotency-Key': crypto.randomUUID() })
    expect((await post('no-such-plan')).status).toBe(404)
    expect((await post('old-team')).status).toBe(404)
    const d = await post('default')
    expect([d.status, d.body.error.details]).toEqual([409, { reason: 'plan_not_purchasable' }])
    const portal = await call(s, s.owner, 'POST', billingPath(s, '/portal'))
    expect([portal.status, portal.body.error.details]).toEqual([409, { reason: 'no_customer' }])
  })

  test('two checkouts of a new organisation at the same moment: one billing_customers row and one provider customer', async () => {
    const s = await setup()
    const both = await Promise.all([0, 1, 2].map(() => call(s, s.owner, 'POST', billingPath(s, '/checkout'), { planId: 'team-test' }, { 'Idempotency-Key': crypto.randomUUID() })))
    expect(both.map((r) => r.status)).toEqual([200, 200, 200])
    expect(((await w.t.admin`select count(*)::int as n from billing_customers where org_id = ${s.org.id}`) as Array<{ n: number }>)[0]!.n).toBe(1)
    expect([...s.fake.customers.keys()]).toEqual([`customer:${s.org.id}`])
    // the provider got one checkout for the plan and the 10-minute window, however often it was asked
    expect(new Set(both.map((r) => r.body.url)).size).toBe(3)
    expect([...s.fake.calls.keys()].filter((k) => k.startsWith('create_checkout:')).length).toBe(1)
  })

  test('two checkouts whose customer inserts meet in the database: both 200, one row (no unique violation on the customer reference)', async () => {
    // Both requests get the same customer from the provider (key customer:<orgId>) and are let go together, so their
    // inserts race inside PostgreSQL. With only org_id as the conflict target, the loser met the in-progress row on
    // (provider, customer_ref) and raised 23505: a 500 for one of two checkouts at the same moment (#427).
    // 30 new organisations, 6 for each of 5 owners: inside the per-person limits on new organisations (10 an hour) and
    // checkouts (20 an hour), with 5 sign-ins, since every sign-in of this file counts against auth.callback's 200 a minute.
    const s = await setup()
    const ensureCustomer = s.fake.ensureCustomer.bind(s.fake)
    const statuses: number[] = []
    const orgs: OrgRef[] = []
    for (let o = 0; o < 5; o++) {
      const owner = await w.signIn(uniqueEmail(`race-${k}-${o}`))
      for (let i = 0; i < 6; i++) {
        const org = await createOrg(w, owner, `Race ${k} ${o} ${i}`, `race-${k}-${o}-${i}-${Date.now().toString(36)}`)
        orgs.push(org)
        s.fake.ensureCustomer = together(2, ensureCustomer)
        const both = await Promise.all([0, 1].map(() => call(s, owner, 'POST', `/api/v1/orgs/${org.id}/billing/checkout`, { planId: 'team-test' }, { 'Idempotency-Key': crypto.randomUUID() })))
        statuses.push(...both.map((r) => r.status))
        expect(((await w.t.admin`select count(*)::int as n from billing_customers where org_id = ${org.id}`) as Array<{ n: number }>)[0]!.n).toBe(1)
        expect(s.fake.callCount('ensure_customer', `customer:${org.id}`)).toBe(2)
      }
    }
    expect(statuses).toEqual(Array(orgs.length * 2).fill(200))
    expect(s.fake.customers.size).toBe(orgs.length)
  })

  test("a provider that gives one organisation another's customer reference: refused, and nothing is attached to either", async () => {
    const a = await setup()
    expect((await call(a, a.owner, 'POST', billingPath(a, '/checkout'), { planId: 'team-test' }, { 'Idempotency-Key': crypto.randomUUID() })).status).toBe(200)
    const customers = async (org: OrgRef) => (await w.t.admin`select org_id, customer_ref from billing_customers where org_id = ${org.id}`) as Array<{ org_id: string; customer_ref: string }>
    const [rowA] = await customers(a.org)
    const b = await setup()
    b.fake.ensureCustomer = async () => ({ customerRef: rowA!.customer_ref })
    const r = await call(b, b.owner, 'POST', billingPath(b, '/checkout'), { planId: 'team-test' }, { 'Idempotency-Key': crypto.randomUUID() })
    expect(r.status).toBe(500)
    expect(await customers(b.org)).toEqual([])
    expect(await customers(a.org)).toEqual([rowA!])
    expect([...b.fake.calls.keys()].filter((key) => key.startsWith('create_checkout:'))).toEqual([])
  })

  test('a provider that takes 11 s: checkout answers 503 unavailable before 11 s', async () => {
    const s = await setup()
    s.fake.hang('create_checkout', 11_000)
    const started = performance.now()
    const r = await call(s, s.owner, 'POST', billingPath(s, '/checkout'), { planId: 'team-test' }, { 'Idempotency-Key': crypto.randomUUID() })
    const took = performance.now() - started
    expect([r.status, r.body.error.code]).toEqual([503, 'unavailable'])
    expect(r.headers.get('retry-after')).toBe('30')
    expect(took).toBeLessThan(11_000)
    expect(took).toBeGreaterThanOrEqual(9_900)
    console.log(`[billing] checkout with a provider hanging 11 s answered 503 after ${Math.round(took)} ms`)
    s.fake.hang('create_checkout', 0)
    // the outage is counted and logged
    expect(capture.entries().some((l) => l.event === 'billing_provider_call' && l.call === 'create_checkout' && l.outcome === 'unavailable')).toBe(true)
  }, 20_000)

  test('the billing address: must be an address of at most 254 characters; set, it is the customer address at the provider; audited without the address', async () => {
    const s = await setup()
    for (const bad of ['not-an-address', `${'a'.repeat(250)}@acme.test`, '']) expect((await call(s, s.owner, 'PUT', billingPath(s, '/email'), { billingEmail: bad })).status).toBe(400)
    const set = await call(s, s.owner, 'PUT', billingPath(s, '/email'), { billingEmail: 'Billing@ACME.test' })
    expect(set).toMatchObject({ status: 200, body: { billingEmail: 'billing@acme.test' } })
    expect(s.fake.customers.get(`customer:${s.org.id}`)?.billingEmail).toBe('billing@acme.test')
    const again = await call(s, s.owner, 'PUT', billingPath(s, '/email'), { billingEmail: 'accounts@acme.test' })
    expect(again.body.billingEmail).toBe('accounts@acme.test')
    expect(s.fake.customers.get(`customer:${s.org.id}`)?.billingEmail).toBe('accounts@acme.test')
    expect(s.fake.customers.size).toBe(1)
    expect((await call(s, s.owner, 'GET', billingPath(s))).body.billingEmail).toBe('accounts@acme.test')
    const rows = await audits(s, 'billing.email_changed')
    expect(rows.map((r) => r.details)).toEqual([{ created_customer: true }, { created_customer: false }])
    expect(JSON.stringify(rows)).not.toContain('acme.test')
  })
})

describe('corners', () => {
  test('an ownership transfer: the new owner may, the old one (now admin) may not; a bearer token gets 401; a foreign Origin 403', async () => {
    const s = await setup()
    expect((await call(s, s.owner, 'GET', billingPath(s))).status).toBe(200)
    expect((await call(s, s.owner, 'POST', `/api/v1/orgs/${s.org.id}/transfer`, { toUserId: s.admin.userId })).status).toBe(200)
    expect((await call(s, s.admin, 'GET', billingPath(s))).status).toBe(200)
    expect((await call(s, s.owner, 'GET', billingPath(s))).status).toBe(403)
    // billing is session only: a bearer token (any) is refused before it is looked at
    const bearer = await s.app.fetch(`${ORIGIN}${billingPath(s)}`, { headers: { authorization: `Bearer ngp_${'A'.repeat(49)}` } })
    expect(bearer.status).toBe(401)
    const foreign = await s.app.fetch(`${ORIGIN}${billingPath(s, '/portal')}`, { method: 'POST', headers: { cookie: s.admin.cookie, 'x-csrf-token': s.admin.csrfToken, origin: 'https://evil.example' } })
    expect([foreign.status, ((await foreign.json()) as { error: { code: string } }).error.code]).toEqual([403, 'csrf_invalid'])
  })

  test('strict bodies: no planId, a long one, a path, Unicode: 400 and never 500', async () => {
    const s = await setup()
    for (const body of [{}, { planId: 'x'.repeat(1000) }, { planId: '../x' }, { planId: 'tëam' }, { planId: 7 }, []]) {
      const r = await call(s, s.owner, 'POST', billingPath(s, '/checkout'), body, { 'Idempotency-Key': crypto.randomUUID() })
      expect([JSON.stringify(body).slice(0, 30), r.status]).toEqual([JSON.stringify(body).slice(0, 30), 400])
    }
  })

  test('the address: 254 characters pass, 255 and CR LF do not; a provider outage answers 503 and keeps the stored address', async () => {
    const s = await setup()
    const at254 = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(56)}.test`
    expect(at254.length).toBe(254)
    expect((await call(s, s.owner, 'PUT', billingPath(s, '/email'), { billingEmail: at254 })).status).toBe(200)
    expect((await call(s, s.owner, 'PUT', billingPath(s, '/email'), { billingEmail: `${at254.slice(0, -5)}x.test` })).status).toBe(400)
    expect((await call(s, s.owner, 'PUT', billingPath(s, '/email'), { billingEmail: 'a@b.test\r\nBcc: x@y.test' })).status).toBe(400)
    s.fake.failNext('ensure_customer', 1)
    const down = await call(s, s.owner, 'PUT', billingPath(s, '/email'), { billingEmail: 'new@acme.test' })
    expect([down.status, down.body.error.code]).toEqual([503, 'unavailable'])
    expect((await call(s, s.owner, 'GET', billingPath(s))).body.billingEmail).toBe(at254)
  })

  test('Idempotency-Key: the same key with another body 409; a new 10-minute window is a new provider checkout; a provider customer made before a crash is the one used', async () => {
    const s = await setup()
    // the provider made the customer, then the process died before the row was written
    const early = await s.fake.ensureCustomer({ orgId: s.org.id, name: 'x', billingEmail: s.owner.email, idempotencyKey: `customer:${s.org.id}`, signal: AbortSignal.timeout(1000) })
    const key = crypto.randomUUID()
    expect((await call(s, s.owner, 'POST', billingPath(s, '/checkout'), { planId: 'team-test' }, { 'Idempotency-Key': key })).status).toBe(200)
    const reused = await call(s, s.owner, 'POST', billingPath(s, '/checkout'), { planId: 'default' }, { 'Idempotency-Key': key })
    expect([reused.status, reused.body.error.details?.reason]).toEqual([409, 'idempotency_key_reused'])
    const [row] = (await w.t.admin`select customer_ref from billing_customers where org_id = ${s.org.id}`) as Array<{ customer_ref: string }>
    expect(row!.customer_ref).toBe(early.customerRef)
    expect(s.fake.customers.size).toBe(1)
    const windows = () => [...s.fake.calls.keys()].filter((k) => k.startsWith(`create_checkout:checkout:${s.org.id}:team-test:`)).length
    expect(windows()).toBe(1)
    w.clock.now += 10 * 60_000
    expect((await call(s, s.owner, 'POST', billingPath(s, '/checkout'), { planId: 'team-test' }, { 'Idempotency-Key': crypto.randomUUID() })).status).toBe(200)
    expect(windows()).toBe(2)
    w.clock.now = Date.now()
  })
})

describe('the kill switch and organisation deletion', () => {
  test('paused: the paid checkout is stored and acknowledged, the plan stays; unpaused and restarted, team-test within 5 s', async () => {
    const s = await setup({ paused: true })
    const wk = worker(s)
    const { location } = await payTeamTest(s)
    expect(location).toContain('checkout=success')
    await Bun.sleep(500)
    expect(await planOf(s)).toBeNull()
    expect(((await w.t.admin`select count(*)::int as n from billing_webhook_events where status = 'queued' and event ->> 'customerRef' = (select customer_ref from billing_customers where org_id = ${s.org.id})`) as Array<{ n: number }>)[0]!.n).toBe(1)
    await wk.stop()
    // "restart" without the switch: a new process's services and worker
    const restarted = services({ ...s.config, billing: { ...s.config.billing, applyPaused: false } }, s.fake)
    const registry = new JobRegistry()
    registerBillingJobs(registry, restarted, capture.logger)
    const started = performance.now()
    const wk2 = startWorker({ logger: capture.logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 50, concurrency: 2, lockSeconds: 30 }, registry })
    workers.push(wk2)
    const applied = await until(() => planOf(s), (p) => p?.plan_id === 'team-test')
    expect(applied.value?.plan_id).toBe('team-test')
    expect(performance.now() - started).toBeLessThan(5000)
    await wk2.stop()
  })

  test('deleting an organisation with an active subscription cancels it at the provider once; failing twice, the job succeeds on the third attempt; the organisation answers 404 throughout', async () => {
    const run = async (failures: number) => {
      const s = await setup()
      const wk = worker(s)
      await payTeamTest(s)
      await until(() => planOf(s), (p) => p?.plan_id === 'team-test')
      await wk.stop()
      const [sub] = (await w.t.admin`select id from billing_subscriptions where org_id = ${s.org.id}`) as Array<{ id: string }>
      const remove = registerBillingOrgHooks(s.billing)
      try {
        s.fake.failNext('cancel_subscription', failures)
        expect((await call(s, s.owner, 'DELETE', `/api/v1/orgs/${s.org.id}`, { confirmSlug: s.org.slug })).status).toBe(202)
        const registry = new JobRegistry()
        registerOrgJobs(registry)
        const handler = registry.get('org.on_deleted')!.handler
        const ctx = (attempt: number) => ({ jobId: 'j', kind: 'org.on_deleted', orgId: s.org.id, attempt, maxAttempts: 8, log: capture.logger, signal: new AbortController().signal, db: w.t.db, queue: null as never, now: () => new Date(w.clock.now) })
        const outcomes: string[] = []
        for (let attempt = 1; attempt <= failures + 1; attempt++) {
          outcomes.push(await handler({ org_id: s.org.id }, ctx(attempt)).then(() => 'done', (e: Error) => e.name))
          expect((await call(s, s.owner, 'GET', `/api/v1/orgs/${s.org.id}`)).status).toBe(404)
        }
        expect(outcomes).toEqual([...Array(failures).fill('BillingUnavailableError'), 'done'])
        expect(s.fake.callCount('cancel_subscription', `cancel:${sub!.id}`)).toBe(failures + 1)
        expect(((await w.t.admin`select status from billing_subscriptions where id = ${sub!.id}`) as Array<{ status: string }>)[0]!.status).toBe('canceled')
        // the job running again (at least once delivery) asks the provider nothing more
        await handler({ org_id: s.org.id }, ctx(failures + 2))
        expect(s.fake.callCount('cancel_subscription', `cancel:${sub!.id}`)).toBe(failures + 1)
      } finally {
        remove()
      }
    }
    await run(0)
    await run(2)
  })
})

describe('scripts/billing.ts', () => {
  const PKG = join(import.meta.dir, '..')
  const MASTER_KEY = randomBytes(32).toString('base64')
  const script = async (args: string[], env: Record<string, string> = {}) => {
    const proc = Bun.spawn(['bun', 'scripts/billing.ts', ...args], {
      cwd: PKG,
      env: { ...process.env, DATABASE_URL: w.t.url, NEXGILE_ENV: 'test', PLATFORM_MASTER_KEY: MASTER_KEY, PLATFORM_BILLING_PROVIDER: 'fake', PLATFORM_BILLING_FAKE_SECRET: SECRET, ...env },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    seen.push(out)
    return { out, err, code }
  }

  test('usage mistakes exit 2 naming the problem', async () => {
    for (const args of [[], ['nope'], ['show'], ['show', '--org', 'Not A Slug'], ['replay', '--event', 'no-colon'], ['run-grace', 'extra']]) {
      const r = await script(args)
      expect([args.join(' '), r.code]).toEqual([args.join(' '), 2])
      expect(r.err).toContain('Usage (from apps/platform-api)')
    }
  // the script starts six times, one after the other
  }, 180_000)

  test('run-grace with PLATFORM_BILLING_GRACE_DAYS=0 moves a past-due organisation to default (its workspaces stay); show prints its billing; paused, run-grace is refused', async () => {
    const s = await setup()
    const wk = worker(s)
    await payTeamTest(s)
    await until(() => planOf(s), (p) => p?.plan_id === 'team-test')
    const portal = await call(s, s.owner, 'POST', billingPath(s, '/portal'))
    await press(s, '/api/v1/dev/billing/fake-portal', sessionOf(portal.body.url), 'payment_failed')
    await until(() => call(s, s.owner, 'GET', billingPath(s)), (a) => a.body.status === 'past_due')
    await wk.stop()
    expect((await planOf(s))?.plan_id).toBe('team-test')
    const paused = await script(['run-grace'], { PLATFORM_BILLING_GRACE_DAYS: '0', PLATFORM_BILLING_APPLY_PAUSED: '1' })
    expect([paused.code, paused.err]).toEqual([1, expect.stringContaining('PLATFORM_BILLING_APPLY_PAUSED=1')])
    expect((await planOf(s))?.plan_id).toBe('team-test')
    const run = await script(['run-grace'], { PLATFORM_BILLING_GRACE_DAYS: '0' })
    expect([run.code, run.err]).toEqual([0, ''])
    expect(run.out).toMatch(/grace checked: \d+ reminders sent, [1-9]\d* organisations moved to the default plan/)
    expect(await planOf(s)).toEqual({ plan_id: 'default', assigned_by: 'billing:fake' })
    expect((await audits(s, 'billing.plan_downgraded')).map((a) => a.details.reason)).toEqual(['past_due'])
    const shown = await script(['show', '--org', s.org.slug])
    expect(shown.code).toBe(0)
    const [customer] = (await w.t.admin`select customer_ref from billing_customers where org_id = ${s.org.id}`) as Array<{ customer_ref: string }>
    expect(shown.out).toContain(`organisation ${s.org.slug} (${s.org.id})`)
    expect(shown.out).toContain(`customer: fake ${customer!.customer_ref}`)
    expect(shown.out).toMatch(/subscription [0-9a-f-]{36} fake:fake_sub_\S+ status=past_due plan=team-test price=fake_price_team_test/)
    expect(shown.out).toMatch(/downgradedAt=\d{4}-/)
    expect(shown.out).toContain('events (last 3, newest first):')
    expect(shown.out).toMatch(/subscription\.updated occurred=\S+ processed/)
    expect(shown.out).toMatch(/invoice\.payment_failed occurred=\S+ processed/)
    // no address, no body
    expect(shown.out).not.toContain('@')
    expect(shown.out).not.toContain('{')
    expect((await script(['show', '--org', 'no-such-org-here'])).code).toBe(1)
  })

  test('replay applies a failed event once its price is on a plan; a processed event is refused', async () => {
    const s = await setup()
    const customerRef = `fake_cus_replay_${s.org.slug}`
    await w.t.admin`insert into billing_customers (org_id, provider, customer_ref, billing_email) values (${s.org.id}, 'fake', ${customerRef}, ${s.owner.email})`
    const eventId = `fake_evt_replay_${s.org.slug}`
    const at = new Date(w.clock.now).toISOString()
    await storeEvent(w.t.db, 'fake', { type: 'subscription.updated', eventId, occurredAt: at, customerRef, subscriptionRef: `fake_sub_replay_${s.org.slug}`, priceRef: `fake_price_late_${s.org.slug}`, status: 'active', currentPeriodStart: at, currentPeriodEnd: new Date(w.clock.now + 30 * 86_400_000).toISOString(), cancelAtPeriodEnd: false }, new Date(w.clock.now))
    expect(await s.billing.applyEvent('fake', eventId)).toBe('failed')
    const early = await script(['replay', '--event', `fake:${eventId}`])
    expect([early.code, early.out]).toEqual([1, expect.stringContaining('now failed (unmapped_price)')])
    await upsertPlans(w.t.db, PlansFile.parse([{ id: `late-${k}`, name: 'Late (test)', limits: {}, features: { billing: { priceRef: `fake_price_late_${s.org.slug}` } } }]))
    const replay = await script(['replay', '--event', `fake:${eventId}`])
    expect([replay.code, replay.out.trim()]).toEqual([0, `event fake:${eventId}: was failed, now processed`])
    expect((await planOf(s))?.plan_id).toBe(`late-${k}`)
    const again = await script(['replay', '--event', `fake:${eventId}`])
    expect([again.code, again.err]).toEqual([1, expect.stringContaining('is processed; only failed or ignored events are replayed')])
    expect((await script(['replay', '--event', 'fake:no-such-event'])).code).toBe(1)
  })
})

/** Luhn's check for a run of digits (what card numbers pass). */
function luhn(digits: string): boolean {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return sum % 10 === 0
}

describe('card data', () => {
  test('no answer or page of these routes, and no stored billing row, holds a card number (Luhn on 13 to 19 digit runs)', async () => {
    expect(luhn('4242424242424242')).toBe(true)
    expect(luhn('4242424242424241')).toBe(false)
    const rows = (await w.t.admin`
      select row_to_json(c)::text as t from billing_customers c
      union all select row_to_json(s)::text from billing_subscriptions s
      union all select row_to_json(e)::text from billing_webhook_events e
      union all select row_to_json(u)::text from billing_usage_reports u`) as Array<{ t: string }>
    const texts = [...seen, ...rows.map((r) => r.t)]
    expect(seen.length).toBeGreaterThan(50)
    expect(rows.length).toBeGreaterThan(5)
    const found: string[] = []
    for (const text of texts) for (const m of text.matchAll(/(?<!\d)\d{13,19}(?!\d)/g)) if (luhn(m[0])) found.push(m[0])
    console.log(`[billing] Luhn scan: ${texts.length} answers and rows, ${texts.reduce((n, t) => n + t.length, 0)} characters, ${found.length} card-like numbers`)
    expect(found).toEqual([])
  })
})
