/**
 * The billing routes (PLT-16 steps 4 and 5). Owners only (`billing.manage`), session only, CSRF on the unsafe ones:
 *
 * GET  /api/v1/orgs/:orgId/billing              billing.get            60 a minute per person
 * GET  /api/v1/orgs/:orgId/billing/plans        billing.plans.list     60 a minute per person
 * POST /api/v1/orgs/:orgId/billing/checkout     billing.checkout       10 an hour per organisation; Idempotency-Key
 * POST /api/v1/orgs/:orgId/billing/portal       billing.portal         10 an hour per organisation
 * PUT  /api/v1/orgs/:orgId/billing/email        billing.email.update   30 a minute per person
 * POST /api/v1/webhooks/billing/:provider       billing.webhook        signed by the billing provider, verified on the raw body
 *
 * The routes that call the provider authorize in a transaction of their own (`authz-only`) and call it outside any.
 */
import type { ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { billingView, openPortal, planList, setBillingEmail, startCheckout, type AccountDeps, type Caller } from './account.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const OWN_AUDIT = 'the billing module writes billing.checkout_started, billing.portal_opened and billing.email_changed itself'

function caller(ctx: RequestContext, orgId: string): Caller {
  const p = ctx.principal
  if (p.kind !== 'user') throw new Error('billing routes are session only')
  return { orgId, userId: p.userId, ip: ctx.clientIp, requestId: ctx.requestId, signal: ctx.signal }
}

export function billingHandlers(deps: AppDeps): {
  'billing.get': HandlerDef<Routes['billing.get']>
  'billing.plans.list': HandlerDef<Routes['billing.plans.list']>
  'billing.checkout': HandlerDef<Routes['billing.checkout']>
  'billing.portal': HandlerDef<Routes['billing.portal']>
  'billing.email.update': HandlerDef<Routes['billing.email.update']>
  'billing.webhook': HandlerDef<Routes['billing.webhook']>
} {
  const account: AccountDeps = {
    db: deps.db,
    config: deps.config,
    billing: deps.billing,
    quotas: deps.usage.quotas,
    auditSink: deps.auditSink,
    rateLimitStore: deps.rateLimitStore,
    now: deps.now,
  }
  return {
    'billing.get': {
      authz: { action: 'billing.manage', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return billingView(tx, account, caller(ctx, tx.orgId).userId)
      },
    },
    'billing.plans.list': {
      authz: { action: 'billing.manage', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return planList(tx, account)
      },
    },
    'billing.checkout': {
      authz: { action: 'billing.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: { key: 'user', limit: 20, windowSeconds: 3600 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return startCheckout(account, caller(ctx, params.orgId), body.planId)
      },
    },
    'billing.portal': {
      authz: { action: 'billing.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: { key: 'user', limit: 20, windowSeconds: 3600 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return openPortal(account, caller(ctx, params.orgId))
      },
    },
    'billing.email.update': {
      authz: { action: 'billing.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return setBillingEmail(account, caller(ctx, params.orgId), body.billingEmail)
      },
    },
    'billing.webhook': {
      // Anyone may call it: the provider's signature is checked on the raw bytes before anything is parsed.
      authz: async () => 'allow',
      rateLimit: { key: 'global', limit: 100, windowSeconds: 1, eachAddress: 10 },
      audit: { none: 'the billing.apply job audits what it changes; refusals write billing.webhook_rejected' },
      async handle(ctx, { params, bodyStream }) {
        // 413 past 1 MiB comes from the capped stream (PLT-01); nothing is stored then.
        const raw = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        await deps.billing.receiveWebhook(params.provider, raw, ctx.headers, { log: ctx.log, ip: ctx.clientIp, requestId: ctx.requestId })
        return {}
      },
    },
  }
}
