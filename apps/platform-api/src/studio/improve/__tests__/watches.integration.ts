/**
 * The work of an agent is looked at by itself (EVA-7): when, for how much money, and what stops it. The Runtime is made up; the clock is the test's.
 * Run by `bun run test:platform studio/improve/__tests__/watches` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { oneAfterTheOther } from '../../../../test/helpers/at-once.ts'
import { WAITS_MS } from '../../runtimes/orders.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'
import { dropRuntime } from '../../hosted/steps.ts'
import { lookAround } from '../looking.ts'
import { improveEnv } from '../routes.ts'
import { changesOf, DAY_MS, EVERY_SIGN, findingsWorld, type FindingsWorld, type Groups, HOUR_MS, type Improve, twoAgents } from './findings-world.ts'

setDefaultTimeout(60_000)
const MINUTE_MS = 60_000
const NOTHING = { looks: 0, changes: 0, failed: 0 }
const LOOK = { looks: 1, changes: 0, failed: 0 }

let w: FindingsWorld
beforeAll(async () => {
  w = await findingsWorld('watches')
})
beforeEach(async () => {
  await w.anew()
})
afterAll(async () => w?.close())

const next = async (agent?: string) => (await w.watch(agent)).nextAt
/** Until six in the morning, or another hour, that comes next. */
const toMorning = (hours = 6) => {
  const { clock } = w.j.m.w
  const ms = Math.floor(clock.now / DAY_MS) * DAY_MS + hours * HOUR_MS - clock.now
  return ms > 0 ? ms : ms + DAY_MS
}

describe('the rhythm', () => {
  test('is off until somebody turns it on, and offers what most need', async () => {
    const offered = await w.watches()
    expect(offered.map(({ agent, area, isOn, version }) => [agent, area, isOn, version])).toEqual([['letters', 'finance', false, 0], ['refunds', 'finance', false, 0]])
    expect(offered[1]).toMatchObject({ every: 'day', afterLow: 20, monthUsd: '20', proposeFrom: 'high', timeZone: 'UTC', spentUsd: '0', nextAt: null, lookedAt: null, problem: null, setBy: null })
    expect(await w.after(3 * DAY_MS)).toEqual(NOTHING)
    expect(await w.orders()).toEqual([])
  })

  test('begins within a minute, and then every morning at six', async () => {
    const on = await w.set()
    expect(on).toMatchObject({ isOn: true, version: 1, isLooking: false, setBy: { id: w.A.editor.userId } })
    expect(await w.round()).toEqual(LOOK)
    const order = await w.order<Groups>('groups')
    expect(order).toMatchObject({ link: 14, area: 'try-out', from: 'finance', groups: { package: 'refund', agent: 'refunds', days: 30, usd: '5.00', tests: [], known: [], signs: EVERY_SIGN } })
    expect(await w.watch()).toMatchObject({ isLooking: true, problem: null })
    // it goes on: the same minute, or another program at the same moment, gives no other order
    expect(await w.after(MINUTE_MS)).toEqual(NOTHING)
    await w.found(order, [])
    expect(await w.round()).toEqual(NOTHING)
    const done = await w.watch()
    expect(done).toMatchObject({ isLooking: false, spentUsd: '0.08' })
    const at = new Date(done.nextAt!)
    expect([at.getUTCHours(), at.getUTCMinutes(), at.getTime() > w.j.m.w.clock.now, at.getTime() - w.j.m.w.clock.now <= DAY_MS]).toEqual([6, 0, true, true])
    expect(await w.after(toMorning(5) - MINUTE_MS)).toEqual(NOTHING)
    expect(await w.after(HOUR_MS + 2 * MINUTE_MS)).toEqual(LOOK)
  })

  test('follows the clock of the person, every hour, and every Monday', async () => {
    const sets = [['hour', 'Europe/Berlin'], ['day', 'America/New_York'], ['week', 'Asia/Kolkata']] as const
    for (const [every, timeZone] of sets) {
      await w.set({ every, timeZone, afterLow: null })
      expect(await w.round()).toEqual(LOOK)
      await w.found(await w.order<Groups>('groups'), [])
      await w.round()
      const at = new Date((await next())!)
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map(({ type, value }) => [type, value]))
      expect([every, at.getTime() > w.j.m.w.clock.now, parts.minute, every !== 'hour' && parts.hour, every === 'week' && parts.weekday]).toEqual([every, true, '00', every === 'hour' ? false : '06', every === 'week' ? 'Mon' : false])
      expect(at.getTime() - w.j.m.w.clock.now).toBeLessThanOrEqual({ hour: HOUR_MS, day: DAY_MS + HOUR_MS, week: 7 * DAY_MS + HOUR_MS }[every])
      await w.set({ isOn: false })
      expect(await next()).toBeNull()
    }
  })

  test('begins earlier after so many low marks, once an hour at most', async () => {
    await w.set({ every: 'week', afterLow: 20 })
    await w.round()
    await w.found(await w.order<Groups>('groups'), [])
    await w.low(19)
    expect(await w.after(2 * HOUR_MS)).toEqual(NOTHING)
    await w.low(20)
    expect(await w.round()).toEqual(LOOK)
    // told before the look has read them
    await w.found(await w.order<Groups>('groups'), [])
    await w.low(25)
    expect(await w.after(30 * MINUTE_MS)).toEqual(NOTHING)
    expect(await w.after(31 * MINUTE_MS)).toEqual(LOOK)
    // those of another agent say nothing
    await w.found(await w.order<Groups>('groups'), [])
    await w.low(0)
    await w.low(500, 'letters')
    expect(await w.after(3 * HOUR_MS)).toEqual(NOTHING)
  })

  test('with a look that takes longer, this time is left out', async () => {
    await w.set({ every: 'hour' })
    await w.round()
    const order = await w.order<Groups>('groups')
    for (let hours = 0; hours < 3; hours++) {
      // the Runtime says that it is at it
      await w.runtime.news({ busy: [order.id], free: 0 })
      for (let minutes = 0; minutes < 60; minutes += 5) {
        await w.runtime.news({ busy: [order.id], free: 0 })
        w.j.m.w.clock.now += 5 * MINUTE_MS
      }
      await w.runtime.news({ busy: [order.id], free: 0 })
      expect(await w.round()).toEqual(NOTHING)
      expect(Date.parse((await next())!)).toBeGreaterThan(w.j.m.w.clock.now)
    }
    await w.found(order, [w.group('Reads the wrong amount', [1, 2])])
    expect((await w.finding('Reads the wrong amount')).finding.cases).toBe(3)
    expect(await w.after(HOUR_MS)).toMatchObject({ looks: 1, failed: 0 })
  })

  test('of two agents: one after the other, and each tells of its own', async () => {
    await w.set()
    await w.set({ agent: 'letters', monthUsd: '8' })
    expect(await w.round()).toEqual(LOOK)
    const first = await w.order<Groups>('groups')
    // a project has one look at a time
    expect(await w.round()).toEqual(NOTHING)
    await w.found(first, [])
    expect(await w.round()).toEqual(LOOK)
    const second = await w.order<Groups>('groups')
    expect([first, second].map(({ groups }) => [groups.agent, groups.usd]).sort()).toEqual([['letters', '2.00'], ['refunds', '5.00']])
    await w.found(second, [])
    await w.round()
    expect((await w.watches()).map(({ agent, spentUsd, isLooking }) => [agent, spentUsd, isLooking])).toEqual([['letters', '0.08', false], ['refunds', '0.08', false]])
  })
})

test('of seven projects at the same Runtime: five orders at once, and the others when one of those is over', async () => {
  for (let n = 0; n < 7; n++) {
    if (n > 0) w.project = await w.j.project(twoAgents())
    await w.set()
  }
  expect(await w.round()).toEqual({ looks: 5, changes: 0, failed: 0 })
  expect(await w.after(MINUTE_MS)).toEqual(NOTHING)
  // a Runtime takes four with one question
  const orders = [...(await w.orders()), ...(await w.orders())] as Groups[]
  expect(orders).toHaveLength(5)
  await w.found(orders[0]!, [])
  expect(await w.after(MINUTE_MS)).toEqual(LOOK)
  for (const order of orders.slice(1)) await w.found(order, [])
  expect(await w.after(MINUTE_MS)).toEqual(LOOK)
})

describe('the money of a month', () => {
  test('is counted once for each order, also for what a look had spent when it failed', async () => {
    await w.set({ every: 'hour', monthUsd: '2' })
    await w.round()
    const order = await w.order<Groups>('groups')
    expect(order.groups.usd).toBe('0.50')
    await w.runtime.send('POST', `/orders/${order.id}/progress`, JSON.stringify({ groups: { looked: 1, of: 9 }, spentUsd: '0.3' }))
    expect((await w.watch()).spentUsd).toBe('0.3')
    expect((await w.runtime.answer(order.id, { failed: 'could_not_run', message: 'The settings of the area are wrong.' })).status).toBe(200)
    await Promise.all([w.round(), w.round(), w.round()])
    expect(await w.watch()).toMatchObject({ spentUsd: '0.3', problem: 'failed', isLooking: false })
    expect(await w.after(30 * MINUTE_MS)).toEqual(NOTHING)
    expect(await w.after(31 * MINUTE_MS)).toEqual(LOOK)
    await w.found(await w.order<Groups>('groups'), [], { costUsd: '0.5' })
    await w.round()
    expect(await w.watch()).toMatchObject({ spentUsd: '0.8', problem: null })
  })

  test('ends in a sentence, and nothing else ends', async () => {
    await w.set({ every: 'hour', monthUsd: '1', proposeFrom: 'low' })
    await w.round()
    await w.found(await w.order<Groups>('groups'), [w.group('Reads the wrong amount', [4])], { costUsd: '1.00' })
    expect(await w.after(61 * MINUTE_MS)).toEqual(NOTHING)
    expect(await w.watch()).toMatchObject({ problem: 'money', spentUsd: '1', isOn: true })
    // a person can still look, and an agent of the same project has money of its own
    await w.look([])
    await w.set({ agent: 'letters' })
    expect(await w.round()).toEqual(LOOK)
    await w.found(await w.order<Groups>('groups'), [])
    // more money: it goes on at once
    await w.set({ monthUsd: '3' })
    expect(await w.round()).toMatchObject({ looks: 1, changes: 1 })
    const [first, second] = (await w.orders()).sort((a, b) => (a.do < b.do ? -1 : 1)) as [Groups, Improve]
    expect([first.groups.usd, second.improve.usd].map(Number).reduce((a, b) => a + b)).toBeLessThanOrEqual(2)
    // the next month has all of it again, and the old one stays as it was
    await w.found(first, [], { costUsd: '0.10' })
    await w.tried(second, { spentUsd: '0.20' })
    await w.round()
    expect((await w.watch()).spentUsd).toBe('1.3')
    await w.set({ monthUsd: '1.2' })
    expect(await w.after(61 * MINUTE_MS)).toEqual(NOTHING)
    expect((await w.watch()).problem).toBe('money')
    await w.after(32 * DAY_MS)
    expect(await w.watch()).toMatchObject({ problem: null, isLooking: true, spentUsd: '0' })
    expect((await w.j.m.w.t.admin`select usd::text as usd from studio_watch_months where org_id = ${w.org} and project_id = ${w.project} order by usd desc`).map(({ usd }: { usd: string }) => usd)).toContain('1.30')
  })

  test('is never promised twice, however many orders wait', async () => {
    await w.set({ every: 'hour', monthUsd: '4', proposeFrom: 'low' })
    await w.round()
    await w.found(await w.order<Groups>('groups'), Array.from({ length: 4 }, (_, n) => w.group(`Mistake ${n}`, [3 + n])), { costUsd: '1' })
    // the Runtime takes them, and none ends
    const most = new Map<string, number>()
    for (let rounds = 0; rounds < 5; rounds++) {
      await w.after(HOUR_MS + MINUTE_MS)
      for (const order of await w.orders()) most.set(order.id, Number(order.do === 'groups' ? order.groups.usd : order.improve.usd))
    }
    const promised = 1 + [...most.values()].reduce((a, b) => a + b, 0)
    expect([most.size, promised <= 4, promised > 3]).toEqual([2, true, true])
  })
})

describe('when something is in the way', () => {
  test('a Runtime that is away gets no order for each hour, and then one look for the whole time', async () => {
    await w.set({ every: 'hour' })
    await w.round()
    await w.found(await w.order<Groups>('groups'), [])
    const { deps, t, clock } = w.j.m.w
    const alone = () => lookAround(t.db, { env: improveEnv(deps), enabled: () => true, logger: { warn: () => {} } })
    for (let hours = 0; hours < 30; hours++) {
      clock.now += HOUR_MS
      await alone()
    }
    expect((await w.watch()).problem).toBe('silent')
    expect(await t.admin`select 1 from studio_runtime_orders where project_id = ${w.project} and state in ('waiting', 'taken')`).toHaveLength(0)
    expect(await w.after(16 * MINUTE_MS)).toEqual(LOOK)
    expect(await w.order<Groups>('groups')).toMatchObject({ groups: { days: 30 } })
    expect(await w.watch()).toMatchObject({ problem: null, isLooking: true })
  })

  test('an order that nobody took, or whose program died, is made again', async () => {
    await w.set()
    await w.round()
    const { t, clock } = w.j.m.w
    clock.now += WAITS_MS + MINUTE_MS
    await watchRuntimes(t.db, clock.now)
    expect(await w.round()).toEqual(NOTHING)
    expect(await w.watch()).toMatchObject({ problem: 'not_taken', isLooking: false, spentUsd: '0' })
    expect(await w.after(61 * MINUTE_MS)).toEqual(LOOK)
  })

  test('without a model that answers it is tried again after an hour', async () => {
    await w.set()
    await w.round()
    await w.found(await w.order<Groups>('groups'), [], { end: 'no_model', waiting: 7, costUsd: '0' })
    expect(await w.round()).toEqual(NOTHING)
    expect(await w.watch()).toMatchObject({ problem: 'no_model' })
    expect(await w.after(59 * MINUTE_MS)).toEqual(NOTHING)
    expect(await w.after(2 * MINUTE_MS)).toEqual(LOOK)
  })

  test('says why nothing runs: the area takes it back, an older Runtime, no name of the package', async () => {
    await w.set()
    const areas = w.runtime.areas as Array<{ id: string; improves?: string[] }>
    try {
      w.runtime.areas = areas.map(({ improves: _, ...area }) => area)
      expect(await w.round()).toEqual(NOTHING)
      expect(await w.watch()).toMatchObject({ problem: 'not_allowed', isOn: true })
      w.runtime.areas = areas
      w.runtime.link = 11
      expect(await w.after(61 * MINUTE_MS)).toEqual(NOTHING)
      expect(await w.watch()).toMatchObject({ problem: 'too_old' })
    } finally {
      ;[w.runtime.areas, w.runtime.link] = [areas, 14]
    }
    const head = (await w.j.files(w.project)).files.get('agent-package.yaml')!
    await w.j.ok(w.A.editor, 'POST', `/projects/${w.project}/versions`, { base: 1, message: 'No name', files: [{ path: 'agent-package.yaml', content: head.replace('name: refund\n', '') }], deleted: [] })
    expect(await w.after(61 * MINUTE_MS)).toEqual(NOTHING)
    expect((await w.watches()).map(({ agent, problem }) => [agent, problem])).toEqual([['refunds', 'no_package']])
    // it can always be turned off, and nothing more is done
    await w.j.refused(w.A.editor, 'PUT', `/projects/${w.project}/improve/watches`, { runtimeId: w.runtime.id, area: 'finance', agent: 'refunds', isOn: true, every: 'day', afterLow: null, monthUsd: '20', proposeFrom: null, version: 1 }, 409, 'conflict')
  })

  test('two programs at the same moment, and one that is killed in the middle, make one order', async () => {
    await w.set()
    const { deps, t } = w.j.m.w
    await w.runtime.news({ free: 0 })
    const at = (over: object = {}) => lookAround(t.db, { env: { ...improveEnv(deps), ...over }, enabled: () => true, logger: { warn: () => {} } })
    // killed before the end of the transaction: nothing of it is there
    const killed = await at({ audit: { record: async () => { throw new Error('killed') } } })
    expect(killed.failed).toBe(1)
    expect(await t.admin`select 1 from studio_wrong_looks where project_id = ${w.project}`).toHaveLength(0)
    w.j.m.w.clock.now += 61 * MINUTE_MS
    await w.runtime.news({ free: 0 })
    const rounds = await Promise.all(Array.from({ length: 6 }, () => at()))
    expect(rounds.reduce((sum, { looks }) => sum + looks, 0)).toBe(1)
    expect(await w.orders()).toHaveLength(1)
  })

  test('with the switch off, or in an organisation that is gone, nothing runs', async () => {
    await w.set()
    const { deps, t } = w.j.m.w
    await w.runtime.news({ free: 0 })
    expect(await lookAround(t.db, { env: improveEnv(deps), enabled: () => false, logger: { warn: () => {} } })).toEqual(NOTHING)
    await t.admin`update studio_projects set deleted_at = now() where id = ${w.project}`
    expect(await w.round()).toEqual(NOTHING)
  })
})

describe('a proposal by itself', () => {
  const NAME = 'Reads the amount of the old form'

  test('is tried for the worst that is bad enough, and waits for a person', async () => {
    await w.set({ proposeFrom: 'high' })
    await w.round()
    const [bad, small, single] = [w.group(NAME, [2, 3, 6]), w.group('Sounds annoyed', [1, 1], {}, { kind: 'tone' }), w.group('Once only', [1])]
    await w.found(await w.order<Groups>('groups'), [small, single, bad])
    expect(await w.round()).toEqual({ looks: 0, changes: 1, failed: 0 })
    const order = await w.order<Improve>('improve')
    expect(order).toMatchObject({ from: 'finance', area: 'try-out', improve: { package: 'refund', group: bad.id, ways: 3, usd: '10.00', knows: ['describe', 'search', 'tool'] } })
    expect((await w.finding(NAME)).finding).toMatchObject({ severity: 'high', state: 'new', change: { state: 'running' } })
    // while it is tried, no second one begins
    expect(await w.after(MINUTE_MS)).toEqual(NOTHING)
    await w.tried(order)
    expect(await w.round()).toEqual(NOTHING)
    const { finding, events } = await w.finding(NAME)
    expect(finding).toMatchObject({ state: 'working', change: { id: order.id, state: 'done', verdict: 'better', decision: null } })
    expect(events.map(({ what, by }) => [what, by])).toEqual([['proposal', null], ['severity', null], ['opened', null]])
    expect(await changesOf(w)).toMatchObject([{ id: order.id, isByItself: true }])
    // the project is as it was: only a person takes it over
    expect((await w.j.files(w.project)).version).toBe(1)
    expect(await w.watch()).toMatchObject({ spentUsd: '0.48' })
  })

  test('begins with a look at the moment in which the answer of another look comes: none waits for the other', async () => {
    await w.set({ proposeFrom: 'high' })
    await w.round()
    await w.found(await w.order<Groups>('groups'), [w.group(NAME, [2, 3, 6])])
    w.j.m.w.clock.now += DAY_MS
    const round = await oneAfterTheOther(
      w.j.m.w,
      // as the answer does it: its turn first, and then the findings
      (tx) => tx`select pg_advisory_xact_lock(hashtextextended(${`studio-improve:${w.project}`}, 0))`,
      () => w.round(),
      (tx) => tx`select id from studio_findings where org_id = ${w.org} order by id for update`,
    )
    expect(round).toEqual({ looks: 1, changes: 1, failed: 0 })
  })

  test('goes to the next one when nothing helped, and does not try the same again', async () => {
    await w.set({ proposeFrom: 'low', every: 'week', afterLow: null })
    await w.round()
    await w.found(await w.order<Groups>('groups'), [w.group(NAME, [9]), w.group('Another', [2, 2])])
    await w.round()
    await w.tried(await w.order<Improve>('improve'), { ways: [], best: null, tests: [], testsOf: 0 })
    expect((await w.finding(NAME)).events[0]).toMatchObject({ what: 'nothing_helped' })
    expect(await w.round()).toEqual({ looks: 0, changes: 1, failed: 0 })
    await w.tried(await w.order<Improve>('improve'))
    expect(await w.round()).toEqual(NOTHING)
    expect(await w.after(DAY_MS)).toEqual(NOTHING)
    expect((await w.finding('Another')).finding.state).toBe('working')
  })

  test('that no Runtime took is tried again, three times', async () => {
    await w.set({ proposeFrom: 'low', every: 'week', afterLow: null })
    await w.round()
    await w.found(await w.order<Groups>('groups'), [w.group(NAME, [9])])
    const { t, clock } = w.j.m.w
    let begun = 0
    for (let round = 0; round < 8; round++) {
      begun += (await w.round()).changes
      clock.now += WAITS_MS + MINUTE_MS
      await watchRuntimes(t.db, clock.now)
    }
    expect(begun).toBe(3)
    expect((await w.watch()).spentUsd).toBe('0.08')
  })

  test('is not made when somebody wants none, and one that a person dismissed is left alone', async () => {
    await w.set({ proposeFrom: null })
    await w.round()
    await w.found(await w.order<Groups>('groups'), [w.group(NAME, [9])])
    expect(await w.round()).toEqual(NOTHING)
    await w.say((await w.finding(NAME)).finding.id, { state: 'dismissed', why: 'The old form is gone on Monday.' })
    await w.set({ proposeFrom: 'low' })
    expect((await w.round()).changes).toBe(0)
  })
})

describe('what somebody sets', () => {
  const body = (over: object = {}) => ({ runtimeId: w.runtime.id, area: 'finance', agent: 'refunds', isOn: true, every: 'day', afterLow: 20, monthUsd: '20', proposeFrom: 'high', timeZone: 'UTC', version: 0, ...over })
  const put = (over: object = {}, who = w.A.editor) => w.j.call(who, 'PUT', `/projects/${w.project}/improve/watches`, body(over))

  test('is set once when it is sent twice, and never over what somebody else has set', async () => {
    const twice = await Promise.all([put(), put(), put()])
    expect(twice.map(({ status, body: { version } }) => [status, version]).sort()).toEqual([[200, 1], [200, 1], [200, 1]])
    expect((await put()).body.version).toBe(1)
    const other = await put({ monthUsd: '50' }, w.A.admin)
    expect([other.status, other.body.error.details.reason]).toEqual([409, 'changed'])
    const both = await Promise.all([put({ monthUsd: '50', version: 1 }, w.A.admin), put({ monthUsd: '5', version: 1 })])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    const rows = await w.j.m.w.t.admin`select details from audit_events where org_id = ${w.org} and action = 'studio.watch.set' and target_id = ${w.project} order by id`
    expect(rows.map(({ details }: { details: Record<string, unknown> }) => [details.agent, details.isOn])).toEqual([['refunds', true], ['refunds', true]])
  })

  test('is refused when it is wrong, with the name of the field', async () => {
    const wrong: Array<[object, string]> = [
      [{ every: null, afterLow: null }, 'every'], [{ every: 'minute' }, 'every'], [{ afterLow: 0 }, 'afterLow'], [{ afterLow: 10_001 }, 'afterLow'], [{ monthUsd: '0' }, 'monthUsd'], [{ monthUsd: '10000.01' }, 'monthUsd'], [{ monthUsd: 20 }, 'monthUsd'],
      [{ monthUsd: '1e3' }, 'monthUsd'], [{ proposeFrom: 'bad' }, 'proposeFrom'], [{ timeZone: 'Mars/Base' }, 'timeZone'], [{ timeZone: '' }, 'timeZone'], [{ agent: 'nobody' }, 'agent'], [{ agent: '../x' }, 'agent'], [{ version: undefined }, 'version'],
      [{ isOn: 'yes' }, 'isOn'], [{ runtimeId: 'x' }, 'runtimeId'], [{ more: 1 }, 'more'],
    ]
    for (const [over, field] of wrong) {
      const { status, text } = await put(over)
      expect([field, status, text.includes(field)]).toEqual([field, 400, true])
    }
    const nowhere = await put({ area: 'try-out' })
    expect([nowhere.status, nowhere.body.error.details.reason]).toEqual([409, 'not_allowed'])
  })
})

test('a Runtime goes while somebody works with what belongs to it: none waits for the other', async () => {
  await w.set({ proposeFrom: 'high' })
  await w.round()
  await w.found(await w.order<Groups>('groups'), [w.group('Reads the amount of the old form', [2, 3, 6])])
  const { t } = w.j.m.w
  const isBack = 'nothing of this stays'
  // what each of them holds before it names the Runtime in a new row
  for (const first of ['studio_agent_watches', 'studio_runtime_orders', 'studio_findings', null]) {
    const goes = () => t.db.withOrg(w.org, async (tx) => {
      await dropRuntime(tx, w.runtime.id, new Date())
      throw new Error(isBack)
    }).catch((err: Error) => err.message)
    const said = await oneAfterTheOther(
      w.j.m.w,
      (tx) => first === null ? tx`select pg_advisory_xact_lock(hashtextextended(${`studio-agents:${w.runtime.id}`}, 0))` : tx.unsafe(`select from ${first} where runtime_id = '${w.runtime.id}' for update`),
      goes,
      (tx) => tx`select from studio_runtimes where id = ${w.runtime.id} for key share`,
    )
    expect([first, said]).toEqual([first, isBack])
  }
})

test('an organisation that has Studio off keeps nobody else from their turn, however much is due in it', async () => {
  await w.set()
  const { deps, t } = w.j.m.w
  await w.runtime.news({ free: 0 })
  const [other, project] = [w.j.m.c.orgB.id, crypto.randomUUID()]
  await t.admin.begin(async (tx) => {
    // only what the question reads is there
    await tx`set local session_replication_role = replica`
    await tx`insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes) values (${project}, ${other}, 'Left alone', 1, 0, 0, 0)`
    await tx`
      insert into studio_agent_watches (org_id, id, project_id, runtime_id, area, package, agent, is_on, every, month_usd, set_at, next_at)
      select ${other}, gen_random_uuid(), ${project}, gen_random_uuid(), 'finance', 'left', 'agent-' || n, true, 'day', 5, now(), '2020-01-01' from generate_series(1, 450) n`
  })
  try {
    expect(await lookAround(t.db, { env: improveEnv(deps), enabled: (orgId) => orgId !== other, logger: { warn: () => {} } })).toEqual(LOOK)
  } finally {
    await t.admin`delete from studio_agent_watches where org_id = ${other}`
    await t.admin`delete from studio_projects where id = ${project}`
  }
})
