/** Schedules that call a web address by themselves (STP-6, #2174), by a played clock and with the real store: each time once, with the values of its day. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type AreaSchedule, CALL_PACKAGE, CALL_WORKFLOW } from '../../schedules/index.ts'
import { addStop, endStop, getTrigger, listTriggers } from '../../store/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import type { ScheduleActor } from '../index.ts'
import { StartsWorld, type TestArea, type TestProgram, workflow } from './world.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const NAME = 'call__k3f9a2xy'
const ID = 'call._k3f9a2xy'
const OLGA: ScheduleActor = { kind: 'person', id: 'olga' }
const export_ = (at: string, call: object = {}, more: Partial<AreaSchedule> = {}): AreaSchedule =>
  ({ title: 'Export the stock', at: [at], timeZone: 'Europe/Berlin', call: { connection: 'stock', method: 'POST', path: '/stock/export', body: '{"day":"{{day_before}}"}', ...call }, ...more }) as AreaSchedule

let world: StartsWorld
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())

let area: TestArea
const at = async (time: string): Promise<TestArea> => {
  area = await world.area(new ManualClock(time))
  area.looksAfterSchedules = true
  return area
}
beforeEach(() => at('2027-01-04T22:58:00Z'))
afterEach(async () => {
  await world.sql`update triggers set next_at = null`
  await world.sql`update starts set given_at = now(), begun_at = coalesce(begun_at, now()) where given_at is null`
})
async function pass(ms: number, step: number, programs: TestProgram[] = [area.program]): Promise<void> {
  for (let passed = 0; passed < ms; passed += step) {
    await area.clock.advance(step)
    // both copies look at the same moment
    await Promise.all(programs.map((program) => program.keeper.round()))
    await Promise.all(programs.map((program) => program.keeper.idle()))
  }
}
const history = async (id = ID): Promise<string[]> =>
  (await area.program.schedules.history(area.id, id, { limit: 200 }))!.reverse().map(({ plannedAt, outcome, why, times, by }) => [plannedAt.toISOString().slice(5, 16), outcome, why, times > 1 && `${times} times`, by && `by ${by}`].filter(Boolean).join(' '))
const bodies = (program = area.program): unknown[] => program.given.map(({ input }) => (input.body === undefined ? null : JSON.parse(String(input.body))))

describe('a day', () => {
  test('with a call each five minutes and two copies of the Runtime has 288 calls, each of them once, with the values of its own day', async () => {
    const other = area.newProgram({ isNewProcess: true })
    await area.says(NAME, export_('*/5 * * * *', { body: '{"at":"{{moment}}","day":"{{day_before}}"}' }))
    await pass(DAY, MINUTE, [area.program, other])
    const calls = [...bodies(), ...bodies(other)] as Array<{ at: string; day: string }>
    const begun = Date.parse('2027-01-04T23:00:00Z')
    // midnight in Berlin is 23:00 in UTC: the day begins with the first call
    expect(calls.toSorted((a, b) => (a.at < b.at ? -1 : 1))).toEqual(Array.from({ length: 288 }, (_, n) => ({ at: new Date(begun + n * 5 * MINUTE).toISOString(), day: '2027-01-04' })))
    const [{ runs, cases, lines }] = await world.sql`select (select count(*)::int from runs where area_id = ${area.id}) as runs, (select count(*)::int from cases where area_id = ${area.id}) as cases, (select count(*)::int from schedule_starts where area_id = ${area.id} and outcome = 'started') as lines`
    expect([runs, cases, lines]).toEqual([288, 288, 288])
    expect(await area.troubles()).toEqual([])
  }, 120_000)

  // on the last Sunday of March the day has 23 hours, and on the last one of October 25
  for (const [day, calls] of [['2027-03-28', 23], ['2027-10-31', 25]] as const) {
    test(`on which the clocks change (${day}) has ${calls} calls by the hour, and all of them ask for the day before`, async () => {
      const midnight = new Date(`${day}T00:00:00+0${day.startsWith('2027-03') ? 1 : 2}:00`)
      await at(new Date(midnight.getTime() - 30 * MINUTE).toISOString())
      await area.says(NAME, export_('0 * * * *', { body: '{"day":"{{day}}","before":"{{day_before}}"}' }))
      await pass(calls * 60 * MINUTE, 10 * MINUTE)
      const before = new Date(Date.parse(`${day}T00:00:00Z`) - DAY).toISOString().slice(0, 10)
      expect(bodies()).toEqual(Array.from({ length: calls }, () => ({ day, before })))
      // the next one belongs to the next day
      await pass(60 * MINUTE, 10 * MINUTE)
      expect(bodies().at(-1)).toMatchObject({ before: day })
    })

    test(`once a night, around ${day}: one call for each day, and none is asked for twice or left out`, async () => {
      await at(new Date(Date.parse(`${day}T12:00:00Z`) - 3 * DAY).toISOString())
      await area.says(NAME, export_('30 2 * * *'))
      await pass(6 * DAY, 30 * MINUTE)
      const first = Date.parse(`${day}T00:00:00Z`) - 3 * DAY
      expect(bodies()).toEqual(Array.from({ length: 6 }, (_, n) => ({ day: new Date(first + n * DAY).toISOString().slice(0, 10) })))
    })
  }

  test('that only some months have: the 31st comes seven times in a year, and asks for the month before', async () => {
    await at('2027-01-01T12:00:00Z')
    await area.says(NAME, export_('0 6 31 * *', { body: '{"from":"{{last_month_start}}","to":"{{last_month_end}}"}' }))
    await pass(364 * DAY, 6 * 60 * MINUTE)
    expect((bodies() as Array<{ from: string; to: string }>).map(({ from, to }) => `${from} ${to}`)).toEqual([
      '2026-12-01 2026-12-31', '2027-02-01 2027-02-28', '2027-04-01 2027-04-30', '2027-06-01 2027-06-30', '2027-07-01 2027-07-31', '2027-09-01 2027-09-30', '2027-11-01 2027-11-30',
    ])
  }, 60_000)
})

describe('the run of a call', () => {
  test('is one of its own each time, and needs no package of the area', async () => {
    await area.says(NAME, export_('0 6 * * *'))
    expect(await area.inArea((tx) => getTrigger(tx, ID))).toMatchObject({ package: CALL_PACKAGE, workflow: CALL_WORKFLOW, nextAt: new Date('2027-01-05T05:00:00Z'), callRelease: expect.any(String) })
    await pass(2 * DAY, 60 * MINUTE)
    expect(area.program.given.map(({ input }) => input)).toEqual(['2027-01-04', '2027-01-05'].map((day) => ({ method: 'POST', path: '/stock/export', headers: [], body: `{"day":"${day}"}`, good_from: 200, good_to: 299 })))
    expect(new Set(area.program.given.map(({ scope }) => scope.runId)).size).toBe(2)
    // a release of a package that comes and goes changes nothing about it
    await area.activate(workflow({ triggers: '- { id: by-hand, kind: manual }' }))
    await pass(DAY, 60 * MINUTE)
    expect(await history()).toEqual(['01-05T05:00 started', '01-06T05:00 started', '01-07T05:00 started'])
  })

  test('follows what the area says now, and one that was taken away calls nothing any more and keeps its history', async () => {
    await area.says(NAME, export_('0 6 * * *'))
    await pass(DAY, 60 * MINUTE)
    await area.says(NAME, export_('0 6 * * *', { connection: 'depot', method: 'GET', path: '/x', body: undefined }))
    await pass(DAY, 60 * MINUTE)
    expect(area.program.given.map(({ input }) => input.method)).toEqual(['POST', 'GET'])
    // another connection is another release: the runs of before keep theirs
    expect(new Set((await world.sql`select release_id from runs where area_id = ${area.id}`).map(({ release_id: id }: { release_id: string }) => id)).size).toBe(2)
    await area.says(NAME, null)
    await pass(2 * DAY, 60 * MINUTE)
    expect(area.program.given).toHaveLength(2)
    expect(await history()).toEqual(['01-05T05:00 started', '01-06T05:00 started'])
    expect(await area.program.schedules.list(area.id)).toEqual([])
  })

  test('comes back when a program of the version before has taken it from the clock, with the times since then', async () => {
    await area.says(NAME, export_('0 * * * *', {}, { catchUp: { all: 5 } }))
    const { schedules } = area.program
    const wanted = { [NAME]: export_('0 * * * *', {}, { catchUp: { all: 5 } }) }
    await pass(60 * MINUTE, 10 * MINUTE)
    expect([area.program.given.length, await schedules.hasAll(area.id, wanted), await schedules.hasAll(area.id, {})]).toEqual([1, true, true])
    // what such a program does when it starts: it does not know the name, so the area says nothing about it
    await schedules.follow(area.id, {}, { number: 0 })
    await pass(2 * 60 * MINUTE, 10 * MINUTE)
    expect([area.program.given.length, await schedules.hasAll(area.id, wanted)]).toEqual([1, false])
    await schedules.follow(area.id, wanted, { number: 0, isBack: true })
    expect(await schedules.hasAll(area.id, wanted)).toBe(true)
    await pass(60 * MINUTE, 10 * MINUTE)
    expect(await history()).toEqual(['01-04T23:00 started', '01-05T00:00 started', '01-05T01:00 started', '01-05T02:00 started'])
    // the part was off for a while: nobody wants what would have been
    await schedules.follow(area.id, {}, { number: 0 })
    await pass(2 * 60 * MINUTE, 10 * MINUTE)
    await schedules.follow(area.id, wanted, { number: 0 })
    await pass(60 * MINUTE, 10 * MINUTE)
    expect((await history()).slice(4)).toEqual(['01-05T05:00 started'])
  })

  test('does not come while a stop holds the area, or while its connection is gone, and comes once afterwards', async () => {
    await area.says(NAME, export_('0 * * * *'))
    await area.says('call__other123', export_('0 * * * *', { connection: 'depot' }))
    area.noCall.set('stock', 'gone')
    await pass(3 * 60 * MINUTE, 10 * MINUTE)
    // the one with another connection goes on
    expect([(await history()).length, (await history('call._other123')).length]).toEqual([0, 3])
    expect((await area.program.schedules.list(area.id)).map(({ id, state, call }) => [id, state, call?.trouble])).toEqual(expect.arrayContaining([[ID, 'no_connection', 'gone'], ['call._other123', 'on', null]]))
    expect(await area.troubles()).toEqual([{ code: 'schedule.no_connection', about: { trigger: ID }, message: expect.stringContaining('the area has no connection "stock" any more'), times: 1 }])
    expect(await area.program.schedules.startNow(area.id, ID, OLGA)).toMatchObject({ kind: 'refused', reason: 'no_connection' })
    area.noCall.clear()
    await pass(60 * MINUTE, 10 * MINUTE)
    expect(await area.troubles()).toEqual([])
    // as after every pause: once for the last time, and the history says how many there would have been
    expect(await history()).toEqual(['01-05T01:00 missed late 3 times', '01-05T02:00 started'])
    const stop = `stop-${area.id}`
    await area.inArea((tx) => addStop(tx, { id: stop, covers: 'area', form: 'pause', allowsReserve: false, by: 'olga', at: area.clock.now(), reason: 'We count' }))
    const before = area.program.given.length
    await pass(2 * 60 * MINUTE, 10 * MINUTE)
    expect(area.program.given).toHaveLength(before)
    await area.inArea((tx) => endStop(tx, stop, { by: 'olga', at: area.clock.now(), reason: 'Counted' }))
    await pass(10 * MINUTE, 10 * MINUTE)
    expect((await history()).slice(2)).toEqual(['01-05T04:00 missed late 2 times', '01-05T05:00 started'])
  })
})

test('two thousand schedules of one area start within one minute, and the list of them is there at once', async () => {
  await at('2027-01-05T04:59:30Z')
  const names = Array.from({ length: 2000 }, (_, n) => `call__${String(n).padStart(8, 'a')}`)
  for (const name of names) await area.says(name, export_('0 6 * * *', { path: `/stock/${name}` }))
  expect(await area.inArea((tx) => listTriggers(tx))).toHaveLength(2000)
  // all of them share one release
  expect((await world.sql`select count(*)::int as n from releases where area_id = ${area.id}`)[0].n).toBe(1)
  let begun = performance.now()
  expect(await area.program.schedules.list(area.id)).toHaveLength(2000)
  const listed = performance.now() - begun
  begun = performance.now()
  await area.clock.advance(MINUTE)
  for (let n = 0; n < 60 && (await area.inArea(async () => (await world.sql`select count(*)::int as n from runs where area_id = ${area.id}`)[0].n)) < 2000; n++) {
    await area.program.keeper.round()
    await area.program.keeper.idle()
  }
  const started = performance.now() - begun
  console.log(`2,000 schedules: listed in ${Math.round(listed)} ms, started in ${Math.round(started)} ms`)
  expect(new Set(area.program.given.map(({ input }) => input.path)).size).toBe(2000)
  expect(area.program.given).toHaveLength(2000)
  expect(listed).toBeLessThan(1000)
  expect(started).toBeLessThan(60_000)
}, 180_000)
