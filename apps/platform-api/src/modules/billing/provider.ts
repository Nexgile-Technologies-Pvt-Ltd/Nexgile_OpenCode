/**
 * The billing provider interface (PLT-16 step 1). The platform knows no provider SDK: an adapter turns these calls into
 * its provider's API and its webhooks into `BillingEvent`s. Two adapters exist: `none` (billing off; plans come from
 * `scripts/plans.ts`) and `fake` (development and tests; fake-provider.ts). The real provider's adapter (decision D9)
 * implements the same interface and must meet the checklist of docs/cloud/billing.md.
 *
 * Every call gets an `AbortSignal` and the idempotency key the platform chose; `callProvider` stops waiting after 10 s.
 * A timeout, an abort or a provider outage is `BillingUnavailableError`: routes answer 503 `unavailable`, jobs retry
 * with the queue's backoff.
 */
import { z } from 'zod'

export type BillingProviderId = 'none' | 'fake' | (string & {})

export const SUBSCRIPTION_STATUSES = ['trialing', 'active', 'past_due', 'canceled', 'incomplete'] as const
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]

export const BILLING_EVENT_TYPES = ['subscription.updated', 'invoice.paid', 'invoice.payment_failed', 'customer.deleted'] as const
export type BillingEventType = (typeof BILLING_EVENT_TYPES)[number]

/** How long the platform waits for one provider call. */
export const PROVIDER_TIMEOUT_MS = 10_000

const Ref = z.string().min(1).max(200).regex(/^[\x21-\x7e]+$/)
const Iso = z.iso.datetime({ offset: true })

/**
 * A provider's event, normalised. `occurredAt` is the provider's time of the event: events of one subscription are
 * applied in that order. `orgId` is the organisation the provider's metadata names, if any: it is only compared with
 * the organisation found through `customerRef`, never trusted on its own.
 */
export const BillingEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('subscription.updated'),
    eventId: Ref,
    occurredAt: Iso,
    customerRef: Ref,
    subscriptionRef: Ref,
    priceRef: Ref,
    status: z.enum(SUBSCRIPTION_STATUSES),
    currentPeriodStart: Iso,
    currentPeriodEnd: Iso,
    cancelAtPeriodEnd: z.boolean(),
    orgId: z.uuid().optional(),
  }),
  z.strictObject({
    type: z.enum(['invoice.paid', 'invoice.payment_failed']),
    eventId: Ref,
    occurredAt: Iso,
    customerRef: Ref,
    subscriptionRef: Ref,
    amountMinor: z.number().int().min(0).max(1_000_000_000_000),
    currency: z.string().regex(/^[A-Z]{3}$/),
    orgId: z.uuid().optional(),
  }),
  z.strictObject({ type: z.literal('customer.deleted'), eventId: Ref, occurredAt: Iso, customerRef: Ref, orgId: z.uuid().optional() }),
])
export type BillingEvent = z.infer<typeof BillingEventSchema>
export type SubscriptionUpdated = Extract<BillingEvent, { type: 'subscription.updated' }>

export interface CallOptions {
  signal: AbortSignal
}

export interface BillingProvider {
  readonly id: BillingProviderId
  /** The organisation's customer; the same `idempotencyKey` (`customer:<orgId>`) always gives the same customer. */
  ensureCustomer(input: { orgId: string; name: string; billingEmail: string; idempotencyKey: string } & CallOptions): Promise<{ customerRef: string }>
  /** A hosted checkout page for one price; the browser is sent to `url`. */
  createCheckout(input: { customerRef: string; priceRef: string; orgId: string; successUrl: string; cancelUrl: string; idempotencyKey: string } & CallOptions): Promise<{ url: string }>
  /** The provider's customer portal (plan changes, cards, invoices). */
  createPortal(input: { customerRef: string; returnUrl: string } & CallOptions): Promise<{ url: string }>
  /**
   * Checks the signature (and, where the provider sends one, a timestamp within 5 minutes) on the raw bytes before
   * anything is parsed, then normalises the body. Throws `BillingSignatureError` or `BillingBodyError`.
   */
  verifyWebhook(rawBody: Uint8Array, headers: Headers): Promise<BillingEvent[]>
  /** One day's total of a metered meter; the provider counts one `idempotencyKey` once. */
  reportUsage(input: { subscriptionRef: string; meter: string; quantity: number; day: string; idempotencyKey: string } & CallOptions): Promise<void>
  /** Ends a subscription now (organisation deletion, step 8). */
  cancelSubscription(input: { subscriptionRef: string; idempotencyKey: string } & CallOptions): Promise<void>
}

/** The provider did not answer in time, or answered that it cannot now (5xx). Routes: 503; jobs: retried. */
export class BillingUnavailableError extends Error {
  override readonly name = 'BillingUnavailableError'
}

export type SignatureProblem = 'signature_missing' | 'signature_invalid' | 'timestamp_out_of_window'

/** The webhook's signature or timestamp is wrong: 400 and `billing.webhook_rejected`. */
export class BillingSignatureError extends Error {
  override readonly name = 'BillingSignatureError'
  constructor(readonly reason: SignatureProblem) {
    super(`billing webhook refused: ${reason}`)
  }
}

/** A correctly signed body that is not JSON, or no event shape the adapter knows: 400 `invalid_body`. */
export class BillingBodyError extends Error {
  override readonly name = 'BillingBodyError'
  readonly reason = 'invalid_body'
}

/** Billing is off (`PLATFORM_BILLING_PROVIDER=none`): the routes answer 409 `billing_disabled`. */
export class BillingDisabledError extends Error {
  override readonly name = 'BillingDisabledError'
  constructor() {
    super('billing is off on this deployment (PLATFORM_BILLING_PROVIDER=none)')
  }
}

/** `none`: billing is off. Every call refuses; no webhook is accepted (the route answers 404 before calling it). */
export function noneProvider(): BillingProvider {
  const off = async (): Promise<never> => {
    throw new BillingDisabledError()
  }
  return { id: 'none', ensureCustomer: off, createCheckout: off, createPortal: off, verifyWebhook: off, reportUsage: off, cancelSubscription: off }
}

export type ProviderCall = 'ensure_customer' | 'create_checkout' | 'create_portal' | 'report_usage' | 'cancel_subscription'

export interface ProviderCallObserver {
  (call: ProviderCall, outcome: 'ok' | 'unavailable' | 'error', durationMs: number): void
}

/**
 * Runs one provider call with a signal that aborts after `timeoutMs` (10 s) or when `parent` aborts, and stops
 * waiting then even if the adapter ignores the signal. A timeout or abort becomes `BillingUnavailableError`.
 */
export async function callProvider<T>(
  call: ProviderCall,
  fn: (signal: AbortSignal) => Promise<T>,
  opts: { parent?: AbortSignal; timeoutMs?: number; observe?: ProviderCallObserver } = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? PROVIDER_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new BillingUnavailableError(`the billing provider did not answer ${call} within ${timeoutMs / 1000} s`)), timeoutMs)
  const onParent = () => controller.abort(new BillingUnavailableError(`${call} was cancelled`))
  if (opts.parent?.aborted) onParent()
  else opts.parent?.addEventListener('abort', onParent, { once: true })
  const started = performance.now()
  let outcome: 'ok' | 'unavailable' | 'error' = 'error'
  try {
    const aborted = new Promise<never>((_, reject) => {
      if (controller.signal.aborted) reject(controller.signal.reason)
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
    })
    const result = await Promise.race([fn(controller.signal), aborted])
    outcome = 'ok'
    return result
  } catch (err) {
    if (err instanceof BillingUnavailableError) {
      outcome = 'unavailable'
      throw err
    }
    if (controller.signal.aborted) {
      outcome = 'unavailable'
      throw controller.signal.reason instanceof BillingUnavailableError ? controller.signal.reason : new BillingUnavailableError(`${call} was aborted`)
    }
    throw err
  } finally {
    clearTimeout(timer)
    opts.parent?.removeEventListener('abort', onParent)
    opts.observe?.(call, outcome, performance.now() - started)
  }
}
