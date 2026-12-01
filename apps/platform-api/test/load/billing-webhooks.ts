/**
 * The billing webhook benchmark of PLT-16 ("Non-functional"): platform-api with the fake billing provider, PostgreSQL on
 * the same machine, and the provider in this process. `--layout single` (the default) runs one process with both
 * roles; `--layout split` runs an `api` process and a `worker` process (on one machine they share its CPUs, so it is
 * slower there; it is the layout of a deployment with more machines). It sends `--events` (default
 * 1,000) signed `subscription.updated` events, `--concurrency` (default 50) at a time, to
 * `POST /api/v1/webhooks/billing/fake`, and prints:
 * 1. the acknowledgement time of each delivery (p50, p95, max), which must be p95 under 100 ms: the route only checks
 *    the signature, stores the event and enqueues its job;
 * 2. the time from the first delivery until every event is applied by the worker's `billing.apply` jobs, which must be
 *    under 60 s.
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun apps/platform-api/test/load/billing-webhooks.ts --events 1000 --concurrency 50 [--layout split]
 *
 * The events go to 10 organisations, each with its customer, and each event is its own subscription to `team-test`,
 * so every one changes rows (none is ignored as stale). The webhook's global limit of 100 a second is raised
 * (PLATFORM_RATE_LIMIT_FACTOR=20), so the benchmark measures the route and the jobs, not the limit; any 429 is counted
 * and fails the run. It creates a database of its own (dropped at the end) and exits 1 when a target is missed.
 */
import { cpus, release, totalmem } from 'node:os'
import { FakeBillingProvider, oneMonthAfter } from '../../src/modules/billing/fake-provider.ts'
import type { SubscriptionUpdated } from '../../src/modules/billing/provider.ts'
import { PlansFile } from '../../src/modules/usage/limits.ts'
import { upsertPlans } from '../../src/modules/usage/plans.ts'
import devPlans from '../fixtures/plans/dev-plans.json'
import { platformTestDb, spawnOnDb } from '../helpers/platform-db.ts'

const ACK_P95_LIMIT_MS = 100
const APPLIED_LIMIT_MS = 60_000
const ORGS = 10

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`)
  const v = i >= 0 ? Number(process.argv[i + 1]) : fallback
  if (!Number.isInteger(v) || v < 1 || v > 100_000) throw new Error(`--${name} must be a whole number from 1 to 100000`)
  return v
}

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0

async function main(): Promise<number> {
  const events = arg('events', 1000)
  const concurrency = arg('concurrency', 50)
  const li = process.argv.indexOf('--layout')
  const layout = li >= 0 ? process.argv[li + 1] : 'single'
  if (layout !== 'split' && layout !== 'single') throw new Error('--layout is split or single')
  const secret = `load-${crypto.randomUUID()}`
  const t = await platformTestDb()
  const env = (role: string) => ({ PLATFORM_ROLE: role, PLATFORM_BILLING_PROVIDER: 'fake', PLATFORM_BILLING_FAKE_SECRET: secret, PLATFORM_RATE_LIMIT_FACTOR: '20', DATABASE_POOL_MAX: '20' })
  const p = spawnOnDb(t.url, env(layout === 'split' ? 'api' : 'api,worker'))
  const workerProcess = layout === 'split' ? spawnOnDb(t.url, env('worker')) : null
  try {
    await upsertPlans(t.db, PlansFile.parse(devPlans))
    const customers: string[] = []
    for (let i = 0; i < ORGS; i++) {
      const id = Bun.randomUUIDv7()
      await t.admin`insert into organizations (id, slug, name) values (${id}, ${`load-${i}-${id.slice(-8)}`}, ${`Load ${i}`})`
      const ref = `fake_cus_load_${i}_${id.slice(-8)}`
      await t.admin`insert into billing_customers (org_id, provider, customer_ref, billing_email) values (${id}, 'fake', ${ref}, ${`billing-${i}@load.test`})`
      customers.push(ref)
    }
    const { publicPort } = await p.waitForListening(30_000)
    if (workerProcess) await workerProcess.waitForListening(30_000)
    const url = `http://127.0.0.1:${publicPort}/api/v1/webhooks/billing/fake`
    const fake = new FakeBillingProvider({ secret, publicUrl: `http://127.0.0.1:${publicPort}` })
    const start = Date.now()
    const all: SubscriptionUpdated[] = Array.from({ length: events }, (_, i) => ({
      type: 'subscription.updated',
      eventId: `fake_evt_load_${i}_${crypto.randomUUID()}`,
      occurredAt: new Date(start + i).toISOString(),
      customerRef: customers[i % ORGS]!,
      subscriptionRef: `fake_sub_load_${i}`,
      priceRef: 'fake_price_team_test',
      status: 'active',
      currentPeriodStart: new Date(start).toISOString(),
      currentPeriodEnd: new Date(oneMonthAfter(start)).toISOString(),
      cancelAtPeriodEnd: false,
    }))
    // a warm-up delivery, not counted (the first request of a process compiles its routes)
    const warm = fake.delivery({ ...all[0]!, eventId: `fake_evt_warmup_${crypto.randomUUID()}`, subscriptionRef: 'fake_sub_warmup' })
    await fetch(url, { method: 'POST', headers: warm.headers, body: warm.body })

    const ack: number[] = []
    const statuses = new Map<number, number>()
    let next = 0
    const firstSent = performance.now()
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (next < all.length) {
          const event = all[next++]!
          const d = fake.delivery(event)
          const began = performance.now()
          const res = await fetch(url, { method: 'POST', headers: d.headers, body: d.body })
          await res.arrayBuffer()
          ack.push(performance.now() - began)
          statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1)
        }
      }),
    )
    const acked = performance.now() - firstSent
    // the database is this run's own: every load event is counted by its id prefix
    let applied = -1
    while (performance.now() - firstSent < APPLIED_LIMIT_MS * 2) {
      const [r] = (await t.admin`select count(*)::int as n from billing_webhook_events where event_id like 'fake\\_evt\\_load\\_%' and status = 'processed'`) as Array<{ n: number }>
      if (r!.n === events) {
        applied = performance.now() - firstSent
        break
      }
      await Bun.sleep(100)
    }
    const [subs] = (await t.admin`select count(*)::int as n from billing_subscriptions where subscription_ref like 'fake_sub_load_%' and status = 'active'`) as Array<{ n: number }>
    const [plans] = (await t.admin`select count(*)::int as n from org_plans where plan_id = 'team-test' and assigned_by = 'billing:fake'`) as Array<{ n: number }>
    ack.sort((a, b) => a - b)
    const p95 = pct(ack, 95)
    console.log(`[billing-webhooks] ${cpus().length} × ${cpus()[0]?.model ?? 'cpu'}, ${Math.round(totalmem() / 2 ** 30)} GiB, Linux ${release()}, Bun ${Bun.version}`)
    console.log(`[billing-webhooks] layout ${layout === 'split' ? 'split: an api process and a worker process' : 'single: one process with both roles'}`)
    console.log(`[billing-webhooks] ${events} events, ${concurrency} at a time: answers ${JSON.stringify(Object.fromEntries(statuses))}, all acknowledged in ${(acked / 1000).toFixed(2)} s`)
    console.log(`[billing-webhooks] acknowledgement: p50 ${pct(ack, 50).toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${ack.at(-1)!.toFixed(1)} ms (target p95 < ${ACK_P95_LIMIT_MS} ms)`)
    console.log(`[billing-webhooks] applied: ${applied < 0 ? 'not all' : `all ${events} in ${(applied / 1000).toFixed(2)} s`} from the first delivery (target < ${APPLIED_LIMIT_MS / 1000} s); ${subs!.n} subscriptions active, ${plans!.n} of ${ORGS} organisations on team-test`)
    const ok = statuses.get(200) === events && p95 < ACK_P95_LIMIT_MS && applied >= 0 && applied < APPLIED_LIMIT_MS && subs!.n === events && plans!.n === ORGS
    console.log(`[billing-webhooks] ${ok ? 'PASS' : 'FAIL'}`)
    return ok ? 0 : 1
  } finally {
    p.kill('SIGTERM')
    workerProcess?.kill('SIGTERM')
    await Bun.sleep(500)
    await t.drop()
  }
}

process.exit(await main())
