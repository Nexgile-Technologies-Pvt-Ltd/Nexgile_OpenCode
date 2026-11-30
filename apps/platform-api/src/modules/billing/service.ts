/**
 * Billing (PLT-16, docs/cloud/billing.md): what `createDeps` builds as `deps.billing`.
 *
 * - `provider`: `none`, `fake`, or one a test passes; `call` runs a provider call with the 10 s limit and its metric;
 * - `receiveWebhook`: the `billing.webhook` route's work (verify on the raw bytes, store, enqueue `billing.apply`);
 * - `applyEvent`: the `billing.apply` job (apply.ts's rules in the organisation's transaction);
 * - `runGrace`: the `billing.grace` job and `scripts/billing.ts run-grace`.
 */
import { errorText, type Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { BillingConfig, PlatformConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import type { MetricsRegistry } from '../../observability/metrics.ts'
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
import { countPastDueOrgs, deleteOldEvents, finishEvent, graceCandidates, loadEvent, orgOfCustomer, storeEvent } from './store.ts'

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
}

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
  }
}
