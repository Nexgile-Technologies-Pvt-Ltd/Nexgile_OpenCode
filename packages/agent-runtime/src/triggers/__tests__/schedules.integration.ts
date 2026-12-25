/** Starts by the clock (RTM-7), with the real store. The test moves the clock over days and over the change of it. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { addStop, endStop, getTrigger } from '../../store/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { StartsWorld, type TestArea, type TestProgram, workflow } from './world.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NIGHTLY = 'orders.returns.nightly'
/** Every day at 02:30, one case for each day. The input says the time that was planned. */
const daily = ({ cron = '30 2 * * *', more = '', key = 'today()' } = {}) =>
  workflow({ triggers: `- { id: by-hand, kind: manual }\n  - { id: nightly, kind: schedule, cron: "${cron}", case_key: "${key}", input: { order: "\${run.startedAt}" }${more} }` })

let world: StartsWorld
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())

let area: TestArea
/** An area whose clock shows this time. */
const at = async (time: string): Promise<TestArea> => (area = await world.area(new ManualClock(time)))
beforeEach(() => at('2027-01-04T12:00:00Z'))
// A program looks after every area, and the next test has a clock of its own
afterEach(async () => {
  await world.sql`update triggers set next_at = null`
  await world.sql`update starts set given_at = now(), begun_at = coalesce(begun_at, now()) where given_at is null`
})

const trigger = async () => (await area.inArea((tx) => getTrigger(tx, NIGHTLY)))!
const planned = (program: TestProgram = area.program) => program.given.map(({ input }) => String(input.order).slice(0, 16))
const keys = () => Promise.all(area.program.given.map(async ({ scope }) => (await area.run(scope.runId)).caseKey))
/** Time passes, and the program looks in these steps. */
async function pass(ms: number, step = 10 * MINUTE, program = area.program): Promise<void> {
  for (let passed = 0; passed < ms; passed += step) {
    await area.clock.advance(step)
    await program.keeper.round()
  }
}
/** Time passes, and no program is there. */
const off = (ms: number) => area.clock.advance(ms)

describe('a schedule', () => {
  test('starts a run at its time, with the input of the package, and is ready for the next one', async () => {
    await area.activate(daily())
    expect(await trigger()).toMatchObject({ kind: 'schedule', nextAt: new Date('2027-01-05T01:30:00Z'), lastAt: null })
    await pass(13 * HOUR)
    expect(area.program.given).toEqual([])
    await pass(30 * MINUTE)
    expect(area.program.given).toMatchObject([{ workflow: 'returns', startedBy: { kind: 'schedule', id: NIGHTLY }, forPerson: null, input: { order: '2027-01-05T01:30:00.000Z' }, startedAt: '2027-01-05T01:30:00.000Z' }])
    expect(await area.run(area.program.given[0]!.scope.runId)).toMatchObject({ caseKey: '2027-01-05', startedBy: { kind: 'schedule', id: NIGHTLY }, createdAt: new Date('2027-01-05T01:30:00Z'), deadlineAt: new Date('2027-01-06T01:30:00Z') })
    expect(await trigger()).toMatchObject({ nextAt: new Date('2027-01-06T01:30:00Z'), lastAt: new Date('2027-01-05T01:30:00Z') })
    await pass(2 * DAY, HOUR / 2)
    expect(planned()).toEqual(['2027-01-05T01:30', '2027-01-06T01:30', '2027-01-07T01:30'])
    expect(await keys()).toEqual(['2027-01-05', '2027-01-06', '2027-01-07'])
    expect(await area.troubles()).toEqual([])
  })

  test('every day at 02:30 in Europe/Berlin runs once on both days on which the clock changes', async () => {
    const found: Record<string, string[]> = {}
    for (const from of ['2027-03-26T12:00:00Z', '2027-10-29T12:00:00Z']) {
      await at(from)
      area.isForTests = true
      await area.activate(daily())
      await pass(4 * DAY)
      const days = await keys()
      found[from.slice(0, 7)] = planned().map((time, index) => `${days[index]} at ${time.slice(11)}`)
    }
    expect(found).toEqual({
      // 28 March has no 02:30, and the run comes at 03:30 of the new time
      '2027-03': ['2027-03-27 at 01:30', '2027-03-28 at 01:30', '2027-03-29 at 00:30', '2027-03-30 at 00:30'],
      // 31 October has it twice, at 00:30 and 01:30 UTC
      '2027-10': ['2027-10-30 at 00:30', '2027-10-31 at 00:30', '2027-11-01 at 01:30', '2027-11-02 at 01:30'],
    })
  })

  test('goes by its own time zone, and "today" by the one of the workflow', async () => {
    await area.activate(daily({ cron: '0 20 * * *', more: ', time_zone: America/New_York' }))
    await pass(DAY)
    // At 20:00 in New York it is 02:00 of the next day in Berlin
    expect([planned(), await keys()]).toEqual([['2027-01-05T01:00'], ['2027-01-05']])
  })

  test('is one start for four programs that look at the same moment', async () => {
    // The key of the case is another one each time, so it is the planned time that counts
    await area.activate(daily({ key: '${run.id}' }))
    const programs = [area.program, ...Array.from({ length: 3 }, () => area.newProgram())]
    for (let day = 0; day < 3; day++) {
      await off(DAY)
      await Promise.all(programs.map(({ keeper }) => keeper.round()))
      await Promise.all(programs.map(({ keeper }) => keeper.idle()))
    }
    expect(programs.flatMap((one) => planned(one)).sort()).toEqual(['2027-01-05T01:30', '2027-01-06T01:30', '2027-01-07T01:30'])
    expect(await area.runs()).toBe(3)
  })

  test('is not started again when the program ended between the run and the next time', async () => {
    await area.activate(daily())
    await off(14 * HOUR)
    // The rows of the run are there, and nobody has moved the schedule on
    const first = await area.program.starts.startBySchedule({ areaId: area.id, trigger: NIGHTLY, due: new Date('2027-01-05T01:30:00Z'), plannedAt: new Date('2027-01-05T01:30:00Z') })
    expect(first).toMatchObject({ result: { kind: 'started', isNew: true }, trouble: null })
    await area.newProgram({ isNewProcess: true }).keeper.round()
    expect(await area.runs()).toBe(1)
    expect((await trigger()).nextAt).toEqual(new Date('2027-01-06T01:30:00Z'))
    expect(await area.troubles()).toEqual([])
  })
})

describe('a time that was missed', () => {
  test('after the program was off for 3 days, a daily schedule starts one run, for the last of its times', async () => {
    await area.activate(daily())
    await off(3 * DAY)
    const program = area.newProgram({ isNewProcess: true })
    await pass(HOUR, 10 * MINUTE, program)
    expect(program.given).toMatchObject([{ input: { order: '2027-01-07T01:30:00.000Z' } }])
    // The run began today at noon, and its deadline counts from now
    expect(program.given[0]!.startedAt).toBe('2027-01-07T12:10:00.000Z')
    expect(program.warnings).toEqual([`starts.schedule_late ${JSON.stringify({ area: area.id, trigger: NIGHTLY, planned: '2027-01-07T01:30:00.000Z', starts: 'once' })}`])
    await pass(DAY, HOUR / 2, program)
    expect(planned(program)).toEqual(['2027-01-07T01:30', '2027-01-08T01:30'])
  })

  test('with "never", it starts nothing late, and goes on with the next one', async () => {
    await area.activate(daily({ more: ', when_missed: never' }))
    await off(3 * DAY)
    await pass(HOUR)
    expect(area.program.given).toEqual([])
    expect(await trigger()).toMatchObject({ nextAt: new Date('2027-01-08T01:30:00Z'), lastAt: null })
    // A minute is not late: a program that is started anew needs some seconds
    await off(Date.parse('2027-01-08T01:30:59Z') - area.clock.now().getTime())
    await area.program.keeper.round()
    expect(planned()).toEqual(['2027-01-08T01:30'])
  })

  test('is "today" of its own day, also when the run begins on the next one', async () => {
    await area.activate(daily({ cron: '0 23 * * *' }))
    await off(Date.parse('2027-01-05T03:00:00Z') - area.clock.now().getTime())
    await area.program.keeper.round()
    expect(area.program.given[0]!.startedAt).toBe('2027-01-05T03:00:00.000Z')
    expect([planned(), await keys()]).toEqual([['2027-01-04T22:00'], ['2027-01-04']])
  })

  test('two years of every minute are one run, and it is there at once', async () => {
    await area.activate(daily({ cron: '* * * * *', key: '${run.id}' }))
    await off(2 * 365 * DAY)
    const began = performance.now()
    await area.program.keeper.round()
    expect(performance.now() - began).toBeLessThan(1_000)
    expect(area.program.given).toHaveLength(1)
  })
})

describe('a release', () => {
  test('that comes with the same times keeps the one that is due, and one with other times begins from now on', async () => {
    await area.activate(daily())
    await off(DAY)
    // The program begins, and a new version is active before it looked at the schedules
    await area.activate(daily({ more: ', limit: { at_once: 1 }' }))
    expect((await trigger()).nextAt).toEqual(new Date('2027-01-05T01:30:00Z'))
    await area.program.keeper.round()
    await area.activate(daily({ cron: '0 18 * * *' }))
    expect((await trigger()).nextAt).toEqual(new Date('2027-01-05T17:00:00Z'))
    await area.activate(daily({ cron: '0 18 * * *', more: ', time_zone: UTC' }))
    expect((await trigger()).nextAt).toEqual(new Date('2027-01-05T18:00:00Z'))
    expect(planned()).toEqual(['2027-01-05T01:30'])
  })

  test('that comes between the look at the clock and the start: the time of the one before is over', async () => {
    await area.activate(daily({ key: '${run.id}' }))
    await off(14 * HOUR)
    const due = (await trigger()).nextAt!
    await area.activate(daily({ cron: '0 18 * * *', key: '${run.id}' }))
    // What a program does that had looked before the activation
    expect(await area.program.starts.startBySchedule({ areaId: area.id, trigger: NIGHTLY, due, plannedAt: due })).toMatchObject({ result: { kind: 'refused', reason: 'busy' }, trouble: null })
    await area.program.keeper.round()
    expect(await area.runs()).toBe(0)
    await pass(15 * HOUR, HOUR)
    expect(planned()).toEqual(['2027-01-05T17:00'])
  })

  test('that is retired starts nothing more, and what was missed until it comes back is over', async () => {
    const releaseId = await area.activate(daily())
    await area.retire(releaseId)
    await pass(2 * DAY, HOUR)
    expect(area.program.given).toEqual([])
    await area.activate(daily())
    await area.program.keeper.round()
    expect(area.program.given).toEqual([])
    await pass(DAY, HOUR)
    expect(planned()).toEqual(['2027-01-07T01:30'])
  })

  test('whose key was taken back is told once for each time, and the schedule goes on', async () => {
    const releaseId = await area.activate(daily())
    await world.sql`update releases set state = 'revoked' where id = ${releaseId}`
    await pass(DAY, HOUR / 6)
    expect((await area.troubles()).map(({ code, about, times }) => ({ code, about, times }))).toEqual([{ code: 'start.refused', about: { trigger: NIGHTLY, reason: 'release_revoked' }, times: 1 }])
    expect((await trigger()).nextAt).toEqual(new Date('2027-01-06T01:30:00Z'))
    await world.sql`update releases set state = 'installed' where id = ${releaseId}`
    await pass(DAY, HOUR / 6)
    expect(planned()).toEqual(['2027-01-06T01:30'])
  })
})

test('while a stop holds the workflow, its schedule waits, and starts one run when the stop is lifted', async () => {
  await area.activate(daily({ cron: '0 * * * *', key: '${run.id}' }))
  const stop = { id: `stop-${area.id}`, covers: 'workflow', target: 'returns', form: 'pause', reason: 'Odd amounts', by: 'olga' } as const
  await area.inArea((tx) => addStop(tx, { ...stop, at: area.clock.now() }))
  await pass(2 * DAY, HOUR / 2)
  expect(area.program.given).toEqual([])
  await area.inArea((tx) => endStop(tx, stop.id, { by: 'olga', reason: 'All is well', at: area.clock.now() }))
  await pass(30 * MINUTE)
  expect(area.program.given).toHaveLength(1)
  await pass(HOUR)
  expect(area.program.given).toHaveLength(2)
})

test('a stop of another workflow holds nothing up, and one schedule that fails holds no other up', async () => {
  await area.activate({ ...daily({ cron: '0 14 * * *' }), ...workflow({ id: 'letters', triggers: '- { id: nightly, kind: schedule, cron: "0 14 * * *", input: { order: "x" } }' }) })
  await area.inArea((tx) => addStop(tx, { id: `stop-${area.id}`, covers: 'workflow', target: 'other', form: 'pause', reason: 'Odd', by: 'olga', at: area.clock.now() }))
  // As a row that somebody has changed by hand
  await world.sql`update triggers set settings = '{"cron": "0 14 * * *", "timeZone": "Nowhere/Nothing"}' where area_id = ${area.id} and id = 'orders.letters.nightly'`
  await off(HOUR)
  await area.program.keeper.round()
  expect(area.program.given.map(({ workflow: id }) => id)).toEqual(['returns'])
  expect(area.program.warnings).toEqual([expect.stringContaining('starts.schedule_failed')])
})

test('the operators read once what is wrong with one time, also when four programs come to it at the same moment', async () => {
  const releaseId = await area.activate(daily({ key: "lower('All returns')" }))
  const programs = [area.program, ...Array.from({ length: 3 }, () => area.newProgram())]
  const all = () => Promise.all(programs.map(({ keeper }) => keeper.round()))
  await off(DAY)
  await all()
  for (let day = 1; day <= 3; day++) {
    await off(DAY)
    await all()
    expect(await area.troubles()).toMatchObject([{ code: 'schedule.same_case', times: day }])
  }
  await world.sql`update releases set state = 'revoked' where id = ${releaseId}`
  for (let day = 1; day <= 3; day++) {
    await off(DAY)
    await all()
    expect((await area.troubles()).find(({ code }) => code === 'start.refused')).toMatchObject({ about: { trigger: NIGHTLY, reason: 'release_revoked' }, times: day })
  }
})

describe('the key of the case', () => {
  test('that is always the same is told, because the schedule starts nothing any more', async () => {
    await area.activate(daily({ key: "lower('All returns')" }))
    await pass(3 * DAY, HOUR / 2)
    expect(area.program.given).toHaveLength(1)
    expect(await area.troubles()).toMatchObject([{ code: 'schedule.same_case', about: { trigger: NIGHTLY }, times: 2, message: expect.stringContaining('today()') }])
  })

  test('that a person was faster with is no problem: the work of the day has a run', async () => {
    await area.activate({ 'workflows/returns.yaml': daily()['workflows/returns.yaml']!.replace("key: \"${input.order}\"", 'key: today()') })
    await off(12 * HOUR)
    const mia = await area.started({ order: 'x' }, { by: { kind: 'person', id: 'mia' } })
    await pass(6 * HOUR, HOUR / 2)
    expect(await area.runs()).toBe(1)
    expect((await area.run(mia)).startedBy).toEqual({ kind: 'person', id: 'mia' })
    expect(await area.troubles()).toEqual([])
  })
})

test('an area that is closed starts nothing, and what waits there is not forgotten', async () => {
  await area.activate(daily())
  await world.sql`update areas set closed_at = now() where id = ${area.id}`
  await pass(2 * DAY, HOUR)
  expect(area.program.given).toEqual([])
  await world.sql`update areas set closed_at = null where id = ${area.id}`
  await area.program.keeper.round()
  expect(planned()).toEqual(['2027-01-06T01:30'])
})

test('a limit holds for a schedule too', async () => {
  await area.activate(daily({ cron: '0 * * * *', key: '${run.id}', more: ', limit: { at_once: 1 }' }))
  await pass(3 * HOUR)
  expect(area.program.given).toHaveLength(1)
  await area.end(area.program.given[0]!.scope.runId)
  await area.program.keeper.round()
  expect(area.program.given).toHaveLength(2)
})
