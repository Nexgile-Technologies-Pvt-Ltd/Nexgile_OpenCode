/**
 * Asking for more of a budget against PostgreSQL (CTL-2, docs/cloud/budgets.md, "Asking for more"): who asks and who is asked, yes, less and no, that a yes ends
 * with its day and its period, that nobody decides about themselves, two who decide at once, whoever is on holiday, the rule without anybody, what is told and
 * logged, and what is deleted and exported with a person. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type AskForMoreBody, BUDGET_ASK_LIMITS } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { FIRST_ALONE_MS } from '../asks.ts'
import { ownUsePart } from '../privacy.ts'
import { runUsageRetention } from '../reconcile.ts'
import { budgetWorld, DAY, HOUR, micro, NOON, type BudgetWorld } from './budget-world.ts'

let s: BudgetWorld
let [owner, admin, eddie, victor, mia, lena] = [] as unknown as [Person, Person, Person, Person, Person, Person]
beforeAll(async () => {
  s = await budgetWorld('ask')
  ;({ owner, admin, editor: eddie, viewer: victor } = s.ctx.members.A)
  mia = await s.member('Mia Member')
  lena = await s.member('Lena Lead')
})
afterAll(() => s?.w.close())
beforeEach(() => s.empty())

const reasonOf = (a: { status: number; body: any }) => [a.status, a.body.error?.details?.reason ?? a.body.error?.details?.[0]?.path ?? a.body.error?.code]
const answer = (who: Person, id: string, body: unknown) => s.call(who, 'POST', `/requests/${id}/answer`, body)
const yes = async (who: Person, id: string, amountUsd: number) => s.ok(who, 'POST', `/requests/${id}/answer`, { answer: 'yes', amountUsd })
const EVERYBODY = { scope: 'each_person', period: 'day', amountUsd: 25 } as const
/** Mobile shares 10 US dollars a day, Lena looks after it, and Mia used them. */
async function mobileAtItsEnd(amountUsd = 10): Promise<{ group: string; about: Partial<AskForMoreBody> }> {
  const group = await s.group('Mobile', [mia, eddie])
  await s.setGroup(group, { share: 'shared', period: 'day', amountUsd, ownerId: lena.userId })
  await s.use(mia, amountUsd)
  return { group, about: { scope: 'group', groupId: group } }
}

describe('asking', () => {
  test('at the end of a budget: amount, until when, why; whoever manages budgets reads it, says less, and the person goes on at once until it is used again', async () => {
    await s.set(EVERYBODY)
    await s.use(mia, 25)
    expect(await s.end(mia)).toMatchObject({ scope: 'person' })
    const before = await s.asks(mia)
    expect(before).toMatchObject({ asks: [], today: '2026-10-14', timeZone: 'Europe/Berlin', budgets: [{ scope: 'person', group: null, work: 'all', period: 'day', amountUsd: 25, state: 'ended', lastDay: '2026-10-14', canAsk: true, atOnceUsd: null, waiting: null }] })
    expect(before.budgets[0]!.decides).toHaveLength(2)
    const asked = await s.ask(mia, { amountUsd: 40, reason: '  The release is tonight.\nReally. ' })
    expect(asked).toMatchObject({ user: { id: mia.userId, name: 'Mia Member' }, amountUsd: 40, untilDay: '2026-10-14', until: '2026-10-14T22:00:00.000Z', reason: 'The release is tonight.\nReally.', state: 'waiting', grantedUsd: null, byRule: false, answeredBy: null, isOver: false })
    expect((await s.asks(mia)).budgets[0]!.waiting).toBe(asked.id)
    // asking alone gives nothing
    expect(await s.end(mia)).not.toBeNull()
    expect(await s.requests(admin)).toMatchObject([{ id: asked.id, mayAnswer: true, first: null, budget: { amountUsd: 25, raisedUsd: 0, usedUsd: 25, state: 'ended' } }])
    const shop = await s.workspace(mia)
    expect(await s.purse(shop, mia)).toMatchObject({ state: 'ended' })
    const { version } = (await s.state())!
    const said = await yes(admin, asked.id, 10)
    expect(said).toMatchObject({ stillEnded: null, request: { state: 'granted', grantedUsd: 10, answeredBy: { id: admin.userId }, budget: { amountUsd: 35, raisedUsd: 10, usedUsd: 25, state: 'ok' } } })
    // runners hear that something changed, and the next question is answered
    expect((await s.state())!.version).toBeGreaterThan(version)
    expect(await s.end(mia)).toBeNull()
    expect(await s.purse(shop, mia)).toMatchObject({ state: 'granted' })
    await s.use(mia, 10)
    expect(await s.end(mia)).toMatchObject({ scope: 'person', amountUsd: 35 })
    // reached again: they may ask again
    const again = await s.ask(mia, { amountUsd: 5 })
    await yes(owner, again.id, 5)
    expect(await s.end(mia)).toBeNull()
    expect((await s.asks(mia)).budgets[0]).toMatchObject({ amountUsd: 40, waiting: null })
    expect((await s.log()).filter((e) => e.action.startsWith('budgets.raise')).map((e) => [e.action, e.actor_id, e.details])).toEqual([
      ['budgets.raise_asked', mia.userId, { scope: 'person', work: 'all', period: 'day', until: '2026-10-14T22:00:00.000Z', request_id: asked.id, amount_usd: 40 }],
      ['budgets.raise_granted', admin.userId, { scope: 'person', work: 'all', period: 'day', until: '2026-10-14T22:00:00.000Z', request_id: asked.id, user_id: mia.userId, asked_usd: 40, amount_usd: 10, by_rule: false }],
      ['budgets.raise_asked', mia.userId, { scope: 'person', work: 'all', period: 'day', until: '2026-10-14T22:00:00.000Z', request_id: again.id, amount_usd: 5 }],
      ['budgets.raise_granted', owner.userId, { scope: 'person', work: 'all', period: 'day', until: '2026-10-14T22:00:00.000Z', request_id: again.id, user_id: mia.userId, asked_usd: 5, amount_usd: 5, by_rule: false }],
    ])
    // why somebody asked is for whoever decides: it stands in no notice and not in the log
    const written = await s.w.t.admin`select (select string_agg(payload::text, ' ') from notifications) as notices, (select string_agg(details::text, ' ') from audit_events) as log`
    expect(JSON.stringify(written)).not.toContain('release')
  })

  test('no: nothing changes, the person hears it, and may ask again', async () => {
    await s.set(EVERYBODY)
    await s.use(mia, 25)
    const { id } = await s.ask(mia)
    expect((await s.ok(admin, 'POST', `/requests/${id}/answer`, { answer: 'no' }))).toMatchObject({ stillEnded: null, request: { state: 'refused', grantedUsd: null } })
    expect(await s.end(mia)).not.toBeNull()
    expect((await s.told(mia)).at(-1)).toMatchObject({ type: 'budget.request_answered', payload: { answer: 'no', askedUsd: 20, grantedUsd: null } })
    s.w.clock.now += 11_000
    await s.ask(mia)
    expect((await s.log()).map((e) => e.action)).toContain('budgets.raise_refused')
  })

  test('what is no request is refused with its place; a group that somebody is not in, and a budget that is not there, have nothing to raise', async () => {
    await s.set(EVERYBODY)
    const { group } = await mobileAtItsEnd()
    const good = { scope: 'person', work: 'all', period: 'day', amountUsd: 20, untilDay: '2026-10-14', reason: '' }
    for (const [over, found] of [
      [{ scope: 'each_person' }, [400, 'body.scope']], [{ scope: 'group' }, [400, 'body.groupId']], [{ groupId: group }, [400, 'body.groupId']], [{ work: 'games' }, [400, 'body.work']], [{ period: undefined }, [400, 'body.period']],
      [{ amountUsd: 0 }, [400, 'body.amountUsd']], [{ amountUsd: -5 }, [400, 'body.amountUsd']], [{ amountUsd: 1e9 }, [400, 'body.amountUsd']], [{ untilDay: '14.10.2026' }, [400, 'body.untilDay']], [{ untilDay: '2026-02-30' }, [400, 'body.untilDay']],
      [{ untilDay: '2026-10-13' }, [400, 'body.untilDay']], [{ untilDay: '2026-10-15' }, [400, 'body.untilDay']], [{ reason: 'x'.repeat(BUDGET_ASK_LIMITS.reason + 1) }, [400, 'body.reason']], [{ for: 'me' }, [400, 'body.for']],
      [{ period: 'month' }, [409, 'no_such_budget']], [{ work: 'review' }, [409, 'no_such_budget']], [{ scope: 'organization' }, [409, 'no_such_budget']], [{ scope: 'group', groupId: Bun.randomUUIDv7() }, [409, 'no_such_budget']],
    ] as const) {
      s.nextMinute()
      expect([over, reasonOf(await s.call(mia, 'POST', '/requests', { ...good, ...over }))]).toEqual([over, [...found]] as never)
    }
    // Lena looks after the group, and is not in it
    expect(reasonOf(await s.call(lena, 'POST', '/requests', { ...good, scope: 'group', groupId: group }))).toEqual([409, 'no_such_budget'])
    const { id } = await s.ask(mia)
    for (const [body, at] of [[{ answer: 'maybe' }, 'body.answer'], [{ answer: 'yes' }, 'body.amountUsd'], [{ answer: 'yes', amountUsd: 0 }, 'body.amountUsd'], [{ answer: 'yes', amountUsd: 20.01 }, 'body.amountUsd'], [{ answer: 'no', amountUsd: 3 }, 'body.amountUsd']] as const) {
      expect([body, reasonOf(await answer(admin, id, body))]).toEqual([body, [400, at]] as never)
    }
    expect((await s.requests(admin))[0]!.state).toBe('waiting')
    expect((await answer(admin, Bun.randomUUIDv7(), { answer: 'no' })).status).toBe(404)
  })

  test('pressed twice, also at the same moment, is one request; another one for the same budget waits for the answer', async () => {
    await s.set(EVERYBODY)
    const body = { scope: 'person', work: 'all', period: 'day', amountUsd: 20, untilDay: '2026-10-14', reason: 'Tonight' }
    const both = await Promise.all([1, 2, 3].map(() => s.call(mia, 'POST', '/requests', body)))
    expect(both.map((a) => a.status)).toEqual([200, 200, 200])
    expect(new Set(both.map((a) => a.body.ask.id)).size).toBe(1)
    expect((await s.told(admin)).length).toBe(1)
    expect((await s.log()).filter((e) => e.action === 'budgets.raise_asked')).toHaveLength(1)
    const other = await s.call(mia, 'POST', '/requests', { ...body, amountUsd: 30 })
    expect([reasonOf(other), other.body.error.details.requestId]).toEqual([[409, 'asked_already'], both[0]!.body.ask.id])
    // taken back, once; then nobody can answer it
    const { id } = both[0]!.body.ask
    expect((await s.call(victor, 'DELETE', `/requests/${id}`)).status).toBe(404)
    expect((await s.call(admin, 'DELETE', `/requests/${id}`)).status).toBe(404)
    expect((await s.call(mia, 'DELETE', `/requests/${id}`)).status).toBe(204)
    expect(reasonOf(await s.call(mia, 'DELETE', `/requests/${id}`))).toEqual([409, 'answered_already'])
    expect(reasonOf(await answer(admin, id, { answer: 'no' }))).toEqual([409, 'answered_already'])
    expect(await s.requests(admin)).toEqual([])
    expect((await s.asks(mia)).asks).toMatchObject([{ id, state: 'withdrawn', answeredBy: null }])
  })
})

describe('until when', () => {
  test('a yes for October does not hold in November, whatever month the budget is for', async () => {
    await s.set({ scope: 'each_person', period: 'month', amountUsd: 100 })
    s.w.clock.now = Date.parse('2026-10-30T10:00:00Z')
    await s.use(mia, 100)
    const { id } = await s.ask(mia, { period: 'month', amountUsd: 50, untilDay: '2026-10-31' })
    expect(reasonOf(await s.call(mia, 'POST', '/requests', { scope: 'person', work: 'all', period: 'month', amountUsd: 50, untilDay: '2026-11-01', reason: '' }))).toEqual([400, 'body.untilDay'])
    await yes(admin, id, 50)
    await s.use(mia, 49)
    expect(await s.end(mia)).toBeNull()
    // the last second of October in Berlin, and the first one of November
    s.w.clock.now = Date.parse('2026-10-31T22:59:59Z')
    expect((await s.asks(mia)).budgets[0]).toMatchObject({ amountUsd: 150, lastDay: '2026-10-31' })
    s.w.clock.now = Date.parse('2026-10-31T23:00:00Z')
    expect((await s.asks(mia)).budgets[0]).toMatchObject({ amountUsd: 100, state: 'ok', lastDay: '2026-11-30' })
    await s.use(mia, 100)
    expect(await s.end(mia)).toMatchObject({ amountUsd: 100 })
    expect((await s.asks(mia)).asks[0]).toMatchObject({ isOver: true, state: 'granted' })
  })

  test('a day in the middle of the month: from the next day on the budget is what it was, and runners ask again', async () => {
    await s.set({ scope: 'each_person', period: 'month', amountUsd: 100 })
    await s.use(mia, 100)
    await yes(admin, (await s.ask(mia, { period: 'month', amountUsd: 50, untilDay: '2026-10-16' })).id, 50)
    s.w.clock.now = Date.parse('2026-10-16T21:59:00Z')
    expect(await s.end(mia)).toBeNull()
    expect(await s.minute()).toMatchObject({ over: 0 })
    const { version } = (await s.state())!
    s.w.clock.now = Date.parse('2026-10-16T22:00:00Z')
    expect(await s.end(mia)).toMatchObject({ amountUsd: 100 })
    expect(await s.minute()).toMatchObject({ over: 1 })
    expect((await s.state())!.version).toBe(version + 1)
    expect(await s.minute()).toMatchObject({ over: 0 })
  })

  test('nobody answers after its time; two that hold at once add up', async () => {
    await s.set({ scope: 'each_person', period: 'month', amountUsd: 100 })
    const late = await s.ask(mia, { period: 'month', amountUsd: 50, untilDay: '2026-10-14' })
    s.w.clock.now = Date.parse('2026-10-14T22:00:00Z')
    expect(reasonOf(await answer(admin, late.id, { answer: 'yes', amountUsd: 50 }))).toEqual([409, 'over'])
    expect(await s.requests(admin)).toMatchObject([{ id: late.id, isOver: true, state: 'waiting' }])
    for (const amountUsd of [10, 5]) {
      await yes(admin, (await s.ask(mia, { period: 'month', amountUsd, untilDay: '2026-10-20' })).id, amountUsd)
      s.w.clock.now += 11_000
    }
    expect((await s.asks(mia)).budgets[0]!.amountUsd).toBe(115)
  })
})

describe('who decides', () => {
  test('whoever looks after the budget of the group is asked first, whatever their role; managers read it and may answer; nobody else does', async () => {
    const { about } = await mobileAtItsEnd()
    expect((await s.asks(mia)).budgets.find((b) => b.scope === 'group')).toMatchObject({ amountUsd: 10, state: 'ended', decides: ['Lena Lead'], canAsk: true, atOnceUsd: null })
    const { id } = await s.ask(mia, about)
    expect((await s.told(lena)).at(-1)).toMatchObject({ type: 'budget.request', payload: { name: 'Mia Member', group: 'Mobile', amountUsd: 20, isLate: false } })
    expect(await s.told(admin)).toEqual([])
    expect(await s.requests(lena)).toMatchObject([{ id, mayAnswer: true, first: { id: lena.userId } }])
    expect(await s.requests(admin)).toMatchObject([{ id, mayAnswer: true, first: { id: lena.userId, name: 'Lena Lead' } }])
    // a colleague in the same group, a viewer, and another organisation
    for (const who of [eddie, victor]) {
      expect(await s.requests(who)).toEqual([])
      expect((await answer(who, id, { answer: 'yes', amountUsd: 20 })).status).toBe(404)
    }
    const other = s.ctx.members.B.owner
    expect((await s.call(other, 'POST', `/requests/${id}/answer`, { answer: 'yes', amountUsd: 20 })).status).toBe(404)
    expect((await s.call(other, 'POST', `/requests/${id}/answer`, { answer: 'yes', amountUsd: 20 }, s.B)).status).toBe(404)
    expect((await s.call(other, 'DELETE', `/requests/${id}`, undefined, s.B)).status).toBe(404)
    await yes(lena, id, 15)
    // it holds for all of the group
    for (const who of [mia, eddie]) expect(await s.end(who)).toBeNull()
    expect((await s.groups()).items[0]).toMatchObject({ amountUsd: 10, raisedUsd: 15, usedUsd: 10, state: 'ok' })
    expect((await s.told(mia)).at(-1)).toMatchObject({ type: 'budget.request_answered', payload: { answer: 'less', askedUsd: 20, grantedUsd: 15 } })
  })

  test('nobody decides about their own request, also not through another role or a group that they look after', async () => {
    await s.set(EVERYBODY)
    const own = await s.ask(admin)
    expect(reasonOf(await answer(admin, own.id, { answer: 'yes', amountUsd: 1 }))).toEqual([403, 'own_request'])
    expect(await s.requests(admin)).toMatchObject([{ id: own.id, mayAnswer: false }])
    expect((await s.told(owner)).length).toBe(1)
    expect(await s.told(admin)).toEqual([])
    await yes(owner, own.id, 1)
    // Lena looks after the group, and is in it
    const group = await s.group('Release', [lena])
    await s.setGroup(group, { share: 'shared', period: 'day', amountUsd: 5, ownerId: lena.userId })
    const hers = await s.ask(lena, { scope: 'group', groupId: group })
    expect(hers).toMatchObject({ state: 'waiting' })
    expect(await s.requests(admin)).toMatchObject([{ id: hers.id, first: null }, {}])
    expect((await s.told(admin)).map((n) => n.type)).toEqual(['budget.request_answered', 'budget.request'])
    expect(reasonOf(await answer(lena, hers.id, { answer: 'yes', amountUsd: 1 }))).toEqual([403, 'own_request'])
  })

  test('where nobody else could decide, nobody is asked', async () => {
    const [grace] = [s.ctx.members.B.owner]
    await s.w.t.admin`update memberships set role = 'editor' where org_id = ${s.B} and user_id = ${s.ctx.members.B.admin.userId}`
    try {
      await s.ok(grace, 'POST', '', { ...EVERYBODY }, s.B)
      expect((await s.ok(grace, 'GET', '/mine/asks', undefined, s.B)).budgets).toMatchObject([{ canAsk: false, decides: [] }])
      expect(reasonOf(await s.call(grace, 'POST', '/requests', { scope: 'person', work: 'all', period: 'day', amountUsd: 1, untilDay: '2026-10-14', reason: '' }, s.B))).toEqual([409, 'nobody_decides'])
    } finally {
      await s.w.t.admin`update memberships set role = 'admin' where org_id = ${s.B} and user_id = ${s.ctx.members.B.admin.userId}`
    }
  })

  test('two decide at once: the first one counts, the second one reads what was said, and it is raised once', async () => {
    await s.set(EVERYBODY)
    const { id } = await s.ask(mia)
    const both = await Promise.all([answer(admin, id, { answer: 'yes', amountUsd: 20 }), answer(owner, id, { answer: 'yes', amountUsd: 5 })])
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    const [first, second] = both[0]!.status === 200 ? both : [both[1]!, both[0]!]
    expect(second!.body.error.details).toMatchObject({ reason: 'answered_already', request: { id, state: 'granted', grantedUsd: first!.body.request.grantedUsd, answeredBy: first!.body.request.answeredBy } })
    expect((await s.asks(mia)).budgets[0]!.amountUsd).toBe(25 + first!.body.request.grantedUsd)
    expect((await s.log()).filter((e) => e.action === 'budgets.raise_granted')).toHaveLength(1)
    expect((await s.told(mia)).filter((n) => n.type === 'budget.request_answered')).toHaveLength(1)
  })

  test('whoever is asked first does not answer for a day: the others are asked too, once; for something of today it is half of the time that is left', async () => {
    const group = await s.group('Mobile', [mia])
    await s.setGroup(group, { share: 'shared', period: 'month', amountUsd: 10, ownerId: lena.userId })
    const { id } = await s.ask(mia, { scope: 'group', groupId: group, period: 'month', untilDay: '2026-10-31' })
    s.w.clock.now = NOON + FIRST_ALONE_MS - 60_000
    expect(await s.minute()).toMatchObject({ told: 0 })
    s.w.clock.now = NOON + FIRST_ALONE_MS
    // two copies of the service at the same moment
    const [one, two] = await Promise.all([s.minute(), s.minute()])
    expect(one.told + two.told).toBe(1)
    for (const who of [admin, owner]) expect(await s.told(who)).toMatchObject([{ type: 'budget.request', payload: { requestId: id, isLate: true } }])
    expect((await s.told(lena)).filter((n) => n.type === 'budget.request')).toHaveLength(1)
    expect(await s.requests(admin)).toMatchObject([{ id, first: null }])
    await s.minute()
    expect(await s.told(admin)).toHaveLength(1)
    // until tonight in Berlin it is 12 hours: after 6 of them
    const web = await s.group('Web', [eddie])
    await s.setGroup(web, { share: 'shared', period: 'day', amountUsd: 10, ownerId: lena.userId })
    s.w.clock.now = NOON + 2 * DAY
    await s.ask(eddie, { scope: 'group', groupId: web, untilDay: '2026-10-16' })
    s.w.clock.now += 6 * HOUR - 60_000
    expect(await s.minute()).toMatchObject({ told: 0 })
    s.w.clock.now += 60_000
    expect(await s.minute()).toMatchObject({ told: 1 })
  })

  test('on holiday, with somebody who stands in for everything: the others are asked at once; whoever left, or does not look after it any more, is no reason to wait', async () => {
    const { about } = await mobileAtItsEnd()
    await s.w.t.admin`insert into person_deputies (org_id, id, user_id, deputy_user_id, starts_on, ends_on, time_zone, starts_at, ends_at)
      values (${s.A}, ${Bun.randomUUIDv7()}, ${lena.userId}, ${victor.userId}, '2026-10-13', '2026-10-15', 'Europe/Berlin', ${new Date(NOON - DAY)}, ${new Date(NOON + DAY)})`
    const { id } = await s.ask(mia, about)
    expect((await s.told(admin)).map((n) => n.type)).toEqual(['budget.request'])
    // Lena may answer all the same
    await yes(lena, id, 5)
    await s.w.t.admin`delete from person_deputies`
    s.w.clock.now += 11_000
    await s.ask(mia, about)
    const [budget] = (await s.groups()).items
    await s.ok(admin, 'PATCH', `/groups/${budget!.id}`, { expectedVersion: budget!.version, ownerId: victor.userId })
    expect(await s.minute()).toMatchObject({ told: 1 })
    expect((await s.told(victor)).map((n) => n.type)).toEqual(['budget.request'])
    expect(await s.requests(lena)).toEqual([])
  })

  test('whoever loses the right to manage budgets, or leaves, answers nothing from then on; the request of somebody who left is not there', async () => {
    await s.set(EVERYBODY)
    const second = await s.member('Second Admin', 'admin')
    const { id } = await s.ask(mia)
    await s.w.t.admin`update memberships set role = 'editor' where org_id = ${s.A} and user_id = ${second.userId}`
    expect((await answer(second, id, { answer: 'yes', amountUsd: 20 })).status).toBe(404)
    await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${second.userId}`
    expect((await answer(second, id, { answer: 'yes', amountUsd: 20 })).status).toBe(404)
    const guest = await s.member('Leaves Soon')
    const theirs = await s.ask(guest)
    expect(await s.requests(admin)).toHaveLength(2)
    await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${guest.userId}`
    expect((await s.requests(admin)).map((r) => r.id)).toEqual([id])
    expect((await answer(admin, theirs.id, { answer: 'yes', amountUsd: 20 })).status).toBe(404)
  })

  test('a yes that is not enough says whose budget is still at its end', async () => {
    const { about } = await mobileAtItsEnd()
    await s.set({ scope: 'organization', period: 'day', amountUsd: 10 })
    expect((await s.asks(mia)).budgets.map((b) => [b.scope, b.amountUsd])).toEqual(expect.arrayContaining([['group', 10], ['organization', null]]))
    const { id } = await s.ask(mia, about)
    expect(await yes(lena, id, 20)).toMatchObject({ stillEnded: 'organization' })
    const more = await s.ask(mia, { scope: 'organization' })
    // whoever looks after a group decides about nothing of the organisation
    expect((await answer(lena, more.id, { answer: 'yes', amountUsd: 20 })).status).toBe(404)
    expect(await yes(admin, more.id, 20)).toMatchObject({ stillEnded: null })
  })

  test('that the budget of the organisation comes near its end is for whoever may see what it used: the others hear of the end alone', async () => {
    await s.set(EVERYBODY)
    await s.set({ scope: 'organization', period: 'day', amountUsd: 30 })
    const states = async () => Object.fromEntries((await s.asks(mia)).budgets.map((b) => [b.scope, b.state]))
    await s.use(mia, 24)
    await s.use(eddie, 3)
    // their own warning is theirs, that of the organisation is not
    expect(await states()).toEqual({ person: 'warned', organization: 'ok' })
    await s.use(eddie, 3)
    expect(await states()).toEqual({ person: 'warned', organization: 'ended' })
  })
})

describe('the rule: an amount once a week without asking anybody', () => {
  test('at once, once from Monday to Sunday, for the own budget; more than that, and everything else, is asked', async () => {
    expect(await s.ok(admin, 'GET', '/rule')).toEqual({ on: false, amountUsd: 20 })
    await s.set(EVERYBODY)
    await s.use(mia, 25)
    expect(await s.ok(admin, 'PUT', '/rule', { on: true })).toEqual({ on: true, amountUsd: 20 })
    expect(await s.ok(admin, 'PUT', '/rule', { on: true, amountUsd: 15 })).toEqual({ on: true, amountUsd: 15 })
    await s.ok(admin, 'PUT', '/rule', { on: true, amountUsd: 15 })
    expect((await s.log()).filter((e) => e.action === 'budgets.rule_changed').map((e) => e.details)).toEqual([{ from: { on: false, amount_usd: 20 }, to: { on: true, amount_usd: 20 } }, { from: { on: true, amount_usd: 20 }, to: { on: true, amount_usd: 15 } }])
    expect((await s.asks(mia)).budgets[0]).toMatchObject({ atOnceUsd: 15 })
    const got = await Promise.all([1, 2].map(() => s.ask(mia, { amountUsd: 15, reason: '' })))
    expect(new Set(got.map((g) => g.id)).size).toBe(1)
    expect(got[0]).toMatchObject({ state: 'granted', grantedUsd: 15, byRule: true, answeredBy: null })
    expect(await s.end(mia)).toBeNull()
    for (const who of [admin, owner]) expect(await s.told(who)).toEqual([])
    expect((await s.log()).at(-1)).toMatchObject({ action: 'budgets.raise_granted', actor_id: mia.userId, details: { by_rule: true, amount_usd: 15 } })
    // on Sunday not again, on Monday again
    s.w.clock.now = Date.parse('2026-10-18T10:00:00Z')
    expect((await s.asks(mia)).budgets[0]).toMatchObject({ atOnceUsd: null })
    expect(await s.ask(mia, { amountUsd: 15, untilDay: '2026-10-18' })).toMatchObject({ state: 'waiting' })
    s.w.clock.now = Date.parse('2026-10-19T10:00:00Z')
    expect((await s.asks(mia)).budgets[0]).toMatchObject({ atOnceUsd: 15 })
    expect(await s.ask(mia, { amountUsd: 15.01, untilDay: '2026-10-19' })).toMatchObject({ state: 'waiting' })
  })

  test('runners hear of it like of a yes, and the budget warns and ends once more', async () => {
    await s.ok(admin, 'PUT', '/rule', { on: true })
    await s.set(EVERYBODY)
    await s.use(mia, 25)
    const heard = async () => (await s.told(mia)).map((n) => n.payload.mark)
    expect(await heard()).toEqual(['end'])
    const { version } = (await s.state())!
    expect(await s.ask(mia, { amountUsd: 20 })).toMatchObject({ state: 'granted', byRule: true })
    expect((await s.state())!.version).toBeGreaterThan(version)
    await s.use(mia, 12)
    expect(await heard()).toEqual(['end', 'warning'])
    await s.use(mia, 8)
    expect(await heard()).toEqual(['end', 'warning', 'end'])
  })

  test('not of what a group shares, not of the organisation, and not where somebody set nothing', async () => {
    await s.ok(admin, 'PUT', '/rule', { on: true })
    const { about } = await mobileAtItsEnd()
    await s.set({ scope: 'organization', period: 'day', amountUsd: 10 })
    await s.set({ scope: 'person', userId: mia.userId, period: 'day', amountUsd: 0 })
    expect((await s.asks(mia)).budgets.map((b) => b.atOnceUsd)).toEqual([null, null, null])
    for (const body of [about, { scope: 'organization' as const }, {}]) expect(await s.ask(mia, { ...body, amountUsd: 1 })).toMatchObject({ state: 'waiting', byRule: false })
    for (const body of [{ on: 'yes' }, {}, { on: true, amountUsd: 0 }, { on: true, amountUsd: -1 }]) expect((await s.call(admin, 'PUT', '/rule', body)).status).toBe(400)
  })
})

describe('with a token', () => {
  test('a person’s own reads and asks nothing; one of the organisation belongs to nobody; one without the scope is refused by its name', async () => {
    await s.set(EVERYBODY)
    const get = (token: Parameters<typeof callWith>[1], method: string, rest: string, body?: unknown) => callWith(s.app, token, method, s.path(rest), body)
    const own = await mintToken(s.w, s.A, mia, ['usage:read'])
    expect((await get(own, 'GET', '/mine/asks')).body.budgets).toHaveLength(1)
    expect((await get(own, 'GET', '/requests')).body.items).toEqual([])
    // a member may not see what the organisation used, with a token as little as without one
    expect((await get(own, 'GET', '/groups')).status).toBe(403)
    const body = { scope: 'person', work: 'all', period: 'day', amountUsd: 1, untilDay: '2026-10-14' }
    expect((await get(own, 'POST', '/requests', body)).status).toBe(401)
    const lacks = await get(await mintToken(s.w, s.A, mia, ['workspaces:read']), 'GET', '/mine/asks')
    expect([lacks.status, lacks.text]).toEqual([403, expect.stringContaining('usage:read')] as never)
    const service = await mintToken(s.w, s.A, admin, ['usage:read'], { service: 'admin' })
    for (const rest of ['/groups', '/several', '/report?by=work', '/rule']) expect([rest, (await get(service, 'GET', rest)).status]).toEqual([rest, 200])
    for (const rest of ['/mine/asks', '/requests', '/looked-after']) expect([rest, reasonOf(await get(service, 'GET', rest))]).toEqual([rest, [403, 'person_needed']])
    for (const [method, rest] of [['POST', '/requests'], ['PUT', '/rule'], ['POST', '/groups']] as const) expect([rest, (await get(service, method, rest, body)).status]).toEqual([rest, 401])
  })
})

describe('what belongs to a person', () => {
  test('their own export holds what they asked for and what was said, and nothing of others', async () => {
    await s.set(EVERYBODY)
    await yes(admin, (await s.ask(mia, { reason: 'The release' })).id, 10)
    await s.ask(eddie, { reason: 'Something else' })
    const files: Record<string, unknown> = {}
    await ownUsePart({ userId: mia.userId, db: s.w.t.db, archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value) }, count: () => {} } as never)
    const at = new Date(NOON).toISOString()
    expect(files['asked-for-more.json']).toEqual([
      { orgId: s.A, askedAt: at, budget: 'person', work: 'all', period: 'day', moreUsd: 20, until: '2026-10-14T22:00:00.000Z', reason: 'The release', state: 'granted', givenUsd: 10, byRule: false, answeredAt: at },
    ])
  })

  test('requests go after 13 months', async () => {
    await s.set(EVERYBODY)
    await s.ask(mia)
    const n = async () => (await s.w.t.admin`select count(*)::int as n from spend_requests`)[0].n
    s.w.clock.now = NOON + 390 * DAY
    await runUsageRetention(s.w.t.db, new Date(s.w.clock.now))
    expect(await n()).toBe(1)
    s.w.clock.now = NOON + 400 * DAY
    await runUsageRetention(s.w.t.db, new Date(s.w.clock.now))
    expect(await n()).toBe(0)
  })
})

test('a thousand requests: those that wait first, the oldest first, fifty at a time, found by name and by reason, each page under a second', async () => {
  await s.set(EVERYBODY)
  await s.w.t.admin`
    insert into users (id, primary_email, display_name) select gen_random_uuid(), 'asks-' || n || '@acme.test', 'Asks ' || lpad(n::text, 4, '0') from generate_series(1, 1000) n`
  try {
    await s.w.t.admin`insert into memberships (org_id, user_id, role) select ${s.A}, id, 'editor' from users where primary_email like 'asks-%@acme.test'`
    await s.w.t.admin`
      insert into spend_requests (org_id, id, user_id, scope, work, period, period_start, period_end, amount_microusd, until_at, reason, state, told_all_at, created_at)
      select ${s.A}, gen_random_uuid(), id, 'person', 'all', 'day', ${new Date('2026-10-13T22:00:00Z')}, ${new Date('2026-10-14T22:00:00Z')}, ${micro(5)}, ${new Date('2026-10-14T22:00:00Z')}, 'Reason of ' || display_name, 'waiting', now(),
        ${new Date(NOON - HOUR)}::timestamptz + (row_number() over (order by display_name)) * interval '1 second' from users where primary_email like 'asks-%@acme.test'`
    const names: string[] = []
    let slowest = 0
    for (let cursor: string | null = ''; cursor !== null; ) {
      const at = performance.now()
      const page: { items: Array<{ user: { name: string } }>; nextCursor: string | null; waiting: number } = await s.ok(admin, 'GET', `/requests${cursor ? `?cursor=${cursor}` : ''}`)
      slowest = Math.max(slowest, performance.now() - at)
      expect(page.waiting).toBe(1000)
      names.push(...page.items.map((r) => r.user.name))
      cursor = page.nextCursor
    }
    expect(names).toEqual(Array.from({ length: 1000 }, (_, i) => `Asks ${String(i + 1).padStart(4, '0')}`))
    expect(slowest).toBeLessThan(1000)
    expect((await s.ok(admin, 'GET', '/requests?q=reason%20of%20asks%200777')).items).toHaveLength(1)
    expect((await s.ok(admin, 'GET', '/requests?q=%25')).items).toHaveLength(0)
  } finally {
    await s.w.t.admin`delete from users where primary_email like 'asks-%@acme.test'`
  }
}, 120_000)
