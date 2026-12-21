/**
 * The fake billing provider (PLT-16 step 2): the signature and timestamp checks on the raw body, sessions (single use,
 * 30 minutes), the events its pages send, call counts per idempotency key, injected failures and hangs, and
 * `callProvider`'s 10 s limit.
 */
import { describe, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { FAKE_SESSION_TTL_MS, FAKE_SIGNATURE_HEADER, FakeBillingProvider, oneMonthAfter } from '../fake-provider.ts'
import { BillingBodyError, BillingDisabledError, BillingSignatureError, BillingUnavailableError, callProvider, noneProvider, type BillingEvent } from '../provider.ts'

const SECRET = 'test-secret-not-a-real-one'
const T0 = Date.parse('2026-11-30T12:00:00.000Z')

function fake(now = { t: T0 }) {
  return { now, p: new FakeBillingProvider({ secret: SECRET, publicUrl: 'http://localhost:8080', now: () => now.t }) }
}

const EVENT: BillingEvent = {
  type: 'subscription.updated',
  eventId: 'fake_evt_1',
  occurredAt: new Date(T0).toISOString(),
  customerRef: 'fake_cus_1',
  subscriptionRef: 'fake_sub_1',
  priceRef: 'fake_price_team_test',
  status: 'active',
  currentPeriodStart: new Date(T0).toISOString(),
  currentPeriodEnd: new Date(oneMonthAfter(T0)).toISOString(),
  cancelAtPeriodEnd: false,
}

const bytes = (s: string) => new TextEncoder().encode(s)
const headers = (h: Record<string, string>) => new Headers(h)

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p
    return 'accepted'
  } catch (e) {
    if (e instanceof BillingSignatureError) return e.reason
    if (e instanceof BillingBodyError) return e.reason
    throw e
  }
}

describe('verifyWebhook', () => {
  test('a delivery it signed verifies and gives back the event', async () => {
    const { p } = fake()
    const d = p.delivery(EVENT)
    expect(await p.verifyWebhook(bytes(d.body), headers(d.headers))).toEqual([EVENT])
    expect(d.headers[FAKE_SIGNATURE_HEADER]).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/)
  })

  test('the signature is the HMAC-SHA256 of "<t>.<body>" with the secret', async () => {
    const { p } = fake()
    const body = JSON.stringify(EVENT)
    const t = Math.floor(T0 / 1000)
    const mac = createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex')
    expect(await p.verifyWebhook(bytes(body), headers({ [FAKE_SIGNATURE_HEADER]: `t=${t},v1=${mac}` }))).toHaveLength(1)
  })

  test('a wrong secret, a changed body or a changed timestamp is signature_invalid', async () => {
    const { p } = fake()
    const other = new FakeBillingProvider({ secret: 'another-secret', publicUrl: 'http://localhost:8080', now: () => T0 })
    const d = other.delivery(EVENT)
    expect(await refusal(p.verifyWebhook(bytes(d.body), headers(d.headers)))).toBe('signature_invalid')
    const mine = p.delivery(EVENT)
    expect(await refusal(p.verifyWebhook(bytes(mine.body.replace('active', 'past_due')), headers(mine.headers)))).toBe('signature_invalid')
    const t = Math.floor(T0 / 1000)
    const moved = mine.headers[FAKE_SIGNATURE_HEADER]!.replace(`t=${t}`, `t=${t - 1}`)
    expect(await refusal(p.verifyWebhook(bytes(mine.body), headers({ [FAKE_SIGNATURE_HEADER]: moved })))).toBe('signature_invalid')
  })

  test('no header is signature_missing; malformed headers are signature_invalid, never a crash', async () => {
    const { p } = fake()
    const body = bytes(JSON.stringify(EVENT))
    expect(await refusal(p.verifyWebhook(body, headers({})))).toBe('signature_missing')
    const t = Math.floor(T0 / 1000)
    const good = createHmac('sha256', SECRET).update(`${t}.`).update(body).digest('hex')
    for (const h of ['garbage', 't=,v1=', `t=${t}`, `v1=${good}`, `t=${t},v1=zz`, `t=${t},v1=${good.slice(1)}`, `t=${t},v1=${good.slice(2)}`, `t=${t},v1=${good}00`, `t=abc,v1=${good}`, `t=${t},v1=${'0'.repeat(64)}`]) {
      expect([h, await refusal(p.verifyWebhook(body, headers({ [FAKE_SIGNATURE_HEADER]: h })))]).toEqual([h, 'signature_invalid'])
    }
    // a huge header is cut before it is read
    expect(await refusal(p.verifyWebhook(body, headers({ [FAKE_SIGNATURE_HEADER]: `t=${t},v1=${'a'.repeat(10_000)}` })))).toBe('signature_invalid')
  })

  test('the timestamp may be 5 minutes off either way, not 6', async () => {
    const { p } = fake()
    const t = Math.floor(T0 / 1000)
    for (const [offset, want] of [[-300, 'accepted'], [300, 'accepted'], [-360, 'timestamp_out_of_window'], [360, 'timestamp_out_of_window'], [-301, 'timestamp_out_of_window']] as const) {
      const d = p.delivery(EVENT, t + offset)
      expect([offset, await refusal(p.verifyWebhook(bytes(d.body), headers(d.headers)))]).toEqual([offset, want])
    }
  })

  test('a signed body that is not JSON, not UTF-8, or not an event is invalid_body', async () => {
    const { p } = fake()
    const sign = (raw: Uint8Array) => headers({ [FAKE_SIGNATURE_HEADER]: p.sign(raw) })
    for (const raw of [bytes('not json'), new Uint8Array([0xff, 0xfe, 0x7b, 0x7d]), bytes('{}'), bytes(JSON.stringify({ ...EVENT, card: '4242424242424242' })), bytes(JSON.stringify({ ...EVENT, type: 'charge.refunded' })), bytes(JSON.stringify({ ...EVENT, status: 'paused' })), bytes(JSON.stringify([EVENT])), bytes('')]) {
      expect(await refusal(p.verifyWebhook(raw, sign(raw)))).toBe('invalid_body')
    }
  })
})

describe('sessions and the events of the fake pages', () => {
  test('checkout: a URL on the public origin; showing does not use the session; paying uses it once', async () => {
    const { p } = fake()
    const { url } = await p.createCheckout({ customerRef: 'fake_cus_1', priceRef: 'fake_price_team_test', orgId: '01934f5e-7a1b-7c3d-8e9f-000000000001', successUrl: 'http://localhost:8080/ok', cancelUrl: 'http://localhost:8080/no', idempotencyKey: 'k1', signal: AbortSignal.timeout(1000) })
    expect(url).toMatch(/^http:\/\/localhost:8080\/api\/v1\/dev\/billing\/fake-checkout\?session=[A-Za-z0-9_-]{43}$/)
    const id = new URL(url).searchParams.get('session')!
    expect(p.peekSession(id, 'checkout')).not.toBeNull()
    expect(p.peekSession(id, 'checkout')).not.toBeNull()
    expect(p.peekSession(id, 'portal')).toBeNull()
    const s = p.takeSession(id, 'checkout')!
    expect(s).toMatchObject({ priceRef: 'fake_price_team_test', successUrl: 'http://localhost:8080/ok' })
    expect(p.takeSession(id, 'checkout')).toBeNull()
    expect(p.peekSession(id, 'checkout')).toBeNull()
    const [e] = p.checkoutPaid(s)
    expect(e).toMatchObject({ type: 'subscription.updated', status: 'active', priceRef: 'fake_price_team_test', customerRef: 'fake_cus_1', orgId: '01934f5e-7a1b-7c3d-8e9f-000000000001', cancelAtPeriodEnd: false })
    if (e?.type !== 'subscription.updated') throw new Error('no event')
    expect([e.currentPeriodStart, e.currentPeriodEnd]).toEqual(['2026-11-30T12:00:00.000Z', '2026-12-30T12:00:00.000Z'])
  })

  test('a session expires after 30 minutes; an unknown id is no session', async () => {
    const { p, now } = fake()
    const { url } = await p.createPortal({ customerRef: 'fake_cus_1', returnUrl: 'http://localhost:8080/back', signal: AbortSignal.timeout(1000) })
    const id = new URL(url).searchParams.get('session')!
    now.t += FAKE_SESSION_TTL_MS - 1
    expect(p.peekSession(id, 'portal')).not.toBeNull()
    now.t += 1
    expect(p.takeSession(id, 'portal')).toBeNull()
    expect(p.takeSession('nope', 'portal')).toBeNull()
  })

  test('portal buttons: payment failed (invoice, then past_due), resume, cancel; nothing without a subscription', async () => {
    const { p } = fake()
    const portal = async () => p.takeSession(new URL((await p.createPortal({ customerRef: 'fake_cus_9', returnUrl: 'http://localhost:8080/b', signal: AbortSignal.timeout(1000) })).url).searchParams.get('session')!, 'portal')!
    expect(p.portalAction(await portal(), 'payment_failed')).toEqual([])
    const checkout = await p.createCheckout({ customerRef: 'fake_cus_9', priceRef: 'p1', orgId: '01934f5e-7a1b-7c3d-8e9f-000000000009', successUrl: 'http://x/ok', cancelUrl: 'http://x/no', idempotencyKey: 'k', signal: AbortSignal.timeout(1000) })
    p.checkoutPaid(p.takeSession(new URL(checkout.url).searchParams.get('session')!, 'checkout')!)
    const failed = p.portalAction(await portal(), 'payment_failed')
    expect(failed.map((e) => [e.type, 'status' in e ? e.status : null])).toEqual([['invoice.payment_failed', null], ['subscription.updated', 'past_due']])
    expect(new Set(failed.map((e) => e.eventId)).size).toBe(2)
    expect(p.portalAction(await portal(), 'resume').map((e) => ('status' in e ? e.status : null))).toEqual(['active'])
    expect(p.portalAction(await portal(), 'cancel').map((e) => ('status' in e ? e.status : null))).toEqual(['canceled'])
    expect(p.subscriptionOf('fake_cus_9')?.status).toBe('canceled')
  })

  test('the pages carry no card data: nothing the fake stores or sends has a card field', async () => {
    const { p } = fake()
    const s = await p.createCheckout({ customerRef: 'c', priceRef: 'p', orgId: '01934f5e-7a1b-7c3d-8e9f-000000000003', successUrl: 'http://x/ok', cancelUrl: 'http://x/no', idempotencyKey: 'k', signal: AbortSignal.timeout(1000) })
    const events = p.checkoutPaid(p.takeSession(new URL(s.url).searchParams.get('session')!, 'checkout')!)
    // The field names say what is there: a random id may spell one of the words (fake_sub_ulCVc_… did, in the nightly
    // run of 21 Dec). And no value is a run of digits as long as a card number.
    const keys = new Set<string>()
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk)
      else if (value && typeof value === 'object')
        for (const [key, inner] of Object.entries(value)) {
          keys.add(key)
          walk(inner)
        }
    }
    walk(events)
    expect(keys.size).toBeGreaterThan(5)
    expect([...keys].filter((key) => /card|cvc|pan|number/i.test(key))).toEqual([])
    expect(JSON.stringify(events)).not.toMatch(/\d{13,}/)
  })
})

describe('calls, idempotency keys and injected trouble', () => {
  const signal = () => AbortSignal.timeout(5000)

  test('ensureCustomer: one customer per key however often it is called; another key is another customer', async () => {
    const { p } = fake()
    const a = await p.ensureCustomer({ orgId: 'o1', name: 'Acme', billingEmail: 'a@example.test', idempotencyKey: 'customer:o1', signal: signal() })
    const b = await p.ensureCustomer({ orgId: 'o1', name: 'Acme', billingEmail: 'new@example.test', idempotencyKey: 'customer:o1', signal: signal() })
    const c = await p.ensureCustomer({ orgId: 'o2', name: 'Other', billingEmail: 'o@example.test', idempotencyKey: 'customer:o2', signal: signal() })
    expect(a).toEqual(b)
    expect(c.customerRef).not.toBe(a.customerRef)
    expect(p.callCount('ensure_customer', 'customer:o1')).toBe(2)
    expect(p.customers.size).toBe(2)
    expect(p.customers.get('customer:o1')?.billingEmail).toBe('new@example.test')
  })

  test('reportUsage: counted per key; the first report of a key is the one kept', async () => {
    const { p } = fake()
    for (const quantity of [5, 6]) await p.reportUsage({ subscriptionRef: 's', meter: 'runner.seconds', quantity, day: '2026-11-29', idempotencyKey: 'o:runner.seconds:2026-11-29', signal: signal() })
    expect(p.callCount('report_usage', 'o:runner.seconds:2026-11-29')).toBe(2)
    expect(p.usageReports.get('o:runner.seconds:2026-11-29')?.quantity).toBe(5)
  })

  test('failNext: that many calls fail as an outage, then calls work again', async () => {
    const { p } = fake()
    p.failNext('cancel_subscription', 2)
    const results: string[] = []
    for (let i = 0; i < 3; i++) {
      results.push(await p.cancelSubscription({ subscriptionRef: 's', idempotencyKey: 'cancel:1', signal: signal() }).then(() => 'ok', (e) => (e instanceof BillingUnavailableError ? 'unavailable' : 'other')))
    }
    expect(results).toEqual(['unavailable', 'unavailable', 'ok'])
    expect(p.callCount('cancel_subscription', 'cancel:1')).toBe(3)
  })

  test('callProvider stops waiting for a provider that hangs, at its limit, and counts the outcome', async () => {
    const { p } = fake()
    p.hang('create_checkout', 400)
    const seen: string[] = []
    const started = performance.now()
    const r = await callProvider('create_checkout', (s) => p.createCheckout({ customerRef: 'c', priceRef: 'p', orgId: 'o', successUrl: 'http://x/a', cancelUrl: 'http://x/b', idempotencyKey: 'k', signal: s }), { timeoutMs: 80, observe: (c, o) => seen.push(`${c}:${o}`) }).catch((e) => e)
    const took = performance.now() - started
    expect(r).toBeInstanceOf(BillingUnavailableError)
    expect(took).toBeLessThan(300)
    expect(seen).toEqual(['create_checkout:unavailable'])
    p.hang('create_checkout', 0)
    expect((await callProvider('create_checkout', (s) => p.createCheckout({ customerRef: 'c', priceRef: 'p', orgId: 'o', successUrl: 'http://x/a', cancelUrl: 'http://x/b', idempotencyKey: 'k', signal: s }), { observe: (c, o) => seen.push(`${c}:${o}`) })).url).toContain('fake-checkout')
    expect(seen.at(-1)).toBe('create_checkout:ok')
  })

  test('callProvider: the default limit is 10 s, a cancelled request is unavailable, and other errors pass through', async () => {
    const controller = new AbortController()
    const pending = callProvider('create_portal', () => new Promise<never>(() => {}), { parent: controller.signal })
    controller.abort()
    expect(await pending.catch((e) => e)).toBeInstanceOf(BillingUnavailableError)
    const boom = new TypeError('adapter bug')
    const outcomes: string[] = []
    expect(await callProvider('report_usage', async () => Promise.reject(boom), { observe: (_c, o) => outcomes.push(o) }).catch((e) => e)).toBe(boom)
    expect(outcomes).toEqual(['error'])
    // the signal the adapter gets is aborted at the limit
    let given: AbortSignal | null = null
    await callProvider('ensure_customer', async (s) => ((given = s), Bun.sleep(60)), { timeoutMs: 20 }).catch(() => {})
    expect((given as AbortSignal | null)?.aborted).toBe(true)
  })

  test('the none provider refuses everything; the fake one needs a secret', async () => {
    const none = noneProvider()
    expect(none.id).toBe('none')
    expect(await none.createCheckout({ customerRef: 'c', priceRef: 'p', orgId: 'o', successUrl: 'a', cancelUrl: 'b', idempotencyKey: 'k', signal: AbortSignal.timeout(100) }).catch((e) => e)).toBeInstanceOf(BillingDisabledError)
    expect(() => new FakeBillingProvider({ secret: '', publicUrl: 'http://x' })).toThrow(TypeError)
  })
})

describe('oneMonthAfter', () => {
  test('a calendar month later, at the same time; the 31st of a short month is its last day', () => {
    const f = (iso: string) => new Date(oneMonthAfter(Date.parse(iso))).toISOString()
    expect(f('2026-01-31T10:00:00.000Z')).toBe('2026-02-28T10:00:00.000Z')
    expect(f('2028-01-31T10:00:00.000Z')).toBe('2028-02-29T10:00:00.000Z')
    expect(f('2026-12-15T23:59:59.000Z')).toBe('2027-01-15T23:59:59.000Z')
    expect(f('2026-03-31T00:00:00.000Z')).toBe('2026-04-30T00:00:00.000Z')
  })
})
