/**
 * The fake billing provider's hosted pages (PLT-16 step 2), served by platform-api itself. They are in the route table
 * only when `PLATFORM_BILLING_PROVIDER=fake` (`fakeBillingRoutes`), which is refused outside development and test.
 *
 * GET  /api/v1/dev/billing/fake-checkout?session=…   dev.billing.fakeCheckout.show     the plan, "Pay" and "Cancel"
 * POST /api/v1/dev/billing/fake-checkout             dev.billing.fakeCheckout.submit   form: session, action=pay|cancel
 * GET  /api/v1/dev/billing/fake-portal?session=…     dev.billing.fakePortal.show       "Cancel subscription", "Payment failed", "Resume"
 * POST /api/v1/dev/billing/fake-portal               dev.billing.fakePortal.submit     form: session, action=cancel|payment_failed|resume
 *
 * - The session id (32 random bytes, 30 minutes, single use) is the only credential: no cookie, no CSRF token.
 * - Unknown or used sessions show "Session expired" with status 404.
 * - A button's events are signed and posted to this process's own webhook listener (`billing.deliverFake`), so the
 *   signature path runs exactly as for a real provider; then the browser goes to the success, cancel or return URL.
 * - The pages have no card fields: card data never exists here.
 */
import { defineRoute } from '@nexgile/platform-client'
import { tHtml } from '@nexgile/shared/i18n/html'
import { z } from 'zod'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { emailTranslator } from '../../notifications/email/templates/layout.ts'
import { html, safe, type SafeHtml } from '../../notifications/email/templates/html.ts'
import { billingFeatureOf, type BillingFeature } from '../usage/limits.ts'
import { listPlans } from '../usage/plans.ts'
import { FakeBillingProvider, type FakeSession, type PortalAction } from './fake-provider.ts'

const FakeSessionQuery = z.strictObject({ session: z.string().max(64).regex(/^[A-Za-z0-9_-]{1,64}$/) })
const FORM = { contentTypes: ['application/x-www-form-urlencoded'], timeoutSeconds: 10 } as const

export const FAKE_BILLING_ROUTES = {
  'dev.billing.fakeCheckout.show': defineRoute({
    id: 'dev.billing.fakeCheckout.show',
    method: 'GET',
    path: '/api/v1/dev/billing/fake-checkout',
    query: FakeSessionQuery,
    response: { kind: 'html' },
    auth: 'public',
    scope: 'none',
  }),
  'dev.billing.fakeCheckout.submit': defineRoute({
    id: 'dev.billing.fakeCheckout.submit',
    method: 'POST',
    path: '/api/v1/dev/billing/fake-checkout',
    response: { kind: 'redirect' },
    rawBody: FORM,
    maxBodyBytes: 4096,
    auth: 'public',
    scope: 'none',
  }),
  'dev.billing.fakePortal.show': defineRoute({
    id: 'dev.billing.fakePortal.show',
    method: 'GET',
    path: '/api/v1/dev/billing/fake-portal',
    query: FakeSessionQuery,
    response: { kind: 'html' },
    auth: 'public',
    scope: 'none',
  }),
  'dev.billing.fakePortal.submit': defineRoute({
    id: 'dev.billing.fakePortal.submit',
    method: 'POST',
    path: '/api/v1/dev/billing/fake-portal',
    response: { kind: 'redirect' },
    rawBody: FORM,
    maxBodyBytes: 4096,
    auth: 'public',
    scope: 'none',
  }),
} as const

type Routes = typeof FAKE_BILLING_ROUTES

/** The fake pages' routes for this deployment: none unless the provider is `fake`. */
export function fakeBillingRoutes(deps: Pick<AppDeps, 'billing'>): Partial<Routes> {
  return deps.billing.provider instanceof FakeBillingProvider ? FAKE_BILLING_ROUTES : {}
}

const LIMIT: RateLimitRule = { key: 'ip', limit: 30, windowSeconds: 60 }
const PUBLIC = { public: 'development-only fake billing provider' } as const
const CHECKOUT_ACTIONS = ['pay', 'cancel'] as const
const PORTAL_ACTIONS: readonly PortalAction[] = ['cancel', 'payment_failed', 'resume']

const t = (key: `cloud.billing.fakePages.${string}`, params: Record<string, unknown> = {}): SafeHtml => safe(tHtml(emailTranslator(), key, params))

function page(title: SafeHtml, body: SafeHtml): string {
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${title}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#1a1a1a}.note{background:#fff4d6;border:1px solid #e6c463;padding:.5rem .75rem;border-radius:6px}form{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:1.5rem}button{font:inherit;padding:.5rem 1rem;border-radius:6px;border:1px solid #888;background:#fff;cursor:pointer}button.primary{background:#1a1a1a;color:#fff;border-color:#1a1a1a}</style>
</head><body><h1>${title}</h1><p class="note">${t('cloud.billing.fakePages.notice')}</p>${body}</body></html>`.value
}

const expired = (): { html: string; status: 404 } => ({ html: page(t('cloud.billing.fakePages.expiredTitle'), html`<p>${t('cloud.billing.fakePages.expiredBody')}</p>`), status: 404 })

function price(feature: BillingFeature | null): SafeHtml {
  const p = feature?.displayPrice
  if (!p) return t('cloud.billing.fakePages.noPrice')
  return t(p.interval === 'year' ? 'cloud.billing.fakePages.priceYear' : 'cloud.billing.fakePages.priceMonth', { amount: (p.amountMinor / 100).toFixed(2), currency: p.currency })
}

function form(action: string, session: string, buttons: ReadonlyArray<{ value: string; label: SafeHtml; primary?: boolean }>): SafeHtml {
  return html`<form method="post" action="${action}"><input type="hidden" name="session" value="${session}">${buttons.map(
    (b) => html`<button type="submit" name="action" value="${b.value}"${b.primary ? safe(' class="primary"') : ''}>${b.label}</button>`,
  )}</form>`
}

/** The form a page posted: its session and action, or null when either is missing or unknown. */
async function readForm<A extends string>(stream: ReadableStream<Uint8Array> | undefined, actions: readonly A[]): Promise<{ session: string; action: A } | null> {
  const fields = new URLSearchParams(await new Response(stream ?? null).text())
  const session = fields.get('session') ?? ''
  const action = fields.get('action') ?? ''
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(session) || !(actions as readonly string[]).includes(action)) return null
  return { session, action: action as A }
}

export function fakeBillingHandlers(deps: AppDeps): { [K in keyof Routes]: HandlerDef<Routes[K]> } {
  const fake = (): FakeBillingProvider => {
    if (!(deps.billing.provider instanceof FakeBillingProvider)) throw new ApiError('not_found')
    return deps.billing.provider
  }
  const planOfPrice = async (priceRef: string | null) => {
    if (!priceRef) return null
    const plan = (await listPlans(deps.db)).find((p) => billingFeatureOf(p.features)?.priceRef === priceRef)
    return plan ? { name: plan.name, feature: billingFeatureOf(plan.features) } : null
  }
  /** A used or unknown session goes back to its page, which says it expired. */
  const again = (path: string, session: string) => ({ location: `${path}?session=${encodeURIComponent(session)}` })

  return {
    'dev.billing.fakeCheckout.show': {
      authz: PUBLIC,
      rateLimit: LIMIT,
      audit: null,
      async handle(_ctx, { query }) {
        const s = fake().peekSession(query.session, 'checkout')
        if (!s) return expired()
        const plan = await planOfPrice(s.priceRef)
        const body = html`<p>${t('cloud.billing.fakePages.plan', { plan: plan?.name ?? s.priceRef ?? '' })}</p><p>${price(plan?.feature ?? null)}</p>${form('/api/v1/dev/billing/fake-checkout', s.id, [
          { value: 'pay', label: t('cloud.billing.fakePages.pay'), primary: true },
          { value: 'cancel', label: t('cloud.billing.fakePages.cancel') },
        ])}`
        return { html: page(t('cloud.billing.fakePages.checkoutTitle'), body) }
      },
    },
    'dev.billing.fakeCheckout.submit': {
      authz: PUBLIC,
      rateLimit: LIMIT,
      audit: { none: 'the webhook it sends is audited by the billing.apply job' },
      async handle(_ctx, { bodyStream }) {
        const provider = fake()
        const f = await readForm(bodyStream, CHECKOUT_ACTIONS)
        if (!f) throw new ApiError('bad_request', 'The form needs a session and an action.')
        const s: FakeSession | null = provider.takeSession(f.session, 'checkout')
        if (!s) return again('/api/v1/dev/billing/fake-checkout', f.session)
        if (f.action === 'cancel') return { location: s.cancelUrl! }
        await deps.billing.deliverFake(provider.checkoutPaid(s))
        return { location: s.successUrl! }
      },
    },
    'dev.billing.fakePortal.show': {
      authz: PUBLIC,
      rateLimit: LIMIT,
      audit: null,
      async handle(_ctx, { query }) {
        const provider = fake()
        const s = provider.peekSession(query.session, 'portal')
        if (!s) return expired()
        const sub = provider.subscriptionOf(s.customerRef)
        const plan = await planOfPrice(sub?.priceRef ?? null)
        const status = sub ? t('cloud.billing.fakePages.status', { status: sub.status, plan: plan?.name ?? sub.priceRef }) : t('cloud.billing.fakePages.noSubscription')
        const body = html`<p>${status}</p>${form('/api/v1/dev/billing/fake-portal', s.id, [
          { value: 'cancel', label: t('cloud.billing.fakePages.cancelSubscription') },
          { value: 'payment_failed', label: t('cloud.billing.fakePages.paymentFailed') },
          { value: 'resume', label: t('cloud.billing.fakePages.resume'), primary: true },
        ])}`
        return { html: page(t('cloud.billing.fakePages.portalTitle'), body) }
      },
    },
    'dev.billing.fakePortal.submit': {
      authz: PUBLIC,
      rateLimit: LIMIT,
      audit: { none: 'the webhooks it sends are audited by the billing.apply job' },
      async handle(_ctx, { bodyStream }) {
        const provider = fake()
        const f = await readForm(bodyStream, PORTAL_ACTIONS)
        if (!f) throw new ApiError('bad_request', 'The form needs a session and an action.')
        const s = provider.takeSession(f.session, 'portal')
        if (!s) return again('/api/v1/dev/billing/fake-portal', f.session)
        await deps.billing.deliverFake(provider.portalAction(s, f.action))
        return { location: s.returnUrl! }
      },
    },
  }
}
