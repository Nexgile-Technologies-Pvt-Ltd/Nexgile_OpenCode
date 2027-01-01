/**
 * Billing (PLT-16, docs/cloud/billing.md): what `createDeps` builds as `deps.billing`.
 *
 * - `provider`: `none`, `fake`, or one a test passes; `call` runs a provider call with the 10 s limit and its metric;
 * - `receiveWebhook`: the `billing.webhook` route's work (verify on the raw bytes, store, enqueue `billing.apply`);
 * - `applyEvent`: the `billing.apply` job (apply.ts's rules in the organisation's transaction);
 * - `runGrace`: the `billing.grace` job and `scripts/billing.ts run-grace`;
 * - `enqueueUsageReports` and `reportUsageDay`: `billing.report_usage` and its day jobs;
 * - `cancelOrgSubscriptions`: the `onOrgDeleted` hook (jobs.ts);
 * - `deliverFake`: the fake provider's pages post their signed events to this process's own webhook listener.
 *
 * The routes' work (status, plans, checkout, portal, address) is account.ts.
 */
import { createJobQueue, errorText, type Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { BillingConfig, PlatformConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import type { MetricsRegistry } from '../../observability/metrics.ts'
import { fetchOut } from '../installation/gate.ts'
import { applyCustomerDeleted, applySubscriptionUpdated, graceStep, type ApplyDeps } from './apply.ts'
import { FakeBillingProvider } from './fake-provider.ts'
import { createBillingMetrics, type BillingMetrics } from './metrics.ts'
import {
  BillingBodyError,
  BillingEventSchema,
  BillingSignatureError,
  callProvider,
  noneProvider,
  type BillingEvent,
  type BillingProvider,
  type ProviderCall,
  type SignatureProblem,
} from './provider.ts'
import { billingFeatureOf, isoDay } from '../usage/limits.ts'
import { countPastDueOrgs, deleteOldEvents, finishEvent, graceCandidates, loadEvent, meteredSubscriptions, orgOfCustomer, storeEvent } from './store.ts'

/** Received events are kept this long (the daily `billing.cleanup`). */
export const EVENT_RETENTION_DAYS = 90
/** At most one `billing.webhook_rejected` audit row a minute per provider. */
export const REJECTED_AUDIT_PER_MINUTE = 1

export type ApplyOutcome = 'processed' | 'ignored' | 'failed' | 'missing' | 'done'

export interface BillingServices {
  readonly provider: BillingProvider
  readonly config: BillingConfig
  /** False with `PLATFORM_BILLING_PROVIDER=none`: the routes answer 409 `billing_disabled`, webhooks 404. */
  readonly enabled: boolean
  readonly metrics: BillingMetrics
  /** One provider call: aborted after 10 s (`BillingUnavailableError`), counted and logged. */
  call<T>(call: ProviderCall, fn: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal): Promise<T>
  receiveWebhook(providerParam: string, rawBody: Uint8Array, headers: Headers, request: { log: Logger; ip?: string | null; requestId?: string | null }): Promise<{ accepted: number; duplicates: number }>
  applyEvent(provider: string, eventId: string, opts?: { log?: Logger }): Promise<ApplyOutcome>
  /** Marks an event `failed` with the error of its last attempt (the job's last attempt failed). */
  failEvent(provider: string, eventId: string, err: unknown): Promise<void>
  runGrace(opts?: { log?: Logger }): Promise<{ reminded: number; downgraded: number; pastDueOrgs: number }>
  cleanup(): Promise<number>
  /**
   * The fake provider's pages: each event signed and posted to this process's own webhook listener, so the signature
   * path runs as for a real provider. Throws `ApiError('unavailable')` when the listener refuses one.
   */
  deliverFake(events: readonly BillingEvent[]): Promise<void>
  /** Where `deliverFake` posts (tests without a listener pass the app's `fetch`). */
  setFakeDelivery(send: (request: Request) => Promise<Response>): void
  /**
   * The hourly `billing.report_usage` sweep: one `billing.report_usage_day` job per organisation, metered meter and
   * day not reported yet (the day before yesterday, and yesterday from 02:00 UTC). Returns how many it enqueued.
   */
  enqueueUsageReports(): Promise<number>
  /** One day of one meter to the provider (`billing.report_usage_day`); `skipped` when it was reported before. */
  reportUsageDay(input: UsageDay): Promise<'reported' | 'skipped'>
  /** `onOrgDeleted`: every subscription that is not `canceled` is cancelled at the provider (`cancel:<id>`). */
  cancelOrgSubscriptions(orgId: string, log?: Logger): Promise<number>
}

export interface UsageDay {
  orgId: string
  meter: string
  /** YYYY-MM-DD (UTC). */
  day: string
  subscriptionRef: string
}

export const REPORT_DAY_JOB = 'billing.report_usage_day'
/** Yesterday is reported from this hour (UTC), when its rollups are complete. */
export const REPORT_FROM_HOUR_UTC = 2

export interface BillingServicesOptions {
  config: PlatformConfig
  db: Db
  auditSink: AuditSink
  notifier: Notifier
  rateLimitStore: RateLimitStore
  registry: MetricsRegistry
  logger: Logger
  now: () => number
  /** A provider of the test's own (the default follows PLATFORM_BILLING_PROVIDER). */
  provider?: BillingProvider
  /** How long one provider call may take (10 s). */
  timeoutMs?: number
}

export function providerFor(config: PlatformConfig, now: () => number): BillingProvider {
  if (config.billing.provider === 'fake') return new FakeBillingProvider({ secret: config.billing.fakeSecret ?? '', publicUrl: config.publicUrl, now })
  return noneProvider()
}

export function createBillingServices(o: BillingServicesOptions): BillingServices {
  let send: (request: Request) => Promise<Response> = (request) => fetchOut('payments')(request)
  const metrics = createBillingMetrics(o.registry)
  const provider = o.provider ?? providerFor(o.config, o.now)
  const config = o.config.billing
  const enabled = provider.id !== 'none'
  const now = () => new Date(o.now())
  const applyDeps: ApplyDeps = { auditSink: o.auditSink, notifier: o.notifier, graceDays: config.graceDays }

  const call: BillingServices['call'] = (name, fn, parent) =>
    callProvider(name, fn, {
      ...(parent ? { parent } : {}),
      ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
      observe: (c, outcome, ms) => {
        metrics.providerCalls.inc({ call: c, outcome })
        o.logger.info('Billing provider call', { event: 'billing_provider_call', call: c, outcome, duration_ms: Math.round(ms), provider: provider.id })
      },
    })

  async function rejected(reason: SignatureProblem | 'invalid_body', request: { log: Logger; ip?: string | null; requestId?: string | null }): Promise<void> {
    metrics.webhooks.inc({ provider: provider.id, result: 'rejected' })
    request.log.warn('Billing webhook refused', { event: 'billing_webhook_rejected', provider: provider.id, reason })
    // one key per calendar minute: at most one row a minute, whatever the store's window shape
    const hit = await o.rateLimitStore.hit(`billing.webhook_rejected:${provider.id}:${Math.floor(o.now() / 60_000)}`, REJECTED_AUDIT_PER_MINUTE, 60)
    if (!hit.allowed) return
    await o.auditSink.record({
      action: 'billing.webhook_rejected',
      orgId: null,
      actor: { type: 'webhook', id: null },
      outcome: 'denied',
      details: { provider: provider.id, reason },
      ip: request.ip ?? null,
      requestId: request.requestId ?? null,
    })
  }

  async function receiveWebhook(providerParam: string, rawBody: Uint8Array, headers: Headers, request: { log: Logger; ip?: string | null; requestId?: string | null }) {
    // An unknown provider, or one this deployment does not use, does not exist here.
    if (!enabled || providerParam !== provider.id) throw new ApiError('not_found')
    let events: BillingEvent[]
    try {
      events = await provider.verifyWebhook(rawBody, headers)
    } catch (err) {
      if (err instanceof BillingSignatureError || err instanceof BillingBodyError) {
        await rejected(err.reason, request)
        throw new ApiError('bad_request', 'The billing webhook was refused.', { details: { reason: err.reason } })
      }
      throw err
    }
    let accepted = 0
    let duplicates = 0
    for (const event of events) {
      const result = await storeEvent(o.db, provider.id, event, now())
      metrics.webhooks.inc({ provider: provider.id, result })
      if (result === 'accepted') accepted += 1
      else duplicates += 1
    }
    return { accepted, duplicates }
  }

  async function applyEvent(providerId: string, eventId: string, opts: { log?: Logger } = {}): Promise<ApplyOutcome> {
    const log = opts.log ?? o.logger
    const row = await loadEvent(o.db, providerId, eventId)
    if (!row) return 'missing'
    if (row.status !== 'queued') return 'done'
    const event = BillingEventSchema.parse(row.event)
    const at = now()
    const finish = (status: 'processed' | 'ignored' | 'failed', orgId: string | null, error: string | null) => finishEvent(o.db, providerId, eventId, { status, orgId, error, now: at })
    const failed = async (reason: string, orgId: string | null) => {
      metrics.failed.inc({ reason })
      log.error('Billing event not applied', { event: 'billing_event_failed', event_id: eventId, provider: providerId, reason, type: event.type, ...(orgId ? { org_id: orgId } : {}) })
      await finish('failed', orgId, reason)
      return 'failed' as const
    }
    const customer = await orgOfCustomer(o.db, providerId, event.customerRef)
    if (!customer || customer.deleted) {
      const reason = customer ? 'org_deleted' : 'unknown_customer'
      log.info('Billing event ignored', { event: 'billing_event_ignored', event_id: eventId, provider: providerId, type: event.type, reason })
      await finish('ignored', customer?.orgId ?? null, reason)
      return 'ignored'
    }
    const orgId = customer.orgId
    // The provider's metadata may name an organisation: it must be the customer's, else nothing changes.
    if (event.orgId !== undefined && event.orgId !== orgId) return failed('org_mismatch', orgId)

    if (event.type === 'subscription.updated') {
      const result = await o.db.withOrg(
        orgId,
        async (tx) => {
          const [plan] = await tx.named('billing.plan_of_price')<{ id: string }>`
            select id from plans where features -> 'billing' ->> 'priceRef' = ${event.priceRef} order by (archived_at is not null), id limit 1`
          if (!plan) return { unmapped: true as const }
          return applySubscriptionUpdated(tx, applyDeps, { provider: providerId, event, planId: plan.id, now: at })
        },
        { name: 'billing.apply' },
      )
      if ('unmapped' in result) return failed('unmapped_price', orgId)
      if (result.stale) {
        log.info('Billing event older than the stored state; ignored', { event: 'billing_event_ignored', event_id: eventId, provider: providerId, type: event.type, reason: 'stale_event', org_id: orgId })
        await finish('ignored', orgId, 'stale_event')
        return 'ignored'
      }
      metrics.applied.inc({ type: event.type })
      log.info('Billing event applied', {
        event: 'billing_event_applied',
        event_id: eventId,
        provider: providerId,
        type: event.type,
        org_id: orgId,
        from_status: result.fromStatus,
        to_status: result.toStatus,
        from_plan: result.fromPlan,
        to_plan: result.toPlan,
      })
    } else if (event.type === 'customer.deleted') {
      const changes = await o.db.withOrg(orgId, (tx) => applyCustomerDeleted(tx, applyDeps, { provider: providerId, customerRef: event.customerRef, occurredAt: new Date(event.occurredAt), now: at }), { name: 'billing.apply' })
      metrics.applied.inc({ type: event.type })
      log.info('Billing event applied', { event: 'billing_event_applied', event_id: eventId, provider: providerId, type: event.type, org_id: orgId, subscriptions: changes.length, to_plan: changes.at(-1)?.toPlan ?? null })
    } else {
      // Invoices change nothing: the provider's subscription.updated carries the state.
      metrics.applied.inc({ type: event.type })
      log.info('Billing event applied', { event: 'billing_event_applied', event_id: eventId, provider: providerId, type: event.type, org_id: orgId })
    }
    await finish('processed', orgId, null)
    return 'processed'
  }

  async function failEvent(providerId: string, eventId: string, err: unknown): Promise<void> {
    metrics.failed.inc({ reason: 'error' })
    await finishEvent(o.db, providerId, eventId, { status: 'failed', orgId: null, error: errorText(err), now: now() })
  }

  async function runGrace(opts: { log?: Logger } = {}) {
    const log = opts.log ?? o.logger
    const at = now()
    const out = { reminded: 0, downgraded: 0, pastDueOrgs: 0 }
    for (const c of await graceCandidates(o.db, at)) {
      const r = await o.db.withOrg(c.orgId, (tx) => graceStep(tx, applyDeps, { subscriptionId: c.id, now: at }), { name: 'billing.grace' })
      if (r.action === 'remind') out.reminded += 1
      if (r.action === 'downgrade' && r.moved) {
        out.downgraded += 1
        log.info('Organisation moved to the default plan', { event: 'billing_plan_downgraded', org_id: c.orgId, from_plan: r.moved.from, to_plan: r.moved.to })
      }
    }
    out.pastDueOrgs = await countPastDueOrgs(o.db)
    metrics.pastDueOrgs.set(out.pastDueOrgs)
    if (out.reminded > 0 || out.downgraded > 0) log.info('Billing grace checked', { event: 'billing_grace', reminded: out.reminded, downgraded: out.downgraded })
    return out
  }

  return {
    provider,
    config,
    enabled,
    metrics,
    call,
    receiveWebhook,
    applyEvent,
    failEvent,
    runGrace,
    cleanup: () => deleteOldEvents(o.db, new Date(o.now() - EVENT_RETENTION_DAYS * 86_400_000)),
    async deliverFake(events) {
      if (!(provider instanceof FakeBillingProvider)) throw new ApiError('not_found')
      for (const event of events) {
        const d = provider.delivery(event)
        // the public listener of this process (PLATFORM_PORT), as a provider on the internet would call it
        const res = await send(new Request(`http://127.0.0.1:${o.config.port}/api/v1/webhooks/billing/fake`, { method: 'POST', headers: d.headers, body: d.body }))
        if (!res.ok) {
          o.logger.warn('The fake billing provider could not deliver its webhook', { event: 'billing_fake_delivery_failed', status: res.status })
          throw new ApiError('unavailable', 'The fake billing provider could not deliver its webhook.')
        }
      }
    },
    setFakeDelivery(fn) {
      send = fn
    },
    async enqueueUsageReports() {
      if (!enabled) return 0
      const at = now()
      const today = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())
      const days = [today - 2 * 86_400_000, ...(at.getUTCHours() >= REPORT_FROM_HOUR_UTC ? [today - 86_400_000] : [])]
      const queue = createJobQueue(o.db)
      let n = 0
      for (const s of await meteredSubscriptions(o.db)) {
        const meters = billingFeatureOf(s.features)?.meteredMeters ?? []
        const since = Date.UTC(s.since.getUTCFullYear(), s.since.getUTCMonth(), s.since.getUTCDate())
        for (const dayMs of days) {
          if (dayMs < since) continue
          const day = isoDay(new Date(dayMs))
          for (const meter of meters) {
            // the dedupe key makes the sweep safe to run as often as it likes: one job per day and meter, ever
            await queue.enqueue({ kind: REPORT_DAY_JOB, orgId: s.orgId, payload: { orgId: s.orgId, meter, day, subscriptionRef: s.subscriptionRef }, dedupeKey: `billing.usage:${s.orgId}:${meter}:${day}`, maxAttempts: 8 })
            n += 1
          }
        }
      }
      return n
    },
    async reportUsageDay(input) {
      const quantity = await o.db.withOrg(
        input.orgId,
        async (tx) => {
          const [done] = await tx.named('billing.usage_reported')`select 1 from billing_usage_reports where org_id = ${tx.orgId} and meter = ${input.meter} and day = ${input.day}::date`
          if (done) return null
          const [r] = await tx.named('billing.usage_day')<{ n: string }>`
            select coalesce(sum(quantity), 0)::text as n from usage_daily where org_id = ${tx.orgId} and meter = ${input.meter} and day = ${input.day}::date and dimension_key = ''`
          return Number(r?.n ?? 0)
        },
        { name: 'billing.usage_day' },
      )
      if (quantity === null) return 'skipped'
      await call('report_usage', (signal) =>
        provider.reportUsage({ subscriptionRef: input.subscriptionRef, meter: input.meter, quantity, day: input.day, idempotencyKey: `${input.orgId}:${input.meter}:${input.day}`, signal }),
      )
      await o.db.withOrg(
        input.orgId,
        (tx) => tx.named('billing.usage_report_insert')`
          insert into billing_usage_reports (org_id, meter, day, subscription_ref, quantity, reported_at) values (${tx.orgId}, ${input.meter}, ${input.day}::date, ${input.subscriptionRef}, ${quantity}, ${now()})
          on conflict (org_id, meter, day) do nothing`,
        { name: 'billing.usage_report_insert' },
      )
      return 'reported'
    },
    async cancelOrgSubscriptions(orgId, log = o.logger) {
      if (!enabled) return 0
      const subs = await o.db.withOrg(
        orgId,
        (tx) => tx.named('billing.org_open_subscriptions')<{ id: string; subscription_ref: string }>`
          select id, subscription_ref from billing_subscriptions where org_id = ${tx.orgId} and provider = ${provider.id} and status <> 'canceled' order by id`,
        { name: 'billing.org_deleted' },
      )
      for (const s of subs) {
        // a failure throws: the org.on_deleted job is retried with backoff, and the subscriptions already cancelled are not asked again
        await call('cancel_subscription', (signal) => provider.cancelSubscription({ subscriptionRef: s.subscription_ref, idempotencyKey: `cancel:${s.id}`, signal }))
        await o.db.withOrg(
          orgId,
          (tx) => tx.named('billing.subscription_cancelled')`
            update billing_subscriptions set status = 'canceled', past_due_since = null, cancel_at_period_end = false, updated_at = ${now()} where id = ${s.id}`,
          { name: 'billing.org_deleted' },
        )
      }
      if (subs.length > 0) log.info('Subscriptions of a deleted organisation cancelled', { event: 'billing_org_deleted', org_id: orgId, subscriptions: subs.length })
      return subs.length
    },
  }
}
