/**
 * Billing (PLT-16, docs/cloud/billing.md): the routes WEB-18's billing page and plan picker call, and the provider's
 * webhook.
 *
 * GET  /api/v1/orgs/:orgId/billing                 billing.get                billing.manage (owners)
 * GET  /api/v1/orgs/:orgId/billing/plans           billing.plans.list         billing.manage
 * POST /api/v1/orgs/:orgId/billing/checkout        billing.checkout           billing.manage; Idempotency-Key supported
 * POST /api/v1/orgs/:orgId/billing/portal          billing.portal             billing.manage
 * PUT  /api/v1/orgs/:orgId/billing/email           billing.email.update       billing.manage
 * POST /api/v1/webhooks/billing/:provider          billing.webhook            signed by the billing provider (raw body)
 *
 * The fake provider's development pages are not in this table: platform-api adds them to its routes only when
 * `PLATFORM_BILLING_PROVIDER=fake` (apps/platform-api/src/modules/billing/dev-pages.ts).
 * - With billing off (`PLATFORM_BILLING_PROVIDER=none`), `billing.get` and `billing.plans.list` answer with
 *   `enabled: false` (nothing is purchasable), and checkout, portal and the email answer 409 `conflict` with
 *   `details.reason: 'billing_disabled'`; the webhook answers 404.
 * - The browser is sent to a returned `url` only when its origin is one of `allowedRedirectOrigins` (WEB-18).
 * - 409 `conflict` reasons: `billing_disabled`, `plan_not_purchasable`, `already_subscribed`, `no_customer`.
 * - Return URLs are built by the server from PLATFORM_PUBLIC_URL, never taken from the request.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Timestamp } from './common.ts'
import { OrgParams } from './orgs.ts'
import { PlanView } from './usage.ts'

/** Largest billing webhook body. */
export const BILLING_WEBHOOK_MAX_BYTES = 1_048_576

export const BILLING_STATUSES = ['trialing', 'active', 'past_due', 'canceled', 'incomplete'] as const
export type BillingStatus = (typeof BILLING_STATUSES)[number]

export const DisplayPrice = z.strictObject({
  /** In the currency's minor unit (cents). */
  amountMinor: z.number().int().min(0).max(1_000_000_000_000),
  currency: z.string().max(3).regex(/^[A-Z]{3}$/),
  interval: z.enum(['month', 'year']),
})

export const BillingView = z.strictObject({
  /** `none`, `fake` or the real adapter's id. */
  provider: z.string().max(40),
  enabled: z.boolean(),
  /** The organisation's newest subscription's status; null when it never subscribed. */
  status: z.enum(BILLING_STATUSES).nullable(),
  plan: z.strictObject({ id: z.string().max(40), name: z.string().max(200) }),
  currentPeriodEnd: Timestamp.nullable(),
  cancelAtPeriodEnd: z.boolean(),
  /** A payment failed: until when the plan stays without one (past, once the organisation went back to the default plan); else null. */
  graceEndsAt: Timestamp.nullable(),
  /** Where invoices go: the customer's address, else the caller's (an owner's) address; null when neither is known. */
  billingEmail: z.string().max(254).nullable(),
  /** The provider's checkout and portal origins (PLATFORM_BILLING_ALLOWED_ORIGINS): where a returned `url` may lead. */
  allowedRedirectOrigins: z.array(z.string().max(300)).max(20),
})

export const BillingPlan = z.strictObject({
  id: z.string().max(40),
  name: z.string().max(200),
  /** The plan's limits (the deployment's values for `default`); null: no limit. */
  limits: PlanView.shape.limits,
  displayPrice: DisplayPrice.nullable(),
  /** The plan has a provider price and billing is on. */
  purchasable: z.boolean(),
  /** The organisation is on it. */
  current: z.boolean(),
})
export const BillingPlanList = z.strictObject({ items: z.array(BillingPlan).max(200) })

export const BillingCheckoutBody = z.strictObject({ planId: z.string().max(40).regex(/^[a-z0-9-]{1,40}$/) })
/** A hosted page of the provider to send the browser to. */
export const BillingRedirect = z.strictObject({ url: z.string().max(4096) })
export const BillingEmailBody = z.strictObject({ billingEmail: z.email().max(254) })
export const BillingEmailAnswer = z.strictObject({ billingEmail: z.string().max(254) })

export const BillingProviderParams = z.strictObject({ provider: z.string().max(40).regex(/^[a-z][a-z0-9_]{1,39}$/) })
export const BillingWebhookAnswer = z.strictObject({})

export const BILLING_ROUTES = {
  'billing.get': defineRoute({
    id: 'billing.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/billing',
    params: OrgParams,
    response: BillingView,
    auth: 'session',
    scope: 'org',
  }),
  'billing.plans.list': defineRoute({
    id: 'billing.plans.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/billing/plans',
    params: OrgParams,
    response: BillingPlanList,
    auth: 'session',
    scope: 'org',
  }),
  'billing.checkout': defineRoute({
    id: 'billing.checkout',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/billing/checkout',
    params: OrgParams,
    body: BillingCheckoutBody,
    response: BillingRedirect,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'billing.portal': defineRoute({
    id: 'billing.portal',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/billing/portal',
    params: OrgParams,
    response: BillingRedirect,
    auth: 'session',
    scope: 'org',
  }),
  'billing.email.update': defineRoute({
    id: 'billing.email.update',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/billing/email',
    params: OrgParams,
    body: BillingEmailBody,
    response: BillingEmailAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'billing.webhook': defineRoute({
    id: 'billing.webhook',
    method: 'POST',
    path: '/api/v1/webhooks/billing/:provider',
    params: BillingProviderParams,
    response: BillingWebhookAnswer,
    status: 200,
    idempotency: { refuse: 'deduplicated by the provider event id' },
    maxBodyBytes: BILLING_WEBHOOK_MAX_BYTES,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
} as const
