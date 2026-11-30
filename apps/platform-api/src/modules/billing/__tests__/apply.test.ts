/**
 * The billing rules of apply.ts (PLT-16 step 6): every subscription transition, the order of events, and the grace
 * period with a fake clock (a 7-day grace walked in 15-minute steps, as the billing.grace job runs).
 */
import { describe, expect, test } from 'bun:test'
import { anchorDayOf, graceAction, graceEndsAt, subscriptionTransition, type SubscriptionState } from '../apply.ts'
import type { SubscriptionStatus, SubscriptionUpdated } from '../provider.ts'

const DAY = 86_400_000
const T0 = Date.parse('2026-11-10T09:00:00.000Z')
const at = (ms: number) => new Date(ms)

function event(o: Partial<SubscriptionUpdated> & { status: SubscriptionStatus; occurredAt?: string } = { status: 'active' }): SubscriptionUpdated {
  return {
    type: 'subscription.updated',
    eventId: `evt_${Math.random().toString(36).slice(2)}`,
    occurredAt: new Date(T0).toISOString(),
    customerRef: 'cus_1',
    subscriptionRef: 'sub_1',
    priceRef: 'price_team',
    currentPeriodStart: '2026-11-10T09:00:00.000Z',
    currentPeriodEnd: '2026-12-10T09:00:00.000Z',
    cancelAtPeriodEnd: false,
    ...o,
  }
}

function state(o: Partial<SubscriptionState> = {}): SubscriptionState {
  return {
    subscriptionRef: 'sub_1',
    customerRef: 'cus_1',
    priceRef: 'price_team',
    planId: 'team',
    status: 'active',
    currentPeriodStart: at(T0),
    currentPeriodEnd: at(T0 + 30 * DAY),
    cancelAtPeriodEnd: false,
    pastDueSince: null,
    graceRemindedAt: null,
    downgradedAt: null,
    lastEventAt: at(T0),
    ...o,
  }
}

function applied(t: ReturnType<typeof subscriptionTransition>) {
  if (t.stale) throw new Error('expected an applied transition')
  return t
}

describe('anchorDayOf and graceEndsAt', () => {
  test('the period start gives the anchor day; 29, 30 and 31 become 28', () => {
    expect(['2026-11-01', '2026-11-15', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-31'].map((d) => anchorDayOf(new Date(`${d}T23:59:59Z`)))).toEqual([1, 15, 28, 28, 28, 28])
    // UTC, not the server's time zone: 00:30 UTC on the 1st is the 1st
    expect(anchorDayOf(new Date('2026-03-01T00:30:00Z'))).toBe(1)
  })
  test('the grace ends graceDays after past_due_since', () => {
    expect(graceEndsAt(at(T0), 7).toISOString()).toBe(new Date(T0 + 7 * DAY).toISOString())
    expect(graceEndsAt(at(T0), 0).getTime()).toBe(T0)
  })
})

describe('subscriptionTransition', () => {
  test('a new active subscription assigns the plan of its price, with the anchor of its period', () => {
    const t = applied(subscriptionTransition(null, event({ status: 'active', currentPeriodStart: '2026-11-30T10:00:00Z' }), 'team', at(T0), 7))
    expect(t.plan).toEqual({ kind: 'assign', planId: 'team', anchorDay: 28 })
    expect(t.notifyStart).toBe(false)
    expect(t.next).toMatchObject({ status: 'active', planId: 'team', pastDueSince: null, downgradedAt: null, graceRemindedAt: null, priceRef: 'price_team' })
    expect(t.next.lastEventAt.getTime()).toBe(T0)
  })

  test('trialing assigns the plan too; incomplete changes no plan', () => {
    expect(applied(subscriptionTransition(null, event({ status: 'trialing' }), 'team', at(T0), 7)).plan.kind).toBe('assign')
    const inc = applied(subscriptionTransition(null, event({ status: 'incomplete' }), 'team', at(T0), 7))
    expect(inc.plan).toEqual({ kind: 'none' })
    expect(inc.notifyStart).toBe(false)
  })

  test('an event older than the stored one is stale; one at the same time is applied', () => {
    const current = state({ lastEventAt: at(T0 + 60_000) })
    expect(subscriptionTransition(current, event({ status: 'past_due', occurredAt: new Date(T0).toISOString() }), 'team', at(T0 + DAY), 7)).toEqual({ stale: true })
    expect(subscriptionTransition(current, event({ status: 'past_due', occurredAt: new Date(T0 + 60_000).toISOString() }), 'team', at(T0 + DAY), 7).stale).toBe(false)
  })

  test('active, then an older past_due: stays active (the order of delivery does not matter)', () => {
    const first = applied(subscriptionTransition(null, event({ status: 'active', occurredAt: new Date(T0 + 1000).toISOString() }), 'team', at(T0 + 2000), 7))
    const second = subscriptionTransition(first.next, event({ status: 'past_due', occurredAt: new Date(T0).toISOString() }), 'team', at(T0 + 3000), 7)
    expect(second).toEqual({ stale: true })
    // and the other way round: past_due then a newer active recovers it
    const pd = applied(subscriptionTransition(null, event({ status: 'past_due', occurredAt: new Date(T0).toISOString() }), 'team', at(T0), 7))
    const back = applied(subscriptionTransition(pd.next, event({ status: 'active', occurredAt: new Date(T0 + 1000).toISOString() }), 'team', at(T0 + 1000), 7))
    expect(back.next).toMatchObject({ status: 'active', pastDueSince: null, graceRemindedAt: null })
    expect(back.plan.kind).toBe('assign')
  })

  test('entering past_due starts the grace at the event time and sends the first notice; the plan stays', () => {
    const t = applied(subscriptionTransition(state(), event({ status: 'past_due', occurredAt: new Date(T0 + DAY).toISOString() }), 'team', at(T0 + DAY + 5000), 7))
    expect(t.next.pastDueSince?.getTime()).toBe(T0 + DAY)
    expect(t.notifyStart).toBe(true)
    expect(t.plan).toEqual({ kind: 'none' })
  })

  test('past_due since a time in the future (a provider clock ahead) starts now', () => {
    const t = applied(subscriptionTransition(null, event({ status: 'past_due', occurredAt: new Date(T0 + 60_000).toISOString() }), 'team', at(T0), 7))
    expect(t.next.pastDueSince?.getTime()).toBe(T0)
  })

  test('a second past_due keeps the start of the grace and its reminder, and sends no new notice', () => {
    const current = state({ status: 'past_due', pastDueSince: at(T0), graceRemindedAt: at(T0 + 5 * DAY), lastEventAt: at(T0) })
    const t = applied(subscriptionTransition(current, event({ status: 'past_due', occurredAt: new Date(T0 + 6 * DAY).toISOString() }), 'team', at(T0 + 6 * DAY), 7))
    expect(t.next.pastDueSince?.getTime()).toBe(T0)
    expect(t.next.graceRemindedAt?.getTime()).toBe(T0 + 5 * DAY)
    expect(t.notifyStart).toBe(false)
  })

  test('past_due with a grace of 0 days downgrades at once', () => {
    const t = applied(subscriptionTransition(state(), event({ status: 'past_due' }), 'team', at(T0), 0))
    expect(t.plan).toEqual({ kind: 'downgrade', reason: 'past_due' })
    expect(t.notifyStart).toBe(true)
  })

  test('past_due arriving after its grace already ended (a late event) downgrades at once', () => {
    const t = applied(subscriptionTransition(state(), event({ status: 'past_due', occurredAt: new Date(T0).toISOString() }), 'team', at(T0 + 8 * DAY), 7))
    expect(t.plan).toEqual({ kind: 'downgrade', reason: 'past_due' })
  })

  test('recovering after a downgrade (active again) assigns the plan again and clears the downgrade', () => {
    const current = state({ status: 'past_due', pastDueSince: at(T0), downgradedAt: at(T0 + 7 * DAY), lastEventAt: at(T0) })
    const t = applied(subscriptionTransition(current, event({ status: 'active', occurredAt: new Date(T0 + 8 * DAY).toISOString() }), 'team', at(T0 + 8 * DAY), 7))
    expect(t.plan.kind).toBe('assign')
    expect(t.next.downgradedAt).toBeNull()
    // a later past_due is a new spell: a new start notice and a new grace
    const again = applied(subscriptionTransition(t.next, event({ status: 'past_due', occurredAt: new Date(T0 + 20 * DAY).toISOString() }), 'team', at(T0 + 20 * DAY), 7))
    expect(again.notifyStart).toBe(true)
    expect(again.next.pastDueSince?.getTime()).toBe(T0 + 20 * DAY)
  })

  test('canceled: the plan stays until the end of the period, and goes at once when it has passed', () => {
    const later = applied(subscriptionTransition(state(), event({ status: 'canceled', currentPeriodEnd: new Date(T0 + 10 * DAY).toISOString() }), 'team', at(T0), 7))
    expect(later.plan).toEqual({ kind: 'none' })
    const now = applied(subscriptionTransition(state(), event({ status: 'canceled', currentPeriodEnd: new Date(T0 - 1).toISOString() }), 'team', at(T0), 7))
    expect(now.plan).toEqual({ kind: 'downgrade', reason: 'canceled' })
    // canceled again after the downgrade: nothing more
    const again = applied(subscriptionTransition({ ...now.next, downgradedAt: at(T0) }, event({ status: 'canceled', occurredAt: new Date(T0 + 1000).toISOString(), currentPeriodEnd: new Date(T0 - 1).toISOString() }), 'team', at(T0 + 1000), 7))
    expect(again.plan).toEqual({ kind: 'none' })
    expect(again.next.downgradedAt?.getTime()).toBe(T0)
  })

  test('a new price moves the subscription to its plan', () => {
    const t = applied(subscriptionTransition(state(), event({ status: 'active', priceRef: 'price_big', occurredAt: new Date(T0 + 1).toISOString() }), 'big', at(T0 + 1), 7))
    expect(t.plan).toMatchObject({ kind: 'assign', planId: 'big' })
    expect(t.next).toMatchObject({ planId: 'big', priceRef: 'price_big' })
  })

  test('incomplete keeps a downgrade that happened', () => {
    const t = applied(subscriptionTransition(state({ status: 'canceled', downgradedAt: at(T0) }), event({ status: 'incomplete', occurredAt: new Date(T0 + 1).toISOString() }), 'team', at(T0 + 1), 7))
    expect(t.next.downgradedAt?.getTime()).toBe(T0)
    expect(t.plan.kind).toBe('none')
  })
})

describe('graceAction', () => {
  const pastDue = (o: Partial<SubscriptionState> = {}) => state({ status: 'past_due', pastDueSince: at(T0), ...o })

  test('7 days: nothing before day 5, the reminder on day 5 once, the downgrade on day 7', () => {
    expect(graceAction(pastDue(), at(T0), 7)).toEqual({ kind: 'none' })
    expect(graceAction(pastDue(), at(T0 + 5 * DAY - 1), 7)).toEqual({ kind: 'none' })
    expect(graceAction(pastDue(), at(T0 + 5 * DAY), 7)).toEqual({ kind: 'remind' })
    expect(graceAction(pastDue({ graceRemindedAt: at(T0 + 5 * DAY) }), at(T0 + 6 * DAY), 7)).toEqual({ kind: 'none' })
    expect(graceAction(pastDue({ graceRemindedAt: at(T0 + 5 * DAY) }), at(T0 + 7 * DAY - 1), 7)).toEqual({ kind: 'none' })
    expect(graceAction(pastDue({ graceRemindedAt: at(T0 + 5 * DAY) }), at(T0 + 7 * DAY), 7)).toEqual({ kind: 'downgrade', reason: 'past_due' })
    // the downgrade without a reminder that never ran (the job was down): still the downgrade
    expect(graceAction(pastDue(), at(T0 + 9 * DAY), 7)).toEqual({ kind: 'downgrade', reason: 'past_due' })
    expect(graceAction(pastDue({ downgradedAt: at(T0 + 7 * DAY) }), at(T0 + 9 * DAY), 7)).toEqual({ kind: 'none' })
  })

  test('a grace of 2 days or less has no reminder; 3 days reminds after 1 day', () => {
    for (const days of [0, 1, 2]) {
      for (let t = T0; t < T0 + days * DAY; t += DAY / 4) expect([days, t - T0, graceAction(pastDue(), at(t), days).kind]).toEqual([days, t - T0, 'none'])
      expect(graceAction(pastDue(), at(T0 + days * DAY), days).kind).toBe('downgrade')
    }
    expect(graceAction(pastDue(), at(T0 + DAY - 1), 3).kind).toBe('none')
    expect(graceAction(pastDue(), at(T0 + DAY), 3).kind).toBe('remind')
  })

  test('canceled goes at the end of its period; active with cancelAtPeriodEnd too; plain active never', () => {
    const end = at(T0 + 10 * DAY)
    expect(graceAction(state({ status: 'canceled', currentPeriodEnd: end }), at(T0 + 10 * DAY - 1), 7).kind).toBe('none')
    expect(graceAction(state({ status: 'canceled', currentPeriodEnd: end }), end, 7)).toEqual({ kind: 'downgrade', reason: 'canceled' })
    expect(graceAction(state({ status: 'active', cancelAtPeriodEnd: true, currentPeriodEnd: end }), end, 7)).toEqual({ kind: 'downgrade', reason: 'canceled' })
    expect(graceAction(state({ status: 'trialing', cancelAtPeriodEnd: true, currentPeriodEnd: end }), at(T0), 7).kind).toBe('none')
    expect(graceAction(state({ status: 'active', currentPeriodEnd: end }), at(T0 + 40 * DAY), 7).kind).toBe('none')
    expect(graceAction(state({ status: 'incomplete', currentPeriodEnd: end }), at(T0 + 40 * DAY), 7).kind).toBe('none')
  })

  test('the job every 15 minutes over 10 days: one reminder on day 5, one downgrade on day 7, then nothing', () => {
    let s = pastDue()
    const log: string[] = []
    for (let t = T0; t <= T0 + 10 * DAY; t += 15 * 60_000) {
      const a = graceAction(s, at(t), 7)
      if (a.kind === 'remind') {
        log.push(`remind day ${(t - T0) / DAY}`)
        s = { ...s, graceRemindedAt: at(t) }
      } else if (a.kind === 'downgrade') {
        log.push(`downgrade day ${(t - T0) / DAY}`)
        s = { ...s, downgradedAt: at(t) }
      }
    }
    expect(log).toEqual(['remind day 5', 'downgrade day 7'])
  })
})
