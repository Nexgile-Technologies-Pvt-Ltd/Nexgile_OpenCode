/** Runs that failed and are tried again as a whole (STP-5, #2173), with the real store: when, how often, by whom they are stopped, and what keeps a try from beginning. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { AreaSchedule } from '../../schedules/index.ts'
import { addStop, endStep, endStop, listAreaEvents, listRuns, type RunState, startStep } from '../../store/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { StartsWorld, type TestArea, type TestProgram, workflow } from '../../triggers/__tests__/world.ts'
import type { SeriesActor, SeriesNow, TryAgainSetting } from '../index.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const NIGHTLY = 'orders.returns.nightly'
const NAME = 'orders_returns_nightly'
const OLGA: SeriesActor = { kind: 'person', id: 'olga' }
const AWAY = { code: 'system_away', message: 'The bank gave no answer.', step: 'done' }

/** `safe`: a line of the workflow, such as `safe_again: from_start`. `tries`: `try_again` of the schedule. */
const nightly = ({ cron = '0 2 * * *', tries = '', safe = '', more = '' } = {}) =>
  workflow({
    triggers: `- { id: by-hand, kind: manual }\n  - { id: by-program, kind: api }\n  - { id: nightly, kind: schedule, title: Every night, cron: "${cron}", case_key: "\${run.id}", input: { order: "\${run.startedAt}" }${tries && `, try_again: ${tries}`}${more} }`,
    ...(safe && { about: `Every night\n${safe}` }),
  })

let world: StartsWorld
beforeAll(async () => {
  world = await StartsWorld.open()
  await world.sql`insert into people (id, issuer, subject, name, created_at) values ('olga', 'made-up', 'olga', 'Olga', now())`
})
afterAll(() => world?.drop())

let area: TestArea
/** Sunday evening in Berlin. */
const at = async (time: string): Promise<TestArea> => {
  area = await world.area(new ManualClock(time))
  area.looksAfterSchedules = true
  return area
}
beforeEach(() => at('2027-01-03T20:00:00Z'))
afterEach(async () => {
  await world.sql`update triggers set next_at = null`
  await world.sql`update starts set given_at = now(), begun_at = coalesce(begun_at, now()) where given_at is null`
  await world.sql`update run_series set state = 'stopped', next_at = null where state in ('runs', 'waits')`
})

/** To this time of the clock, a round every `step` on the way. */
async function until(time: string, { step = MINUTE, programs = [area.program] }: { step?: number; programs?: TestProgram[] } = {}): Promise<void> {
  const end = new Date(time).getTime()
  while (area.clock.now().getTime() < end) {
    await area.clock.advance(Math.min(step, end - area.clock.now().getTime()))
    await Promise.all(programs.map((program) => program.keeper.round()))
    await Promise.all(programs.map((program) => program.keeper.idle()))
  }
}
const round = async (program = area.program) => {
  await program.keeper.round()
  await program.keeper.idle()
}
const given = (program = area.program) => program.given.map(({ scope }) => scope.runId)
const last = (program = area.program) => given(program).at(-1)!
/** The run that works now fails like this, after so long. */
async function fails(error: { code: string; message?: string; step?: string } = AWAY, { after = 0, to = 'failed' as RunState, runId = last() } = {}): Promise<void> {
  if (after > 0) await area.clock.advance(after)
  await area.end(runId, to, { message: 'It failed.', step: 'done', ...error })
  await round()
}
const series = async (runId = given()[0]!): Promise<SeriesNow> => (await area.program.series.ofRun(area.id, runId))!
/** "02:00 away", in the order of the tries, by the clock of Berlin. */
const clock = (at: Date) => at.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' })
const told = ({ tries }: SeriesNow) => tries.map(({ beganAt, failedAs, state }) => `${clock(beganAt)} ${failedAs ?? state}`)
const says = (tryAgain: TryAgainSetting, more: Partial<AreaSchedule> = {}) => area.says(NAME, { tryAgain, ...more })
/** The run has done something outside. */
async function acted(runId: string, state: 'done' | 'unknown' | 'sent' = 'done', key = `k-${runId}`): Promise<void> {
  const [isOver, endedAt] = [state !== 'sent', state === 'done' ? area.clock.now() : null]
  await world.sql.begin(async (sql) => {
    const id = `act-${crypto.randomUUID().slice(0, 8)}`
    const now = area.clock.now()
    await sql`insert into action_attempts (area_id, id, run_id, case_id, release_digest, request_key, action, key, key_fields, input, input_canonical, input_digest, state, claimed_at)
      select ${area.id}, ${id}, ${runId}, case_id, 'x', 'done', 'book', ${key}, '[]', '{}', '{}', 'x', 'claimed', ${now} from runs where area_id = ${area.id} and id = ${runId}`
    await sql`update action_attempts set state = 'sent', sends = 1, sent_at = ${now} where area_id = ${area.id} and id = ${id}`
    if (isOver) await sql`update action_attempts set state = ${state}, ended_at = ${endedAt} where area_id = ${area.id} and id = ${id}`
  })
}

describe('a system that is away in the night', () => {
  test('for 40 minutes: the third try ends well, each at its time, and nobody is told', async () => {
    await area.activate(nightly({ tries: '{ times: 3, pause: 15m, longer: true }' }))
    await until('2027-01-04T01:00:00Z')
    expect(given()).toHaveLength(1)
    await fails(AWAY, { after: 20 * SECOND })
    expect(await series()).toMatchObject({ state: 'waits', number: 1, nextAt: new Date('2027-01-04T01:15:20Z'), then: [new Date('2027-01-04T01:45:20Z'), new Date('2027-01-04T02:45:20Z')] })
    await until('2027-01-04T01:15:19Z')
    expect(given()).toHaveLength(1)
    await until('2027-01-04T01:15:21Z', { step: SECOND })
    expect(given()).toHaveLength(2)
    await fails(AWAY, { after: 20 * SECOND })
    await until('2027-01-04T01:45:50Z', { step: 5 * SECOND })
    expect(given()).toHaveLength(3)
    await area.end(last())
    await round()
    expect(await series()).toMatchObject({ state: 'done', why: null, nextAt: null, then: [] })
    expect(told(await series())).toEqual(['02:00 away', '02:15 away', '02:45 done'])
    expect(await area.troubles()).toEqual([])
    // nothing comes after it, until the next night
    await until('2027-01-05T00:59:00Z', { step: 10 * MINUTE })
    expect(given()).toHaveLength(3)
    // a try has what the first run had: its input, its release and its place in the case
    const runs = area.program.given
    expect(runs.map(({ input }) => input)).toEqual([runs[0]!.input, runs[0]!.input, runs[0]!.input])
    expect(runs[2]).toMatchObject({ startedBy: { kind: 'schedule', id: NIGHTLY }, repeats: { runId: given()[1], origin: given()[0] } })
    expect(new Set(runs.map(({ scope }) => scope.caseId)).size).toBe(1)
  })

  test('for the whole night: after the last try, one message names all tries with their reasons', async () => {
    await area.activate(nightly({ tries: '{ times: 2, pause: 30m }' }))
    await until('2027-01-04T01:00:00Z')
    await fails()
    expect(await area.troubles()).toEqual([])
    await until('2027-01-04T01:31:00Z')
    await fails({ code: 'timeout', step: 'done' })
    expect(await area.troubles()).toEqual([])
    await until('2027-01-04T02:02:00Z')
    await fails({ code: 'over_limit' })
    expect(await series()).toMatchObject({ state: 'over', why: 'refused' })
    expect(await area.troubles()).toEqual([{
      code: 'tries.over', about: { run: given()[0], trigger: NIGHTLY }, times: 1,
      message: '"Every night" of 2027-01-04 at 02:00 (Europe/Berlin) did not go well: 02:00 a system was away at the step "done"; 02:30 the time was up at the step "done"; 03:01 a rule, a limit or a person refused it at the step "done". What a rule, a limit or a person has refused is not tried again.',
    }])
    await until('2027-01-04T08:00:00Z', { step: 10 * MINUTE })
    expect(given()).toHaveLength(3)
    expect(await area.troubles()).toHaveLength(1)
  })

  test('as often as was said, and not once more', async () => {
    await area.activate(nightly())
    await says({ times: 2, pause: '10m' })
    await until('2027-01-04T01:00:00Z')
    for (const time of ['01:11', '01:22', '01:40']) {
      await fails()
      await until(`2027-01-04T${time}:00Z`)
    }
    expect(given()).toHaveLength(3)
    expect(await series()).toMatchObject({ state: 'over', why: 'last' })
  })

  test('not after 06:00, also when tries are left', async () => {
    await area.activate(nightly({ tries: '{ times: 10, pause: 2h, not_after: "06:00" }' }))
    await until('2027-01-04T01:00:00Z')
    expect(await series()).toMatchObject({ state: 'runs', notAfter: new Date('2027-01-04T05:00:00Z') })
    await fails()
    expect(await series()).toMatchObject({ then: [new Date('2027-01-04T05:00:00Z')] })
    await until('2027-01-04T03:00:00Z')
    await fails(AWAY, { after: MINUTE })
    expect(await series()).toMatchObject({ state: 'over', why: 'too_late' })
  })
})

describe('what was said', () => {
  test('nothing: a run that failed stays failed, as before', async () => {
    await area.activate(nightly())
    await until('2027-01-04T01:00:00Z')
    await fails()
    await until('2027-01-04T04:00:00Z', { step: 10 * MINUTE })
    expect(given()).toHaveLength(1)
    expect(await area.program.series.ofRun(area.id, last())).toBeNull()
    expect(await world.sql`select 1 from run_series where area_id = ${area.id}`).toHaveLength(0)
  })

  test('by the package, while the area has not the part of the schedules: as before', async () => {
    area.looksAfterSchedules = false
    await area.activate(nightly({ tries: '{ times: 3, pause: 1m }' }))
    await until('2027-01-04T01:00:00Z')
    await fails()
    await until('2027-01-04T01:30:00Z')
    expect(given()).toHaveLength(1)
    expect(await world.sql`select 1 from run_series where area_id = ${area.id}`).toHaveLength(0)
  })

  test('and then the area gives the part of the schedules back: no try begins, until it has the part again', async () => {
    await area.activate(nightly({ tries: '{ times: 3, pause: 1m }' }))
    await until('2027-01-04T01:00:00Z')
    await fails()
    area.looksAfterSchedules = false
    await until('2027-01-04T01:10:00Z')
    expect(given()).toHaveLength(1)
    area.looksAfterSchedules = true
    await until('2027-01-04T01:11:00Z')
    expect(given()).toHaveLength(2)
  })

  test('by the area in place of the package, and 0 is never', async () => {
    await area.activate(nightly({ tries: '{ times: 3, pause: 1m }' }))
    expect(await area.program.schedules.one(area.id, NIGHTLY)).toMatchObject({ tryAgain: { times: 3, pause: '1m' }, ofPackage: { tryAgain: { times: 3, pause: '1m' } } })
    await says({ times: 0 })
    expect(await area.program.schedules.one(area.id, NIGHTLY)).toMatchObject({ tryAgain: null, ofPackage: { tryAgain: { times: 3 } } })
    await until('2027-01-04T01:00:00Z')
    await fails()
    expect(await area.program.series.ofRun(area.id, last())).toBeNull()
  })

  test('holds for a series as it was when it began', async () => {
    await area.activate(nightly({ tries: '{ times: 1, pause: 10m }' }))
    await until('2027-01-04T01:00:00Z')
    await says({ times: 0 })
    await fails()
    await until('2027-01-04T01:11:00Z')
    expect(given()).toHaveLength(2)
  })

  test('about the start by a program, which says it in its request', async () => {
    await area.activate(nightly({ safe: 'safe_again: from_failed_step' }))
    await area.addKey('key-1', 'olga')
    const tryAgain: TryAgainSetting = { times: 1, pause: '1m', errors: ['any'], notAfter: '4h' }
    const first = await area.started({ order: 'A-1' }, { tryAgain })
    await round()
    await fails({ code: 'made_up' })
    await until('2027-01-03T20:01:30Z', { step: 10 * SECOND })
    expect(given()).toHaveLength(2)
    expect(await series(first)).toMatchObject({ state: 'runs', number: 2, notAfter: new Date('2027-01-04T00:00:00Z'), setting: { begins: 'from_failed_step' } })
    expect(await area.run(last())).toMatchObject({ startedBy: { kind: 'api', id: 'key-1' }, repeats: { from: null, origin: { runId: first } } })
    // the same case gives the run that is there now, and begins no second series
    expect(await area.start({ order: 'A-1' }, { tryAgain })).toMatchObject({ kind: 'started', isNew: false, runId: last() })
    expect(await area.start({ order: 'A-2' }, { tryAgain: { times: 1, begins: 'from_start' } })).toMatchObject({ kind: 'refused', reason: 'tries_wrong', message: expect.stringContaining('safe_again: from_start') })
    area.looksAfterSchedules = false
    expect(await area.start({ order: 'A-2' }, { tryAgain })).toMatchObject({ kind: 'refused', reason: 'tries_wrong' })
  })
})

describe('nothing is done twice', () => {
  test('something was changed outside, and the package says nothing: a person is asked, and no try begins', async () => {
    await area.activate(nightly({ tries: '{ times: 3, pause: 1m }' }))
    await until('2027-01-04T01:00:00Z')
    await acted(last())
    await acted(last(), 'done', 'another')
    await fails()
    expect(await series()).toMatchObject({ state: 'asks', why: 'changed', outside: { done: 2, unknown: 0 } })
    await until('2027-01-04T02:00:00Z', { step: 10 * MINUTE })
    expect(given()).toHaveLength(1)
    expect(await area.troubles()).toMatchObject([{ code: 'tries.asks', times: 1, message: expect.stringContaining('2 actions of it were done already. It is not tried again by itself.') }])
  })

  test('the package calls it safe: it is tried again', async () => {
    await area.activate(nightly({ tries: '{ times: 3, pause: 1m }', safe: 'safe_again: from_start' }))
    await until('2027-01-04T01:00:00Z')
    await acted(last())
    await fails()
    await until('2027-01-04T01:02:00Z')
    expect(given()).toHaveLength(2)
  })

  // the terms of a system may not allow to keep what a step has found (`record/leaving.ts`), and a try would go on with nothing
  for (const { is, hasActed, then } of [
    { is: 'nothing was changed: the try begins at the beginning', hasActed: false, then: { state: 'runs', number: 2, why: null } },
    { is: 'something was changed: a person is asked', hasActed: true, then: { state: 'asks', number: 1, why: 'changed' } },
  ]) test(`what the step before the failed one had found has left the record, and ${is}`, async () => {
    const files = nightly({ tries: '{ times: 3, pause: 1m }', safe: 'safe_again: from_failed_step' })
    files['workflows/returns.yaml'] = files['workflows/returns.yaml']!.replace('steps:\n', 'steps:\n  - { id: rest, title: Rest, kind: wait, for: 1m }\n')
    await area.activate(files)
    await until('2027-01-04T01:00:00Z')
    const run = last()
    const now = area.clock.now()
    await area.inArea(async (tx) => {
      const nothing = await world.t.store.keep(area.id, `runs/${run}`, {})
      for (const [key, state] of [['rest', 'done'], ['done', 'failed']] as const) {
        await startStep(tx, { runId: run, key, step: key, kind: key === 'rest' ? 'wait' : 'end', input: nothing, at: now })
        await endStep(tx, { runId: run, key, state, output: nothing, at: now })
      }
    })
    if (hasActed) await acted(run)
    await fails()
    expect(await series()).toMatchObject({ state: 'waits' })
    await world.sql`update run_steps set output_left_at = ${now} where area_id = ${area.id} and run_id = ${run} and key = 'rest'`
    await until('2027-01-04T01:02:00Z')
    expect(await series()).toMatchObject(then)
    expect(given()).toHaveLength(then.number)
  })

  test('nobody knows whether an action happened: a person is asked, whatever the package says', async () => {
    await area.activate(nightly({ tries: '{ times: 3, pause: 1m, errors: [any] }', safe: 'safe_again: from_start' }))
    await until('2027-01-04T01:00:00Z')
    await acted(last(), 'unknown')
    await fails({ code: 'action_unknown' })
    expect(await series()).toMatchObject({ state: 'asks', why: 'unknown', outside: { done: 0, unknown: 1 } })
    expect(await area.troubles()).toMatchObject([{ code: 'tries.asks', message: expect.stringContaining('Nobody can say whether 1 action happened. It is not tried again before somebody has looked in the system.') }])
  })

  test('a call has no answer yet: nothing is decided before it has one', async () => {
    await area.activate(nightly({ tries: '{ times: 3, pause: 1m }' }))
    await until('2027-01-04T01:00:00Z')
    await acted(last(), 'sent')
    await fails()
    await until('2027-01-04T01:05:00Z')
    expect(await series()).toMatchObject({ state: 'runs', number: 1 })
    await world.sql`update action_attempts set state = 'done', ended_at = ${area.clock.now()} where area_id = ${area.id}`
    await round()
    expect(await series()).toMatchObject({ state: 'asks', why: 'changed' })
  })

  test('an answer came in the pause: the try that waited does not begin', async () => {
    await area.activate(nightly({ tries: '{ times: 3, pause: 10m }' }))
    await until('2027-01-04T01:00:00Z')
    await fails()
    await acted(last(), 'unknown')
    await until('2027-01-04T01:11:00Z')
    expect(given()).toHaveLength(1)
    expect(await series()).toMatchObject({ state: 'asks', why: 'unknown' })
  })

  test('two copies of the program at the same moment: each try begins once', async () => {
    await area.activate(nightly({ cron: '* * * * *', tries: '{ times: 2, pause: 10s }' }))
    const programs = [area.program, area.newProgram({ isNewProcess: true }), area.newProgram({ isNewProcess: true })]
    await until('2027-01-03T20:01:00Z', { programs })
    const all = () => programs.flatMap((program) => given(program))
    for (let n = 1; n <= 2; n++) {
      expect(all()).toHaveLength(n)
      await area.end(all().find((id) => id === all().at(-1))!, 'failed', AWAY).catch(() => {})
      for (const id of all()) if ((await area.run(id)).endedAt === null) await area.end(id, 'failed', AWAY)
      await until(`2027-01-03T20:01:${n * 10 + n * 2}Z`, { step: SECOND, programs })
    }
    expect(all()).toHaveLength(3)
    expect(new Set(all()).size).toBe(3)
    expect(await area.runs()).toBe(3)
  })
})

describe('a person', () => {
  const waits = async (tries = '{ times: 3, pause: 1h }') => {
    await area.activate(nightly({ tries }))
    await until('2027-01-04T01:00:00Z')
    await fails()
    expect(await series()).toMatchObject({ state: 'waits' })
  }
  const events = async () => (await area.inArea((tx) => listAreaEvents(tx, { limit: 20 }))).map(({ type, actor, details }) => ({ type, actor, details })).filter(({ type }) => type.startsWith('tries.'))

  test('lets the next try begin now, and it happens once', async () => {
    await waits()
    const answers = await Promise.all([area.program.series.tryNow(area.id, last(), OLGA), area.program.series.tryNow(area.id, last(), OLGA)])
    expect(answers.map(({ kind }) => kind).toSorted()).toEqual(['done', 'not_waiting'])
    await round()
    expect(given()).toHaveLength(2)
    expect((await series()).tries[1]).toMatchObject({ number: 2, how: 'now', by: 'olga', plannedAt: new Date('2027-01-04T02:00:00Z'), beganAt: new Date('2027-01-04T01:00:00Z') })
    expect(await events()).toEqual([{ type: 'tries.begun', actor: { kind: 'person', id: 'olga' }, details: { run: given()[0]!, as: given()[1]!, number: 2 } }])
    // the third comes by itself, one hour after this one has failed
    await fails()
    expect(await series()).toMatchObject({ state: 'waits', nextAt: new Date('2027-01-04T02:00:00Z') })
  })

  test('stops the tries, and nothing comes any more', async () => {
    await waits()
    expect(await area.program.series.stop(area.id, last(), OLGA, 'The bank works on it until noon')).toEqual({ kind: 'done', runId: null })
    expect(await area.program.series.stop(area.id, last(), OLGA, 'Again')).toEqual({ kind: 'done', runId: null })
    expect(await series()).toMatchObject({ state: 'stopped', why: 'by_person', by: 'olga' })
    await until('2027-01-04T06:00:00Z', { step: 10 * MINUTE })
    expect(given()).toHaveLength(1)
    expect(await area.troubles()).toEqual([])
    expect(await events()).toEqual([{ type: 'tries.stopped', actor: { kind: 'person', id: 'olga' }, details: { run: given()[0]!, number: 1, reason: 'The bank works on it until noon' } }])
    expect(await area.program.series.tryNow(area.id, last(), OLGA)).toEqual({ kind: 'not_waiting' })
  })

  test('stops them at the moment in which the next one begins: it does not begin any more', async () => {
    await waits()
    const id = given()[0]!
    await area.clock.advance(HOUR)
    let begins: Promise<void> | undefined
    await world.sql.begin(async (sql) => {
      await sql`select 1 from run_series where area_id = ${area.id} and id = ${id} for update`
      begins = round()
      // it has read that the series waits, and stands before the lock
      const waiting = async () => (await world.sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%run_series%'`).length
      while ((await waiting()) === 0) await Bun.sleep(5)
      await sql`update run_series set state = 'stopped', why = 'by_person', next_at = null where area_id = ${area.id} and id = ${id}`
    })
    await begins
    expect(given()).toHaveLength(1)
    expect(await area.runs()).toBe(1)
    expect(await series()).toMatchObject({ state: 'stopped', why: 'by_person', number: 1 })
    expect(area.program.warnings).toEqual([])
  })

  test('stops them while a try works: it goes on, and none comes after it', async () => {
    await waits()
    await until('2027-01-04T02:01:00Z')
    await area.program.series.stop(area.id, last(), OLGA, 'Enough')
    expect((await area.run(last())).state).toBe('queued')
    await fails()
    await until('2027-01-04T04:00:00Z', { step: 10 * MINUTE })
    expect(given()).toHaveLength(2)
    expect(await area.troubles()).toEqual([])
  })

  test('has canceled the run: that is no failure to try again', async () => {
    await area.activate(nightly({ tries: '{ times: 3, pause: 1m, errors: [any] }' }))
    await until('2027-01-04T01:00:00Z')
    await fails({ code: 'canceled' }, { to: 'canceled' })
    expect(await series()).toMatchObject({ state: 'stopped', why: 'canceled' })
    expect(await area.troubles()).toEqual([])
  })

  test('of another area finds nothing', async () => {
    await waits()
    const [mine, run] = [area, last()]
    const other = await at('2027-01-04T01:00:00Z')
    expect([await other.program.series.ofRun(other.id, run), await other.program.series.tryNow(other.id, run, OLGA), await other.program.series.stop(other.id, run, OLGA, 'x')]).toEqual([null, { kind: 'no_series' }, { kind: 'no_series' }])
    expect(await mine.program.series.ofRun(mine.id, run)).toMatchObject({ state: 'waits' })
  })
})

describe('what lies between two tries', () => {
  const waits = async (more: object = {}, tries = '{ times: 3, pause: 1h }') => {
    const release = await area.activate(nightly({ tries, ...more }))
    await until('2027-01-04T01:00:00Z')
    await fails()
    return release
  }
  const stop = (id: string) => area.inArea((tx) => addStop(tx, { id, covers: 'area', form: 'pause', reason: 'test', by: 'olga', at: area.clock.now() }))
  const lift = (id: string) => area.inArea((tx) => endStop(tx, id, { by: 'olga', at: area.clock.now(), reason: 'over' }))

  test('a stop: the try waits for its end, also when somebody wants it now', async () => {
    await waits()
    await stop(`stop-${area.id}`)
    await until('2027-01-04T04:00:00Z', { step: 10 * MINUTE })
    expect(given()).toHaveLength(1)
    expect(await area.program.series.tryNow(area.id, last(), OLGA)).toEqual({ kind: 'held' })
    await lift(`stop-${area.id}`)
    await round()
    expect(given()).toHaveLength(2)
  })

  test('a stop that is lifted after the last moment: none begins, and somebody is told', async () => {
    await waits({}, '{ times: 3, pause: 1h, not_after: 2h }')
    await stop(`stop-${area.id}`)
    await until('2027-01-04T03:01:00Z', { step: 10 * MINUTE })
    expect(await series()).toMatchObject({ state: 'over', why: 'too_late' })
    expect(await area.troubles()).toHaveLength(1)
    await lift(`stop-${area.id}`)
    await round()
    expect(given()).toHaveLength(1)
  })

  test('the storage of the whole Runtime is full: the try begins as soon as there is room, and not after the last moment', async () => {
    await waits({}, '{ times: 3, pause: 1h, not_after: 3h }')
    area.hasRoom = false
    await until('2027-01-04T02:30:00Z', { step: 10 * MINUTE })
    expect(given()).toHaveLength(1)
    expect(await area.program.series.tryNow(area.id, last(), OLGA)).toMatchObject({ kind: 'refused', reason: 'runtime_full' })
    expect(await series()).toMatchObject({ state: 'waits', why: null })
    area.hasRoom = true
    await round()
    expect(given()).toHaveLength(2)
    area.hasRoom = false
    await fails()
    await until('2027-01-04T04:10:00Z', { step: 10 * MINUTE })
    expect(given()).toHaveLength(2)
    expect(await series()).toMatchObject({ state: 'over', why: 'too_late' })
  })

  test('a schedule that somebody has paused: its tries wait too, and one by hand begins', async () => {
    await waits()
    await area.program.schedules.pause(area.id, NIGHTLY, OLGA)
    await until('2027-01-04T03:00:00Z', { step: 10 * MINUTE })
    expect(given()).toHaveLength(1)
    expect(await area.program.series.tryNow(area.id, last(), OLGA)).toMatchObject({ kind: 'done' })
  })

  test('another release: the try is that of the release of the first run', async () => {
    const first = await waits()
    await area.activate(nightly())
    await until('2027-01-04T02:01:00Z', { step: 10 * MINUTE })
    expect((await area.run(last())).releaseId).toBe(first)
  })

  test('the rules of the area do not let its input in any more: no try begins, and the operators hear why', async () => {
    await area.activate(nightly())
    await says({ times: 2, pause: '1h' }, { input: { order: { value: 'max.muster@kunde.test' } } })
    await until('2027-01-04T01:00:00Z')
    await fails()
    area.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, email: 'refuse' } } }
    await until('2027-01-04T02:01:00Z')
    expect(given()).toHaveLength(1)
    expect(await series()).toMatchObject({ state: 'over', why: 'input_gone' })
    const [told, ...more] = await area.troubles()
    expect([told!.code, more]).toEqual(['tries.over', []])
    expect(told!.message).toEndWith('What the first run began with is not there any more, or the rules of the area do not let it in.')
    expect(JSON.stringify(told)).not.toContain('kunde.test')
  })

  test('its release was retired: no try begins, and the operators hear why', async () => {
    const first = await waits()
    await area.activate(nightly())
    await area.retire(first)
    await until('2027-01-04T02:01:00Z', { step: 10 * MINUTE })
    expect(given()).toHaveLength(1)
    expect(await series()).toMatchObject({ state: 'over', why: 'release_gone' })
    expect(await area.troubles()).toMatchObject([{ code: 'tries.over', message: expect.stringContaining('Its release may not begin runs any more.') }])
  })

  test('the program was off all night: one try when it is back, when it is not too late then, and no more than was said', async () => {
    await waits({}, '{ times: 1, pause: 1h }')
    await area.clock.advance(20 * HOUR)
    const program = area.newProgram({ isNewProcess: true })
    await round(program)
    expect(given(program)).toHaveLength(1)
    await area.end(last(program), 'failed', AWAY)
    await until('2027-01-05T00:30:00Z', { programs: [program], step: 10 * MINUTE })
    expect(given(program)).toHaveLength(1)
    expect(await series(last(program))).toMatchObject({ state: 'over', why: 'last', number: 2 })
  })

  test('the key of the program was taken back, or the person has left: a try has no more rights than they have', async () => {
    await area.activate(nightly())
    await area.addKey('key-2', 'olga')
    await world.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${area.id}, 'olga', 'operator', 'hand', 'test', now()), (${area.id}, 'olga', 'administrator', 'hand', 'test', now())`
    const tryAgain: TryAgainSetting = { times: 2, pause: '1m' }
    const byKey = await area.started({ order: 'A-1' }, { tryAgain, by: { kind: 'api', id: 'key-2' } })
    const byPerson = await area.started({ order: 'A-2' }, { tryAgain, by: { kind: 'person', id: 'olga' } })
    await round()
    for (const runId of [byKey, byPerson]) await fails(AWAY, { runId })
    await world.sql`update access_keys set revoked_at = now(), revoked_by = 'olga' where area_id = ${area.id} and id = 'key-2'`
    await world.sql`delete from area_roles where area_id = ${area.id} and person_id = 'olga'`
    await until('2027-01-03T20:03:00Z')
    expect([await series(byKey), await series(byPerson)]).toMatchObject([{ state: 'over', why: 'starter_gone' }, { state: 'over', why: 'starter_gone' }])
    expect(given()).toHaveLength(2)
  })

  test('the clock changes: the pause is as long as it was said, and the last moment is what the clock shows', async () => {
    await at('2027-03-27T20:00:00Z')
    await area.activate(nightly({ cron: '30 1 * * *', tries: '{ times: 5, pause: 1h, not_after: "04:00" }' }))
    await until('2027-03-28T00:30:00Z', { step: 10 * MINUTE })
    await fails()
    // 01:30, one hour later it is 03:30, and at 04:30 it would be too late
    await until('2027-03-28T01:31:00Z')
    expect(told(await series())).toEqual(['01:30 away', '03:30 queued'])
    await fails()
    expect(await series()).toMatchObject({ state: 'over', why: 'too_late' })
  })
})

describe('a person who goes on by hand', () => {
  test('lets the run that failed go on itself: the try that waits does not begin', async () => {
    await area.activate(nightly({ tries: '{ times: 2, pause: 10m }' }))
    await until('2027-01-04T01:00:00Z')
    await fails()
    await world.sql`update runs set state = 'running', ended_at = null, error = null where area_id = ${area.id} and id = ${last()}`
    await until('2027-01-04T01:12:00Z')
    expect(given()).toHaveLength(1)
    expect(await series()).toMatchObject({ state: 'runs', number: 1 })
    await area.end(last())
    await round()
    expect(await series()).toMatchObject({ state: 'done' })
  })
})

describe('when the next planned time comes while tries are open', () => {
  const hourly = async (whileRunning: AreaSchedule['whileRunning']) => {
    await area.activate(nightly({ cron: '0 * * * *' }))
    await says({ times: 1, pause: '90m' }, { whileRunning })
    await until('2027-01-03T21:00:00Z')
    await fails()
    await until('2027-01-03T22:20:00Z', { step: 10 * MINUTE })
  }
  const outcomes = async () => (await area.program.schedules.history(area.id, NIGHTLY, { limit: 50 }))!.reverse().map(({ outcome, why, runId, series: own }) => [outcome, why, runId && given().includes(runId), own && told(own)])

  test('it starts all the same', async () => {
    await hourly('start')
    expect(given()).toHaveLength(2)
    expect((await area.program.schedules.openTries(area.id, NIGHTLY)).map(({ state }) => state)).toEqual(['waits'])
  })

  test('it is left out', async () => {
    await hourly('leave_out')
    expect(given()).toHaveLength(1)
    await until('2027-01-03T22:31:00Z')
    expect(given()).toHaveLength(2)
    await area.end(last())
    await until('2027-01-03T23:00:00Z', { step: 10 * MINUTE })
    expect(await outcomes()).toEqual([['started', null, true, ['22:00 away', '23:30 done']], ['left_out', 'running', null, null], ['started', null, true, ['00:00 queued']]])
  })

  test('it waits until the last try is over', async () => {
    await hourly('wait')
    expect(given()).toHaveLength(1)
    await until('2027-01-03T22:31:00Z')
    // the try, and not the start that waits behind it
    expect(given()).toHaveLength(2)
    expect(await series()).toMatchObject({ number: 2, state: 'runs' })
    await area.end(last())
    await round()
    expect(given()).toHaveLength(3)
    expect(await area.program.series.ofRun(area.id, last())).toMatchObject({ number: 1 })
  })
})

test('the planned and the real time of a try are less than five seconds apart, over 60 tries of 20 schedules', async () => {
  const lines = Array.from({ length: 20 }, (_, n) => ({ ...workflow({ id: `w${n}`, triggers: `- { id: nightly, kind: schedule, cron: "${n % 5} 2 * * *", case_key: "\${run.id}", input: { order: x }, try_again: { times: 3, pause: ${10 + n}s } }` }) }))
  await area.activate(Object.assign({}, ...lines, { 'tests/comes-back.yaml': 'id: comes-back\ntitle: An order comes back\nworkflow: w0\ninput: { order: "A-1" }\nmust: true\nexpect: { result: taken }\n' }))
  await until('2027-01-04T00:59:59Z', { step: HOUR })
  for (let passed = 0; passed < 7 * 60; passed++) {
    await area.clock.advance(SECOND)
    await round()
    const open = await area.inArea((tx) => listRuns(tx, { states: ['queued'], limit: 200 }))
    for (const { id } of open) if (given().includes(id)) await area.end(id, 'failed', AWAY)
  }
  const rows = await world.sql<Array<{ late: number }>>`select extract(epoch from t.began_at - t.planned_at)::float8 as late from run_tries t where t.area_id = ${area.id} and t.number > 1`
  const late = rows.map((row) => row.late)
  console.log({ tries: late.length, mostSeconds: Math.max(...late), least: Math.min(...late) })
  expect(late).toHaveLength(60)
  expect(Math.max(...late)).toBeLessThan(5)
  expect(Math.min(...late)).toBeGreaterThanOrEqual(0)
}, 120_000)
