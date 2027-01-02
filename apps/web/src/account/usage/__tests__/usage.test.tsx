/** CTL-1 and CTL-12: what Account > Usage shows of a person's own use, which time its address names, and what its lines are called and open. */
import { describe, expect, test } from 'bun:test'
import type { OwnAsks, OwnBudgets, OwnUse as Use, OwnUsePlace } from '@nexgile/platform-client'
import { i18n, render, textOf } from '../../../specs/__tests__/fixtures'
import { after, askedOf, before, namelessWorkspace, placeHref, placeKind, placeName, spanWords, timeWords, usagePath, workspaceHref } from '../model'
import { limitedOf, OwnUse, spanOfNow } from '../OwnNow'
import { partWords } from '../../../budgets/OwnUse'
import { AsOf, Line, Lines } from '../parts'

const DAY_END = new Date(Date.UTC(2099, 0, 2)).toISOString()
const say = (key: string, values?: Record<string, string | number>) => i18n.t(key, values) as string
const own = (of: Partial<OwnBudgets> = {}): OwnBudgets => ({
  budgets: [{ id: 'b-each', scope: 'each_person', work: 'all', period: 'day', amountUsd: 25, usedUsd: 19.4, state: 'ok', resetsAt: DAY_END }],
  today: { usedUsd: 19.4, byWork: [{ work: 'chat', usedUsd: 19.4 }] },
  month: { usedUsd: 120.5, byWork: [{ work: 'chat', usedUsd: 120.5 }] },
  timeZone: 'UTC',
  ...of,
})
const place = (of: Partial<OwnUsePlace> = {}): OwnUsePlace => ({
  key: 'w-1:s-1', kind: 'chat', work: 'chat', title: 'Voucher makes the total 0.00', coordinatorOf: null, workspace: { id: 'w-1', name: 'Shop', isGone: false },
  opens: { sessionId: 's-1', threadId: null, runnerProjectId: null }, lastAt: DAY_END, hasPrice: true, usedUsd: 6.9, seconds: 90, ...of,
})
const quick = place({ key: 'work:chat', kind: 'work', title: null, workspace: null, opens: null, usedUsd: 1.3, seconds: 0 })
const thread = place({ key: 'w-1:t-9', kind: 'thread', work: 'thread', title: 'Tests under a minute', opens: { sessionId: 's-2', threadId: 't-9', runnerProjectId: 'till' }, usedUsd: 11.2, seconds: 600 })
const coordinator = place({ kind: 'thread', work: 'thread', title: null, coordinatorOf: 'till-returns', opens: { sessionId: 's-hidden', threadId: null, runnerProjectId: 'till-returns' } })
const card = (of?: Partial<OwnBudgets>, places: OwnUsePlace[] = [thread, place(), quick], asks: OwnAsks | null = null) => render(<OwnUse own={own(of)} places={places} asks={asks} orgId="o-1" orgSlug="acme-dev" onShow={() => {}} onChanged={() => {}} />)

describe('what is used and left now', () => {
  test('in the order of the drawing: how much of what, what is left and when it is new, then what it went to, the most expensive first', () => {
    const text = textOf(card())
    expect(text).toContain('Everything together Day 19.40 of 25 US dollars, 5.60 left, new on')
    expect(text).toContain('Today Tests under a minute 11.20 Voucher makes the total 0.00 6.90 Quick chats 1.30')
  })

  test('the list is that of the time that the first budget counts', () => {
    const budgets = own().budgets.map((b) => ({ ...b, period: 'week' as const }))
    expect(spanOfNow({ budgets })).toBe('week')
    expect(card({ budgets })).toContain('data-own-places="week"')
    expect(textOf(card({ budgets }))).toContain('This week Tests under a minute')
    expect(spanOfNow({ budgets: [] })).toBe('day')
  })

  test('without a limit: what was used today, and that there is none; an exception without an amount is no limit either', () => {
    const free = { id: 'b', scope: 'person' as const, work: 'all' as const, period: 'month' as const, amountUsd: null, usedUsd: 3, state: 'ok' as const, resetsAt: DAY_END }
    expect(textOf(card({ budgets: [] }))).toContain('19.40 US dollars today. There is no limit for you.')
    expect([limitedOf({ budgets: [free] }), spanOfNow({ budgets: [free] })]).toEqual([[], 'day'])
    expect(textOf(card({ budgets: [free] }))).toContain('There is no limit for you.')
    expect(textOf(card({ budgets: [], today: { usedUsd: 0, byWork: [] } }, []))).toContain('Today Nothing yet.')
  })

  test('a budget of zero: nothing is left', () => {
    const zero = { ...own().budgets[0]!, amountUsd: 0, usedUsd: 0, state: 'ended' as const }
    expect(textOf(card({ budgets: [zero] }, []))).toContain('0 of 0 US dollars, 0 left')
  })

  test('what goes on has a line of its own, so that the lines are the sum', () => {
    expect(textOf(card({ onTheWayUsd: 0.5 }, []))).toContain('Being used right now 0.50 It gets its own line when the step ends.')
    expect(textOf(card({ onTheWayUsd: 0 }))).not.toContain('right now')
  })

  test('five lines, and a way to all of them', () => {
    const many = Array.from({ length: 6 }, (_, i) => place({ key: `k${i}`, title: `Chat ${i}` }))
    expect(textOf(card({}, many))).toContain('Chat 4')
    expect(textOf(card({}, many))).not.toContain('Chat 5')
    expect(card({}, many)).toContain('data-own-more')
    expect(card({}, many.slice(1))).not.toContain('data-own-more')
  })

  test("of the organisation's budget a person learns only that it is used up", () => {
    const org = (state: 'ok' | 'ended') => ({ id: 'o', scope: 'organization' as const, work: 'automation' as const, period: 'month' as const, amountUsd: null, usedUsd: null, state, resetsAt: DAY_END })
    expect(textOf(card({ budgets: [org('ok')] }))).not.toContain('organisation')
    expect(textOf(card({ budgets: [org('ended')] }))).toContain("The organisation's budget for this month is used. It is the budget for automations; other work goes on. Nothing that costs starts until then: new on")
  })
})

describe('the part of what a chat cost that counts for the budget of whoever looks', () => {
  const use = { usedUsd: 1.5, seconds: 10, todayUsd: 0.5, monthUsd: 1.5, works: ['chat' as const], isKnown: true }
  test('how much of it, and of that today; nothing of it, when somebody else asked; no word where nothing is known of it', () => {
    expect(partWords(use, 1.5, 'en', say)).toBe('Of this, 1.50 US dollars count for your own budget, 0.50 of them today.')
    expect(partWords({ ...use, usedUsd: 0, todayUsd: 0, monthUsd: 0, works: [] }, 1.5, 'en', say)).toBe('Nothing of this counts for your own budget.')
    expect(partWords({ ...use, usedUsd: 0, todayUsd: 0, monthUsd: 0, works: [], isKnown: false }, 1.5, 'en', say)).toBeNull()
  })
})

describe('which time is shown', () => {
  const use = (of: Partial<Use>): Use => ({ period: 'month', from: '2026-12-01', to: '2026-12-31', endsAt: '2027-01-01T00:00:00.000Z', ...of }) as Use
  const now = Date.parse('2026-12-31T08:00:00Z')

  test('the address says it, and what makes no sense in it is the month that goes on', () => {
    expect(askedOf('?space=acme-dev&period=day&at=2026-12-24')).toEqual({ space: 'acme-dev', period: 'day', at: '2026-12-24' })
    for (const search of ['', '?period=year&at=yesterday', '?at=2026-13-40', '?at=2026-12-24T00:00']) expect(askedOf(search)).toEqual({ space: null, period: 'month', at: null })
    expect(usagePath({ space: null, period: 'month', at: null })).toBe('/account/usage')
    for (const asked of [{ space: 'a', period: 'week' as const, at: '2026-12-24' }, { space: null, period: 'day' as const, at: null }]) expect(askedOf(new URL(usagePath(asked), 'http://x').search)).toEqual(asked)
  })

  test('earlier until nothing is kept any more, later until now', () => {
    expect([before(use({}), now, 400), after(use({}), now)]).toEqual(['2026-11-30', null])
    expect(after(use({ from: '2026-11-01', to: '2026-11-30', endsAt: '2026-12-01T00:00:00.000Z' }), now)).toBe('2026-12-01')
    expect(before(use({ from: '2025-11-26' }), now, 400)).toBeNull()
    expect(before(use({ from: '2025-11-28' }), now, 400)).toBe('2025-11-27')
  })

  test('its name', () => {
    expect(spanWords(use({}), '2026-12-31', 'en', say)).toBe('December 2026')
    expect(spanWords(use({ period: 'day', from: '2026-12-24', to: '2026-12-24' }), '2026-12-31', 'en', say)).toContain('24')
    expect(spanWords(use({ period: 'week', from: '2026-12-28', to: '2027-01-03' }), '2026-12-31', 'en', say)).toMatch(/28.* to .*3.*2027/)
  })
})

describe('the lines', () => {
  test('how long agents worked', () => {
    expect([0, 20, 90, 3599, 3600, 11_100].map((s) => timeWords(s, say))).toEqual([null, 'under a minute', '2 min', '1 h 00 min', '1 h 00 min', '3 h 05 min'])
  })

  test('each has a name, also what nobody named; a kind of work is named after itself', () => {
    expect(placeName(place(), say)).toBe('Voucher makes the total 0.00')
    expect(placeName(place({ title: null }), say)).toBe('A chat without a name')
    expect(placeName(place({ title: null, kind: 'thread' }), say)).toBe('A thread without a name')
    expect(placeName(coordinator, say)).toBe('Coordinator of till-returns')
    expect(placeName(quick, say)).toBe('Quick chats')
    expect(placeName({ ...quick, work: 'transcription' }, say)).toBe('Dictation')
    expect([placeKind(place(), say), placeKind(thread, say), placeKind(place({ work: 'automation' }), say), placeKind(quick, say)]).toEqual(['Chat', 'Thread', 'Automations', null])
  })

  test('a workspace of somebody else, where a chat was shared to write in, has no name and no way there; one that is gone says so', () => {
    const [others, gone] = [{ id: 'w-2', name: null, isGone: false, isRest: false, usedUsd: 1, seconds: 0 }, { id: 'w-3', name: null, isGone: true, isRest: false, usedUsd: 1, seconds: 0 }]
    expect([namelessWorkspace(others, say), workspaceHref(others, 'acme')]).toEqual(["Somebody else's workspace", null])
    expect([namelessWorkspace(gone, say), workspaceHref(gone, 'acme')]).toEqual(['A deleted workspace', null])
    expect(workspaceHref({ ...others, name: 'Shop' }, 'acme')).toContain('w-2')
  })

  test('a chat opens as itself, a thread beside its project; what cannot be opened has no link', () => {
    expect(placeHref(place(), 'acme-dev')).toContain('w-1?route=')
    expect(decodeURIComponent(placeHref(place(), 'acme-dev')!)).toContain('s-1')
    expect(decodeURIComponent(placeHref(thread, 'acme-dev')!)).toContain('projects/project/till&thread=t-9')
    expect(decodeURIComponent(placeHref({ ...thread, opens: { ...thread.opens!, runnerProjectId: null } }, 'acme-dev')!)).toContain('s-2')
    // the coordinator has a chat that nobody sees: its line opens the one of its workstream
    expect(decodeURIComponent(placeHref(coordinator, 'acme-dev')!)).toEndWith('?route=projects/project/till-returns')
    expect(placeHref(place({ opens: null }), 'acme-dev')).toBeNull()
    expect(placeHref(quick, 'acme-dev')).toBeNull()
    const workspace = { id: 'w-1', name: 'Shop', isGone: false, isRest: false, usedUsd: 1, seconds: 0 }
    expect(workspaceHref(workspace, 'acme-dev')).toContain('w-1')
    expect([workspaceHref({ ...workspace, isGone: true }, 'acme-dev'), workspaceHref({ ...workspace, id: null }, 'acme-dev')]).toEqual([null, null])
  })

  test('a name is shown as it was typed, whole: markup, umlauts, letters from right to left, 200 of them', () => {
    const line = (name: string) => render(<Line line={{ key: 'k', name, isTyped: true, usedUsd: 1, seconds: 0 }} />)
    expect(line('<b>Jörg</b> 🚀')).toContain('&lt;b&gt;Jörg&lt;/b&gt; 🚀')
    expect(line('مريم')).toContain('dir="auto"')
    expect(textOf(line('n'.repeat(200)))).toContain('n'.repeat(200))
  })

  test('the first six, and all of them on a press; the bar is the part of the sum, and nothing is wider than all of it', () => {
    const lines = Array.from({ length: 8 }, (_, i) => ({ key: `k${i}`, name: `Model ${i}`, usedUsd: i === 0 ? 10 : 0, seconds: 0 }))
    const markup = render(<Lines title="By model" name="model" lines={lines} of={5} />)
    expect(markup.match(/data-use-line/g)).toHaveLength(6)
    expect(textOf(markup)).toContain('Show all 8')
    expect(markup).toContain('width:100%')
    expect(render(<Lines title="By model" name="model" lines={lines.slice(1, 2)} of={0} />)).toContain('width:0%')
  })

  test('numbers that could not be read again are not zero: they say of when they are', () => {
    expect(textOf(render(<AsOf time="9:40" isLate={false} onRetry={() => {}} />))).toBe('As of 9:40')
    expect(textOf(render(<AsOf time="9:40" isLate onRetry={() => {}} />))).toBe('These numbers are as of 9:40. The newest ones could not be read. Retry')
  })
})
