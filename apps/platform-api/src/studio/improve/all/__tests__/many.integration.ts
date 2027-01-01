/** The look at many agents with one limit of money (EVA-8, all/many.ts, limits-store.ts, watches.ts, looking.ts). Needs TEST_DATABASE_URL. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type StudioLookAtMany, StudioFindingsAgents, StudioLooksSet, StudioWatch } from '@nexgile/platform-client'
import { oneAfterTheOther } from '../../../../../test/helpers/at-once.ts'
import type { Person } from '../../../../../test/helpers/two-orgs.ts'
import { REAL_AREA } from '../../../runtimes/__tests__/made-up-runtime.ts'
import { DAY_MS, findingsWorld, type FindingsWorld, type Groups, type Improve } from '../../__tests__/findings-world.ts'

let w: FindingsWorld
beforeAll(async () => void (w = await findingsWorld('findingsmany')), 180_000)
afterAll(async () => w?.close())
beforeEach(async () => {
  await db()`delete from studio_findings`
  await db()`delete from studio_watch_limits`
  await w.anew()
  await w.released()
})

const db = () => w.j.m.w.t.admin
const place = (agent: string, over: object = {}) => ({ projectId: w.project, runtimeId: w.runtime.id, area: REAL_AREA.id, agent, ...over })
const RHYTHM = { isOn: true, every: 'day', afterLow: null, proposeFrom: 'high', timeZone: 'UTC', monthUsd: '10', version: 0 } as const
const body = (agents: object[], over: object = {}): StudioLookAtMany => ({ agents, ...RHYTHM, ...over }) as StudioLookAtMany
const many = async (id: string, agents: object[], over: object = {}, who: Person = w.A.editor): Promise<StudioLooksSet> => StudioLooksSet.parse(await w.j.ok(who, 'PUT', `/findings/looks/${id}`, body(agents, over)))
const both = () => [place('refunds'), place('letters')]
const audits = (action: string): Promise<Array<{ details: Record<string, unknown> }>> => db()`select details from audit_events where org_id = ${w.org} and action = ${action} order by id`

test('two agents share a limit: each is looked at, and what one of them costs is less for the other', async () => {
  const id = crypto.randomUUID()
  const before = await audits('studio.findings.looks_set')
  const set = await many(id, both())
  expect(set).toEqual({ limit: { id, monthUsd: '10', spentUsd: '0', agents: 2, version: 1 }, set: 2, left: [] })
  expect((await audits('studio.findings.looks_set')).slice(before.length)).toEqual([{ details: { limitId: id, agents: 2, left: 0, isOn: true, every: 'day', afterLow: null, proposeFrom: 'high', monthUsd: '10' } }])
  expect(await w.watch('refunds')).toMatchObject({ isOn: true, every: 'day', shared: { id, monthUsd: '10', agents: 2 }, spentUsd: '0' })
  expect((StudioFindingsAgents.parse(await w.j.ok(w.A.viewer, 'GET', `/findings/agents?projectId=${w.project}`)))).toMatchObject({ limits: [{ id, monthUsd: '10', spentUsd: '0', agents: 2 }], agents: [{ places: [{ look: { limitId: id } }] }, { places: [{ look: { limitId: id } }] }] })
  // both are due at once, and one project is looked at by one order at a time
  expect(await w.round()).toMatchObject({ looks: 1 })
  const first = await w.order<Groups>('groups')
  expect(first.groups.usd).toBe('2.50')
  await w.found(first, [], { costUsd: '2.4' })
  await w.after(60_000)
  const second = await w.order<Groups>('groups')
  expect(second.groups.agent).not.toBe(first.groups.agent)
  expect((await w.watch('letters')).shared).toMatchObject({ spentUsd: '2.4' })
  expect((await w.watch('refunds')).shared).toMatchObject({ spentUsd: '2.4' })
  await w.found(second, [], { costUsd: '7.6' })
  // the money of the month is used up for both, and the next month begins anew
  await w.after(DAY_MS)
  await w.round()
  expect(await w.orders()).toEqual([])
  for (const agent of ['refunds', 'letters']) expect(await w.watch(agent)).toMatchObject({ problem: 'money', shared: { spentUsd: '10' } })
  await w.after(31 * DAY_MS)
  expect(await w.watch('refunds')).toMatchObject({ shared: { spentUsd: '0' } })
  expect(await w.orders()).toHaveLength(1)
})

test('never more than the limit, however many of them ask at once', async () => {
  const id = crypto.randomUUID()
  // each agent in a project of its own, so that all of them ask in the same minute
  const places = [place('refunds')]
  const first = w.project
  for (let nth = 0; nth < 3; nth++) {
    const project = await w.j.project([
      { path: 'agent-package.yaml', content: `format: nexgile.agents/v1\nname: refund\nversion: 0.1.0\ntitle: Refunds ${nth}\ndescription: Answers.\nowner: role:refund-lead\n` },
      { path: 'agents/refunds.yaml', content: 'id: refunds\ntitle: Refunds\ndescription: Answers.\ninstructions: |\n  Say it.\nmodel: main\nmode: read_only\n' },
    ])
    places.push(place('refunds', { projectId: project }))
  }
  await many(id, places, { monthUsd: '1' })
  await w.round()
  const usd = (await w.orders()).map((order) => (order.do === 'groups' ? Number(order.groups.usd) : 0))
  expect(usd.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1)
  expect(usd.length).toBeGreaterThan(1)
  w.project = first
})

test('a proposal is paid out of the shared limit too', async () => {
  const id = crypto.randomUUID()
  await many(id, both(), { monthUsd: '20' })
  await w.round()
  await w.found(await w.order<Groups>('groups'), [w.group('It is wrong', [3, 4], { agent: 'refunds' }, { worst: 'high' })], { costUsd: '1' })
  await w.after(60_000)
  const change = (await w.orders()).find((one): one is Improve => one.do === 'improve')!
  await w.tried(change, { spentUsd: '3' })
  await w.round()
  expect((await w.watch('letters')).shared).toMatchObject({ spentUsd: '4' })
})

test('the same request twice, also at the same moment, sets it once; a second person is told', async () => {
  const id = crypto.randomUUID()
  const all = await Promise.all([many(id, both()), many(id, both()), many(id, both())])
  for (const one of all) expect(one).toMatchObject({ limit: { version: 1 }, set: 2 })
  const version = (await w.watch('refunds')).version
  expect(version).toBe(1)
  expect(await many(id, both(), { monthUsd: '30', version: 1 })).toMatchObject({ limit: { version: 2, monthUsd: '30' } })
  expect(await many(id, both(), { monthUsd: '30', version: 1 })).toMatchObject({ limit: { version: 2, monthUsd: '30' } })
  await w.j.refused(w.A.admin, 'PUT', `/findings/looks/${id}`, body(both(), { monthUsd: '40', version: 1 }), 409, 'conflict')
  await w.j.refused(w.A.admin, 'PUT', `/findings/looks/${crypto.randomUUID()}`, body(both(), { version: 3 }), 409, 'conflict')
  expect((await w.watch('refunds')).shared).toMatchObject({ monthUsd: '30' })
  // more money: an agent that waited for it does not wait until the morning
  await db()`update studio_agent_watches set problem = 'money', try_at = now() + interval '1 hour' where org_id = ${w.org}`
  await many(id, both(), { monthUsd: '50', version: 2, every: 'week' })
  expect((await w.watch('refunds')).problem).toBeNull()
})

test('those that cannot be set are named with the reason, and the others are set', async () => {
  const shut = await w.j.project([{ path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: refund\nversion: 0.1.0\ntitle: Shut\ndescription: Shut.\nowner: role:x\n' }, { path: 'agents/refunds.yaml', content: 'id: refunds\ntitle: R\ndescription: R.\ninstructions: |\n  Say.\nmodel: main\nmode: read_only\n' }])
  await w.j.ok(w.A.owner, 'PUT', `/projects/${shut}/access`, { access: 'people', was: 'everyone' })
  await db()`delete from studio_project_people where project_id = ${shut} and user_id = ${w.A.editor.userId}`
  const onlyLooks = await w.j.project([{ path: 'agents/refunds.yaml', content: 'id: refunds\ntitle: R\ndescription: R.\ninstructions: |\n  Say.\nmodel: main\nmode: read_only\n' }])
  const asked = [place('refunds'), place('nobody'), place('letters', { area: 'other-area' }), place('refunds', { projectId: shut }), place('refunds', { projectId: onlyLooks }), place('refunds')]
  const { set, left } = await many(crypto.randomUUID(), asked)
  expect([set, left.map(({ projectId, agent, why }) => [projectId === w.project ? 'mine' : projectId === shut ? 'shut' : 'no name', agent, why])]).toEqual([1, [
    ['mine', 'nobody', 'no_agent'], ['mine', 'letters', 'not_allowed'], ['shut', 'refunds', 'no_agent'], ['no name', 'refunds', 'no_package'],
  ]])
  // when all of them are shut, there is no answer that would say so
  await w.j.refused(w.A.editor, 'PUT', `/findings/looks/${crypto.randomUUID()}`, body([place('refunds', { projectId: shut }), place('refunds', { projectId: crypto.randomUUID() })]), 404, 'not_found')
  // whoever may only look at the project
  await w.j.ok(w.A.owner, 'POST', `/projects/${shut}/access/people`, { kind: 'person', id: w.A.editor.userId, may: 'look' })
  expect((await many(crypto.randomUUID(), [place('refunds'), place('refunds', { projectId: shut })])).left).toMatchObject([{ projectId: shut, why: 'no_right' }])
  await w.j.refused(w.A.editor, 'PUT', `/findings/looks/${crypto.randomUUID()}`, body([place('refunds', { projectId: shut })]), 409, 'conflict')
  await w.j.refused(w.A.viewer, 'PUT', `/findings/looks/${crypto.randomUUID()}`, body(both()), 403, 'forbidden')
  for (const wrong of [{ agents: [] }, { monthUsd: '0' }, { monthUsd: '100001' }, { monthUsd: 'much' }, { every: null }, { every: 'minute' }, { timeZone: 'Mars/Base' }, { version: undefined }, { more: 1 }, { agents: [{ projectId: w.project }] }]) {
    await w.j.refused(w.A.editor, 'PUT', `/findings/looks/${crypto.randomUUID()}`, body(both(), wrong), 400, 'validation_failed')
  }
  await w.j.refused(w.A.editor, 'PUT', '/findings/looks/one', body(both()), 400, 'validation_failed')
})

test('somebody sets one of them alone: it leaves the limit, or stays with it, and a limit of nobody is gone', async () => {
  const id = crypto.randomUUID()
  await many(id, both())
  const stays = await w.set({ every: 'hour', staysShared: true })
  expect(stays).toMatchObject({ every: 'hour', monthUsd: '20', shared: { id, agents: 2 } })
  const leaves = StudioWatch.parse(await w.set({ monthUsd: '7' }))
  expect(leaves).toMatchObject({ monthUsd: '7', shared: null })
  expect((await w.watch('letters')).shared).toMatchObject({ agents: 1 })
  await w.set({ agent: 'letters', monthUsd: '3' })
  expect([...await db()`select id from studio_watch_limits where org_id = ${w.org}`]).toEqual([])
  // to another limit
  const other = crypto.randomUUID()
  await many(id, both())
  await many(other, both(), { monthUsd: '99' })
  expect([...await db()`select id::text from studio_watch_limits where org_id = ${w.org}`]).toEqual([{ id: other }])
  // off for all of them, also for one that is not in the project any more
  const { version } = await w.j.files(w.project)
  await w.j.ok(w.A.editor, 'POST', `/projects/${w.project}/versions`, { base: version, message: '', files: [], deleted: ['agents/letters.yaml'] })
  expect(await many(other, both(), { isOn: false, monthUsd: '99', version: 1 })).toMatchObject({ set: 2, left: [] })
  expect((await db()`select is_on from studio_agent_watches where org_id = ${w.org}`).map((row: { is_on: boolean }) => row.is_on)).toEqual([false, false])
})

test('the last agent leaves a limit in the moment in which somebody gives the limit to another agent', async () => {
  const [id, other] = [crypto.randomUUID(), crypto.randomUUID()]
  await many(id, [place('refunds')])
  await many(other, [place('letters')])
  const leaves = await oneAfterTheOther(
    w.j.m.w,
    (tx) => tx`select from studio_watch_limits where id = ${id} for no key update`,
    () => w.set({ monthUsd: '7' }),
    (tx) => tx`update studio_agent_watches set limit_id = ${id} where org_id = ${w.org} and agent = 'letters'`,
  )
  expect(leaves).toMatchObject({ monthUsd: '7', shared: null })
  expect((await w.watch('letters')).shared).toMatchObject({ id, agents: 1 })
})

test('two hundred at once are set in a moment', async () => {
  const agents = Array.from({ length: 200 }, (_, nth) => ({ path: `agents/agent-${nth}.yaml`, content: `id: agent-${nth}\ntitle: Agent ${nth}\ndescription: One.\ninstructions: |\n  Say it.\nmodel: main\nmode: read_only\n` }))
  await w.anew([{ path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: refund\nversion: 0.1.0\ntitle: Many\ndescription: Many.\nowner: role:x\n' }, ...agents])
  const started = performance.now()
  expect((await many(crypto.randomUUID(), agents.map((_, nth) => place(`agent-${nth}`)))).set).toBe(200)
  expect(performance.now() - started).toBeLessThan(5_000)
}, 30_000)
