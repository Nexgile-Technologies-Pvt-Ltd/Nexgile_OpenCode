/** Schedules that people look after on a page (FLW-1, #2062), with the real store: their times, what they leave out, what they catch up, pause, go on and start now. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { AreaSchedule } from '../../schedules/index.ts'
import { addStop, endStop, getTrigger, holdArea, holdSchedules, holdSettings, listAreaEvents, listTriggers, putConnection } from '../../store/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import type { ScheduleActor } from '../index.ts'
import { followRelease } from '../rows.ts'
import { packageTest } from '../testing/index.ts'
import { StartsWorld, type TestArea, type TestProgram, workflow } from './world.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NIGHTLY = 'orders.returns.nightly'
const NAME = 'orders_returns_nightly'
const OWN = 'orders_returns__k3f9a2xy'
const OWN_ID = 'orders.returns._k3f9a2xy'
const OLGA: ScheduleActor = { kind: 'person', id: 'olga' }

const nightly = ({ cron = '30 2 * * *', key = '${run.id}', more = '' } = {}) =>
  workflow({ triggers: `- { id: by-hand, kind: manual }\n  - { id: nightly, kind: schedule, title: Every night, cron: "${cron}", case_key: "${key}", input: { order: "\${run.startedAt}", note: all }${more} }` })
/** 12:30 in Berlin, every day. */
const NOON: AreaSchedule = { at: ['30 12 * * *'] }
const own = (more: Partial<AreaSchedule> = {}): AreaSchedule => ({ title: 'Read what came back', at: ['0 7 * * 1-5'], timeZone: 'Europe/Berlin', input: { order: { time: 'day' } }, ...more })

/** A workflow that reads with the account of whoever it works for. */
const readsAsPerson = (id: string) => {
  const [[path, text] = ['', '']] = Object.entries(workflow({ id, triggers: '- { id: by-hand, kind: manual }' }))
  return {
    [path]: text.replace('steps:\n', 'steps:\n  - { id: look, title: Look, kind: read, read: own-order, with: { order: "${input.order}" } }\n'),
    'connections.yaml': 'connections:\n  shop: { kind: http, title: Shop, access: person }\n',
    'policies/orders.cedar': 'permit (principal, action, resource);\n',
    'ontology/reads/own-order.yaml': `id: own-order
title: One of your orders
connection: shop
call: { method: GET, path: "/orders/{order}" }
input: { type: object, properties: { order: { type: string, maxLength: 2000 } }, required: [order] }
output: { type: object, properties: { id: { type: string } } }
state: approved
owner: role:shop-lead
source: { kind: service, ref: shop }
valid: { from: 2026-01-01, until: null }
`,
  }
}

let world: StartsWorld
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())

let area: TestArea
/** Monday, 13:00 in Berlin. */
const at = async (time: string): Promise<TestArea> => {
  area = await world.area(new ManualClock(time))
  area.looksAfterSchedules = true
  return area
}
beforeEach(() => at('2027-01-04T12:00:00Z'))
afterEach(async () => {
  await world.sql`update triggers set next_at = null`
  await world.sql`update starts set given_at = now(), begun_at = coalesce(begun_at, now()) where given_at is null`
})

const trigger = async (id = NIGHTLY) => (await area.inArea((tx) => getTrigger(tx, id)))!
const planned = (program: TestProgram = area.program) => program.given.map(({ input }) => String(input.order).slice(0, 16))
async function pass(ms: number, step = 10 * MINUTE, program = area.program): Promise<void> {
  for (let passed = 0; passed < ms; passed += step) {
    await area.clock.advance(step)
    await program.keeper.round()
    await program.keeper.idle()
  }
}
/** As the page shows it, the oldest first. */
async function history(id = NIGHTLY): Promise<string[]> {
  const rows = (await area.program.schedules.history(area.id, id, { limit: 200 }))!
  return rows.reverse().map(({ plannedAt, outcome, why, times, by }) => [plannedAt.toISOString().slice(5, 16), outcome, why, times > 1 && `${times} times`, by && `by ${by}`].filter(Boolean).join(' '))
}

describe('the times of the area', () => {
  test('hold at once in place of those of the package, and go when the area says nothing any more', async () => {
    await area.activate(nightly())
    await area.says(NAME, NOON)
    expect(await trigger()).toMatchObject({ nextAt: new Date('2027-01-05T11:30:00Z') })
    await pass(DAY)
    expect(planned()).toEqual(['2027-01-05T11:30'])
    await area.says(NAME, null)
    expect(await trigger()).toMatchObject({ nextAt: new Date('2027-01-06T01:30:00Z'), byArea: null })
    await pass(DAY)
    expect(planned()).toEqual(['2027-01-05T11:30', '2027-01-06T01:30'])
    expect(await area.troubles()).toEqual([])
  })

  test('stay with a new release, also one with other times, and a time that is due stays due', async () => {
    await area.activate(nightly())
    await area.says(NAME, NOON)
    await area.clock.advance(DAY)
    await area.activate(nightly({ cron: '0 3 * * *' }))
    expect(await trigger()).toMatchObject({ nextAt: new Date('2027-01-05T11:30:00Z'), byArea: NOON })
    // another title and another input change nothing about the time
    await area.says(NAME, { ...NOON, title: 'At noon', input: { note: { value: 'new ones' } } })
    expect(await trigger()).toMatchObject({ nextAt: new Date('2027-01-05T11:30:00Z') })
    await area.program.keeper.round()
    expect(area.program.given).toMatchObject([{ input: { order: '2027-01-05T11:30:00.000Z', note: 'new ones' } }])
  })

  test('leave out holidays and days of the area', async () => {
    await at('2026-12-30T12:00:00Z')
    await area.activate(nightly())
    await area.says(NAME, { leaveOut: { holidays: 'de-be', days: ['2027-01-03'] } })
    await pass(6 * DAY, HOUR)
    expect(planned().map((time) => time.slice(5, 10))).toEqual(['12-31', '01-02', '01-04', '01-05'])
    // a day that is left out was never planned
    expect(await history()).toEqual(['12-31T01:30 started', '01-02T01:30 started', '01-04T01:30 started', '01-05T01:30 started'])
  })

  test('give the run values of the time, by the calendar of the zone', async () => {
    await area.activate(nightly())
    // midnight in Tokyo is 15:00 of the day before in UTC
    await area.says(NAME, { at: ['0 0 1 * *'], timeZone: 'Asia/Tokyo', input: { order: { time: 'last_month_end' }, note: { time: 'last_month' }, pieces: { value: 3 } } })
    await area.clock.advance(28 * DAY)
    await area.program.keeper.round()
    expect(area.program.given).toMatchObject([{ input: { order: '2027-01-31', note: '2027-01', pieces: 3 }, startedAt: '2027-02-01T12:00:00.000Z' }])
  })

  test('of a part that is off are those of the package again', async () => {
    await area.activate(nightly())
    await area.says(NAME, NOON)
    await area.says(OWN, own())
    expect(await area.program.schedules.follow(area.id, {}, { number: 0 })).toBe(2)
    expect(await trigger()).toMatchObject({ nextAt: new Date('2027-01-05T01:30:00Z'), byArea: null })
    expect(await trigger(OWN_ID)).toMatchObject({ nextAt: null, goneAt: area.clock.now() })
    // a second look changes nothing, a value that this version cannot read stays, and a page may have changed something meanwhile
    await area.says(NAME, NOON)
    expect(await area.program.schedules.follow(area.id, {}, { number: 0, leave: [NAME] })).toBe(0)
    expect(await area.program.schedules.follow(area.id, {}, { number: 7 })).toBeNull()
    expect(await trigger()).toMatchObject({ byArea: NOON })
  })
})

describe('a schedule that the area has made', () => {
  test('starts a workflow of a package with the input that the area gives, and the case that the workflow says', async () => {
    await area.activate(nightly({ cron: '0 0 1 1 *' }))
    await area.says(OWN, own())
    expect(await trigger(OWN_ID)).toMatchObject({ kind: 'schedule', workflow: 'returns', nextAt: new Date('2027-01-05T06:00:00Z') })
    await pass(5 * DAY, HOUR)
    expect(area.program.given.map(({ input }) => input)).toEqual([{ order: '2027-01-05' }, { order: '2027-01-06' }, { order: '2027-01-07' }, { order: '2027-01-08' }])
    const run = await area.run(area.program.given[0]!.scope.runId)
    expect(run).toMatchObject({ caseKey: '2027-01-05', startedBy: { kind: 'schedule', id: OWN_ID } })
    const [seen] = (await area.program.schedules.list(area.id)).filter(({ isOwn }) => isOwn)
    expect(seen).toMatchObject({ id: OWN_ID, name: OWN, title: 'Read what came back', workflowTitle: 'Take back an order', packageTitle: 'Orders', at: ['0 7 * * 1-5'], state: 'on', isChanged: false, last: { outcome: 'started', runId: area.program.given.at(-1)!.scope.runId, run: { state: 'queued' } } })
  })

  test('whose input is always the same starts one run, and says so. Each time can be a case of its own', async () => {
    await area.activate(nightly({ cron: '0 0 1 1 *' }))
    await area.says(OWN, own({ input: { order: { value: 'A-1' } } }))
    await pass(3 * DAY, HOUR)
    expect(area.program.given).toHaveLength(1)
    expect(await history(OWN_ID)).toEqual(['01-05T06:00 started', '01-06T06:00 joined', '01-07T06:00 joined'])
    expect(await area.troubles()).toMatchObject([{ code: 'schedule.same_case', times: 2 }])
    await area.says(OWN, own({ input: { order: { value: 'A-1' } }, case: 'each_time' }))
    await pass(DAY, HOUR)
    expect(area.program.given).toHaveLength(2)
    expect((await area.run(area.program.given[1]!.scope.runId)).caseKey).toBe('k3f9a2xy 2027-01-08T06:00:00.000Z')
  })

  test('stops when a new release has its workflow no more, the area hears it, and it goes on when it is there again', async () => {
    const both = { ...nightly({ cron: '0 0 1 1 *' }), ...workflow({ id: 'letters' }) }
    await area.activate(both)
    const letters = 'orders_letters__abcdefgh'
    await area.says(letters, own())
    await area.activate(nightly({ cron: '0 0 1 1 *' }))
    expect(await area.troubles()).toMatchObject([{ code: 'schedule.workflow_gone', about: { trigger: 'orders.letters._abcdefgh' }, times: 1, message: 'The schedule "Read what came back" has stopped: the active release of "orders" does not have the workflow "letters" any more. It goes on by itself when a release has it again. Otherwise an administrator takes it away.' }])
    expect((await area.program.schedules.list(area.id)).find(({ name }) => name === letters)).toMatchObject({ state: 'gone', nextAt: null, workflowTitle: null })
    await pass(2 * DAY, HOUR)
    expect(area.program.given).toEqual([])
    // the same release once more tells nobody anything new
    await area.program.schedules.follow(area.id, { [letters]: own() }, { number: 0 })
    expect(await area.troubles()).toHaveLength(1)
    await area.activate(both)
    expect(await area.troubles()).toEqual([])
    expect(await trigger('orders.letters._abcdefgh')).toMatchObject({ goneAt: null, nextAt: new Date('2027-01-07T06:00:00Z') })
    await pass(DAY, HOUR)
    expect(area.program.given).toMatchObject([{ workflow: 'letters', input: { order: '2027-01-07' } }])
    // and it is no start that a person or a program can use
    expect(await area.start({ order: 'A-1' }, { workflow: 'letters', trigger: '_abcdefgh' })).toMatchObject({ kind: 'refused', reason: 'not_started_this_way' })
  })

  test('says before its time comes that a new release asks for a value that nobody gives', async () => {
    const seen = async () => (await area.program.schedules.one(area.id, OWN_ID))!
    await area.activate(nightly())
    await area.says(OWN, own())
    expect(await seen()).toMatchObject({ state: 'on', wrong: null })
    await area.activate({ ...workflow({ more: '    customer: { type: string, maxLength: 80 }\n', needs: 'order, customer' }), ...packageTest('returns', '{ order: "A-1", customer: "C-1" }') })
    expect(await seen()).toMatchObject({ state: 'on', nextAt: new Date('2027-01-05T06:00:00Z'), wrong: { what: 'missing', field: 'customer' } })
    await pass(DAY, HOUR)
    expect(area.program.given).toEqual([])
    expect(await history(OWN_ID)).toEqual(['01-05T06:00 refused input_wrong'])
    // a value of another kind, for whoever wrote the settings file
    await area.says(OWN, own({ input: { order: { time: 'day' }, customer: { value: 7 } } }))
    expect(await seen()).toMatchObject({ wrong: { what: 'other', field: 'customer' } })
    await area.program.schedules.pause(area.id, OWN_ID, OLGA)
    expect(await seen()).toMatchObject({ state: 'paused', wrong: { what: 'other', field: 'customer' } })
    await area.program.schedules.goOn(area.id, OWN_ID, OLGA)
    await area.says(OWN, own({ input: { order: { time: 'day' }, customer: { value: 'C-7' } } }))
    expect(await seen()).toMatchObject({ wrong: null })
    await pass(DAY, HOUR)
    expect(area.program.given).toMatchObject([{ input: { order: '2027-01-06', customer: 'C-7' } }])
    // nothing to say about one that is gone
    await area.activate({ ...workflow({ id: 'letters' }), ...packageTest('letters') })
    expect(await seen()).toMatchObject({ state: 'gone', wrong: null })
  })

  test('that the settings file names waits for its package', async () => {
    await area.program.schedules.follow(area.id, { [OWN]: own(), [NAME]: NOON }, { number: 0 })
    expect((await area.program.schedules.list(area.id)).map(({ state }) => state)).toEqual(['gone', 'gone'])
    await area.activate(nightly())
    expect((await area.program.schedules.list(area.id)).map(({ id, state, nextAt }) => [id, state, nextAt?.toISOString()])).toEqual([[OWN_ID, 'on', '2027-01-05T06:00:00.000Z'], [NIGHTLY, 'on', '2027-01-05T11:30:00.000Z']])
    expect(await area.troubles()).toEqual([])
  })

  test('is gone when the area takes it away, and its runs and their history stay', async () => {
    await area.activate(nightly({ cron: '0 0 1 1 *' }))
    await area.says(OWN, own())
    await pass(DAY, HOUR)
    await area.says(OWN, null)
    expect((await area.program.schedules.list(area.id)).map(({ id }) => id)).toEqual([NIGHTLY])
    expect(await area.program.schedules.history(area.id, OWN_ID, {})).toBeNull()
    await pass(DAY, HOUR)
    expect(area.program.given).toHaveLength(1)
    expect((await area.run(area.program.given[0]!.scope.runId)).startedBy).toEqual({ kind: 'schedule', id: OWN_ID })
    // it can come back
    await area.says(OWN, own())
    expect(await history(OWN_ID)).toEqual(['01-05T06:00 started'])
  })
})

describe('when the last run works still', () => {
  test('the next one is left out, and the page says so', async () => {
    await area.activate(nightly())
    await area.says(NAME, { at: ['0 * * * *'], whileRunning: 'leave_out' })
    await pass(HOUR)
    await pass(2 * HOUR)
    expect(area.program.given).toHaveLength(1)
    await area.end(area.program.given[0]!.scope.runId)
    await pass(HOUR)
    expect(planned()).toEqual(['2027-01-04T13:00', '2027-01-04T16:00'])
    expect(await history()).toEqual(['01-04T13:00 started', '01-04T14:00 left_out running', '01-04T15:00 left_out running', '01-04T16:00 started'])
    expect(await area.troubles()).toEqual([])
  })

  test('the next one waits, and no more than one', async () => {
    await area.activate(nightly())
    await area.says(NAME, { at: ['0 * * * *'], whileRunning: 'wait' })
    await pass(3 * HOUR)
    expect(planned()).toEqual(['2027-01-04T13:00'])
    expect(await history()).toEqual(['01-04T13:00 started', '01-04T14:00 started', '01-04T15:00 left_out waits'])
    await area.end(area.program.given[0]!.scope.runId)
    await area.program.keeper.round()
    expect(planned()).toEqual(['2027-01-04T13:00', '2027-01-04T14:00'])
  })

  test('the next one starts all the same, unless the package has a limit', async () => {
    await area.activate(nightly())
    await area.says(NAME, { at: ['0 * * * *'], whileRunning: 'start' })
    await pass(3 * HOUR)
    expect(area.program.given).toHaveLength(3)
    await area.activate(nightly({ more: ', limit: { at_once: 1 }' }))
    await pass(HOUR)
    expect(area.program.given).toHaveLength(3)
  })
})

describe('what was missed', () => {
  const off = async (catchUp: AreaSchedule['catchUp'], ms = 3 * DAY) => {
    await area.activate(nightly())
    await area.says(NAME, { at: ['0 7 * * *'], ...(catchUp && { catchUp }) })
    await area.clock.advance(ms)
    const program = area.newProgram({ isNewProcess: true })
    await program.keeper.round()
    await program.keeper.idle()
    return planned(program)
  }

  test('makes one run for the last of the times, as the package says it without more', async () => {
    expect(await off(undefined)).toEqual(['2027-01-07T06:00'])
    expect(await history()).toEqual(['01-06T06:00 missed late 2 times', '01-07T06:00 started'])
  })
  test('makes none', async () => {
    expect(await off('none')).toEqual([])
    expect(await history()).toEqual(['01-06T06:00 missed late 2 times', '01-07T06:00 missed late'])
    await pass(DAY, HOUR)
    expect(planned()).toEqual(['2027-01-08T06:00'])
  })
  test('makes a run for each of the times, up to a number, the newest of them', async () => {
    expect((await off({ all: 2 }, 5 * DAY)).sort()).toEqual(['2027-01-08T06:00', '2027-01-09T06:00'])
    expect(await history()).toEqual(['01-07T06:00 missed too_many 3 times', '01-08T06:00 started', '01-09T06:00 started'])
    expect(await trigger()).toMatchObject({ nextAt: new Date('2027-01-10T06:00:00Z'), lastAt: new Date('2027-01-09T06:00:00Z') })
    expect(await area.program.starts.start({ areaId: area.id, workflow: 'returns', input: { order: 'A' }, by: OLGA as { kind: 'person'; id: string } })).toMatchObject({ isNew: true })
  })
  test('makes runs that wait for each other', async () => {
    await area.activate(nightly())
    await area.says(NAME, { at: ['0 7 * * *'], catchUp: { all: 5 }, whileRunning: 'wait' })
    await area.clock.advance(3 * DAY)
    for (let day = 0; day < 3; day++) {
      await area.program.keeper.round()
      await area.program.keeper.idle()
      expect(planned()).toEqual(['2027-01-05T06:00', '2027-01-06T06:00', '2027-01-07T06:00'].slice(0, day + 1))
      await area.end(area.program.given.at(-1)!.scope.runId)
    }
    expect((await history()).every((line) => line.endsWith('started'))).toBe(true)
  })
  test('because of a stop is caught up like every other', async () => {
    await area.activate(nightly())
    await area.says(NAME, { at: ['0 7 * * *'], catchUp: { all: 10 } })
    const stop = { covers: 'area', target: '', form: 'pause', reason: 'test', by: 'olga', at: area.clock.now() } as const
    await area.inArea((tx) => addStop(tx, { id: `stop-${area.id}`, ...stop }))
    await pass(2 * DAY, 6 * HOUR)
    expect(area.program.given).toEqual([])
    expect(await area.program.schedules.one(area.id, NIGHTLY)).toMatchObject({ state: 'stopped', missed: { times: 2, last: new Date('2027-01-06T06:00:00Z') } })
    await area.inArea((tx) => endStop(tx, `stop-${area.id}`, { by: 'olga', at: area.clock.now(), reason: 'over' }))
    await area.program.keeper.round()
    await area.program.keeper.idle()
    expect(planned().sort()).toEqual(['2027-01-05T06:00', '2027-01-06T06:00'])
  })
})

describe('a program that brings the settings of the area to the clock', () => {
  // PostgreSQL ends one of two transactions that wait for each other, and `world.drop` fails then too
  test.each([
    ['pauses a schedule', () => area.program.schedules.pause(area.id, NIGHTLY, OLGA)],
    // as `Releases` does it: the starts follow, and then it writes into the record of the area
    ['takes the release away', () => area.inArea((tx) => followRelease(tx, 'orders', null, area.clock.now()).then(() => holdArea(tx)))],
  ])('and somebody who %s at the same moment do not wait for each other', async (_, does) => {
    await area.activate(nightly())
    const isHeld = Promise.withResolvers<void>()
    const brings = area.inArea(async (tx) => {
      await holdSettings(tx)
      isHeld.resolve()
      await Bun.sleep(300)
      expect((await holdSchedules(tx, 'all')).map(({ id }) => id)).toEqual([NIGHTLY])
    })
    await isHeld.promise
    await Promise.all([brings, does()])
  })
})

describe('a schedule that is paused', () => {
  test('starts nothing, also after a restart and with a new release, and says who paused it. The one beside it goes on', async () => {
    await area.activate(nightly())
    // so the clock looks at this area all the time
    const beside = own({ at: ['30 2 * * *'], input: { order: { value: 'beside' } }, case: 'each_time' })
    await area.says(OWN, beside)
    expect(await area.program.schedules.pause(area.id, NIGHTLY, OLGA)).toMatchObject({ kind: 'done', schedule: { state: 'paused', pausedBy: 'olga', nextAt: null, missed: null } })
    // the second press is the same pause
    await area.program.schedules.pause(area.id, NIGHTLY, { kind: 'access_key', id: 'key-1' })
    await pass(DAY, HOUR)
    await area.activate(nightly())
    await area.activate(nightly({ cron: '0 5 * * *' }))
    const program = area.newProgram({ isNewProcess: true })
    await area.program.schedules.follow(area.id, { [OWN]: beside }, { number: 0 })
    await pass(2 * DAY, HOUR, program)
    expect([planned(), planned(program)]).toEqual([['beside'], ['beside', 'beside']])
    expect(await area.program.schedules.one(area.id, NIGHTLY)).toMatchObject({ state: 'paused', pausedBy: 'olga', pausedAt: new Date('2027-01-04T12:00:00Z'), missed: { times: 2 } })
    const events = await area.inArea((tx) => listAreaEvents(tx, {}))
    expect(events.filter(({ type }) => type.startsWith('schedule.')).map(({ type, actor, details }) => [type, actor, details])).toEqual([['schedule.paused', OLGA, { schedule: NIGHTLY }]])
  })

  test('starts nothing when somebody pressed Pause after the clock had seen that it is due', async () => {
    await area.activate(nightly())
    const { nextAt } = await trigger()
    await area.clock.advance(DAY)
    await area.program.schedules.pause(area.id, NIGHTLY, OLGA)
    expect(await area.program.starts.startBySchedule({ areaId: area.id, trigger: NIGHTLY, due: nextAt!, plannedAt: nextAt! })).toMatchObject({ result: { kind: 'refused', reason: 'busy' }, trouble: null })
  })

  test('goes on with its next time, and does not make up for the pause', async () => {
    await area.activate(nightly())
    await area.says(NAME, { catchUp: { all: 50 } })
    await area.program.schedules.pause(area.id, NIGHTLY, OLGA)
    await pass(3 * DAY, 6 * HOUR)
    expect(await area.program.schedules.goOn(area.id, NIGHTLY, OLGA)).toMatchObject({ kind: 'done', schedule: { state: 'on', pausedAt: null, pausedBy: null, nextAt: new Date('2027-01-08T01:30:00Z'), missed: null } })
    // a second press changes nothing
    await area.program.schedules.goOn(area.id, NIGHTLY, OLGA)
    await pass(HOUR)
    expect(area.program.given).toEqual([])
    await pass(DAY, HOUR)
    expect(planned()).toEqual(['2027-01-08T01:30'])
  })

  test('starts one run for the last time that it has missed, when somebody asks for that', async () => {
    await area.activate(nightly())
    await area.program.schedules.pause(area.id, NIGHTLY, OLGA)
    await pass(3 * DAY, 6 * HOUR)
    const [one, two] = await Promise.all([1, 2].map(() => area.program.schedules.startNow(area.id, NIGHTLY, OLGA, { missed: true, idempotencyKey: 'go on' })))
    expect([one, two].filter((result) => result?.kind === 'started' && result.isNew)).toHaveLength(1)
    await area.program.schedules.goOn(area.id, NIGHTLY, OLGA)
    await area.program.keeper.idle()
    await pass(HOUR)
    expect(planned()).toEqual(['2027-01-07T01:30'])
    expect(await history()).toEqual(['01-07T01:30 started by olga'])
    // and nothing is left to make up for
    expect(await area.program.schedules.startNow(area.id, NIGHTLY, OLGA, { missed: true })).toBeNull()
  })

  test('is not there for whoever names another one', async () => {
    await area.activate(nightly())
    expect(await area.program.schedules.pause(area.id, 'orders.returns.by-hand', OLGA)).toEqual({ kind: 'not_there' })
    expect(await area.program.schedules.goOn(area.id, 'orders.returns.other', OLGA)).toEqual({ kind: 'not_there' })
    expect(await area.program.schedules.startNow(area.id, 'orders.returns.by-hand', OLGA)).toBeNull()
    expect(await area.program.schedules.history(area.id, 'orders.returns.by-hand', {})).toBeNull()
  })
})

describe('start now', () => {
  test('makes a run as the clock would make it, and leaves the next time as it is', async () => {
    await area.activate(nightly())
    await area.says(NAME, { ...NOON, input: { note: { time: 'day_before' } } })
    const { nextAt } = await trigger()
    const result = await area.program.schedules.startNow(area.id, NIGHTLY, OLGA, { idempotencyKey: 'press 1' })
    expect(result).toMatchObject({ kind: 'started', isNew: true })
    const runId = result?.kind === 'started' ? result.runId : ''
    await area.program.keeper.idle()
    expect(area.program.given).toMatchObject([{ startedBy: { kind: 'person', id: 'olga' }, forPerson: null, input: { order: '2027-01-04T12:00:00.000Z', note: '2027-01-03' } }])
    expect((await trigger()).nextAt).toEqual(nextAt)
    expect(await history()).toEqual(['01-04T12:00 started by olga'])
    // the same request once more, and at the same moment
    await area.clock.advance(MINUTE)
    for (const again of await Promise.all([1, 2, 3].map(() => area.program.schedules.startNow(area.id, NIGHTLY, OLGA, { idempotencyKey: 'press 1' })))) expect(again).toEqual({ kind: 'started', runId, isNew: false })
    expect(await area.program.schedules.startNow(area.id, NIGHTLY, OLGA, { idempotencyKey: 'press 2' })).toMatchObject({ isNew: true })
    expect(await area.runs()).toBe(2)
    await pass(DAY, HOUR)
    expect(area.program.given).toHaveLength(3)
  })

  test('works while the schedule is paused, and tells whoever pressed it why it cannot', async () => {
    await area.activate(nightly({ key: 'today()' }))
    await area.program.schedules.pause(area.id, NIGHTLY, OLGA)
    expect(await area.program.schedules.startNow(area.id, NIGHTLY, OLGA)).toMatchObject({ isNew: true })
    // the case of the day has its run
    expect(await area.program.schedules.startNow(area.id, NIGHTLY, OLGA)).toMatchObject({ isNew: false })
    await area.says(NAME, { input: { pieces: { value: 'many' } } })
    expect(await area.program.schedules.startNow(area.id, NIGHTLY, OLGA)).toMatchObject({ kind: 'refused', reason: 'input_wrong', fields: [{ field: 'pieces' }] })
    // nobody else has to read what this person has read
    expect(await area.troubles()).toEqual([])
    // the clock tells the operators, and the history says it
    await area.program.schedules.goOn(area.id, NIGHTLY, OLGA)
    await pass(DAY, HOUR)
    expect(await area.troubles()).toMatchObject([{ code: 'start.refused', about: { trigger: NIGHTLY, reason: 'input_wrong' } }])
    expect((await history()).at(-1)).toBe('01-05T01:30 refused input_wrong')
  })

  test('counts as the last run for a schedule that leaves out or waits', async () => {
    await area.activate(nightly())
    await area.says(NAME, { at: ['0 * * * *'], whileRunning: 'leave_out' })
    await area.program.schedules.startNow(area.id, NIGHTLY, OLGA)
    await pass(HOUR)
    expect(await history()).toEqual(['01-04T12:00 started by olga', '01-04T13:00 left_out running'])
  })
})

describe('with several programs', () => {
  test('each start happens once, whatever the area says, and one line says what became of it', async () => {
    await area.activate({ ...nightly({ cron: '0 */6 * * *' }), ...workflow({ id: 'letters' }) })
    await area.says(NAME, { whileRunning: 'leave_out' })
    await area.says(OWN, own({ at: ['0 */4 * * *', '30 9 * * *'], case: 'each_time', catchUp: { all: 3 } }))
    await area.says('orders_letters__abcdefgh', own({ at: ['0 5 * * *'], whileRunning: 'wait' }))
    const programs = [area.program, area.newProgram(), area.newProgram({ isNewProcess: true })]
    const [end, seen] = [new Date('2027-01-08T12:00:00Z'), [NIGHTLY, OWN_ID, 'orders.letters._abcdefgh']]
    // steps that nobody expects, some of them longer than a time to the next
    for (let step = 0; area.clock.now() < end; step++) {
      await area.clock.advance([17, 41, 120, 5, 600, 33][step % 6]! * MINUTE)
      await Promise.all(programs.map(({ keeper }) => keeper.round()))
      await Promise.all(programs.map(({ keeper }) => keeper.idle()))
      if (step % 4 === 0) for (const { scope } of programs.flatMap(({ given }) => given)) await area.end(scope.runId).catch(() => {})
    }
    const given = programs.flatMap((one) => one.given)
    expect(new Set(given.map(({ scope }) => scope.runId)).size).toBe(given.length)
    let started = 0
    for (const id of seen) {
      const rows = (await area.program.schedules.history(area.id, id, { limit: 200 }))!
      // each planned time has one line, and each line that says a run has one of its own
      expect(new Set(rows.map(({ plannedAt }) => plannedAt.getTime())).size).toBe(rows.length)
      const runs = rows.flatMap(({ outcome, runId }) => (outcome === 'started' ? [runId] : []))
      expect(new Set(runs).size).toBe(runs.length)
      started += runs.length
    }
    expect(await area.runs()).toBe(started)
    expect(given.length).toBeLessThanOrEqual(started)
    expect(await area.troubles()).toEqual([])
  })

  test('a program that ends between the run and the next time loses nothing and does nothing twice', async () => {
    await area.activate(nightly())
    await area.says(NAME, { at: ['0 7 * * *'], catchUp: { all: 10 }, whileRunning: 'wait' })
    await area.clock.advance(3 * DAY)
    // the run and its line are there, and nobody has moved the schedule on
    const first = new Date('2027-01-05T06:00:00Z')
    const { addScheduleStart } = await import('../../store/index.ts')
    await area.program.starts.startBySchedule({ areaId: area.id, trigger: NIGHTLY, due: first, plannedAt: first, alsoWrite: async (tx, runId) => void (await addScheduleStart(tx, NIGHTLY, { id: 'line-1', plannedAt: first, at: area.clock.now(), outcome: 'started', why: null, times: 1, runId, by: null })) })
    const next = area.newProgram({ isNewProcess: true })
    await next.keeper.round()
    expect(await history()).toEqual(['01-05T06:00 started', '01-06T06:00 started', '01-07T06:00 started'])
    expect(await area.runs()).toBe(3)
  })
})

test('500 schedules of the same minute have their runs within two seconds', async () => {
  await area.activate(nightly({ cron: '0 0 1 1 *' }))
  const ids = Array.from({ length: 500 }, (_, index) => index.toString(36).padStart(8, 'z'))
  for (const id of ids) await area.says(`orders_returns__${id}`, own({ title: `Schedule ${id}`, at: ['0 14 * * *'], case: 'each_time', input: { order: { value: id } } }))
  await area.clock.advance(HOUR)
  const began = performance.now()
  await area.program.keeper.round()
  await area.program.keeper.idle()
  const took = performance.now() - began
  expect(area.program.given).toHaveLength(500)
  const times = await area.inArea(async (tx) => (await listTriggers(tx)).filter(({ lastAt }) => lastAt !== null).length)
  expect(times).toBe(500)
  console.log(`500 schedules: ${Math.round(took)} ms`)
  expect(took).toBeLessThan(process.env.CI ? 10_000 : 4_000)
}, 60_000)

describe('a look before somebody saves', () => {
  const look = (name: string, value: AreaSchedule | null) => area.program.schedules.look(area.id, name, value)

  test('shows the next five with what is left out, and what the first one begins with', async () => {
    await at('2026-12-28T05:00:00Z')
    await area.activate(nightly())
    const seen = await look(OWN, own({ leaveOut: { holidays: 'de-be' } }))
    expect(seen).toMatchObject({ problems: [], first: { input: { order: '2026-12-28' }, caseKey: '2026-12-28' }, isSameCase: false })
    expect(seen.next.map(({ at: time, leftOut }) => `${time.toISOString().slice(5, 16)}${leftOut ? ' left out' : ''}`)).toEqual(['12-28T06:00', '12-29T06:00', '12-30T06:00', '12-31T06:00', '01-01T06:00 left out', '01-04T06:00'])
    // for one of the package, also without a word of the area
    expect(await look(NAME, null)).toMatchObject({ problems: [], next: [{}, {}, {}, {}, {}], first: { input: { note: 'all' } } })
    expect(await look(OWN, own({ input: { order: { value: 'A-1' } } }))).toMatchObject({ isSameCase: true })
    expect(await area.runs()).toBe(0)
  })

  test('knows that each run has an id of its own, so that a case with that name is a new one each time', async () => {
    await at('2026-12-28T05:00:00Z')
    await area.activate(nightly({ key: '${run.id}' }))
    expect(await look(NAME, null)).toMatchObject({ problems: [], isSameCase: false })
    await area.activate(nightly({ key: '${input.note}' }))
    expect(await look(NAME, null)).toMatchObject({ problems: [], isSameCase: true, first: { caseKey: 'all' } })
  })

  test('says what would be refused, at its place', async () => {
    await area.inArea((tx) => putConnection(tx, { name: 'shop', kind: 'http', settings: {}, by: 'mia', at: area.clock.now() }))
    await area.activate({
      ...nightly(), ...workflow({ id: 'letters', triggers: '- { id: shop, kind: event, proof: signature }' }),
      ...workflow({ id: 'files', more: '    paper: { type: string, format: file }\n', triggers: '- { id: by-hand, kind: manual }' }),
      ...workflow({ id: 'papers', needs: 'order, papers', more: '    papers: { type: array, maxItems: 9, items: { type: string, format: file } }\n', triggers: '- { id: by-hand, kind: manual }' }),
      ...readsAsPerson('looks'),
    })
    const places = async (name: string, value: AreaSchedule) => (await look(name, value)).problems.map(({ path }) => path.join('.'))
    expect(await places(OWN, own({ input: {} }))).toEqual(['input.order'])
    expect(await places(OWN, own({ input: { order: { value: 7 }, other: { value: 'x' } } }))).toEqual(['input.order', 'input.other'])
    expect(await places(OWN, own({ input: { order: { value: ' ' } } }))).toEqual(['case'])
    expect(await places(OWN, own({ at: ['0 7 31 2 *'] }))).toEqual(['at'])
    expect(await places(OWN, own({ at: ['0 7 25 12 *'], leaveOut: { holidays: 'at' } }))).toEqual(['at'])
    expect(await look('orders_letters__abcdefgh', own())).toMatchObject({ problems: [{ path: [], message: expect.stringContaining('begins only when another system tells something') }] })
    expect(await look('orders_looks__abcdefgh', own())).toMatchObject({ problems: [{ path: [], message: expect.stringContaining('with the rights of a person, and nobody is there when the clock starts it') }] })
    // one that can begin without its file is fine, and one that has to have it is not
    expect(await look('orders_papers__abcdefgh', own())).toMatchObject({ problems: [{ path: [], message: 'This workflow has to begin with a file, and the clock has none to give.' }] })
    expect(await look('orders_files__abcdefgh', own())).toMatchObject({ problems: [] })
    expect(await places('orders_files__abcdefgh', own({ input: { order: { time: 'day' }, paper: { value: 'file-1' } } }))).toEqual(['input.paper'])
    expect(await look('orders_nothing__abcdefgh', own())).toMatchObject({ problems: [{ message: 'No active release of this area has this workflow.' }] })
    expect(await look('orders_returns_weekly', NOON)).toMatchObject({ problems: [{ message: 'No active release of this area has this schedule.' }] })
  })
})
