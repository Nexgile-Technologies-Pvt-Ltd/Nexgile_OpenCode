/**
 * Billing state onto PLT-11's plans (PLT-16 step 6). The rules are pure functions (`subscriptionTransition`,
 * `graceAction`), so every transition is unit-tested with a fake clock (`__tests__/apply.test.ts`); `applyEvent` and
 * `runGrace` carry them out in the organisation's transaction.
 *
 * | Event | Subscription | Plan |
 * |---|---|---|
 * | `subscription.updated` `active` / `trialing` | stored | the plan whose `features.billing.priceRef` is the event's, assigned by `billing:<provider>`, period anchor from `currentPeriodStart` (days 29 to 31 become 28) |
 * | `past_due` | `past_due_since` set on the first one | kept for `PLATFORM_BILLING_GRACE_DAYS`; owners get `billing.payment_failed` at once and 2 days before the grace ends; then `default` |
 * | `canceled` | stored | `default` at `currentPeriodEnd` (at once when it has passed) |
 * | `active` with `cancelAtPeriodEnd` | stored | `default` once `currentPeriodEnd` has passed without a newer event |
 * | `incomplete` | stored | unchanged |
 * | `customer.deleted` | every subscription of the customer `canceled` | `default` at once |
 * | `invoice.paid`, `invoice.payment_failed` | unchanged | unchanged (the provider's `subscription.updated` carries the state) |
 *
 * - An event older than the subscription's last applied one (`occurredAt` before `last_event_at`) is ignored.
 * - A downgrade only moves an organisation that is still on the subscription's plan: a plan an operator assigned since
 *   stays, and one that pays for another subscription goes to the plan of that one. It deletes nothing: PLT-11's limits stop new creates and, past their grace, running workspaces.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { orgOwners } from '../../authz/own-roles.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { SubscriptionStatus, SubscriptionUpdated } from './provider.ts'

const DAY_MS = 86_400_000
/** The second `billing.payment_failed` goes this long before the grace ends. */
export const GRACE_REMINDER_BEFORE_MS = 2 * DAY_MS

export interface SubscriptionState {
  subscriptionRef: string
  customerRef: string
  priceRef: string
  planId: string
  status: SubscriptionStatus
  currentPeriodStart: Date
  currentPeriodEnd: Date
  cancelAtPeriodEnd: boolean
  pastDueSince: Date | null
  graceRemindedAt: Date | null
  downgradedAt: Date | null
  lastEventAt: Date
}

export type PlanEffect = { kind: 'assign'; planId: string; anchorDay: number } | { kind: 'downgrade'; reason: 'canceled' | 'past_due' } | { kind: 'none' }

export type Transition =
  | { stale: true }
  | {
      stale: false
      next: SubscriptionState
      plan: PlanEffect
      /** The first `billing.payment_failed` (entering `past_due`). */
      notifyStart: boolean
    }

/** The period anchor of PLT-11 (1 to 28) for a period that starts at `start`. */
export function anchorDayOf(start: Date): number {
  return Math.min(start.getUTCDate(), 28)
}

/** When the grace of a `past_due` subscription ends. */
export function graceEndsAt(pastDueSince: Date, graceDays: number): Date {
  return new Date(pastDueSince.getTime() + graceDays * DAY_MS)
}

/** What a `subscription.updated` event does to the stored subscription (`current`, null when new) and the plan. */
export function subscriptionTransition(current: SubscriptionState | null, event: SubscriptionUpdated, planId: string, now: Date, graceDays: number): Transition {
  const at = new Date(event.occurredAt)
  if (current && current.lastEventAt.getTime() > at.getTime()) return { stale: true }
  const continuing = current?.status === 'past_due' && event.status === 'past_due'
  const pastDueSince = event.status !== 'past_due' ? null : continuing ? current!.pastDueSince : new Date(Math.min(at.getTime(), now.getTime()))
  const periodEnd = new Date(event.currentPeriodEnd)
  let downgradedAt: Date | null = null
  if (event.status === 'past_due' && continuing) downgradedAt = current!.downgradedAt
  else if (event.status === 'canceled' && current?.status === 'canceled') downgradedAt = current.downgradedAt
  else if (event.status === 'incomplete') downgradedAt = current?.downgradedAt ?? null
  const next: SubscriptionState = {
    subscriptionRef: event.subscriptionRef,
    customerRef: event.customerRef,
    priceRef: event.priceRef,
    planId,
    status: event.status,
    currentPeriodStart: new Date(event.currentPeriodStart),
    currentPeriodEnd: periodEnd,
    cancelAtPeriodEnd: event.cancelAtPeriodEnd,
    pastDueSince,
    graceRemindedAt: continuing ? current!.graceRemindedAt : null,
    downgradedAt,
    lastEventAt: at,
  }
  let plan: PlanEffect = { kind: 'none' }
  if (event.status === 'active' || event.status === 'trialing') plan = { kind: 'assign', planId, anchorDay: anchorDayOf(next.currentPeriodStart) }
  else {
    const due = graceAction(next, now, graceDays)
    if (due.kind === 'downgrade') plan = due
  }
  return { stale: false, next, plan, notifyStart: event.status === 'past_due' && !continuing }
}

export type GraceAction = { kind: 'remind' } | { kind: 'downgrade'; reason: 'canceled' | 'past_due' } | { kind: 'none' }

/** What the `billing.grace` job does to a subscription now. */
export function graceAction(s: SubscriptionState, now: Date, graceDays: number): GraceAction {
  if (s.downgradedAt) return { kind: 'none' }
  const t = now.getTime()
  if (s.status === 'past_due' && s.pastDueSince) {
    const end = graceEndsAt(s.pastDueSince, graceDays).getTime()
    if (t >= end) return { kind: 'downgrade', reason: 'past_due' }
    // a grace of 2 days or less has no reminder: it would come with the first notice
    if (graceDays * DAY_MS > GRACE_REMINDER_BEFORE_MS && !s.graceRemindedAt && t >= end - GRACE_REMINDER_BEFORE_MS) return { kind: 'remind' }
    return { kind: 'none' }
  }
  if (s.status === 'canceled' && t >= s.currentPeriodEnd.getTime()) return { kind: 'downgrade', reason: 'canceled' }
  if ((s.status === 'active' || s.status === 'trialing') && s.cancelAtPeriodEnd && t >= s.currentPeriodEnd.getTime()) return { kind: 'downgrade', reason: 'canceled' }
  return { kind: 'none' }
}

// ---------------------------------------------------------------------------------------------------------------
// Carrying the rules out, in the organisation's transaction.

export interface ApplyDeps {
  auditSink: AuditSink
  notifier: Notifier
  graceDays: number
}

export interface SubscriptionRow extends SubscriptionState {
  id: string
  orgId: string
  provider: string
}

interface DbRow {
  id: string
  org_id: string
  provider: string
  subscription_ref: string
  customer_ref: string
  price_ref: string
  plan_id: string
  status: SubscriptionStatus
  current_period_start: Date
  current_period_end: Date
  cancel_at_period_end: boolean
  past_due_since: Date | null
  grace_reminded_at: Date | null
  downgraded_at: Date | null
  last_event_at: Date
}

const d = (v: Date | string | null): Date | null => (v === null ? null : new Date(v))

export function subscriptionFromRow(r: DbRow): SubscriptionRow {
  return {
    id: r.id,
    orgId: r.org_id,
    provider: r.provider,
    subscriptionRef: r.subscription_ref,
    customerRef: r.customer_ref,
    priceRef: r.price_ref,
    planId: r.plan_id,
    status: r.status,
    currentPeriodStart: new Date(r.current_period_start),
    currentPeriodEnd: new Date(r.current_period_end),
    cancelAtPeriodEnd: r.cancel_at_period_end,
    pastDueSince: d(r.past_due_since),
    graceRemindedAt: d(r.grace_reminded_at),
    downgradedAt: d(r.downgraded_at),
    lastEventAt: new Date(r.last_event_at),
  }
}

const columns = (tx: Tx) =>
  tx.fragment`id, org_id, provider, subscription_ref, customer_ref, price_ref, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, past_due_since, grace_reminded_at, downgraded_at, last_event_at`

/** The organisation's subscriptions, newest first. */
export async function listSubscriptions(tx: OrgTx): Promise<SubscriptionRow[]> {
  const rows = await tx.named('billing.subscriptions')<DbRow>`
    select ${columns(tx)} from billing_subscriptions where org_id = ${tx.orgId} order by last_event_at desc, id`
  return rows.map(subscriptionFromRow)
}

async function lockSubscription(tx: OrgTx, provider: string, subscriptionRef: string): Promise<SubscriptionRow | null> {
  const [row] = await tx.named('billing.subscription_lock')<DbRow>`
    select ${columns(tx)} from billing_subscriptions where provider = ${provider} and subscription_ref = ${subscriptionRef} for update`
  return row ? subscriptionFromRow(row) : null
}

async function saveSubscription(tx: OrgTx, id: string, provider: string, s: SubscriptionState, now: Date): Promise<void> {
  await tx.named('billing.subscription_save')`
    insert into billing_subscriptions (id, org_id, provider, subscription_ref, customer_ref, price_ref, plan_id, status, current_period_start, current_period_end,
      cancel_at_period_end, past_due_since, grace_reminded_at, downgraded_at, last_event_at, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${provider}, ${s.subscriptionRef}, ${s.customerRef}, ${s.priceRef}, ${s.planId}, ${s.status}, ${s.currentPeriodStart}, ${s.currentPeriodEnd},
      ${s.cancelAtPeriodEnd}, ${s.pastDueSince}, ${s.graceRemindedAt}, ${s.downgradedAt}, ${s.lastEventAt}, ${now}, ${now})
    on conflict (provider, subscription_ref) do update set customer_ref = excluded.customer_ref, price_ref = excluded.price_ref, plan_id = excluded.plan_id,
      status = excluded.status, current_period_start = excluded.current_period_start, current_period_end = excluded.current_period_end,
      cancel_at_period_end = excluded.cancel_at_period_end, past_due_since = excluded.past_due_since, grace_reminded_at = excluded.grace_reminded_at,
      downgraded_at = excluded.downgraded_at, last_event_at = excluded.last_event_at, updated_at = excluded.updated_at`
}

/** The organisation's plan row, locked (created on `default` when missing, as PLT-11's `quotas.check` does). */
async function lockOrgPlan(tx: OrgTx): Promise<{ planId: string; anchorDay: number; assignedBy: string }> {
  await tx.named('billing.org_plan_default')`insert into org_plans (org_id, plan_id, assigned_by) values (${tx.orgId}, 'default', 'system') on conflict (org_id) do nothing`
  const [r] = await tx.named('billing.org_plan_lock')<{ plan_id: string; period_anchor_day: number; assigned_by: string }>`
    select plan_id, period_anchor_day, assigned_by from org_plans where org_id = ${tx.orgId} for update`
  return { planId: r!.plan_id, anchorDay: r!.period_anchor_day, assignedBy: r!.assigned_by }
}

/** Puts the organisation on `planId` (its overrides stay); `plan.assigned` when the plan changes. Returns the plan before. */
async function setPlan(tx: OrgTx, deps: ApplyDeps, provider: string, planId: string, anchorDay: number | null): Promise<{ from: string; changed: boolean }> {
  const before = await lockOrgPlan(tx)
  const anchor = anchorDay ?? before.anchorDay
  const operator = `billing:${provider}`
  if (before.planId === planId && before.anchorDay === anchor) return { from: before.planId, changed: false }
  await tx.named('billing.org_plan_set')`
    update org_plans set plan_id = ${planId}, period_anchor_day = ${anchor}, assigned_by = ${operator}, assigned_at = now() where org_id = ${tx.orgId}`
  if (before.planId !== planId) {
    const [o] = await tx.named('billing.org_plan_overrides')<{ overrides: Record<string, unknown> }>`select overrides from org_plans where org_id = ${tx.orgId}`
    await deps.auditSink.record(
      {
        action: 'plan.assigned',
        orgId: tx.orgId,
        actor: { type: 'system', id: null },
        target: { type: 'organization', id: tx.orgId },
        outcome: 'success',
        details: { plan_id: planId, previous_plan_id: before.planId, operator, overrides: Object.keys(o?.overrides ?? {}).sort().slice(0, 20) },
      },
      tx,
    )
  }
  return { from: before.planId, changed: before.planId !== planId }
}

/**
 * Another subscription that the organisation pays for now: somebody who cancelled and subscribed again before the paid time was over has two, and the end
 * of the old one takes nothing of the new one away. `gone`: a customer that the provider deleted, with every subscription of it.
 */
async function otherSubscription(tx: OrgTx, sub: SubscriptionRow, now: Date, gone: string | null): Promise<SubscriptionRow | null> {
  const [row] = await tx.named('billing.subscription_other')<DbRow>`
    select ${columns(tx)} from billing_subscriptions
    where org_id = ${tx.orgId} and id <> ${sub.id} and downgraded_at is null and status in ('active', 'trialing', 'past_due')
      and not (cancel_at_period_end and current_period_end <= ${now}) and customer_ref is distinct from ${gone}::text
    order by status = 'past_due', last_event_at desc, id limit 1`
  return row ? subscriptionFromRow(row) : null
}

/**
 * Moves the organisation to `default`, or to the plan of another subscription that it pays for, if it is still on this subscription's plan; marks the
 * subscription downgraded.
 */
async function downgrade(
  tx: OrgTx,
  deps: ApplyDeps,
  sub: SubscriptionRow,
  reason: 'canceled' | 'past_due',
  now: Date,
  gone: string | null = null,
): Promise<{ from: string; to: string } | null> {
  await tx.named('billing.subscription_downgraded')`update billing_subscriptions set downgraded_at = ${now}, updated_at = ${now} where id = ${sub.id}`
  const current = await lockOrgPlan(tx)
  if (current.planId !== sub.planId || current.planId === 'default') return null
  const other = await otherSubscription(tx, sub, now, gone)
  if (other) {
    const { from, changed } = await setPlan(tx, deps, other.provider, other.planId, anchorDayOf(other.currentPeriodStart))
    return changed ? { from, to: other.planId } : null
  }
  const { from } = await setPlan(tx, deps, sub.provider, 'default', null)
  await deps.auditSink.record(
    { action: 'billing.plan_downgraded', orgId: tx.orgId, actor: { type: 'system', id: null }, target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { reason, from_plan_id: from, subscription_id: sub.id } },
    tx,
  )
  return { from, to: 'default' }
}

async function planName(tx: OrgTx, planId: string): Promise<string> {
  const [p] = await tx.named('billing.plan_name')<{ name: string }>`select name from plans where id = ${planId}`
  return (p?.name ?? planId).slice(0, 200)
}

/** `billing.payment_failed` to every owner: the first notice (`start`) or the reminder. */
async function notifyPaymentFailed(tx: OrgTx, deps: ApplyDeps, sub: SubscriptionRow, which: 'start' | 'reminder'): Promise<void> {
  if (!sub.pastDueSince) return
  const recipients = await orgOwners(tx, tx.orgId)
  if (recipients.length === 0) return
  await deps.notifier.notify(tx, {
    type: 'billing.payment_failed',
    orgId: tx.orgId,
    recipients,
    payload: { subscriptionId: sub.id, planName: await planName(tx, sub.planId), graceEndsAt: graceEndsAt(sub.pastDueSince, deps.graceDays).toISOString(), reminder: which === 'reminder' },
    // one per past-due spell: a subscription that recovers and fails again is told again
    dedupeKey: `billing.payment_failed:${sub.id}:${which}:${sub.pastDueSince.getTime()}`,
  })
}

export interface AppliedChange {
  subscriptionId: string
  fromStatus: SubscriptionStatus | null
  toStatus: SubscriptionStatus
  fromPlan: string
  toPlan: string
}

/** Applies a `subscription.updated` in the organisation's transaction. `stale`: older than what is stored. */
export async function applySubscriptionUpdated(
  tx: OrgTx,
  deps: ApplyDeps,
  input: { provider: string; event: SubscriptionUpdated; planId: string; now: Date },
): Promise<{ stale: true } | ({ stale: false } & AppliedChange)> {
  const { provider, event, planId, now } = input
  const current = await lockSubscription(tx, provider, event.subscriptionRef)
  if (current && current.orgId !== tx.orgId) throw new Error('billing: a subscription moved between organisations')
  const t = subscriptionTransition(current, event, planId, now, deps.graceDays)
  if (t.stale) return { stale: true }
  const id = current?.id ?? Bun.randomUUIDv7()
  await saveSubscription(tx, id, provider, t.next, now)
  const sub: SubscriptionRow = { ...t.next, id, orgId: tx.orgId, provider }
  const before = await lockOrgPlan(tx)
  let toPlan = before.planId
  if (t.plan.kind === 'assign') toPlan = (await setPlan(tx, deps, provider, t.plan.planId, t.plan.anchorDay), t.plan.planId)
  else if (t.plan.kind === 'downgrade') toPlan = (await downgrade(tx, deps, sub, t.plan.reason, now))?.to ?? before.planId
  if (t.notifyStart) await notifyPaymentFailed(tx, deps, sub, 'start')
  const change: AppliedChange = { subscriptionId: id, fromStatus: current?.status ?? null, toStatus: t.next.status, fromPlan: before.planId, toPlan }
  if (change.fromStatus !== change.toStatus || change.fromPlan !== change.toPlan || current?.planId !== planId) {
    await deps.auditSink.record(
      {
        action: 'billing.subscription_changed',
        orgId: tx.orgId,
        actor: { type: 'system', id: null },
        target: { type: 'organization', id: tx.orgId },
        outcome: 'success',
        details: { subscription_id: id, provider, from_status: change.fromStatus, to_status: change.toStatus, from_plan_id: change.fromPlan, to_plan_id: change.toPlan },
      },
      tx,
    )
  }
  return { stale: false, ...change }
}

/** `customer.deleted`: the customer's subscriptions are `canceled` and the organisation goes to `default` at once. */
export async function applyCustomerDeleted(tx: OrgTx, deps: ApplyDeps, input: { provider: string; customerRef: string; occurredAt: Date; now: Date }): Promise<AppliedChange[]> {
  const rows = await tx.named('billing.customer_subscriptions')<DbRow>`
    select ${columns(tx)} from billing_subscriptions where org_id = ${tx.orgId} and provider = ${input.provider} and customer_ref = ${input.customerRef} for update`
  const out: AppliedChange[] = []
  for (const sub of rows.map(subscriptionFromRow)) {
    if (sub.status === 'canceled' && sub.downgradedAt) continue
    const before = await lockOrgPlan(tx)
    await tx.named('billing.subscription_cancel')`
      update billing_subscriptions set status = 'canceled', past_due_since = null, cancel_at_period_end = false,
        last_event_at = greatest(last_event_at, ${input.occurredAt}), updated_at = ${input.now} where id = ${sub.id}`
    const moved = await downgrade(tx, deps, { ...sub, status: 'canceled' }, 'canceled', input.now, input.customerRef)
    const change: AppliedChange = { subscriptionId: sub.id, fromStatus: sub.status, toStatus: 'canceled', fromPlan: before.planId, toPlan: moved?.to ?? before.planId }
    await deps.auditSink.record(
      {
        action: 'billing.subscription_changed',
        orgId: tx.orgId,
        actor: { type: 'system', id: null },
        target: { type: 'organization', id: tx.orgId },
        outcome: 'success',
        details: { subscription_id: sub.id, provider: input.provider, from_status: change.fromStatus, to_status: 'canceled', from_plan_id: change.fromPlan, to_plan_id: change.toPlan },
      },
      tx,
    )
    out.push(change)
  }
  return out
}

/** The `billing.grace` step for one subscription, locked, in its organisation's transaction. */
export async function graceStep(tx: OrgTx, deps: ApplyDeps, input: { subscriptionId: string; now: Date }): Promise<{ action: GraceAction['kind']; moved: { from: string; to: string } | null }> {
  const [row] = await tx.named('billing.subscription_lock_id')<DbRow>`select ${columns(tx)} from billing_subscriptions where id = ${input.subscriptionId} for update`
  if (!row) return { action: 'none', moved: null }
  const sub = subscriptionFromRow(row)
  const action = graceAction(sub, input.now, deps.graceDays)
  if (action.kind === 'remind') {
    await tx.named('billing.subscription_reminded')`update billing_subscriptions set grace_reminded_at = ${input.now}, updated_at = ${input.now} where id = ${sub.id}`
    await notifyPaymentFailed(tx, deps, sub, 'reminder')
    return { action: 'remind', moved: null }
  }
  if (action.kind === 'downgrade') return { action: 'downgrade', moved: await downgrade(tx, deps, sub, action.reason, input.now) }
  return { action: 'none', moved: null }
}
