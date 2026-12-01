/**
 * The billing queries that cross organisations (PLT-16), each through a system task listed in SYSTEM_DB_USES.md:
 *
 * - `billing.webhook`: received events (`billing_webhook_events`, global: an event arrives before its organisation is
 *   known), the organisation of a customer reference, and what `scripts/billing.ts show` prints;
 * - `billing.sweep`: the subscriptions the `billing.grace` job looks at, the subscriptions on a plan with metered
 *   meters (`billing.report_usage`), and the deletion of events older than 90 days.
 *
 * Everything an organisation owns is then read and written in its own `withOrg` (apply.ts, service.ts).
 */
import { createJobQueue, type Db } from '@nexgile/db'
import type { BillingEvent } from './provider.ts'

export const APPLY_JOB = 'billing.apply'
export type WebhookEventStatus = 'queued' | 'processed' | 'ignored' | 'failed'

export interface StoredEvent {
  provider: string
  eventId: string
  type: BillingEvent['type']
  occurredAt: Date
  event: unknown
  orgId: string | null
  receivedAt: Date
  processedAt: Date | null
  status: WebhookEventStatus
  error: string | null
}

interface EventRow {
  provider: string
  event_id: string
  type: BillingEvent['type']
  occurred_at: Date
  event: unknown
  resolved_org_id: string | null
  received_at: Date
  processed_at: Date | null
  status: WebhookEventStatus
  error: string | null
}

const toEvent = (r: EventRow): StoredEvent => ({
  provider: r.provider,
  eventId: r.event_id,
  type: r.type,
  occurredAt: new Date(r.occurred_at),
  event: r.event,
  orgId: r.resolved_org_id,
  receivedAt: new Date(r.received_at),
  processedAt: r.processed_at ? new Date(r.processed_at) : null,
  status: r.status,
  error: r.error,
})

/**
 * Stores a verified event and enqueues its `billing.apply` job in the same transaction. `duplicate`: the event id was
 * already received (acknowledged, applied once).
 */
export async function storeEvent(db: Db, provider: string, event: BillingEvent, now: Date): Promise<'accepted' | 'duplicate'> {
  return db.system('billing.webhook', async (tx) => {
    const inserted = await tx.named('billing.event_insert')`
      insert into billing_webhook_events (provider, event_id, type, occurred_at, event, received_at)
      values (${provider}, ${event.eventId}, ${event.type}, ${new Date(event.occurredAt)}, ${event}::jsonb, ${now})
      on conflict (provider, event_id) do nothing returning event_id`
    if (inserted.length === 0) return 'duplicate'
    await createJobQueue(db).enqueue({ kind: APPLY_JOB, payload: { provider, eventId: event.eventId }, dedupeKey: `billing:${provider}:${event.eventId}`, orgId: null }, tx)
    return 'accepted'
  })
}

export async function loadEvent(db: Db, provider: string, eventId: string): Promise<StoredEvent | null> {
  const [row] = await db.system('billing.webhook', (tx) =>
    tx.named('billing.event_get')<EventRow>`
      select provider, event_id, type, occurred_at, event, resolved_org_id, received_at, processed_at, status, error from billing_webhook_events
      where provider = ${provider} and event_id = ${eventId}`,
  )
  return row ? toEvent(row) : null
}

/** The organisation of a customer reference (the only way an event finds one), and whether it was deleted. */
export async function orgOfCustomer(db: Db, provider: string, customerRef: string): Promise<{ orgId: string; deleted: boolean } | null> {
  const [row] = await db.system('billing.webhook', (tx) =>
    tx.named('billing.customer_org')<{ org_id: string; deleted: boolean }>`
      select c.org_id, (o.deleted_at is not null) as deleted from billing_customers c join organizations o on o.id = c.org_id
      where c.provider = ${provider} and c.customer_ref = ${customerRef}`,
  )
  return row ? { orgId: row.org_id, deleted: row.deleted } : null
}

/** Records how an event ended. */
export async function finishEvent(db: Db, provider: string, eventId: string, end: { status: Exclude<WebhookEventStatus, 'queued'>; orgId: string | null; error: string | null; now: Date }): Promise<void> {
  await db.system('billing.webhook', (tx) =>
    tx.named('billing.event_finish')`
      update billing_webhook_events set status = ${end.status}, resolved_org_id = coalesce(${end.orgId}::uuid, resolved_org_id), error = ${end.error ? end.error.slice(0, 2000) : null}, processed_at = ${end.now}
      where provider = ${provider} and event_id = ${eventId}`,
  )
}

/**
 * `scripts/billing.ts replay`: puts a failed or ignored event back to `queued` and enqueues a new `billing.apply` job.
 * Returns the status it had, or null when there is no such event.
 */
export async function requeueEvent(db: Db, provider: string, eventId: string, now: Date): Promise<WebhookEventStatus | null> {
  return db.system('billing.webhook', async (tx) => {
    const [row] = await tx.named('billing.event_lock')<{ status: WebhookEventStatus }>`
      select status from billing_webhook_events where provider = ${provider} and event_id = ${eventId} for update`
    if (!row) return null
    if (row.status === 'failed' || row.status === 'ignored') {
      await tx.named('billing.event_requeue')`
        update billing_webhook_events set status = 'queued', error = null, processed_at = null where provider = ${provider} and event_id = ${eventId}`
      await createJobQueue(db).enqueue({ kind: APPLY_JOB, payload: { provider, eventId }, dedupeKey: `billing:${provider}:${eventId}:replay:${now.getTime()}`, orgId: null }, tx)
    }
    return row.status
  })
}

/** `scripts/billing.ts show`: the organisation's last events (ids, types, status, error; never bodies). */
export async function recentEvents(db: Db, orgId: string, limit = 20): Promise<StoredEvent[]> {
  const rows = await db.system('billing.webhook', (tx) =>
    tx.named('billing.events_of_org')<EventRow>`
      select provider, event_id, type, occurred_at, null::jsonb as event, resolved_org_id, received_at, processed_at, status, error from billing_webhook_events
      where resolved_org_id = ${orgId} order by received_at desc, event_id limit ${limit}`,
  )
  return rows.map(toEvent)
}

/** The organisation of an id or slug (for the script), or null. */
export async function findOrg(db: Db, org: string): Promise<{ id: string; slug: string; name: string } | null> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(org)
  const [row] = await db.system('billing.webhook', (tx) =>
    uuid
      ? tx.named('billing.org_by_id')<{ id: string; slug: string; name: string }>`select id, slug, name from organizations where id = ${org}`
      : tx.named('billing.org_by_slug')<{ id: string; slug: string; name: string }>`select id, slug, name from organizations where slug = ${org} and deleted_at is null`,
  )
  return row ?? null
}

/** Subscriptions the grace job may have to act on (not downgraded, in or past a grace or a cancelled period). */
export async function graceCandidates(db: Db, now: Date, limit = 1000): Promise<Array<{ id: string; orgId: string }>> {
  const rows = await db.system('billing.sweep', (tx) =>
    tx.named('billing.grace_candidates')<{ id: string; org_id: string }>`
      select s.id, s.org_id from billing_subscriptions s join organizations o on o.id = s.org_id
      where s.downgraded_at is null and o.deleted_at is null
        and (s.status in ('past_due', 'canceled') or (s.status in ('active', 'trialing') and s.cancel_at_period_end and s.current_period_end <= ${now}))
      order by s.id limit ${limit}`,
  )
  return rows.map((r) => ({ id: r.id, orgId: r.org_id }))
}

/** How many organisations have a subscription in `past_due` (the `billing_past_due_orgs` gauge). */
export async function countPastDueOrgs(db: Db): Promise<number> {
  const [row] = await db.system('billing.sweep', (tx) =>
    tx.named('billing.past_due_orgs')<{ n: string }>`
      select count(distinct s.org_id)::text as n from billing_subscriptions s join organizations o on o.id = s.org_id where s.status = 'past_due' and o.deleted_at is null`,
  )
  return Number(row?.n ?? 0)
}

/** Deletes received events older than `before`, in batches of 1,000; returns how many. */
export async function deleteOldEvents(db: Db, before: Date): Promise<number> {
  let total = 0
  for (;;) {
    const n = (
      await db.system('billing.sweep', (tx) =>
        tx.named('billing.events_cleanup')`
          delete from billing_webhook_events where (provider, event_id) in (
            select provider, event_id from billing_webhook_events where received_at < ${before} limit 1000
          ) returning 1`,
      )
    ).length
    total += n
    if (n < 1000) return total
  }
}

/** Subscriptions whose plan reports meters to the provider (`features.billing.meteredMeters`), and since when. */
export async function meteredSubscriptions(db: Db, limit = 5000): Promise<Array<{ orgId: string; subscriptionRef: string; since: Date; features: unknown }>> {
  const rows = await db.system('billing.sweep', (tx) =>
    tx.named('billing.metered_subscriptions')<{ org_id: string; subscription_ref: string; created_at: Date; features: unknown }>`
      select s.org_id, s.subscription_ref, s.created_at, p.features from billing_subscriptions s
      join plans p on p.id = s.plan_id join organizations o on o.id = s.org_id
      where s.status in ('active', 'trialing', 'past_due') and s.downgraded_at is null and o.deleted_at is null
        and jsonb_typeof(p.features -> 'billing' -> 'meteredMeters') = 'array'
      order by s.org_id, s.subscription_ref limit ${limit}`,
  )
  return rows.map((r) => ({ orgId: r.org_id, subscriptionRef: r.subscription_ref, since: new Date(r.created_at), features: r.features }))
}
