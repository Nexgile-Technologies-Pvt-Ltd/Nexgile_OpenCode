/**
 * The `fake` billing provider (PLT-16 step 2): every path of a real provider, with nothing charged. Refused at startup
 * outside `development` and `test` (config.ts).
 *
 * - Checkout and portal "pages" are sessions in memory (32 random bytes, 30 minutes, single use) served by the
 *   development routes `/api/v1/dev/billing/fake-checkout` and `/fake-portal` (dev-pages.ts).
 * - Its webhooks are signed like a real provider's: header `Nexgile-Fake-Signature: t=<unix seconds>,v1=<hex>`, the
 *   HMAC-SHA256 with `PLATFORM_BILLING_FAKE_SECRET` over `<t>.<body>`. `verifyWebhook` checks the signature on the raw
 *   bytes with `timingSafeEqual` after a length check, then the timestamp (within 5 minutes), then parses. The body is
 *   one normalised `BillingEvent` (a real adapter translates its provider's format instead).
 * - Tests count calls per idempotency key (`calls`), make calls fail (`failNext`) or hang (`hang`), and read the
 *   usage it was sent (`usageReports`). No card data exists anywhere: the pages have no card fields.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  BillingBodyError,
  BillingEventSchema,
  BillingSignatureError,
  BillingUnavailableError,
  type BillingEvent,
  type BillingProvider,
  type ProviderCall,
  type SubscriptionStatus,
} from './provider.ts'

export const FAKE_SIGNATURE_HEADER = 'Nexgile-Fake-Signature'
/** How far a webhook's timestamp may be from now. */
export const FAKE_TIMESTAMP_WINDOW_SECONDS = 300
export const FAKE_SESSION_TTL_MS = 30 * 60_000

export type FakeSessionKind = 'checkout' | 'portal'

export interface FakeSession {
  id: string
  kind: FakeSessionKind
  orgId: string | null
  customerRef: string
  /** Checkout: the price bought. */
  priceRef: string | null
  successUrl: string | null
  cancelUrl: string | null
  /** Portal: where the buttons send the browser back to. */
  returnUrl: string | null
  expiresAt: number
  used: boolean
}

interface FakeSubscription {
  subscriptionRef: string
  customerRef: string
  orgId: string | null
  priceRef: string
  status: SubscriptionStatus
  periodStart: number
  periodEnd: number
}

export type PortalAction = 'cancel' | 'payment_failed' | 'resume'

const id = (prefix: string, bytes = 16) => `${prefix}_${randomBytes(bytes).toString('base64url')}`

/** One calendar month after `ms` (UTC; the 31st of a short month gives its last day). */
export function oneMonthAfter(ms: number): number {
  const d = new Date(ms)
  const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()))
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()
  next.setUTCDate(Math.min(d.getUTCDate(), lastDay))
  return next.getTime()
}

export class FakeBillingProvider implements BillingProvider {
  readonly id = 'fake'
  /** Calls by `<call>:<idempotency key>` (`create_portal:<customer>` for the portal, which has no key). */
  readonly calls = new Map<string, number>()
  /** Customers by idempotency key, and their billing address. */
  readonly customers = new Map<string, { customerRef: string; billingEmail: string; name: string }>()
  /** What `reportUsage` was sent, by idempotency key (the first call of a key; later ones are counted only). */
  readonly usageReports = new Map<string, { subscriptionRef: string; meter: string; quantity: number; day: string }>()
  private readonly sessions = new Map<string, FakeSession>()
  private readonly subscriptions = new Map<string, FakeSubscription>()
  private readonly failures = new Map<ProviderCall, number>()
  private readonly hangs = new Map<ProviderCall, number>()

  constructor(private readonly opts: { secret: string; publicUrl: string; now?: () => number }) {
    if (!opts.secret) throw new TypeError('the fake billing provider needs PLATFORM_BILLING_FAKE_SECRET')
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now()
  }

  /** The next `times` calls of `call` throw `BillingUnavailableError` (a provider outage). */
  failNext(call: ProviderCall, times: number): void {
    this.failures.set(call, times)
  }

  /** Every call of `call` takes `ms` before answering, ignoring its signal (a provider that hangs); 0 ends it. */
  hang(call: ProviderCall, ms: number): void {
    if (ms > 0) this.hangs.set(call, ms)
    else this.hangs.delete(call)
  }

  /** How many calls of `call` carried `key`. */
  callCount(call: ProviderCall, key: string): number {
    return this.calls.get(`${call}:${key}`) ?? 0
  }

  private async enter(call: ProviderCall, key: string): Promise<void> {
    this.calls.set(`${call}:${key}`, (this.calls.get(`${call}:${key}`) ?? 0) + 1)
    const ms = this.hangs.get(call)
    if (ms) await Bun.sleep(ms)
    const left = this.failures.get(call) ?? 0
    if (left > 0) {
      this.failures.set(call, left - 1)
      throw new BillingUnavailableError(`the fake provider failed ${call} (injected)`)
    }
  }

  async ensureCustomer(input: { orgId: string; name: string; billingEmail: string; idempotencyKey: string }): Promise<{ customerRef: string }> {
    await this.enter('ensure_customer', input.idempotencyKey)
    const known = this.customers.get(input.idempotencyKey)
    if (known) {
      known.billingEmail = input.billingEmail
      known.name = input.name
      return { customerRef: known.customerRef }
    }
    const customerRef = id('fake_cus', 12)
    this.customers.set(input.idempotencyKey, { customerRef, billingEmail: input.billingEmail, name: input.name })
    return { customerRef }
  }

  private openSession(s: Omit<FakeSession, 'id' | 'expiresAt' | 'used'>): FakeSession {
    const session: FakeSession = { ...s, id: randomBytes(32).toString('base64url'), expiresAt: this.now() + FAKE_SESSION_TTL_MS, used: false }
    // expired sessions go when a new one is made, so the map stays small
    for (const [k, v] of this.sessions) if (v.expiresAt <= this.now()) this.sessions.delete(k)
    this.sessions.set(session.id, session)
    return session
  }

  async createCheckout(input: { customerRef: string; priceRef: string; orgId: string; successUrl: string; cancelUrl: string; idempotencyKey: string }): Promise<{ url: string }> {
    await this.enter('create_checkout', input.idempotencyKey)
    const s = this.openSession({ kind: 'checkout', orgId: input.orgId, customerRef: input.customerRef, priceRef: input.priceRef, successUrl: input.successUrl, cancelUrl: input.cancelUrl, returnUrl: null })
    return { url: `${this.opts.publicUrl}/api/v1/dev/billing/fake-checkout?session=${encodeURIComponent(s.id)}` }
  }

  async createPortal(input: { customerRef: string; returnUrl: string }): Promise<{ url: string }> {
    await this.enter('create_portal', input.customerRef)
    const sub = this.subscriptionOf(input.customerRef)
    const s = this.openSession({ kind: 'portal', orgId: sub?.orgId ?? null, customerRef: input.customerRef, priceRef: sub?.priceRef ?? null, successUrl: null, cancelUrl: null, returnUrl: input.returnUrl })
    return { url: `${this.opts.publicUrl}/api/v1/dev/billing/fake-portal?session=${encodeURIComponent(s.id)}` }
  }

  async reportUsage(input: { subscriptionRef: string; meter: string; quantity: number; day: string; idempotencyKey: string }): Promise<void> {
    await this.enter('report_usage', input.idempotencyKey)
    if (!this.usageReports.has(input.idempotencyKey)) this.usageReports.set(input.idempotencyKey, { subscriptionRef: input.subscriptionRef, meter: input.meter, quantity: input.quantity, day: input.day })
  }

  async cancelSubscription(input: { subscriptionRef: string; idempotencyKey: string }): Promise<void> {
    await this.enter('cancel_subscription', input.idempotencyKey)
    for (const sub of this.subscriptions.values()) if (sub.subscriptionRef === input.subscriptionRef) sub.status = 'canceled'
  }

  /** A session that is open (not used, not expired), or null. Showing a page does not use it. */
  peekSession(sessionId: string, kind: FakeSessionKind): FakeSession | null {
    const s = this.sessions.get(sessionId)
    if (!s || s.kind !== kind || s.used || s.expiresAt <= this.now()) return null
    return s
  }

  /** Uses a session (single use): null when it is unknown, used or expired. */
  takeSession(sessionId: string, kind: FakeSessionKind): FakeSession | null {
    const s = this.peekSession(sessionId, kind)
    if (s) s.used = true
    return s
  }

  /** The fake's own record of a customer's subscription (the portal acts on it). */
  subscriptionOf(customerRef: string): Readonly<FakeSubscription> | null {
    return this.subscriptions.get(customerRef) ?? null
  }

  private subscriptionEvent(sub: FakeSubscription, at: number): BillingEvent {
    return {
      type: 'subscription.updated',
      eventId: id('fake_evt'),
      occurredAt: new Date(at).toISOString(),
      customerRef: sub.customerRef,
      subscriptionRef: sub.subscriptionRef,
      priceRef: sub.priceRef,
      status: sub.status,
      currentPeriodStart: new Date(sub.periodStart).toISOString(),
      currentPeriodEnd: new Date(sub.periodEnd).toISOString(),
      cancelAtPeriodEnd: false,
      ...(sub.orgId ? { orgId: sub.orgId } : {}),
    }
  }

  /** "Pay" on a checkout page: the customer's subscription to the session's price, active for one month from now. */
  checkoutPaid(session: FakeSession): BillingEvent[] {
    if (session.kind !== 'checkout' || !session.priceRef) throw new TypeError('not a checkout session')
    const now = this.now()
    const known = this.subscriptions.get(session.customerRef)
    const sub: FakeSubscription = { subscriptionRef: known?.subscriptionRef ?? id('fake_sub', 12), customerRef: session.customerRef, orgId: session.orgId, priceRef: session.priceRef, status: 'active', periodStart: now, periodEnd: oneMonthAfter(now) }
    this.subscriptions.set(session.customerRef, sub)
    return [this.subscriptionEvent(sub, now)]
  }

  /** A portal button: the events a provider sends for it (none when the customer has no subscription). */
  portalAction(session: FakeSession, action: PortalAction): BillingEvent[] {
    if (session.kind !== 'portal') throw new TypeError('not a portal session')
    const sub = this.subscriptions.get(session.customerRef)
    if (!sub) return []
    const now = this.now()
    if (action === 'cancel') {
      sub.status = 'canceled'
      return [this.subscriptionEvent(sub, now)]
    }
    if (action === 'resume') {
      sub.status = 'active'
      return [this.subscriptionEvent(sub, now)]
    }
    sub.status = 'past_due'
    const invoice: BillingEvent = {
      type: 'invoice.payment_failed',
      eventId: id('fake_evt'),
      occurredAt: new Date(now).toISOString(),
      customerRef: sub.customerRef,
      subscriptionRef: sub.subscriptionRef,
      amountMinor: 0,
      currency: 'USD',
      ...(sub.orgId ? { orgId: sub.orgId } : {}),
    }
    return [invoice, this.subscriptionEvent(sub, now)]
  }

  /** The signature header for `body`, timestamped `timestampSeconds` (now by default). */
  sign(body: string | Uint8Array, timestampSeconds = Math.floor(this.now() / 1000)): string {
    const mac = createHmac('sha256', this.opts.secret).update(`${timestampSeconds}.`).update(body).digest('hex')
    return `t=${timestampSeconds},v1=${mac}`
  }

  /** A delivery as the fake sends it: the body and its headers. */
  delivery(event: BillingEvent, timestampSeconds?: number): { body: string; headers: Record<string, string> } {
    const body = JSON.stringify(event)
    return { body, headers: { 'Content-Type': 'application/json', [FAKE_SIGNATURE_HEADER]: this.sign(body, timestampSeconds) } }
  }

  async verifyWebhook(rawBody: Uint8Array, headers: Headers): Promise<BillingEvent[]> {
    const header = headers.get(FAKE_SIGNATURE_HEADER)
    if (!header) throw new BillingSignatureError('signature_missing')
    const parts = new Map<string, string>()
    for (const item of header.slice(0, 512).split(',')) {
      const eq = item.indexOf('=')
      if (eq > 0) parts.set(item.slice(0, eq).trim(), item.slice(eq + 1).trim())
    }
    const t = parts.get('t') ?? ''
    const v1 = parts.get('v1') ?? ''
    if (!/^\d{1,12}$/.test(t) || !/^[0-9a-f]+$/i.test(v1)) throw new BillingSignatureError('signature_invalid')
    const expected = createHmac('sha256', this.opts.secret).update(`${t}.`).update(rawBody).digest()
    const given = Buffer.from(v1.length % 2 === 0 ? v1 : '', 'hex')
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new BillingSignatureError('signature_invalid')
    if (Math.abs(Math.floor(this.now() / 1000) - Number(t)) > FAKE_TIMESTAMP_WINDOW_SECONDS) throw new BillingSignatureError('timestamp_out_of_window')
    let json: unknown
    try {
      json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody))
    } catch {
      throw new BillingBodyError('the body is not JSON')
    }
    const parsed = BillingEventSchema.safeParse(json)
    if (!parsed.success) throw new BillingBodyError('the body is not a billing event')
    return [parsed.data]
  }
}
