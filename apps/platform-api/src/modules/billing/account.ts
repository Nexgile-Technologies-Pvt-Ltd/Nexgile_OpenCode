/**
 * What the billing routes do (PLT-16 step 4), for owners (`billing.manage`):
 *
 * - `billingView`: the provider, whether billing is on, the newest subscription, the plan, the billing address and
 *   the origins the browser may be sent to;
 * - `planList`: the plans that are not archived, with their price and whether they can be bought;
 * - `startCheckout`, `openPortal`, `setBillingEmail`: the provider calls, each given up after 10 s (503).
 *
 * Provider calls run outside any transaction; the customer row is created once (`insert … on conflict do nothing`,
 * then read), and the provider gives one customer per organisation (idempotency key `customer:<orgId>`).
 * Return URLs are built here from PLATFORM_PUBLIC_URL, never taken from the request.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { z } from 'zod'
import type { BillingPlanList, BillingView } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'
import { billingFeatureOf, effectiveLimits } from '../usage/limits.ts'
import { deploymentDefaults } from '../usage/index.ts'
import type { QuotaService } from '../usage/quotas.ts'
import { listSubscriptions } from './apply.ts'
import { BillingUnavailableError } from './provider.ts'
import type { BillingServices } from './service.ts'

/** Checkouts and portal sessions an organisation may start an hour. */
export const SESSIONS_PER_ORG_HOUR = 10
/** One provider checkout per organisation, plan and 10 minutes, however often it is asked for. */
export const CHECKOUT_WINDOW_MS = 10 * 60_000
const SUBSCRIBED = new Set(['active', 'trialing', 'past_due'])

export interface AccountDeps {
  db: Db
  config: PlatformConfig
  billing: BillingServices
  quotas: QuotaService
  auditSink: AuditSink
  rateLimitStore: RateLimitStore
  now(): number
}

export interface Caller {
  orgId: string
  userId: string
  ip: string | null
  requestId: string
  signal: AbortSignal
}

interface CustomerRow {
  customer_ref: string
  billing_email: string
}

const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })

function requireEnabled(deps: AccountDeps): void {
  if (!deps.billing.enabled) throw conflict('billing_disabled', 'Billing is off on this deployment.')
}

/** A provider outage or timeout is 503 `unavailable`, with a short wait. */
async function provider<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof BillingUnavailableError) throw new ApiError('unavailable', 'The billing provider did not answer; try again in a minute.', { headers: { 'Retry-After': '30' }, details: { retryAfterSeconds: 30 } })
    throw err
  }
}

async function hourly(deps: AccountDeps, what: 'checkout' | 'portal', orgId: string): Promise<void> {
  const hit = await deps.rateLimitStore.hit(`billing.${what}:${orgId}`, SESSIONS_PER_ORG_HOUR, 3600)
  if (!hit.allowed) {
    const retryAfter = Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }
}

async function customerOf(tx: OrgTx): Promise<CustomerRow | null> {
  const [row] = await tx.named('billing.customer')<CustomerRow>`select customer_ref, billing_email from billing_customers where org_id = ${tx.orgId}`
  return row ?? null
}

/** The caller's verified address (an owner's): the default billing address. */
async function callerEmail(tx: OrgTx, userId: string): Promise<string | null> {
  const [row] = await tx.named('billing.caller_email')<{ primary_email: string | null }>`
    select primary_email from users where id = ${userId} and email_verified and deleted_at is null`
  return row?.primary_email ?? null
}

const orgPath = (deps: AccountDeps, slug: string) => `${deps.config.publicUrl}/o/${encodeURIComponent(slug)}/settings/billing`

export async function billingView(tx: OrgTx, deps: AccountDeps, userId: string): Promise<z.input<typeof BillingView>> {
  const [sub] = await listSubscriptions(tx)
  const plan = await deps.quotas.planOf(tx)
  const customer = await customerOf(tx)
  return {
    provider: deps.billing.provider.id,
    enabled: deps.billing.enabled,
    status: sub?.status ?? null,
    plan: { id: plan.planId, name: plan.planName },
    currentPeriodEnd: sub ? sub.currentPeriodEnd.toISOString() : null,
    cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
    billingEmail: customer?.billing_email ?? (await callerEmail(tx, userId)),
    allowedRedirectOrigins: [...deps.config.billing.allowedOrigins],
  }
}

export async function planList(tx: OrgTx, deps: AccountDeps): Promise<z.input<typeof BillingPlanList>> {
  const rows = await tx.named('billing.plans')<{ id: string; name: string; limits: unknown; features: unknown }>`
    select id, name, limits, features from plans where archived_at is null order by (id <> 'default'), id`
  const current = (await deps.quotas.planOf(tx)).planId
  const defaults = deploymentDefaults(deps.config)
  return {
    items: rows.map((p) => {
      const feature = billingFeatureOf(p.features)
      return {
        id: p.id,
        name: p.name,
        limits: effectiveLimits(p.id, p.limits, {}, defaults) as Record<string, number | string[] | null>,
        displayPrice: feature?.displayPrice ?? null,
        purchasable: deps.billing.enabled && feature !== null,
        current: p.id === current,
      }
    }),
  }
}

/** The organisation's customer at the provider, made on first use (one row, one provider customer). */
async function ensureCustomer(deps: AccountDeps, caller: Caller, billingEmail?: string): Promise<{ customerRef: string; billingEmail: string; created: boolean }> {
  const known = await deps.db.withOrg(caller.orgId, (tx) => customerOf(tx), { name: 'billing.customer' })
  if (known && billingEmail === undefined) return { customerRef: known.customer_ref, billingEmail: known.billing_email, created: false }
  const org = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      const [o] = await tx.named('billing.org_name')<{ name: string }>`select name from organizations where id = ${tx.orgId}`
      return { name: o?.name ?? '', email: billingEmail ?? known?.billing_email ?? (await callerEmail(tx, caller.userId)) }
    },
    { name: 'billing.customer_input', userId: caller.userId },
  )
  if (!org.email) throw conflict('no_billing_email', 'Set a billing address first.')
  const email = org.email
  const { customerRef } = await provider(() =>
    deps.billing.call('ensure_customer', (signal) => deps.billing.provider.ensureCustomer({ orgId: caller.orgId, name: org.name, billingEmail: email, idempotencyKey: `customer:${caller.orgId}`, signal }), caller.signal),
  )
  return deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      // No conflict target, so both unique keys are arbiters. Two checkouts at the same moment insert the same row (one
      // org_id, and one customer_ref through the key customer:<orgId>). With `on conflict (org_id)` alone, the second
      // insert could meet the first's uncommitted row on unique (provider, customer_ref), which is not an arbiter, and
      // fail with a unique violation: a 500 for one of the two checkouts (#427).
      const inserted = await tx.named('billing.customer_insert')`
        insert into billing_customers (org_id, provider, customer_ref, billing_email) values (${tx.orgId}, ${deps.billing.provider.id}, ${customerRef}, ${email})
        on conflict do nothing returning org_id`
      if (inserted.length === 0 && billingEmail !== undefined) {
        await tx.named('billing.customer_email')`update billing_customers set billing_email = ${email}, updated_at = now() where org_id = ${tx.orgId}`
      }
      const row = await customerOf(tx)
      // Nothing inserted and no row of ours: the reference belongs to another organisation (the provider broke its key).
      if (!row) throw new Error('billing: the provider returned a customer reference that another organisation already has')
      return { customerRef: row.customer_ref, billingEmail: row.billing_email, created: inserted.length > 0 }
    },
    { name: 'billing.customer_save' },
  )
}

export async function startCheckout(deps: AccountDeps, caller: Caller, planId: string): Promise<{ url: string }> {
  requireEnabled(deps)
  const state = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      const [plan] = await tx.named('billing.checkout_plan')<{ id: string; features: unknown; archived_at: Date | null }>`select id, features, archived_at from plans where id = ${planId}`
      const [o] = await tx.named('billing.org_slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
      return { plan: plan ?? null, slug: o!.slug, subscribed: (await listSubscriptions(tx)).some((s) => SUBSCRIBED.has(s.status)) }
    },
    { name: 'billing.checkout_check' },
  )
  if (!state.plan || state.plan.archived_at) throw new ApiError('not_found', 'No such plan.')
  const feature = billingFeatureOf(state.plan.features)
  if (!feature) throw conflict('plan_not_purchasable', 'This plan cannot be bought.')
  if (state.subscribed) throw conflict('already_subscribed', 'The organisation has a subscription; change the plan in the billing portal.')
  await hourly(deps, 'checkout', caller.orgId)
  const customer = await ensureCustomer(deps, caller)
  const base = orgPath(deps, state.slug)
  const window = Math.floor(deps.now() / CHECKOUT_WINDOW_MS)
  const { url } = await provider(() =>
    deps.billing.call(
      'create_checkout',
      (signal) =>
        deps.billing.provider.createCheckout({
          customerRef: customer.customerRef,
          priceRef: feature.priceRef,
          orgId: caller.orgId,
          successUrl: `${base}?checkout=success`,
          cancelUrl: `${base}?checkout=cancelled`,
          idempotencyKey: `checkout:${caller.orgId}:${planId}:${window}`,
          signal,
        }),
      caller.signal,
    ),
  )
  await deps.auditSink.record({ action: 'billing.checkout_started', orgId: caller.orgId, actor: { type: 'user', id: caller.userId }, target: { type: 'organization', id: caller.orgId }, outcome: 'success', details: { plan_id: planId }, ip: caller.ip, requestId: caller.requestId })
  return { url }
}

export async function openPortal(deps: AccountDeps, caller: Caller): Promise<{ url: string }> {
  requireEnabled(deps)
  const state = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      const [o] = await tx.named('billing.org_slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
      return { slug: o!.slug, customer: await customerOf(tx) }
    },
    { name: 'billing.portal_check' },
  )
  if (!state.customer) throw conflict('no_customer', 'The organisation has no billing account yet; start with a checkout.')
  await hourly(deps, 'portal', caller.orgId)
  const customerRef = state.customer.customer_ref
  const { url } = await provider(() => deps.billing.call('create_portal', (signal) => deps.billing.provider.createPortal({ customerRef, returnUrl: orgPath(deps, state.slug), signal }), caller.signal))
  await deps.auditSink.record({ action: 'billing.portal_opened', orgId: caller.orgId, actor: { type: 'user', id: caller.userId }, target: { type: 'organization', id: caller.orgId }, outcome: 'success', details: {}, ip: caller.ip, requestId: caller.requestId })
  return { url }
}

/** The billing address; sent to the provider (the customer is made when there is none yet). */
export async function setBillingEmail(deps: AccountDeps, caller: Caller, billingEmail: string): Promise<{ billingEmail: string }> {
  requireEnabled(deps)
  const email = billingEmail.trim().toLowerCase()
  const r = await ensureCustomer(deps, caller, email)
  await deps.auditSink.record({ action: 'billing.email_changed', orgId: caller.orgId, actor: { type: 'user', id: caller.userId }, target: { type: 'organization', id: caller.orgId }, outcome: 'success', details: { created_customer: r.created }, ip: caller.ip, requestId: caller.requestId })
  return { billingEmail: r.billingEmail }
}
