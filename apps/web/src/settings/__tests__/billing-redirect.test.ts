/**
 * WEB-18 step 3: the billing page goes to a provider's address only when its origin is one of `billing.get`'s
 * `allowedRedirectOrigins` (H2, C5), and reports a refusal once without the address; the refusals' words; coming back
 * from the provider, `billing.get` is read every 2 s for at most 30 s until it shows the change (C4).
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { allowedRedirect, followBillingRedirect, normaliseOrigin, UnexpectedBillingRedirect } from '../billing-redirect'
import { settingsReportOf } from '../settings-crash'
import {
  billingEnds,
  billingProblem,
  billingSettled,
  billingStatusKey,
  BILLING_STATUS_KEYS,
  checkoutKey,
  checkoutReturnOf,
  hasSubscription,
  mayChoosePlan,
  pastDueWords,
  periodEndKey,
  pollBilling,
  readBillingLeave,
  rememberBillingLeave,
  takeBillingLeave,
  withoutCheckoutReturn,
  type BillingViewData,
} from '../pages/billing-model'

const words = en as Record<string, string>
const ALLOWED = ['https://checkout.pay.example', 'http://localhost:5180']

function apiError(status: number, code: string, details?: unknown) {
  return new PlatformApiError({ status, code: code as never, message: `${code} (test)`, requestId: 'req_test_1', details })
}

describe('allowedRedirect', () => {
  test('an address on an allowed origin is followed as the parser reads it', () => {
    expect(allowedRedirect('https://checkout.pay.example/c/session_1?x=1', ALLOWED)).toBe('https://checkout.pay.example/c/session_1?x=1')
    expect(allowedRedirect('https://CHECKOUT.pay.example:443/c', ALLOWED)).toBe('https://checkout.pay.example/c')
    expect(allowedRedirect('http://localhost:5180/api/v1/dev/billing/fake-portal?session=abc', ALLOWED)).toBe('http://localhost:5180/api/v1/dev/billing/fake-portal?session=abc')
  })

  test('another origin, scheme, port or a user name is refused (C5 tricks)', () => {
    for (const url of [
      'https://evil.example/portal',
      'http://checkout.pay.example/c',
      'https://checkout.pay.example:8443/c',
      'https://checkout.pay.example.evil.example/c',
      'https://evil.example@checkout.pay.example/c',
      'https://checkout.pay.example@evil.example/c',
      'https://user:pass@checkout.pay.example/c',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      '//evil.example/x',
      '/o/acme/settings/billing',
      'not a url',
      'http://localhost:5181/x',
    ]) {
      expect(allowedRedirect(url, ALLOWED), url).toBeNull()
    }
  })

  test('an empty list refuses everything; a bad entry in the list allows nothing (C5)', () => {
    expect(allowedRedirect('https://checkout.pay.example/c', [])).toBeNull()
    expect(allowedRedirect('https://checkout.pay.example/c', ['', 'not an origin', 'javascript:x'])).toBeNull()
    expect(normaliseOrigin(' https://pay.example/ ')).toBe('https://pay.example')
    expect(normaliseOrigin('https://u:p@pay.example')).toBeNull()
  })
})

describe('followBillingRedirect', () => {
  test('allowed: assigned once, nothing reported', () => {
    const assigned: string[] = []
    const reported: unknown[] = []
    expect(followBillingRedirect('https://checkout.pay.example/c', ALLOWED, { assign: url => assigned.push(url), report: e => reported.push(e) })).toBe(true)
    expect(assigned).toEqual(['https://checkout.pay.example/c'])
    expect(reported).toEqual([])
  })

  test('refused: not assigned, reported once, and the report never holds the address', () => {
    const assigned: string[] = []
    const reported: unknown[] = []
    expect(followBillingRedirect('https://evil.example/portal?session=SECRET123', ALLOWED, { assign: url => assigned.push(url), report: e => reported.push(e) })).toBe(false)
    expect(assigned).toEqual([])
    expect(reported).toHaveLength(1)
    expect(reported[0]).toBeInstanceOf(UnexpectedBillingRedirect)
    const report = settingsReportOf(reported[0], 'billing')
    expect(report).toEqual({ message: 'Settings page billing: UnexpectedBillingRedirect', tags: { area: 'settings', page: 'billing' }, extra: {} })
    expect(JSON.stringify(report)).not.toContain('evil.example')
    expect(JSON.stringify(report)).not.toContain('SECRET123')
    expect(words['web.settings.billing.unexpectedRedirect']).toBeString()
  })
})

describe('billingProblem', () => {
  test("PLT-16's refusals by reason", () => {
    expect(billingProblem(apiError(409, 'conflict', { reason: 'billing_disabled' }))).toEqual({ key: 'web.settings.billing.disabled', disabled: true })
    expect(billingProblem(apiError(409, 'conflict', { reason: 'plan_not_purchasable' }))).toEqual({ key: 'web.settings.billing.planNotPurchasable', hidePlan: true })
    expect(billingProblem(apiError(409, 'conflict', { reason: 'already_subscribed' }))).toEqual({ key: 'web.settings.billing.alreadySubscribed', focusManage: true })
    expect(billingProblem(apiError(409, 'conflict', { reason: 'no_customer' }))).toEqual({ key: 'web.settings.billing.noCustomer' })
    expect(billingProblem(apiError(403, 'forbidden'))).toMatchObject({ key: 'web.settings.notAllowed' })
    expect(billingProblem(apiError(500, 'internal'))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } })
    expect(words['web.settings.billing.planNotPurchasable']).toBe('This plan cannot be bought here. Contact Nexgile to change to it.')
    expect(words['web.settings.billing.alreadySubscribed']).toBe('This organisation already has a paid plan. Change it in Manage billing.')
    expect(words['web.settings.billing.disabled']).toBe('Billing for this organisation is managed by Nexgile.')
  })

  test('each status has its words', () => {
    for (const key of Object.values(BILLING_STATUS_KEYS)) expect(words[key], key).toBeString()
    expect(billingStatusKey(null)).toBe('web.settings.billing.status.none')
  })
})

describe('the return from the provider', () => {
  test('?checkout=success or cancelled, and the address without it', () => {
    expect(checkoutReturnOf('?checkout=success')).toBe('success')
    expect(checkoutReturnOf('?checkout=cancelled')).toBe('cancelled')
    expect(checkoutReturnOf('?checkout=other')).toBeNull()
    expect(checkoutReturnOf('')).toBeNull()
    expect(withoutCheckoutReturn('http://localhost:5180/o/acme/settings/billing?checkout=success#x')).toBe('/o/acme/settings/billing#x')
    expect(withoutCheckoutReturn('http://localhost:5180/o/acme/settings/billing')).toBeNull()
  })

  test('the note made before leaving: per organisation, used once, forgotten after 30 minutes', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
    rememberBillingLeave(storage, 'org-1', view({ status: null }), 1000)
    expect(readBillingLeave(storage, 'org-2', 2000)).toBeNull()
    expect(readBillingLeave(storage, 'org-1', 2000)).toEqual({ status: null, planId: 'default', cancelAtPeriodEnd: false, at: 1000 })
    expect(takeBillingLeave(storage, 'org-1', 2000)).not.toBeNull()
    expect(takeBillingLeave(storage, 'org-1', 2000)).toBeNull()
    rememberBillingLeave(storage, 'org-1', view({ status: 'active' }), 1000)
    expect(readBillingLeave(storage, 'org-1', 1000 + 31 * 60_000)).toBeNull()
    store.set('nexgile.web.billingLeave:org-1', '{not json')
    expect(readBillingLeave(storage, 'org-1', 1000)).toBeNull()
    // No storage (refused): nothing noted, nothing read, nothing thrown
    const refusing = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') }, removeItem: () => { throw new Error('denied') } }
    rememberBillingLeave(refusing, 'org-1', view({}), 1)
    expect(takeBillingLeave(refusing, 'org-1', 1)).toBeNull()
  })

  test('settled: a change from the note, or (no note) a paid status', () => {
    const before = { status: null, planId: 'default', cancelAtPeriodEnd: false, at: 0 }
    expect(billingSettled(view({ status: null }), before)).toBe(false)
    expect(billingSettled(view({ status: 'active', plan: { id: 'team-test', name: 'Team' } }), before)).toBe(true)
    expect(billingSettled(view({ status: 'active', cancelAtPeriodEnd: true }), { ...before, status: 'active' })).toBe(true)
    expect(billingSettled(view({ status: 'past_due' }), null)).toBe(false)
    expect(billingSettled(view({ status: 'trialing' }), null)).toBe(true)
  })

  test('a cancelled subscription ends, and never says that it renews', () => {
    expect(billingEnds(view({ status: 'canceled' }))).toBe(true)
    expect(billingEnds(view({ status: 'active', cancelAtPeriodEnd: true }))).toBe(true)
    expect(billingEnds(view({ status: 'active' }))).toBe(false)
    expect(billingEnds(view({ status: 'past_due' }))).toBe(false)
  })

  test('a subscription that is over ended on a day, and does not end on it', () => {
    const now = Date.parse('2027-01-02T10:00:00Z')
    const said = (over: Partial<BillingViewData>) => words[periodEndKey(view({ currentPeriodEnd: '2027-01-26T13:04:00.000Z', ...over }), now)]
    expect(said({ status: 'active' })).toBe('Renews on')
    expect(said({ status: 'active', cancelAtPeriodEnd: true })).toBe('Ends on')
    expect(said({ status: 'canceled' })).toBe('Ends on')
    expect(said({ status: 'canceled', currentPeriodEnd: '2027-01-01T13:04:00.000Z' })).toBe('Ended on')
  })

  test('after a failed payment the page says until when the plan stays, and afterwards since when it is gone', () => {
    const now = Date.parse('2027-01-02T10:00:00Z')
    const until = pastDueWords(view({ status: 'past_due', graceEndsAt: '2027-01-05T10:00:00.000Z' }), now)
    expect([words[until.key], until.on]).toEqual(['The last payment failed. Update the payment method by {{date}} to keep this plan.', '2027-01-05T10:00:00.000Z'])
    const gone = pastDueWords(view({ status: 'past_due', graceEndsAt: '2027-01-01T10:00:00.000Z' }), now)
    expect(words[gone.key]).toBe('The last payment failed, and the paid plan ended on {{date}}. Update the payment method to get it back.')
    expect(words[pastDueWords(view({ status: 'past_due' }), now).key]).toBe('The last payment failed. Update the payment method to keep this plan.')
  })

  test('the plan of a cancelled subscription can be bought again before it ends; the current one of a running one cannot', () => {
    const team = { purchasable: true, current: true }
    expect(mayChoosePlan(team, view({ status: 'canceled' }))).toBe(true)
    // Another plan of a subscription that goes on is taken in the billing portal: a checkout would be refused.
    expect((['active', 'trialing', 'past_due', 'canceled', 'incomplete', null] as const).map(status => hasSubscription({ status }))).toEqual([true, true, true, false, false, false])
    expect(mayChoosePlan(team, view({ status: 'active' }))).toBe(false)
    expect(mayChoosePlan({ purchasable: true, current: false }, view({ status: 'active' }))).toBe(true)
    expect(mayChoosePlan({ purchasable: false, current: false }, view({ status: 'canceled' }))).toBe(false)
  })

  test('C4: every 2 s; stops at the change; gives up after 30 s with no endless loop', async () => {
    let clock = 0
    const sleeps: number[] = []
    let reads = 0
    const deps = (settleAt: number | null) => ({
      read: async () => {
        reads++
        return view({ status: settleAt !== null && clock >= settleAt ? 'active' : null })
      },
      sleep: async (ms: number) => {
        sleeps.push(ms)
        clock += ms
      },
      now: () => clock,
    })
    const settled = await pollBilling(null, deps(6000))
    expect(settled.settled).toBe(true)
    expect(settled.view?.status).toBe('active')
    expect(sleeps).toEqual([2000, 2000, 2000])
    expect(reads).toBe(4)

    clock = 0
    sleeps.length = 0
    reads = 0
    const late = await pollBilling(null, deps(null))
    expect(late.settled).toBe(false)
    expect(reads).toBe(16)
    expect(clock).toBe(30_000)
    expect(sleeps.every(ms => ms === 2000)).toBe(true)

    // Cancelled when the page closes: no further read
    clock = 0
    reads = 0
    let stop = false
    const cancelled = await pollBilling(null, { ...deps(null), sleep: async ms => { clock += ms; stop = true }, cancelled: () => stop })
    expect(cancelled.settled).toBe(false)
    expect(reads).toBe(1)
  })

  test('a failed read ends the wait by throwing', async () => {
    await expect(pollBilling(null, { read: async () => { throw apiError(500, 'internal') }, sleep: async () => {}, now: () => 0 })).rejects.toBeInstanceOf(PlatformApiError)
  })

  test('each press of a plan has its own Idempotency-Key', () => {
    expect(checkoutKey(() => 'abc')).toBe('checkout-abc')
    expect(checkoutKey()).not.toBe(checkoutKey())
    expect(checkoutKey()).toMatch(/^checkout-[0-9a-f-]{36}$/)
  })
})

function view(over: Partial<BillingViewData>): BillingViewData {
  return {
    provider: 'fake',
    enabled: true,
    status: null,
    plan: { id: 'default', name: 'Default' },
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    graceEndsAt: null,
    billingEmail: 'owner@acme.test',
    allowedRedirectOrigins: ['http://localhost:5180'],
    ...over,
  }
}
