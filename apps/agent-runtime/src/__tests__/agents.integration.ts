/** The agents of an area, what they may do, and what they cost: through HTTP, with real runs that reach a model and a finance system. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { StoppedBy } from '@nexgile/agent-runtime/stops'
import type { Program } from '../program.ts'
import { activeBookings, forBookings, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(30_000)

let t: TestInstallation
let outside: OutsideOfBookings
let program: Program
let otto: TestCaller
let releaseId: string
beforeAll(async () => {
  outside = startOutsideOfBookings()
  t = await createInstallation(forBookings(outside.origin))
  program = await t.start({ env: t.env, fetch: (url, init) => fetch(url, init) })
  otto = await addPerson(program, 'Otto', { finance: ['operator'], sales: ['operator'] })
  releaseId = await activeBookings(program)
})
afterAll(async () => {
  await t?.drop()
  await outside?.stop()
})

const lastDay = () => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
const get = async (path: string, who = otto, area = 'finance') => {
  const { status, body } = await call(program, who, 'GET', `/api/v1/areas/${area}/${path}`)
  if (status !== 200) throw new Error(`${status}: ${JSON.stringify(body)}`)
  return body
}
const agents = async (query = '', who = otto, area = 'finance') => (await get(`agents${query}`, who, area)).agents as any[]
const booker = async () => (await get('agents/bookings/refund-booker')).agent
const answersFor = (id: string, sponsor = otto, connections: Record<string, string> = { ledgerly: 'ledgerly' }, name = 'bookings', area = 'finance') =>
  program.runtime.identities.put(area, { kind: 'agent', package: name, id, sponsor: sponsor.id, until: lastDay(), connections }, { kind: 'person', id: 'mia' })
async function book(workflow: string, invoiceId: string, amount: string): Promise<string> {
  const { status, body } = await call(program, otto, 'POST', `/api/v1/areas/finance/workflows/${workflow}/runs`, { input: { invoiceId, amount } })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
const isOver = (runId: string) => until(`${runId} is over`, async () => (await get(`runs/${runId}`)).endedAt !== null)
const TEST: StoppedBy = { kind: 'server', name: 'test' }
async function stopped<T>(stop: { covers: 'agent' | 'workflow' | 'tool' | 'connection' | 'model' | 'release' | 'area'; id: string | null; allowsReserve?: boolean }, look: (stopId: string) => Promise<T>, area = 'finance'): Promise<T> {
  const set = await program.runtime.switches.set(area, { form: 'pause', reason: 'For a test', ...stop }, TEST)
  if (set.kind === 'refused') throw new Error(set.message)
  try {
    return await look(set.stop.stopId)
  } finally {
    await program.runtime.switches.lift(area, set.stop.stopId, 'It is over', TEST)
  }
}

test('an agent is shown with who answers for it, where it works and what it may do', async () => {
  expect(await agents()).toMatchObject([
    { package: 'bookings', packageTitle: 'Bookings', id: 'refund-booker', title: 'Books refunds', level: 'native', door: null, release: { id: releaseId, isActive: true }, workflows: [{ id: 'mail', title: 'Refund by mail' }, { id: 'phone' }, { id: 'shop' }], sponsor: null, until: null, state: 'active', stops: [], openRuns: 0, problems: ['no_sponsor'] },
    { id: 'letter-reader', workflows: [{ id: 'refund' }], problems: ['no_sponsor'] },
  ])
  await answersFor('refund-booker')
  await answersFor('letter-reader', otto, {})
  expect(await agents()).toMatchObject([{ sponsor: { id: otto.id, name: 'Otto', isHere: true }, until: lastDay(), problems: [] }, { problems: ['no_access'] }])
  await answersFor('letter-reader')
  expect(await booker()).toMatchObject({
    description: 'Books what a customer gets back.', mode: 'act', model: { role: 'main', connection: 'own', name: 'made-up' }, step: { money: { amount: '0.20', currency: 'EUR' }, modelCalls: 8, toolCalls: null, time: null }, helpers: [], askedBy: [], sameName: [], actions: [],
    tools: [
      { kind: 'read', id: 'get-invoice', title: 'Read an invoice', connection: 'ledgerly', account: 'ledgerly', also: [], isForHelpers: false, isRefused: false, change: null },
      {
        kind: 'action', id: 'book-refund', title: 'Book a refund', isRefused: false,
        change: { effect: 'final', undo: null, approval: { when: 'decimal(${input.amount}) > 500', by: 'finance-lead', people: 1, inParts: null, asBefore: null, neverBy: [] }, noLimit: null, limits: [{ per: 'day', for: 'agent', currency: 'EUR', max: '5000.00', used: '0', workflow: null, isNear: false, isFull: false }] },
      },
    ],
  })
  expect((await call(program, otto, 'GET', '/api/v1/areas/finance/agents/bookings/nobody')).status).toBe(404)
  expect((await call(program, otto, 'GET', '/api/v1/areas/finance/agents/other/refund-booker')).status).toBe(404)
})

test('what it did, what it used of its limit and what it cost are those of the ledger and of the record', async () => {
  const runs: string[] = []
  // one after the other, so that the last one is the last
  for (const [workflow, invoiceId, amount] of [['mail', 'A-1', '400.00'], ['phone', 'A-2', '99.50']] as const) {
    const id = await book(workflow, invoiceId, amount)
    runs.push(id)
    await isOver(id)
  }
  expect(outside.booked).toEqual(new Map([['A-1', '400.00'], ['A-2', '99.50']]))

  const agent = await booker()
  expect(agent.tools[1].change.limits[0]).toMatchObject({ used: '499.5', until: expect.any(String), isNear: false })
  expect(agent.actions).toMatchObject([
    { runId: runs[1], workflow: 'phone', action: 'book-refund', title: 'Book a refund', state: 'done', at: expect.any(String), endedAt: expect.any(String), problem: null },
    { runId: runs[0], workflow: 'mail', state: 'done' },
  ])

  // the sum of the record, with whole numbers: millionths of a dollar
  const calls = (await Promise.all(runs.map((id) => get(`runs/${id}/events`)))).flatMap(({ events }) => events).filter(({ event }: any) => event.type === 'model.called')
  const sum = calls.reduce((all: number, { event }: any) => all + Math.round(Number(event.costUsd) * 1e6), 0)
  expect([calls.length, sum]).toEqual([4, 4 * (1000 * 3 + 100 * 15)])
  const costs = await get('costs')
  const whole = { costUsd: '0.018', calls: 4, callsWithoutPrice: 0, runs: 2, tokensIn: 4000, tokensOut: 400 }
  expect(sum).toBe(Math.round(Number(costs.total.costUsd) * 1e6))
  expect(costs).toMatchObject({ timeZone: 'Europe/Berlin', from: costs.today, to: costs.today, total: whole, days: [{ day: costs.today, ...whole }], agents: [{ package: 'bookings', agent: 'refund-booker', title: 'Books refunds', ...whole }], models: [{ connection: 'own', model: 'made-up', ...whole }] })
  expect(costs.workflows.map(({ workflow, title, costUsd }: any) => [workflow, title, costUsd]).toSorted()).toEqual([['mail', 'Refund by mail', '0.009'], ['phone', 'Refund by phone', '0.009']])
  expect(agent.today).toEqual({ runs: 2, costUsd: '0.018', callsWithoutPrice: 0 })
  // each run has the same sum in its own row
  expect((await Promise.all(runs.map((id) => get(`runs/${id}`)))).map(({ costUsd }) => Number(costUsd))).toEqual([0.009, 0.009])
})

test('after a stop the actions that were at work are counted, and then how they ended', async () => {
  let answer = () => {}
  outside.holdAnswer = new Promise<void>((resolve) => (answer = resolve))
  const { arrived } = outside
  const runId = await book('shop', 'B-1', '10.00')
  await until('the refund is at the finance system', () => outside.arrived > arrived)
  await stopped({ covers: 'agent', id: 'refund-booker' }, async (stopId) => {
    const actions = async () => (await get('stops')).stops.find((stop: any) => stop.stopId === stopId).actions
    expect(await actions()).toEqual({ running: 1, done: 0, failed: 0, unknown: 0 })
    expect(await booker()).toMatchObject({ state: 'stopped', stops: [stopId], openRuns: 1, workflows: [{ id: 'mail', openRuns: 0 }, { id: 'phone', openRuns: 0 }, { id: 'shop', openRuns: 1 }], actions: [{ state: 'sent' }, {}, {}] })
    expect(await get('agents')).toMatchObject({ openRuns: 1, stopped: 1, withProblems: 0 })
    answer()
    await until('the action has ended', async () => (await actions()).running === 0)
    expect(await actions()).toEqual({ running: 0, done: 1, failed: 0, unknown: 0 })
  })
  outside.holdAnswer = null
  await isOver(runId)
})

test('a stop of a workflow holds a part of an agent in three of them, and one of each holds it whole', async () => {
  const state = async () => (await agents()).map((one) => [one.id, one.state, one.stops.length])
  await stopped({ covers: 'workflow', id: 'mail' }, async () => {
    expect(await state()).toEqual([['refund-booker', 'partly_stopped', 1], ['letter-reader', 'active', 0]])
    await stopped({ covers: 'workflow', id: 'phone' }, () => stopped({ covers: 'workflow', id: 'shop' }, async () => expect(await state()).toEqual([['refund-booker', 'stopped', 3], ['letter-reader', 'active', 0]])))
  })
  const both = async (stop: Parameters<typeof stopped>[0]) => stopped(stop, async () => (await agents()).map((one) => one.state))
  expect(await both({ covers: 'tool', id: 'book-refund' })).toEqual(['partly_stopped', 'active'])
  expect(await both({ covers: 'connection', id: 'ledgerly' })).toEqual(['partly_stopped', 'partly_stopped'])
  expect(await both({ covers: 'connection', id: 'own' })).toEqual(['stopped', 'stopped'])
  expect(await both({ covers: 'model', id: 'made-up' })).toEqual(['stopped', 'stopped'])
  expect(await both({ covers: 'model', id: 'made-up', allowsReserve: true })).toEqual(['partly_stopped', 'partly_stopped'])
  expect(await both({ covers: 'model', id: 'another' })).toEqual(['active', 'active'])
  expect(await both({ covers: 'release', id: releaseId })).toEqual(['stopped', 'stopped'])
  expect(await both({ covers: 'area', id: null })).toEqual(['stopped', 'stopped'])
  expect(await both({ covers: 'agent', id: 'letter-reader' })).toEqual(['active', 'stopped'])
})

test('a limit is near from 80 % on, full at its end, and counts for the workflow with the most', async () => {
  await activeBookings(program, { area: 'sales', limit: '[{ sum_of: "${input.amount}", currency: EUR, max: "100.00", per: month, for: area }, { count_of: actions, max: 5, per: week, for: workflow }, { count_of: actions, max: 5, per: week, for: person }, { count_of: actions, max: 9, per: case, for: agent }]' })
  await answersFor('refund-booker', otto, undefined, 'bookings', 'sales')
  const day = (await get('agents', otto, 'sales')).day
  const month = `month:${day.slice(0, 7)}-01`
  const monday = new Date(Date.parse(day) - ((new Date(day).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10)
  const use = (limit: string, window: string, amount: string) =>
    t.owner`insert into limit_counters (area_id, id, limit_id, "window", currency, reserved, spent) values ('sales', ${limit}, ${`bookings/book-refund/${limit}`}, ${window}, ${limit.includes('sum') ? 'EUR' : ''}, 1, ${amount}::numeric - 1)
      on conflict (area_id, id) do update set spent = excluded.spent`
  const look = async () => {
    const [{ problems }] = await agents('?search=books', otto, 'sales')
    const { agent } = await get('agents/bookings/refund-booker', otto, 'sales')
    return [problems, agent.tools[1].change.limits.map(({ for: whose, used, workflow, isNear, isFull }: any) => [whose, used, workflow, isNear, isFull])]
  }
  const nearLimits = async () => {
    const { agents: found, nearLimits: count } = await get('agents?only=limits', otto, 'sales')
    return [found.map(({ id }: any) => id), count]
  }
  await use('sum-EUR/month/area:sales', month, '79.99')
  await use('count/week/workflow:phone', `week:${monday}`, '3')
  await use('count/week/workflow:mail', `week:${monday}`, '2')
  await use('count/week/workflow:refund', `week:${monday}`, '5')
  await use('count/week/person:a', `week:${monday}`, '1')
  await use('count/week/person:b', `week:${monday}`, '2')
  expect(await look()).toEqual([[], [['area', '79.99', null, false, false], ['workflow', '3', 'phone', false, false], ['person', '2', null, false, false], ['agent', null, null, false, false]]])
  expect(await nearLimits()).toEqual([[], 0])
  await use('sum-EUR/month/area:sales', month, '80')
  expect(await look()).toMatchObject([['limit_near'], [['area', '80', null, true, false], {}, {}, {}]])
  expect(await nearLimits()).toEqual([['refund-booker'], 1])
  await use('count/week/person:b', `week:${monday}`, '5')
  expect(await look()).toMatchObject([['limit_full'], [{}, {}, ['person', '5', null, true, true], {}]])
  expect(await nearLimits()).toEqual([['refund-booker'], 1])
})

describe('what is wrong', () => {
  test('a sponsor who is gone, an unknown result, a model without a price', async () => {
    const gone = await addPerson(program, 'Gerda', { finance: ['operator'] })
    await answersFor('letter-reader', gone)
    await t.owner`delete from area_roles where person_id = ${gone.id}`
    await program.runtime.identities.round('finance')
    expect(await agents('?only=problems')).toMatchObject([{ id: 'letter-reader', sponsor: { name: 'Gerda', isHere: false }, state: 'active', problems: ['sponsor_gone'] }])
    await t.owner`update identities set sponsor_gone_at = now() - interval '40 days' where id = 'letter-reader'`
    await program.runtime.identities.round('finance')
    expect(await agents('?only=stopped')).toMatchObject([{ id: 'letter-reader', state: 'stopped', problems: ['paused'] }])
    await answersFor('letter-reader')
    await program.runtime.identities.round('finance')
    // one more call, and not one that is changed: an area that counts what it uses counts a call when it is written down
    await t.owner`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, actor_id, release_digest, details, previous_digest, digest)
      select area_id, run_id, (select max(number) + 1 from run_events last where last.area_id = e.area_id and last.run_id = e.run_id), 'without a price', now(), type, v, actor_kind, actor_id, release_digest,
        jsonb_set(details, '{costUsd}', 'null'), digest, digest from run_events e where type = 'model.called' and actor_id = 'refund-booker' limit 1`
    expect(await agents()).toMatchObject([{ problems: ['no_price'], today: { callsWithoutPrice: 1 } }, { state: 'active', problems: [] }])
  })

  test('the days of the cost are checked', async () => {
    const refused = async (query: string) => {
      const { status, body } = await call(program, otto, 'GET', `/api/v1/areas/finance/costs?${query}`)
      return [status, body.error?.fields?.[0]?.field]
    }
    expect(await refused('from=2027-02-30')).toEqual([400, 'from'])
    expect(await refused('to=yesterday')).toEqual([400, 'to'])
    expect(await refused('from=2026-05-02&to=2026-05-01')).toEqual([400, 'to'])
    expect(await refused('from=2026-01-01&to=2026-04-03')).toEqual([400, 'from'])
    expect(await get('costs?from=2026-01-01&to=2026-04-02')).toMatchObject({ from: '2026-01-01', to: '2026-04-02', total: { calls: 0, costUsd: '0' }, days: [] })
    expect(await get('costs?to=2026-04-02')).toMatchObject({ from: '2026-04-02', to: '2026-04-02' })
  })
})

test('2,000 agents: a page comes in a second, and one is found by its name, its package or the person who answers for it', async () => {
  const names = Array.from({ length: 40 }, (_, index) => `shop-${String(index + 1).padStart(2, '0')}`)
  for (const name of names) await activeBookings(program, { area: 'sales', name, title: `Shop ${name.slice(-2)}`, readers: 48 })
  await answersFor('reader-7', otto, undefined, 'shop-23', 'sales')
  // the first question opens every package
  await agents('', otto, 'sales')
  const begin = performance.now()
  const page = await get('agents', otto, 'sales')
  const ms = performance.now() - begin
  expect(page).toMatchObject({ found: 2002, all: 2002 })
  expect(page.agents.length).toBe(100)
  expect(ms).toBeLessThan(1000)
  const last = await get('agents?from=2000&limit=200', otto, 'sales')
  expect(last.agents.map((one: any) => one.package)).toEqual(['shop-40', 'shop-40'])
  const found = async (search: string) => (await agents(`?search=${encodeURIComponent(search)}`, otto, 'sales')).map((one) => `${one.package}/${one.id}`)
  expect(await found('Reader number 48  shop 07')).toEqual(['shop-07/reader-48'])
  expect(await found('OTTO shop-23')).toEqual(['shop-23/reader-7'])
  expect(await found('nothing like it')).toEqual([])
  const { agent } = await get('agents/shop-01/reader-1', otto, 'sales')
  expect([agent.sameName.length, agent.sameName[0]]).toEqual([39, { package: 'shop-02', packageTitle: 'Shop 02', title: 'Reader number 1' }])
}, 240_000)

test('which agents read personal data, which data, and where it comes from', async () => {
  const none = { id: 'refund-booker', personal: [] }
  expect(await get('agents')).toMatchObject({ readPersonal: 0, agents: [none, { id: 'letter-reader', personal: [] }] })
  expect(await get('agents?only=personal')).toMatchObject({ found: 0, all: 2, agents: [] })
  expect(await booker()).toMatchObject({ personal: [], personalUnsaid: [] })
  await activeBookings(program, { area: 'finance', name: 'marked', title: 'Marked', readers: 1, personal: true })
  const personal = [{ id: 'invoice', title: 'Invoice', fields: ['Number of the customer'], from: ['Read an invoice'] }]
  const marked = await get('agents?only=personal')
  expect(marked).toMatchObject({ readPersonal: 3, found: 3, all: 5 })
  expect(marked.agents.map((one: any) => [one.package, one.id, one.personal])).toEqual(['refund-booker', 'reader-1', 'letter-reader'].map((id) => ['marked', id, personal]))
  expect((await get('agents/marked/letter-reader')).agent).toMatchObject({ personal, personalUnsaid: [] })
  expect(await get('agents?only=personal&search=number%201')).toMatchObject({ found: 1, readPersonal: 3 })
})

test('an approver may not see them, a key may, and nothing of another area is seen', async () => {
  const approver = await addPerson(program, 'Anna', { finance: ['approver'] })
  const auditor = await addPerson(program, 'Aldo', { finance: ['auditor'] })
  const key = await addKey(program, 'finance', 'auditor')
  for (const path of ['agents', 'agents/bookings/refund-booker', 'costs']) {
    const status = async (who: TestCaller, area = 'finance') => (await call(program, who, 'GET', `/api/v1/areas/${area}/${path}`)).status
    expect([path, await status(approver), await status(auditor), await status(key), await status(auditor, 'sales')]).toEqual([path, 403, 200, 200, 404])
  }
})
