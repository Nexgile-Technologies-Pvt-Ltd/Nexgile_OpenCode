/** Pauses that have an end, and those that are planned: on a real database, with the clock in our hand. docs/agents/stops.md#a-pause-that-is-planned */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { continueSignal } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { closeArea, getRun, listAreaEvents, putArea } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/index.ts'
import { type NewPlan, PauseKeeper, PausePlans, StopKeeper, type StoppedBy, StopSwitches, StoredStops } from '../index.ts'

const HOUR = 3_600_000
const otto: StoppedBy = { kind: 'person', id: 'otto' }
let t: TestStore
let sql: SQL
let clock: ManualClock
let record: StoredRunRecord
let switches: StopSwitches
let plans: PausePlans
let stops: StoredStops
let releaseId: string
let signals: string[]
let warnings: string[]
/** The newest event of the area before the test. */
let before: number

beforeAll(async () => {
  t = await createTestStore({ connections: 12 })
  sql = new SQL(t.ownerUrl, { max: 2 })
  releaseId = await addTestRelease(t.store, 'finance')
  await sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values ('otto', 'https://id.example.com', 'otto', 'otto@acme.test', 'Otto', now(), now())`
  await sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', 'otto', 'operator', 'hand', 'test', now())`
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  // a Friday. Berlin is an hour ahead
  clock = new ManualClock(new Date('2027-01-08T12:00:00.000Z'))
  record = new StoredRunRecord({ store: t.store, clock, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) } })
  switches = new StopSwitches({ store: t.store, clock })
  plans = new PausePlans({ store: t.store, clock })
  stops = new StoredStops({ store: t.store, record, clock })
  signals = []
  warnings = []
  await sql`update stops set ended_at = now(), ended_by = 'test', end_reason = 'The test before is over.' where ended_at is null`
  await sql`delete from planned_pauses`
  await sql`delete from stopped_runs`
  await sql`delete from notices`
  await inZone('Europe/Berlin')
  before = Math.max(0, ...(await t.store.inArea('finance', (tx) => listAreaEvents(tx, { limit: 1 }))).map(({ number }) => number))
})

const inZone = (timeZone: string) => t.store.asAdministrator((tx) => putArea(tx, { id: 'finance', name: 'Finance', timeZone, at: clock.now() }))
const keeper = () =>
  new StopKeeper({ store: t.store, record, clock, log: { warn: (event) => void warnings.push(event) }, engine: { signal: async ({ name }) => (signals.push(name), 'taken') }, cancel: async () => true })
const at = (time: string): void => void clock.jump(time)
const NIGHT: NewPlan = { covers: 'connection', id: 'sap', reason: 'The weekly update of SAP.', times: { eachWeek: { days: [7], from: '02:00', to: '06:00', weeks: null } } }
const plan = async (more: Partial<NewPlan> = {}, areaId = 'finance') => {
  const result = await plans.add(areaId, { ...NIGHT, ...more }, otto)
  if (result.kind === 'refused') throw new Error(result.message)
  return result.plan
}
const once = (from: string, to: string): NewPlan['times'] => ({ once: { from: new Date(from), to: new Date(to) } })
const open = async () => (await switches.list('finance')).map(({ covers, id, until, plan: of, by }) => ({ covers, id, until, plan: of, by }))
const holds = async (connection = 'sap') => (await stops.covering({ areaId: 'finance', connection }))?.until ?? null
/** What the record of the area says about stops since this test began, the oldest first. */
const events = async () =>
  (await t.store.inArea('finance', (tx) => listAreaEvents(tx, { limit: 200 }))).filter(({ type, number }) => type.startsWith('stop.') && number > before).sort((a, b) => a.number - b.number).map(({ type, actor, details }) => ({ type, by: actor.kind, details }))

describe('a pause that is planned for each week', () => {
  test('it begins and ends by the clock of the area, writes both into the record, and comes again a week later', async () => {
    const { planId, next, timeZone, byName } = await plan()
    expect({ next: next.map(({ from }) => from.toISOString()), timeZone, byName }).toEqual({ next: ['2027-01-10T01:00:00.000Z', '2027-01-17T01:00:00.000Z', '2027-01-24T01:00:00.000Z'], timeZone: 'Europe/Berlin', byName: 'Otto' })
    at('2027-01-10T00:59:59.999Z')
    expect(await keeper().round()).toMatchObject({ begun: 0, over: 0 })
    expect(await holds()).toBeNull()

    at('2027-01-10T01:00:00Z')
    expect(await keeper().round()).toMatchObject({ begun: 1, over: 0 })
    const mine = { covers: 'connection' as const, id: 'sap', until: '2027-01-10T05:00:00.000Z', plan: planId, by: 'otto' }
    expect(await open()).toEqual([mine])
    expect(await holds('crm')).toBeNull()
    expect((await plans.list('finance')).plans[0]).toMatchObject({ planId, stopId: (await switches.list('finance'))[0]!.stopId, next: [{ from: new Date('2027-01-10T01:00:00Z') }, {}, {}] })
    at('2027-01-10T04:59:59.999Z')
    expect(await keeper().round()).toMatchObject({ begun: 0, over: 0 })
    at('2027-01-10T05:00:00Z')
    expect(await keeper().round()).toMatchObject({ begun: 0, over: 1 })
    expect([await open(), await holds()]).toEqual([[], null])

    at('2027-01-17T01:00:01Z')
    expect(await keeper().round()).toMatchObject({ begun: 1 })
    expect(await open()).toEqual([{ ...mine, until: '2027-01-17T05:00:00.000Z' }])
    const said = { stopId: expect.any(String), covers: 'connection', id: 'sap', form: 'pause', reason: NIGHT.reason, until: '2027-01-10T05:00:00.000Z', plan: planId }
    expect((await events()).slice(0, 3)).toEqual([
      { type: 'stop.planned', by: 'person', details: { plan: planId, covers: 'connection', id: 'sap', reason: NIGHT.reason, times: { eachWeek: { days: [7], from: '02:00', to: '06:00', weeks: null } } } },
      { type: 'stop.set', by: 'system', details: { ...said, by: 'otto' } },
      { type: 'stop.lifted', by: 'system', details: { ...said, why: 'The planned time is over.' } },
    ])
  })

  test('a program that was away begins it late, for what is left of it; and when all of it is over, not at all', async () => {
    await plan()
    at('2027-01-10T03:30:00Z')
    expect(await keeper().round()).toMatchObject({ begun: 1 })
    expect(await holds()).toBe('2027-01-10T05:00:00.000Z')
    // it was killed in the middle of the pause, and comes back in the next week, right after the next one
    at('2027-01-17T05:00:00Z')
    expect(await keeper().round()).toMatchObject({ begun: 0, over: 1 })
    expect(await open()).toEqual([])
    at('2027-01-24T01:00:00Z')
    expect(await keeper().round()).toMatchObject({ begun: 1 })
  })

  test('several programs look in the same moment: it is set once and ends once', async () => {
    await plan()
    at('2027-01-10T01:00:00Z')
    const round = async () => (await Promise.all(Array.from({ length: 8 }, () => new PauseKeeper({ store: t.store, clock, log: { warn: (event) => void warnings.push(event) } }).round()))).reduce((all, { begun, over }) => [all[0]! + begun, all[1]! + over], [0, 0])
    expect(await round()).toEqual([1, 0])
    at('2027-01-10T05:00:00Z')
    expect(await round()).toEqual([0, 1])
    expect([(await events()).map(({ type }) => type), warnings]).toEqual([['stop.planned', 'stop.set', 'stop.lifted'], []])
  })

  test('a person takes it away before its end: it stays away, and comes again in the next week', async () => {
    const { planId } = await plan()
    const early = async () => (await plans.list('finance')).plans.map(({ stopId, endedEarly }) => [stopId !== null, endedEarly])
    expect(await early()).toEqual([[false, false]])
    at('2027-01-10T01:00:00Z')
    // its time has come, and the round has not: nobody has ended anything
    expect(await early()).toEqual([[false, false]])
    await keeper().round()
    expect(await early()).toEqual([[true, false]])
    at('2027-01-10T02:00:00Z')
    expect(await switches.lift('finance', (await switches.list('finance'))[0]!.stopId, 'SAP is back already.', otto)).toBe('lifted')
    for (const time of ['2027-01-10T02:00:02Z', '2027-01-10T04:59:00Z', '2027-01-10T05:00:00Z']) {
      at(time)
      expect(await keeper().round()).toMatchObject({ begun: 0, over: 0 })
    }
    // what a page shows in the meantime
    at('2027-01-10T03:00:00Z')
    expect((await plans.list('finance')).plans).toMatchObject([{ planId, stopId: null, endedEarly: true, next: [{ from: new Date('2027-01-10T01:00:00Z') }, {}, {}] }])
    at('2027-01-17T01:00:00Z')
    expect(await early()).toEqual([[false, false]])
    expect(await keeper().round()).toMatchObject({ begun: 1 })
  })

  test('whole days that touch each other: nothing goes out between them', async () => {
    await plan({ times: { eachWeek: { days: [6, 7], from: '00:00', to: '00:00', weeks: null } } })
    at('2027-01-08T23:00:00Z')
    await keeper().round()
    at('2027-01-09T23:00:00Z')
    let gap = 0
    const look = setInterval(() => void holds().then((until) => (gap += until === null ? 1 : 0)), 1)
    expect(await keeper().round()).toMatchObject({ begun: 1, over: 1 })
    clearInterval(look)
    expect([await holds(), gap]).toEqual(['2027-01-10T23:00:00.000Z', 0])
  })

  test('the area moves to another time zone: its plans move with it, also the one that should have begun', async () => {
    await plan()
    await inZone('America/New_York')
    expect(await keeper().round()).toMatchObject({ begun: 0 })
    expect((await plans.list('finance')).plans[0]!.next[0]).toEqual({ from: new Date('2027-01-10T07:00:00Z'), to: new Date('2027-01-10T11:00:00Z') })
    at('2027-01-10T01:00:00Z')
    expect(await keeper().round()).toMatchObject({ begun: 0 })
    await inZone('Europe/Berlin')
    expect(await keeper().round()).toMatchObject({ begun: 1 })
  })

  test('in the night in which the clock goes forward, and in the one in which it goes back', async () => {
    await plan()
    at('2027-03-28T01:00:00Z')
    await keeper().round()
    expect(await holds()).toBe('2027-03-28T04:00:00.000Z')
    at('2027-10-31T00:00:00Z')
    await keeper().round()
    expect(await holds()).toBe('2027-10-31T05:00:00.000Z')
  })
})

test('once: it begins, ends, and the plan is gone', async () => {
  await plan({ covers: 'area', id: null, times: once('2027-01-09T20:00:00Z', '2027-01-09T22:30:00Z') })
  at('2027-01-09T20:00:00Z')
  await keeper().round()
  expect(await open()).toMatchObject([{ covers: 'area', id: null, until: '2027-01-09T22:30:00.000Z' }])
  at('2027-01-09T22:30:00Z')
  expect(await keeper().round()).toMatchObject({ over: 1 })
  expect([await open(), (await plans.list('finance')).plans, (await events()).map(({ type }) => type)]).toEqual([[], [], ['stop.planned', 'stop.set', 'stop.lifted', 'stop.plan_over']])
  expect((await sql`select count(*)::int as n from planned_pauses`)[0].n).toBe(0)
})

test('a plan for now holds with the next round, and who presses twice has one plan', async () => {
  const times = once('2027-01-08T11:00:00Z', '2027-01-08T14:00:00Z')
  const first = await plan({ times })
  expect(await plans.add('finance', { ...NIGHT, times }, otto)).toMatchObject({ kind: 'planned', isNew: false, plan: { planId: first.planId } })
  expect(await keeper().round()).toMatchObject({ begun: 1 })
  expect(await holds()).toBe('2027-01-08T14:00:00.000Z')
})

test('a plan that is deleted comes no more, and what holds because of it is over with it', async () => {
  const [one, other] = [await plan(), await plan({ id: 'crm' })]
  const byHand = await switches.set('finance', { covers: 'connection', id: 'sap', form: 'pause', reason: 'By hand.' }, otto)
  at('2027-01-10T01:00:00Z')
  await keeper().round()
  expect(await open()).toHaveLength(3)
  expect([await plans.delete('finance', one.planId, 'They do it on Mondays now.', otto), await plans.delete('finance', one.planId, 'Again.', otto)]).toEqual([true, false])
  expect((await switches.list('finance')).map(({ stopId, plan: of }) => [stopId === (byHand as { stop: { stopId: string } }).stop.stopId, of])).toEqual([[true, null], [false, other.planId]])
  expect((await events()).slice(-2)).toMatchObject([{ type: 'stop.plan_deleted', by: 'person', details: { plan: one.planId, why: 'They do it on Mondays now.' } }, { type: 'stop.lifted', by: 'person', details: { plan: one.planId, why: 'They do it on Mondays now.' } }])
  at('2027-01-17T01:00:00Z')
  expect(await keeper().round()).toMatchObject({ begun: 1 })
})

describe('a pause with an end, set by a person', () => {
  const set = async (until: string | null, more = {}) => await switches.set('finance', { covers: 'connection', id: 'sap', form: 'pause', reason: 'SAP is slow.', until: until === null ? null : new Date(until), ...more }, otto)
  const stopId = async () => (await switches.list('finance'))[0]!.stopId

  test('it ends by itself, and the same with another end is another one', async () => {
    expect(await set('2027-01-08T14:00:00Z')).toMatchObject({ kind: 'set', isNew: true, stop: { until: '2027-01-08T14:00:00.000Z', plan: null } })
    expect(await set('2027-01-08T14:00:00Z')).toMatchObject({ kind: 'set', isNew: false })
    expect(await set(null)).toMatchObject({ kind: 'set', isNew: true })
    at('2027-01-08T14:00:00Z')
    expect(await keeper().round()).toMatchObject({ over: 1 })
    expect(await open()).toMatchObject([{ until: null }])
  })

  test('later, earlier, without an end, and with one again', async () => {
    await set('2027-01-08T14:00:00Z')
    const id = await stopId()
    const change = (until: string | null) => switches.changeUntil('finance', id, until === null ? null : new Date(until), 'It takes longer.', otto)
    expect(await change('2027-01-08T16:00:00Z')).toMatchObject({ kind: 'changed', stop: { stopId: id, until: '2027-01-08T16:00:00.000Z' } })
    at('2027-01-08T14:00:00Z')
    expect(await keeper().round()).toMatchObject({ over: 0 })
    expect(await change(null)).toMatchObject({ kind: 'changed', stop: { until: null } })
    expect(await change(null)).toMatchObject({ kind: 'changed' })
    at('2027-01-08T20:00:00Z')
    expect([await keeper().round(), await holds(), (await open()).length]).toMatchObject([{ over: 0 }, null, 1])
    expect(await change('2027-01-08T20:00:01Z')).toMatchObject({ kind: 'changed' })
    at('2027-01-08T20:00:01Z')
    expect(await keeper().round()).toMatchObject({ over: 1 })
    expect(await change('2027-01-09T20:00:00Z')).toBe('over')
    expect((await events()).filter(({ type }) => type === 'stop.until_changed').map(({ details }) => [details.before, details.until, details.why])).toEqual([
      ['2027-01-08T14:00:00.000Z', '2027-01-08T16:00:00.000Z', 'It takes longer.'], ['2027-01-08T16:00:00.000Z', null, 'It takes longer.'], [null, '2027-01-08T20:00:01.000Z', 'It takes longer.'],
    ])
  })

  test('the work over there takes until the next week: the pause of that week stands beside it', async () => {
    await plan()
    at('2027-01-10T01:00:00Z')
    await keeper().round()
    expect(await switches.changeUntil('finance', await stopId(), new Date('2027-01-17T03:00:00Z'), 'They found a mistake.', otto)).toMatchObject({ kind: 'changed' })
    at('2027-01-10T05:00:00Z')
    expect(await keeper().round()).toMatchObject({ begun: 0, over: 0 })
    at('2027-01-17T01:00:00Z')
    expect(await keeper().round()).toMatchObject({ begun: 1, over: 0 })
    at('2027-01-17T03:00:00Z')
    expect(await keeper().round()).toMatchObject({ over: 1 })
    expect(await holds()).toBe('2027-01-17T05:00:00.000Z')
  })

  test.each([
    ['the past', { until: new Date('2027-01-08T11:59:59Z') }, 'lies in the future'],
    ['now', { until: new Date('2027-01-08T12:00:00Z') }, 'lies in the future'],
    ['a year that is no year of ours', { until: new Date('2072-01-08T14:00:00Z') }, 'within a year'],
    ['an end that cancels', { covers: 'area', id: null, form: 'end', until: new Date('2027-01-08T14:00:00Z') }, 'Only a pause ends by itself'],
  ])('refused: %s', async (_, more, words) => {
    expect(await set(null, more)).toMatchObject({ kind: 'refused', code: 'bad_until', message: expect.stringContaining(words) })
    expect(await open()).toEqual([])
  })

  test('refused for one that is there: what ends runs, what is not there, and what is set on the server', async () => {
    const until = new Date('2027-01-08T14:00:00Z')
    await switches.set('finance', { covers: 'agent', id: 'writer', form: 'end', reason: 'r' }, otto)
    expect(await switches.changeUntil('finance', await stopId(), until, 'r', otto)).toMatchObject({ kind: 'refused', code: 'bad_until' })
    expect(await switches.changeUntil('finance', 'nobody', until, 'r', otto)).toBe('not_found')
    const all = await switches.setForAll({ form: 'pause', reason: 'r' }, 'Ada')
    expect(await switches.changeUntil('finance', all.stopId, until, 'r', otto)).toBe('of_the_runtime')
    await switches.liftForAll(all.stopId, 'r', 'Ada')
  })

  test('nobody is reminded of one that has an end, and everybody of one that has lost it', async () => {
    const notices = async () => (await sql`select kind from notices`).map(({ kind }: { kind: string }) => kind)
    await set('2027-01-11T12:00:00Z')
    at('2027-01-10T12:00:00Z')
    expect([await keeper().round(), await notices()]).toMatchObject([{ reminded: 0 }, []])
    await switches.changeUntil('finance', await stopId(), null, 'Nobody knows.', otto)
    expect([await keeper().round(), await notices()]).toMatchObject([{ reminded: 1 }, ['still_stopped']])
  })
})

test('a stop of the whole Runtime ends by itself too, and the record of each area says so', async () => {
  await switches.setForAll({ form: 'pause', reason: 'The new server.', until: new Date(clock.now().getTime() + HOUR) }, 'Ada')
  expect(await open()).toMatchObject([{ covers: 'runtime', until: '2027-01-08T13:00:00.000Z' }])
  at('2027-01-08T13:00:00Z')
  expect(await keeper().round()).toMatchObject({ over: 1 })
  expect([await open(), (await events()).map(({ type, by }) => [type, by])]).toEqual([[], [['stop.set', 'system'], ['stop.lifted', 'system']]])
})

test.each([
  ['an end before its beginning', once('2027-01-09T20:00:00Z', '2027-01-09T20:00:00Z'), 'bad_times', 'after the beginning'],
  ['a time that is over', once('2027-01-08T10:00:00Z', '2027-01-08T12:00:00Z'), 'bad_times', 'over already'],
  ['the wrong month', once('2027-01-09T20:00:00Z', '2027-02-09T20:00:01Z'), 'bad_times', '31 days at most'],
  ['the wrong year', once('2028-01-10T20:00:00Z', '2028-01-10T22:00:00Z'), 'bad_times', 'a year ahead'],
])('no plan for %s', async (_, times, code, words) => {
  expect(await plans.add('finance', { ...NIGHT, times }, otto)).toMatchObject({ kind: 'refused', code, message: expect.stringContaining(words) })
  expect((await plans.list('finance')).plans).toEqual([])
})

test('the reserve model answers only for a model or a connection, and an area has a limit for its plans', async () => {
  expect(await plans.add('finance', { ...NIGHT, covers: 'tool', allowsReserve: true }, otto)).toMatchObject({ kind: 'refused', code: 'no_reserve' })
  await plan({ allowsReserve: true })
  at('2027-01-10T01:00:00Z')
  await keeper().round()
  expect(await stops.covering({ areaId: 'finance', connection: 'sap' })).toMatchObject({ allowsReserve: true })
  await sql`insert into planned_pauses (area_id, id, covers, target, reason, times, time_zone, next_at, set_by, set_at)
    select 'finance', 'p' || n, 'tool', 't' || n, 'r', '{"eachWeek": {"days": [1], "from": "02:00", "to": "03:00", "weeks": null}}', 'Europe/Berlin', '2027-01-11T01:00:00Z', 'otto', now() from generate_series(1, 199) n`
  expect(await plans.add('finance', { ...NIGHT, id: 'one-more' }, otto)).toMatchObject({ kind: 'refused', code: 'too_many' })
  expect((await plans.list('finance')).plans).toHaveLength(200)
})

test('another area has nothing of it, a closed one begins nothing, and one that fails does not stop the others', async () => {
  for (const id of ['hr', 'sales']) await t.store.asAdministrator((tx) => putArea(tx, { id, name: id, timeZone: 'Europe/Berlin', at: clock.now() }))
  for (const area of ['finance', 'hr', 'sales']) await plan({}, area)
  expect(await plans.delete('hr', (await plans.list('finance')).plans[0]!.planId, 'r', otto)).toBe(false)
  await t.store.asAdministrator((tx) => closeArea(tx, 'hr', clock.now()))
  await sql`update planned_pauses set times = '{"once": null}' where area_id = 'finance'`
  at('2027-01-10T01:00:00Z')
  expect(await keeper().round()).toMatchObject({ begun: 1 })
  expect([warnings, (await switches.list('sales')).length, (await switches.list('hr')).length]).toEqual([['stops.pauses_failed'], 1, 0])
})

test('a run comes to the pause: its record says until when, it hears that the time is over, and its record says so', async () => {
  const runId = await addTestRun(t.store, 'finance', { releaseId, at: clock.now() })
  const { planId } = await plan()
  at('2027-01-10T01:00:00Z')
  await keeper().round()
  const scope = { areaId: 'finance', runId, caseId: (await t.store.inArea('finance', (tx) => getRun(tx, runId)))!.caseId, releaseDigest: (await sql`select digest from releases where id = ${releaseId}`)[0].digest as string }
  const ask = (again: boolean) => stops.covering({ areaId: 'finance', runId, workflowId: 'refund', connection: 'sap' }, { scope, step: 'look', again })
  const stop = (await ask(false))!
  expect(stop).toMatchObject({ until: '2027-01-10T05:00:00.000Z', plan: planId })
  at('2027-01-10T05:00:00Z')
  expect([await keeper().round(), signals]).toMatchObject([{ over: 1, told: 1 }, [continueSignal(stop.stopId, 'look')]])
  expect(await ask(true)).toBeNull()
  const told = (await record.read({ areaId: 'finance', runId, after: 0, limit: 100 })).map(({ event }) => event).filter(({ type }) => type === 'run.stopped' || type === 'run.continued')
  expect(told).toEqual([
    { type: 'run.stopped', v: 2, stopId: stop.stopId, form: 'pause', person: 'otto', reason: NIGHT.reason, until: '2027-01-10T05:00:00.000Z', planned: true },
    { type: 'run.continued', v: 1, stopId: stop.stopId, person: 'system', reason: 'The planned time is over.' },
  ])
})
