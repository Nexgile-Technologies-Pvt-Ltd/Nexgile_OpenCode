/**
 * The budgets of groups against PostgreSQL (CTL-2, docs/cloud/budgets.md, "Groups" and "The report"): who sets them, whose use counts where, people in several
 * groups, a group that the company's directory changes, a group that is deleted, who is told, and that every report adds up to what the organisation used. Which
 * budget counts is in budget-rules.test.ts; asking for more in asks.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { BUDGET_REPORT_BY, type BudgetReportBy, GROUP_BUDGET_LIMITS, GroupsFound, GroupsLookedAfter, OwnBudgets, PeopleOfGroups } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { setShowsPeople } from '../../../studio/builders/store.ts'
import { toUsd } from '../budget-rules.ts'
import { BUDGETS_FLAG } from '../budgets.ts'
import { BUDGET_ENDED, withBudgets } from '../runner-spending.ts'
import { runUsageRetention } from '../reconcile.ts'
import { monthsOf, reportLines } from '../spend-report.ts'
import { budgetWorld, DAY, HOUR, micro, NOON, type BudgetWorld } from './budget-world.ts'

let s: BudgetWorld
let [owner, admin, eddie, victor, mia, lena] = [] as unknown as [Person, Person, Person, Person, Person, Person]
beforeAll(async () => {
  s = await budgetWorld('grp')
  ;({ owner, admin, editor: eddie, viewer: victor } = s.ctx.members.A)
  mia = await s.member('Mia Member')
  lena = await s.member('Lena Lead')
})
afterAll(() => s?.w.close())
beforeEach(() => s.empty())

const mine = async (who: Person) => OwnBudgets.parse(await s.ok(who, 'GET', '/mine')).budgets
const several = async (query = '') => PeopleOfGroups.parse(await s.ok(admin, 'GET', `/several${query}`))
const reasonOf = (a: { status: number; body: any }) => [a.status, a.body.error?.details?.reason ?? a.body.error?.details?.[0]?.path ?? a.body.error?.code]

describe('who sets the budgets of groups', () => {
  test('owners and admins do; others get 403, another organisation 404, and nothing is there without the switch', async () => {
    const mobile = await s.group('Mobile', [mia])
    const budget = await s.setGroup(mobile, { share: 'shared', period: 'month', amountUsd: 600, ownerId: lena.userId })
    expect(budget).toMatchObject({
      group: { id: mobile, name: 'Mobile', fromDirectory: false }, people: 1, share: 'shared', work: 'all', period: 'month', amountUsd: 600, raisedUsd: 0, warnPercent: 80, usedUsd: 0, monthUsd: 0,
      state: 'ok', owner: { id: lena.userId, name: 'Lena Lead' }, version: 1, startedAt: '2026-09-30T22:00:00.000Z', resetsAt: '2026-10-31T23:00:00.000Z',
    })
    const asked = (orgId = s.A) => [
      ['GET', '/groups'], ['GET', '/groups/find'], ['POST', '/groups', { groupId: mobile, share: 'each', period: 'day', amountUsd: 4 }], ['PATCH', `/groups/${budget.id}`, { expectedVersion: 1, amountUsd: 9 }],
      ['DELETE', `/groups/${budget.id}?expectedVersion=1`], ['GET', '/several'], ['PUT', `/several/${mia.userId}`, { groupId: mobile }], ['GET', '/report?by=group'], ['GET', '/report.csv?by=group'], ['GET', '/rule'],
      ['PUT', '/rule', { on: true }], ...(orgId === s.A ? [] : [['GET', '/looked-after']]),
    ] as Array<[string, string, unknown?]>
    for (const who of [eddie, victor]) for (const [method, at, body] of asked()) expect([method, at, (await s.call(who, method, at, body)).status]).toEqual([method, at, 403])
    for (const [method, at, body] of asked(s.B)) expect([method, at, (await s.call(s.ctx.members.B.owner, method, at, body)).status]).toEqual([method, at, 404])
    // through their own organisation the budget, the group and the person are not there either
    const other = s.ctx.members.B.owner
    expect((await s.call(other, 'PATCH', `/groups/${budget.id}`, { expectedVersion: 1, amountUsd: 9 }, s.B)).status).toBe(404)
    expect((await s.call(other, 'DELETE', `/groups/${budget.id}?expectedVersion=1`, undefined, s.B)).status).toBe(404)
    expect((await s.call(other, 'PUT', `/several/${mia.userId}`, { groupId: null }, s.B)).status).toBe(404)
    expect(reasonOf(await s.call(other, 'POST', '/groups', { groupId: mobile, share: 'each', period: 'day', amountUsd: 4 }, s.B))).toEqual([400, 'body.groupId'])
    expect(await s.ok(other, 'GET', '/groups', undefined, s.B)).toMatchObject({ items: [], total: 0, several: 0 })
    // whoever looks after it sees how it stands, and only that one
    await s.setGroup(await s.group('Payments', []), { share: 'each', period: 'day', amountUsd: 40 })
    expect(GroupsLookedAfter.parse(await s.ok(lena, 'GET', '/looked-after')).budgets.map((b) => b.id)).toEqual([budget.id])
    expect(GroupsLookedAfter.parse(await s.ok(eddie, 'GET', '/looked-after')).budgets).toEqual([])
    await s.flag(BUDGETS_FLAG, false)
    for (const [method, at, body] of [...asked(), ['GET', '/looked-after'], ['GET', '/mine/asks'], ['GET', '/requests']] as Array<[string, string, unknown?]>) expect([method, at, (await s.call(owner, method, at, body)).status]).toEqual([method, at, 403])
    await s.flag(BUDGETS_FLAG, true)
  })

  test('what is no budget of a group is refused with its place, and changes nothing', async () => {
    const mobile = await s.group('Mobile', [mia])
    const good = { groupId: mobile, share: 'shared', period: 'month', amountUsd: 600 }
    const of = async (over: Record<string, unknown> | unknown) => reasonOf(await s.call(admin, 'POST', '/groups', over))
    for (const [over, at] of [
      [{ groupId: undefined }, 'body.groupId'], [{ groupId: 'mobile' }, 'body.groupId'], [{ groupId: Bun.randomUUIDv7() }, 'body.groupId'], [{ share: 'both' }, 'body.share'], [{ period: 'year' }, 'body.period'], [{ work: 'games' }, 'body.work'],
      [{ amountUsd: -1 }, 'body.amountUsd'], [{ amountUsd: '600' }, 'body.amountUsd'], [{ amountUsd: 1e9 }, 'body.amountUsd'], [{ warnPercent: 0 }, 'body.warnPercent'], [{ ownerId: s.ctx.members.B.owner.userId }, 'body.ownerId'], [{ colour: 'red' }, 'body.colour'],
    ] as const) expect([over, await of({ ...good, ...over })]).toEqual([over, [400, at]])
    for (const body of [undefined, [], 'x']) expect((await s.call(admin, 'POST', '/groups', body)).status).toBe(400)
    expect((await s.groups()).total).toBe(0)
    const budget = await s.setGroup(mobile, { share: 'shared', period: 'month', amountUsd: 600 })
    expect(reasonOf(await s.call(admin, 'PATCH', `/groups/${budget.id}`, { expectedVersion: 1 }))).toEqual([400, 'body.amountUsd'])
    expect(reasonOf(await s.call(admin, 'PATCH', `/groups/${budget.id}`, { expectedVersion: 1, share: 'each' }))[0]).toBe(400)
    expect(reasonOf(await s.call(admin, 'PATCH', `/groups/${budget.id}`, { expectedVersion: 1, ownerId: s.ctx.members.B.owner.userId }))).toEqual([400, 'body.ownerId'])
    expect(reasonOf(await s.call(admin, 'GET', '/groups?cursor=abc'))).toEqual([400, 'query.cursor'])
    expect(reasonOf(await s.call(admin, 'GET', '/several?cursor=abc'))).toEqual([400, 'query.cursor'])
    expect((await s.groups()).items).toEqual([budget])
  })

  test('one of a kind for each group, also when two press at once; of two changes the second is told; each is in the log', async () => {
    const mobile = await s.group('Mobile', [mia])
    const body = { groupId: mobile, share: 'shared', period: 'month', amountUsd: 600 } as const
    const both = await Promise.all([s.call(admin, 'POST', '/groups', body), s.call(owner, 'POST', '/groups', { ...body, amountUsd: 700 })])
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    const [budget] = (await s.groups()).items
    expect(both.find((a) => a.status === 409)!.body.error.details).toEqual({ reason: 'budget_exists', budgetId: budget!.id })
    // another period of the same work is another budget of what is shared; of the value for each person there is one for a kind of work
    const week = await s.setGroup(mobile, { share: 'shared', period: 'week', amountUsd: 200 })
    expect(reasonOf(await s.call(admin, 'PATCH', `/groups/${week.id}`, { expectedVersion: 1, period: 'month' }))).toEqual([409, 'budget_exists'])
    await s.setGroup(mobile, { share: 'each', period: 'day', amountUsd: 40 })
    expect(reasonOf(await s.call(admin, 'POST', '/groups', { ...body, share: 'each', period: 'week' }))).toEqual([409, 'budget_exists'])
    await s.setGroup(mobile, { share: 'each', work: 'cloud_run', period: 'week', amountUsd: 40 })
    const changed = await Promise.all([10, 20].map((amountUsd) => s.call(admin, 'PATCH', `/groups/${week.id}`, { expectedVersion: 1, amountUsd })))
    expect(changed.map((a) => a.status).sort()).toEqual([200, 409])
    expect(reasonOf(changed.find((a) => a.status === 409)!)).toEqual([409, 'version_conflict'])
    const amount = changed.find((a) => a.status === 200)!.body.budget.amountUsd
    expect((await s.call(admin, 'DELETE', `/groups/${week.id}?expectedVersion=1`)).status).toBe(409)
    await s.ok(admin, 'DELETE', `/groups/${week.id}?expectedVersion=2`)
    expect((await s.call(admin, 'DELETE', `/groups/${week.id}?expectedVersion=2`)).status).toBe(404)
    const log = (await s.log()).filter((e) => e.details.period === 'week' && e.details.share === 'shared' || e.action === 'budgets.group_updated')
    expect(log.slice(-3).map(({ action, details }) => [action, details])).toEqual([
      ['budgets.group_created', { group_id: mobile, share: 'shared', work: 'all', period: 'week', amount_usd: 200, warn_percent: 80, owner_id: null }],
      ['budgets.group_updated', { group_id: mobile, share: 'shared', work: 'all', from: { period: 'week', amount_usd: 200, warn_percent: 80, owner_id: null }, to: { period: 'week', amount_usd: amount, warn_percent: 80, owner_id: null } }],
      ['budgets.group_deleted', { group_id: mobile, share: 'shared', work: 'all', period: 'week', amount_usd: amount }],
    ])
  })

  test('groups of both kinds are found by name, those that begin with the words first; a sign that stands for others stands for itself', async () => {
    const [mobile] = [await s.group('Mobile', [mia]), await s.group('Not mobile', []), await s.directoryGroup('mobile (company)', [eddie, victor])]
    await s.group('100 % <b>Ünï</b> 😀 مرحبا', [])
    await s.group('Theirs mobile', [], s.B)
    const find = async (q: string) => GroupsFound.parse(await s.ok(admin, 'GET', `/groups/find?q=${encodeURIComponent(q)}`)).groups.map((g) => [g.name, g.fromDirectory, g.people])
    expect(await find('MOBILE')).toEqual([['Mobile', false, 1], ['mobile (company)', true, 2], ['Not mobile', false, 0]])
    for (const q of ['_obile', '100_%', '\\']) expect(await find(q)).toEqual([])
    expect(await find('% <b>ü')).toEqual([['100 % <b>Ünï</b> 😀 مرحبا', false, 0]])
    expect((await find('')).length).toBe(4)
    await s.setGroup(mobile!, { share: 'shared', period: 'month', amountUsd: 1 })
    expect((await s.groups('?q=MOB')).items).toHaveLength(1)
    expect((await s.groups('?q=nobody'))).toMatchObject({ items: [], total: 1 })
  })
})

describe('whose use counts where', () => {
  test('a shared budget counts what its people use together, holds beside their own, and ends for all of them; others go on', async () => {
    const mobile = await s.group('Mobile', [mia, eddie])
    const budget = await s.setGroup(mobile, { share: 'shared', period: 'month', amountUsd: 10 })
    await s.set({ scope: 'each_person', period: 'day', amountUsd: 25 })
    await s.use(mia, 6)
    await s.use(lena, 50, { work: 'cloud_run' })
    expect((await s.groups()).items[0]).toMatchObject({ usedUsd: 6, monthUsd: 6, holdsFor: 2, state: 'ok' })
    await s.use(eddie, 2.5, { work: 'cloud_run' })
    expect((await s.groups()).items[0]).toMatchObject({ usedUsd: 8.5, state: 'warned' })
    expect(await s.end(mia)).toBeNull()
    await s.use(mia, 1.5)
    for (const who of [mia, eddie]) expect(await s.end(who)).toMatchObject({ scope: 'group', group: { id: mobile, name: 'Mobile' }, work: 'all', period: 'month', amountUsd: 10, resetsAt: '2026-10-31T23:00:00.000Z' })
    // hers is the budget of each person, and she is over it for today
    expect(await s.end(lena)).toMatchObject({ scope: 'person', amountUsd: 25 })
    expect(await s.end(victor)).toBeNull()
    // whoever is in the group reads how it stands
    expect((await mine(eddie)).find((b) => b.scope === 'group')).toMatchObject({ id: budget.id, group: { id: mobile, name: 'Mobile' }, amountUsd: 10, usedUsd: 10, state: 'ended' })
    // November is new
    s.w.clock.now = Date.parse('2026-11-01T00:00:00Z')
    expect(await s.end(mia)).toBeNull()
  })

  test('a value for each person stands in place of what everybody has; the largest of their groups counts, and an exception goes before', async () => {
    await s.set({ scope: 'each_person', period: 'day', amountUsd: 25 })
    const [small, large] = [await s.group('Support', [mia, lena]), await s.group('Platform', [mia, eddie])]
    await s.setGroup(small, { share: 'each', period: 'day', amountUsd: 5 })
    const big = await s.setGroup(large, { share: 'each', period: 'day', amountUsd: 40 })
    const amounts = async () => Promise.all([mia, lena, eddie, victor].map(async (who) => (await mine(who)).filter((b) => b.work === 'all').map((b) => [b.amountUsd, b.group?.name ?? null])))
    expect(await amounts()).toEqual([[[40, 'Platform']], [[5, 'Support']], [[40, 'Platform']], [[25, null]]])
    await s.use(mia, 30)
    await s.use(lena, 4.5)
    // whoever has a larger value from another group does not count for this one
    expect((await s.groups()).items.map((b) => [b.group.name, b.people, b.holdsFor, b.usedUsd, b.warned, b.ended, b.state])).toEqual([['Platform', 2, 2, 30, 0, 0, 'ok'], ['Support', 2, 1, 4.5, 1, 0, 'warned']])
    await s.use(mia, 10)
    expect(await s.end(mia)).toMatchObject({ scope: 'person', amountUsd: 40 })
    expect((await s.groups()).items[0]).toMatchObject({ ended: 1, state: 'ended' })
    await s.ok(admin, 'POST', '', { scope: 'person', userId: mia.userId, period: 'day', amountUsd: 100 })
    expect(await amounts()).toEqual([[[100, null]], [[5, 'Support']], [[40, 'Platform']], [[25, null]]])
    expect(await s.end(mia)).toBeNull()
    expect((await s.groups()).items[0]).toMatchObject({ holdsFor: 1, usedUsd: 0, ended: 0, state: 'ok' })
    // nothing for each of a group is a no for each of them
    await s.ok(admin, 'PATCH', `/groups/${big.id}`, { expectedVersion: 1, amountUsd: 0 })
    expect(await s.end(eddie)).toMatchObject({ amountUsd: 0 })
    expect((await s.groups()).items[0]).toMatchObject({ holdsFor: 1, ended: 1, state: 'ended' })
  })

  test('somebody in two groups with shared budgets counts in one: the older budget, or the one that was chosen, from then on', async () => {
    const [one, two] = [await s.group('Release', [mia]), await s.group('Aardvark', [mia, eddie])]
    await s.setGroup(one, { share: 'shared', period: 'month', amountUsd: 100 })
    s.w.clock.now += HOUR
    await s.setGroup(two, { share: 'shared', period: 'month', amountUsd: 100 })
    const used = async () => Object.fromEntries((await s.groups()).items.map((b) => [b.group.name, b.usedUsd]))
    await s.use(mia, 3)
    expect(await used()).toEqual({ Aardvark: 0, Release: 3 })
    const [person] = (await several()).items
    expect(person).toEqual({ user: { id: mia.userId, name: 'Mia Member' }, groups: [{ id: two, name: 'Aardvark', fromDirectory: false }, { id: one, name: 'Release', fromDirectory: false }], countsIn: one, isChosen: false, each: [] })
    const chosen = await s.ok(admin, 'PUT', `/several/${mia.userId}`, { groupId: two })
    expect(chosen.person).toMatchObject({ countsIn: two, isChosen: true })
    await s.use(mia, 4)
    // what was used before stays where it was
    expect(await used()).toEqual({ Aardvark: 4, Release: 3 })
    expect((await s.log()).at(-1)).toMatchObject({ action: 'budgets.group_chosen', actor_id: admin.userId, details: { user_id: mia.userId, from: null, to: two } })
    // the same again is no second line; a group that they are not in is refused; somebody in one group is not in the list
    const lines = (await s.log()).length
    await s.ok(admin, 'PUT', `/several/${mia.userId}`, { groupId: two })
    expect((await s.log()).length).toBe(lines)
    expect(reasonOf(await s.call(admin, 'PUT', `/several/${mia.userId}`, { groupId: await s.group('Other', []) }))).toEqual([400, 'body.groupId'])
    expect((await s.call(admin, 'PUT', `/several/${eddie.userId}`, { groupId: two })).status).toBe(404)
    // whoever leaves the chosen group counts in the other one, without a word from anybody
    await s.leaves(two, mia)
    await s.use(mia, 5)
    expect(await used()).toEqual({ Aardvark: 4, Release: 8 })
    await s.joins(two, mia)
    await s.ok(admin, 'PUT', `/several/${mia.userId}`, { groupId: null })
    expect((await several()).items[0]).toMatchObject({ countsIn: one, isChosen: false })
  })

  test('who changes the group in the middle of the month: what they used stays with the group before', async () => {
    const [one, two] = [await s.group('Release', [mia]), await s.group('Web', [])]
    for (const id of [one, two]) await s.setGroup(id, { share: 'shared', period: 'month', amountUsd: 10 })
    await s.use(mia, 9.9)
    await s.leaves(one, mia)
    await s.joins(two, mia)
    await s.use(mia, 1)
    expect((await s.groups()).items.map((b) => [b.group.name, b.usedUsd, b.people])).toEqual([['Release', 9.9, 0], ['Web', 1, 1]])
    expect(await s.end(mia)).toBeNull()
  })

  test('a group of the company’s directory: who joins and leaves there counts within a minute, without a click, also in work that goes on', async () => {
    const apps = await s.directoryGroup('Apps', [eddie])
    const budget = await s.setGroup(apps, { share: 'shared', period: 'day', amountUsd: 2 })
    expect(budget).toMatchObject({ group: { name: 'Apps', fromDirectory: true }, people: 1 })
    await s.minute()
    const before = (await s.state())!.version
    expect(await s.minute()).toMatchObject({ moved: 0 })
    expect((await s.state())!.version).toBe(before)
    await s.use(eddie, 2)
    expect(await s.end(mia)).toBeNull()
    await s.directoryJoins(apps, mia)
    // a question of today reads the groups of today
    expect(await s.end(mia)).toMatchObject({ scope: 'group', group: { name: 'Apps' } })
    // and runners hear that they should ask again
    expect(await s.minute()).toMatchObject({ moved: 1 })
    expect((await s.state())!.version).toBe(before + 1)
    await s.directoryLeaves(apps, mia)
    expect(await s.end(mia)).toBeNull()
    expect(await s.minute()).toMatchObject({ moved: 1 })
    // somebody whom the directory switched off is in no group
    await s.w.t.admin`update org_directory_people set active = false where org_id = ${s.A} and user_id = ${eddie.userId}`
    expect(await s.end(eddie)).toBeNull()
    expect((await s.groups()).items[0]).toMatchObject({ people: 0, usedUsd: 2 })
  })

  test('use from before the first budget of a group in this month counts for the group that somebody is in then', async () => {
    const mobile = await s.group('Mobile', [mia])
    await s.set({ scope: 'each_person', period: 'day', amountUsd: 25 })
    await s.use(mia, 3)
    await s.use(eddie, 5)
    const budget = await s.setGroup(mobile, { share: 'shared', period: 'month', amountUsd: 100 })
    expect(budget).toMatchObject({ usedUsd: 3, monthUsd: 3 })
  })
})

describe('the purses of runners', () => {
  test('a runner hears whose budget is at its end, and the name of the group; one that does not know groups hears of a budget of the person', async () => {
    const mobile = await s.group('Mobile', [mia])
    await s.setGroup(mobile, { share: 'shared', period: 'day', amountUsd: 1 })
    const shop = await s.workspace(mia, [lena])
    const id = crypto.randomUUID()
    expect(await s.purse(shop, mia, { id, needMicrousd: micro(0.4) })).toMatchObject({ state: 'granted' })
    await s.use(mia, 1, { workspaceId: shop })
    const need = { needMicrousd: micro(0.4) }
    const about = { limitKey: 'budget', work: 'all', period: 'day', resetsAt: '2026-10-14T22:00:00.000Z', timeZone: 'Europe/Berlin' } as const
    expect(await s.purse(shop, mia, need, true)).toMatchObject({ grantedMicrousd: 0, state: 'ended', end: { ...about, scope: 'group', group: { id: mobile, name: 'Mobile' }, amountUsd: 1 } })
    // the amount is that of the group, so a runner that knows no groups is told none
    expect((await s.purse(shop, mia, need)).end).toEqual({ ...about, scope: 'person', amountUsd: null })
    expect(await s.purse(shop, lena, { needMicrousd: micro(0.4) })).toMatchObject({ state: 'granted' })
  })

  test('twenty at once at the end of what a group shares stay below 1 dollar over it', async () => {
    const people = [mia, lena, eddie]
    const mobile = await s.group('Mobile', people)
    await s.setGroup(mobile, { share: 'shared', period: 'day', amountUsd: 20 })
    const shop = await s.workspace(mia)
    const granted = await Promise.all(Array.from({ length: 20 }, (_, i) => s.purse(shop, people[i % 3]!, { needMicrousd: micro(1.5) })))
    const sum = granted.reduce((n, a) => n + a.grantedMicrousd, 0)
    expect(sum).toBeLessThanOrEqual(micro(21))
    expect(sum).toBeGreaterThan(micro(10))
    expect(granted.filter((a) => a.grantedMicrousd === 0).length).toBeGreaterThan(0)
  })

  test('a call to a runner that begins work does not leave for somebody whose group is at its end; for others it does', async () => {
    const mobile = await s.group('Mobile', [mia])
    await s.setGroup(mobile, { share: 'shared', work: 'specs', period: 'day', amountUsd: 0 })
    const calls: string[] = []
    const guarded = withBudgets({ callRunner: (async (_t: unknown, channel: string) => void calls.push(channel)) as never, subscribeRunner: (() => {}) as never, openConnections: () => 0, close: () => {} }, { db: s.w.t.db, budgets: s.services().budgets })
    const target = { orgId: s.A, workspaceId: await s.workspace(mia) }
    const call = (who: Person) => guarded.callRunner(target, 'specs:runAgentJob', [], { service: 'specs-agent', actingFor: { userId: who.userId } }).then(() => 'went', (e: { reason: string; detail: string }) => [e.reason, e.detail])
    expect(await call(mia)).toEqual(['refused', BUDGET_ENDED])
    expect(await call(eddie)).toBe('went')
    expect(calls).toHaveLength(1)
  })
})

describe('a group that is deleted', () => {
  test('its budget goes with it and holds nobody any more; the report still names what it used', async () => {
    const mobile = await s.group('Mobile', [mia])
    await s.setGroup(mobile, { share: 'shared', period: 'month', amountUsd: 5, ownerId: lena.userId })
    await s.setGroup(mobile, { share: 'each', period: 'day', amountUsd: 40 })
    await s.use(mia, 5)
    const asked = await s.ask(mia, { scope: 'group', groupId: mobile, period: 'month', amountUsd: 10 })
    expect(await s.end(mia)).toMatchObject({ scope: 'group' })
    const { version } = (await s.state())!
    expect((await s.app.call(admin, 'DELETE', `/api/v1/orgs/${s.A}/studio/groups/${mobile}`)).status).toBe(204)
    expect(await s.end(mia)).toBeNull()
    expect((await s.state())!.version).toBeGreaterThan(version)
    expect((await s.groups()).total).toBe(0)
    expect((await s.log()).filter((e) => e.action === 'budgets.group_deleted').map((e) => e.details)).toEqual(
      expect.arrayContaining([{ group_id: mobile, share: 'shared', work: 'all', period: 'month', amount_usd: 5, with_group: true }, { group_id: mobile, share: 'each', work: 'all', period: 'day', amount_usd: 40, with_group: true }]),
    )
    expect((await s.report('group')).items).toMatchObject([{ kind: 'named', name: 'Mobile', isGone: true, usedUsd: 5 }])
    // nobody looks after it any more: whoever may manage budgets reads the request, and that there is nothing to raise
    expect((await s.requests(lena)).length).toBe(0)
    expect(await s.requests(admin)).toMatchObject([{ id: asked.id, group: { id: mobile, name: 'Mobile' }, budget: null }])
    expect(reasonOf(await s.call(admin, 'POST', `/requests/${asked.id}/answer`, { answer: 'yes', amountUsd: 10 }))).toEqual([409, 'no_such_budget'])
    await s.ok(admin, 'POST', `/requests/${asked.id}/answer`, { answer: 'no' })
  })

  test('a group of the directory that is deleted there, and a directory that is forgotten, take their budgets along', async () => {
    const [one, two] = [await s.directoryGroup('Apps', [mia]), await s.directoryGroup('Web', [])]
    const made = await s.group('Mobile', [])
    for (const id of [one, two, made]) await s.setGroup(id, { share: 'shared', period: 'month', amountUsd: 5 })
    await s.w.t.admin`delete from org_directory_groups where id = ${one}`
    expect((await s.groups()).items.map((b) => b.group.name)).toEqual(['Mobile', 'Web'])
    expect((await s.app.call(owner, 'DELETE', `/api/v1/orgs/${s.A}/directory`)).status).toBeLessThan(300)
    expect((await s.groups()).items.map((b) => b.group.name)).toEqual(['Mobile'])
    expect((await s.log()).at(-1)).toMatchObject({ action: 'budgets.group_deleted', details: { group_id: two, with_group: true } })
  })
})

describe('who is told', () => {
  test('whoever looks after the budget, and the people in it at its end, once each; again after a change', async () => {
    const mobile = await s.group('Mobile', [mia, eddie])
    const budget = await s.setGroup(mobile, { share: 'shared', period: 'month', amountUsd: 10, ownerId: lena.userId })
    await s.use(mia, 8)
    await s.use(mia, 0.5)
    expect((await s.told(lena)).map((n) => [n.type, n.payload.state ?? n.payload.mark ?? n.payload.percent])).toHaveLength(1)
    await s.use(eddie, 1.5)
    await s.use(eddie, 1)
    const told = await s.told(lena)
    expect(told.map((n) => n.type)).toEqual(['budget.group', 'budget.group'])
    expect(JSON.stringify(told)).toContain('Mobile')
    for (const other of [admin, victor]) expect(await s.told(other)).toEqual([])
    await s.ok(admin, 'PATCH', `/groups/${budget.id}`, { expectedVersion: 1, amountUsd: 12 })
    await s.use(mia, 1)
    expect(await s.told(lena)).toHaveLength(3)
    // the next month begins without a word, and may warn again
    s.w.clock.now = Date.parse('2026-11-02T10:00:00Z')
    await s.use(mia, 11)
    expect(await s.told(lena)).toHaveLength(4)
  })

  test('a budget that nobody looks after tells whoever may manage budgets', async () => {
    const mobile = await s.group('Mobile', [mia])
    await s.setGroup(mobile, { share: 'shared', period: 'month', amountUsd: 10 })
    await s.use(mia, 9)
    expect([(await s.told(admin)).length, (await s.told(owner)).length, (await s.told(lena)).length]).toEqual([1, 1, 0])
  })
})

describe('the report', () => {
  test('by group, person, repository, model and kind of work: each adds up to what the organisation used, with people in two groups and in none', async () => {
    const [one, two] = [await s.group('Mobile', [mia, eddie]), await s.directoryGroup('Apps', [mia, lena])]
    await s.setGroup(one, { share: 'shared', period: 'month', amountUsd: 1000 })
    await s.setGroup(two, { share: 'shared', period: 'month', amountUsd: 1000 })
    const shop = await s.workspace(mia, [eddie, lena, victor])
    s.w.clock.now = Date.parse('2026-09-20T10:00:00Z')
    await s.use(mia, 1.25, { model: 'model-old' })
    s.w.clock.now = NOON
    const work = ['chat', 'cloud_run', 'review', 'thread', 'studio'] as const
    let sum = 0
    for (const [i, who] of [mia, eddie, lena, victor, null, mia, lena].entries()) {
      sum += micro(1.1 + i / 7)
      await s.use(who, micro(1.1 + i / 7) / 1e6, { work: work[i % work.length]!, model: `model-${i % 3}`, workspaceId: i % 2 ? shop : null })
    }
    // and something that a runner measured and has not reported yet
    await s.purse(shop, mia, { usedMicrousd: micro(0.75), needMicrousd: micro(0.1) })
    sum += micro(0.75)
    const [total] = await s.w.t.admin`select sum(microusd)::float8 as n from spend_buckets where org_id = ${s.A} and subject = '' and at >= '2026-09-30T22:00:00Z'`
    expect(total.n + micro(0.75)).toBe(sum)
    const linesBy = (by: BudgetReportBy) => s.inOrg(async (tx) => reportLines(tx, by, await monthsOf(tx, undefined, new Date(s.w.clock.now))))
    for (const by of BUDGET_REPORT_BY) {
      const { lines, used, before } = await linesBy(by)
      expect([by, used, before]).toEqual([by, sum, micro(1.25)])
      expect([by, lines.reduce((n, l) => n + l.used, 0), lines.reduce((n, l) => n + l.before, 0)]).toEqual([by, sum, micro(1.25)])
      const r = await s.report(by)
      expect([by, r.totalUsd, r.totalBeforeUsd, r.items.map((l) => l.usedUsd)]).toEqual([by, toUsd(sum), 1.25, lines.map((l) => toUsd(l.used))])
      expect(r).toMatchObject({ month: '2026-10', before: '2026-09', goesOn: true, timeZone: 'Europe/Berlin' })
    }
    const named = Object.fromEntries((await linesBy('group')).lines.map((l) => [l.name ?? l.kind, l.used]))
    expect(named).toEqual({ Mobile: micro(1.1) + micro(1.1 + 1 / 7) + micro(1.1 + 5 / 7) + micro(0.75), Apps: micro(1.1 + 2 / 7) + micro(1.1 + 6 / 7), none: micro(1.1 + 3 / 7) + micro(1.1 + 4 / 7) })
    // the month before, with that before it beside
    expect(await s.report('model', '&month=2026-09')).toMatchObject({ month: '2026-09', before: '2026-08', goesOn: false, totalUsd: 1.25, totalBeforeUsd: 0, items: [{ name: 'model-old', usedUsd: 1.25 }] })
    expect((await s.report('person', '&q=mia')).items).toHaveLength(1)
    for (const [query, at] of [['by=colour', 'query.by'], ['by=group&month=2026-13', 'query.month'], ['by=group&month=2026-11', 'query.month'], ['by=group&month=2024-01', 'query.month'], ['by=group&cursor=%21', 'query.cursor']]) {
      expect([query, reasonOf(await s.call(admin, 'GET', `/report?${query}`))]).toEqual([query, [400, at!]])
    }
  })

  test('as a file: the same lines and the same sum, a name that is a formula is text, and the log says that it left', async () => {
    const mobile = await s.group('=HYPERLINK("x")', [mia])
    await s.setGroup(mobile, { share: 'shared', period: 'month', amountUsd: 100 })
    await s.use(mia, 2)
    await s.use(victor, 1.5)
    const res = await s.app.fetch(`http://localhost:8080${s.path('/report.csv?by=group&separator=semicolon')}`, { headers: { cookie: admin.cookie } })
    expect([res.status, res.headers.get('content-type'), res.headers.get('content-disposition')]).toEqual([200, expect.stringContaining('text/csv') as never, expect.stringMatching(/^attachment; filename="[a-z0-9-]+-spending-by-group-2026-10\.csv"$/) as never])
    const lines = (await res.text()).replace('\uFEFF', '').trim().split('\r\n')
    expect(lines[0]).toBe('group;kind;used_usd_2026-10;used_usd_2026-09')
    expect(lines.find((l) => l.includes('HYPERLINK'))!).not.toMatch(/^"?=/)
    // amounts that the spreadsheet of this region adds up: 1.5 would be the 1st of May there
    expect(lines.slice(-2)).toEqual([';none;"1,5";0', ';total;"3,5";0'])
    expect((await s.log()).at(-1)).toMatchObject({ action: 'budgets.report_exported', actor_id: admin.userId, details: { by: 'group', month: '2026-10', lines: 2 } })
  })

  test('an organisation that shows nobody what single people do names nobody, on the page and in the file; the sum and the other lists stay', async () => {
    await s.use(mia, 2)
    const file = async (by: BudgetReportBy) => (await (await s.app.fetch(`http://localhost:8080${s.path(`/report.csv?by=${by}`)}`, { headers: { cookie: admin.cookie } })).text()).replace('\uFEFF', '').trim().split('\r\n')
    expect(await s.report('person')).toMatchObject({ shown: true, items: [{ name: 'Mia Member', usedUsd: 2 }] })
    expect((await file('person')).join('\n')).toContain('Mia Member')
    await s.inOrg((tx) => setShowsPeople(tx, false))
    try {
      for (const query of ['', '&q=mia', '&month=2026-10']) expect(await s.report('person', query)).toMatchObject({ shown: false, items: [], nextCursor: null, totalUsd: 2 })
      expect((await file('person')).slice(1)).toEqual([',total,2,0'])
      expect((await s.log()).at(-1)).toMatchObject({ action: 'budgets.report_exported', details: { by: 'person', lines: 0 } })
      expect(await s.report('model')).toMatchObject({ shown: true, items: [{ usedUsd: 2 }] })
    } finally {
      await s.inOrg((tx) => setShowsPeople(tx, true))
    }
    expect((await s.report('person')).items).toHaveLength(1)
  })
})

describe('many of them', () => {
  test('a name whose small letters the database and JavaScript write in two ways ends a page, and the next one begins after it', async () => {
    const names = [...Array.from({ length: GROUP_BUDGET_LIMITS.page - 1 }, (_, n) => `A ${10 + n}`), 'İNSAN', 'ISIK', 'IZGARA']
    for (const name of names) await s.setGroup(await s.group(name, []), { share: 'shared', period: 'month', amountUsd: 1 })
    const first = await s.groups('')
    const second = await s.groups(`?cursor=${first.nextCursor}`)
    expect([...first.items, ...second.items].map((b) => b.group.name).sort()).toEqual([...names].sort())
  })

  test('a thousand budgets are read fifty at a time and searched, each page under a second; there is a most', async () => {
    const ids = Array.from({ length: 1000 }, () => Bun.randomUUIDv7())
    await s.w.t.admin`insert into org_groups (id, org_id, name, description, created_by) select id::uuid, ${s.A}, 'Group ' || lpad(n::text, 4, '0'), '', ${admin.userId} from unnest(${`{${ids.join(',')}}`}::text[]) with ordinality as x(id, n)`
    await s.w.t.admin`insert into spend_group_budgets (org_id, id, group_id, share, work, period, amount_microusd, warn_percent) select ${s.A}, gen_random_uuid(), id::uuid, 'shared', 'all', 'month', 1000000, 80 from unnest(${`{${ids.join(',')}}`}::text[]) as x(id)`
    await s.w.t.admin`insert into org_group_members (org_id, group_id, user_id, added_by) select ${s.A}, id::uuid, ${mia.userId}, ${admin.userId} from unnest(${`{${ids.slice(0, 200).join(',')}}`}::text[]) as x(id)`
    const names: string[] = []
    let slowest = 0
    for (let cursor: string | null = ''; cursor !== null; ) {
      const at = performance.now()
      const page = await s.groups(cursor ? `?cursor=${cursor}` : '')
      slowest = Math.max(slowest, performance.now() - at)
      expect(page.items.length).toBeLessThanOrEqual(GROUP_BUDGET_LIMITS.page)
      names.push(...page.items.map((b) => b.group.name))
      cursor = page.nextCursor
      if (!cursor) expect([page.total, page.several]).toEqual([1000, 1])
    }
    expect(names).toEqual(ids.map((_, i) => `Group ${String(i + 1).padStart(4, '0')}`))
    expect(slowest).toBeLessThan(1000)
    expect((await s.groups('?q=0777')).items.map((b) => b.group.name)).toEqual(['Group 0777'])
    expect((await several()).items[0]!.groups).toHaveLength(100)
    await s.w.t.admin`insert into spend_group_budgets (org_id, id, group_id, share, work, period, amount_microusd, warn_percent) select ${s.A}, gen_random_uuid(), id::uuid, 'shared', 'all', 'week', 1000000, 80 from unnest(${`{${ids.join(',')}}`}::text[]) as x(id)`
    expect(reasonOf(await s.call(admin, 'POST', '/groups', { groupId: ids[0], share: 'shared', period: 'day', amountUsd: 1 }))).toEqual([expect.any(Number) as never, 'limit_reached'])
  }, 120_000)
})

test('old notices and names go with the use that they belong to; what is recent stays', async () => {
  const mobile = await s.group('Mobile', [mia])
  await s.setGroup(mobile, { share: 'shared', period: 'day', amountUsd: 1, ownerId: lena.userId })
  await s.use(mia, 1)
  await s.app.call(admin, 'DELETE', `/api/v1/orgs/${s.A}/studio/groups/${mobile}`)
  const count = async () => (await s.w.t.admin`select (select count(*)::int from spend_groups) as groups, (select count(*)::int from spend_entries) as entries`)[0]
  s.w.clock.now = NOON + 300 * DAY
  await runUsageRetention(s.w.t.db, new Date(s.w.clock.now))
  expect(await count()).toEqual({ groups: 1, entries: 1 })
  // the sums live longer than what they are made of, and the report of a month needs the name as long as they do
  s.w.clock.now = NOON + 402 * DAY
  await runUsageRetention(s.w.t.db, new Date(s.w.clock.now))
  expect(await count()).toEqual({ groups: 1, entries: 0 })
  s.w.clock.now = NOON + 800 * DAY
  await runUsageRetention(s.w.t.db, new Date(s.w.clock.now))
  expect(await count()).toEqual({ groups: 0, entries: 0 })
})
