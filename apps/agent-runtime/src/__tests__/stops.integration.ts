/** The switches that stop runs: through HTTP, by the command on the server, and what the running program does with them. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getRun, listAreaEvents } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { main } from '../main.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { bank, didOutside, startTestRun, until } from './test-runs.ts'

let t: TestInstallation
let program: Program
let otto: TestCaller
let key: TestCaller
let path: string
beforeAll(async () => {
  t = await createInstallation()
  path = join(t.folder, 'runtime.yaml')
  writeFileSync(path, SOUND)
  program = await t.start()
  otto = await addPerson(program, 'Otto', { finance: ['operator'], sales: ['auditor'] })
  key = await addKey(program, 'finance', 'operator')
}, 30_000)
afterAll(() => t?.drop())
beforeEach(async () => {
  const { switches, stops, pausePlans } = program.runtime
  for (const area of ['finance', 'sales']) for (const { planId } of (await pausePlans.list(area)).plans) await pausePlans.delete(area, planId, 'The test before is over.', { kind: 'server', name: 'test' })
  for (const { stopId, covers } of [...(await stops.open('finance')), ...(await stops.open('sales'))]) {
    if (covers === 'runtime') await switches.liftForAll(stopId, 'The test before is over.', 'test')
    else for (const area of ['finance', 'sales']) await switches.lift(area, stopId, 'The test before is over.', { kind: 'server', name: 'test' })
  }
  bank.answers = false
})

const STOPS = '/api/v1/areas/finance/stops'
const set = (body: unknown, who = otto, area = 'finance') => call(program, who, 'POST', `/api/v1/areas/${area}/stops`, body)
const lift = (stopId: string, body: unknown = { reason: 'It is repaired.' }, who = otto) => call(program, who, 'DELETE', `${STOPS}/${stopId}`, body)
const list = async (who = otto, area = 'finance') => (await call(program, who, 'GET', `/api/v1/areas/${area}/stops`)).body.stops as Array<Record<string, unknown>>
/** An hour and more away from now. */
const inHours = (hours: number): string => new Date(Date.now() + hours * 3_600_000).toISOString()
const plan = (body: unknown, who = otto, area = 'finance') => call(program, who, 'POST', `/api/v1/areas/${area}/planned-pauses`, body)
const plans = async (who = otto, area = 'finance') => (await call(program, who, 'GET', `/api/v1/areas/${area}/planned-pauses`)).body as { timeZone: string; plans: Array<Record<string, unknown>> }
const row = (runId: string) => program.runtime.store.inArea('finance', async (tx) => (await getRun(tx, runId))!)
const canceled = (runId: string) => until(`${runId} is over`, async () => (await row(runId)).state === 'canceled')
const start = (area = 'finance') => startTestRun(program, area, 'tries@test')
async function command(...args: string[]) {
  const out: string[] = []
  const err: string[] = []
  return { code: await main(['stops', ...args, '--settings', path], { out: (line) => out.push(line), err: (line) => err.push(line) }, t.env), out, err }
}

describe('the routes', () => {
  test('a person and a key stop a tool, see it with their name, and take it away; the record of the area has all of it', async () => {
    const mine = await set({ covers: 'tool', id: 'book-refund', form: 'pause', reason: '  Odd amounts.\nSee INV-4711.  ' })
    expect(mine).toMatchObject({ status: 201, body: { stop: { covers: 'tool', id: 'book-refund', form: 'pause', allowsReserve: false, reason: 'Odd amounts.\nSee INV-4711.', by: otto.id, at: expect.stringMatching(/Z$/) } } })
    const theirs = await set({ covers: 'model', id: 'glm-4', form: 'pause', allowsReserve: true, reason: 'Slow.' }, key)
    expect(await list()).toEqual([
      { ...mine.body.stop, byName: 'Otto', release: null, openRuns: null, waitingRuns: 0, actions: { running: 0, done: 0, failed: 0, unknown: 0 }, remindedAt: null },
      { ...theirs.body.stop, by: `key:${key.id}`, byName: 'operator of finance', release: null, openRuns: null, waitingRuns: 0, actions: null, remindedAt: null },
    ])
    expect(await list(otto, 'sales')).toEqual([])
    expect((await lift(mine.body.stop.stopId, {}, key)).status).toBe(400)
    expect((await lift(mine.body.stop.stopId, { reason: 'It is repaired.' }, key)).status).toBe(204)
    expect(await lift(mine.body.stop.stopId)).toMatchObject({ status: 409, body: { error: { message: 'This stop is over already.' } } })
    expect((await lift('no-such-stop')).status).toBe(404)
    expect((await list()).map(({ stopId }) => stopId)).toEqual([theirs.body.stop.stopId])
    const events = await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['stop.set', 'stop.lifted'], limit: 3 }))
    expect(events.reverse()).toMatchObject([
      { type: 'stop.set', actor: { kind: 'person', id: otto.id }, details: { covers: 'tool' } },
      { type: 'stop.set', actor: { kind: 'access_key', id: key.id }, details: { covers: 'model', allowsReserve: true } },
      { type: 'stop.lifted', actor: { kind: 'access_key', id: key.id }, details: { covers: 'tool', why: 'It is repaired.' } },
    ])
    expect(JSON.stringify(t.lines)).not.toContain('INV-4711')
  })

  test('two people press at the same moment, and one person twice: one stop for each of them', async () => {
    const mia = await addPerson(program, 'Mia', { finance: ['operator'] })
    const stop = { covers: 'area', form: 'pause', reason: 'Audit.' }
    const answers = await Promise.all([set(stop), set(stop, mia), set(stop), set(stop, mia)])
    expect(answers.map(({ status }) => status)).toEqual([201, 201, 201, 201])
    expect(answers[2]!.body).toEqual(answers[0]!.body)
    expect((await set({ ...stop, reason: 'Pressed again.' })).body).toEqual(answers[0]!.body)
    expect((await list()).map(({ byName }) => byName).toSorted()).toEqual(['Mia', 'Otto'])
  })

  test.each([
    [{ covers: 'runtime', form: 'end', reason: 'x' }, 400, 'covers'],
    [{ covers: 'tool', form: 'pause', reason: 'x' }, 400, 'id'],
    [{ covers: 'tool', id: '', form: 'pause', reason: 'x' }, 400, 'id'],
    [{ covers: 'tool', id: 'x'.repeat(201), form: 'pause', reason: 'x' }, 400, 'id'],
    [{ covers: 'area', id: 'finance', form: 'pause', reason: 'x' }, 400, 'id'],
    [{ covers: 'tool', id: 'x', form: 'end', reason: 'x' }, 400, 'form'],
    [{ covers: 'tool', id: 'x', form: 'stop', reason: 'x' }, 400, 'form'],
    [{ covers: 'agent', id: 'x', form: 'pause', allowsReserve: true, reason: 'x' }, 400, 'allowsReserve'],
    [{ covers: 'area', form: 'pause' }, 400, 'reason'],
    [{ covers: 'area', form: 'pause', reason: ' \n ' }, 400, 'reason'],
    [{ covers: 'area', form: 'pause', reason: 'x'.repeat(2001) }, 400, 'reason'],
    [{ covers: 'area', form: 'pause', reason: 'a\0b' }, 400, 'reason'],
    [{ covers: 'area', form: 'pause', reason: 'a\ud800b' }, 400, 'reason'],
    [{ covers: 'area', form: 'pause', reason: 'x', person: 'ada' }, 400, null],
    [{ covers: 'run', id: 'no-such-run', form: 'pause', reason: 'x' }, 404, null],
    [{ covers: 'release', id: 'no-such-release', form: 'end', reason: 'x' }, 404, null],
  ])('%j is refused with %i, and nothing is stopped', async (body, status, field) => {
    const answer = await set(body)
    expect(answer.status).toBe(status)
    if (field) expect(answer.body.error.fields.map((one: { field: string }) => one.field)).toEqual([field])
    expect(await list()).toEqual([])
  })

  test('any language, the longest reason and the longest id go in and come out as they were', async () => {
    const reason = 'مرحبا 你好 🙂 '.repeat(200).slice(0, 1_999).trim()
    const id = 'ü'.repeat(200)
    expect((await set({ covers: 'agent', id, form: 'pause', reason })).status).toBe(201)
    expect(await list()).toMatchObject([{ id, reason }])
  })
})

describe('a pause that ends by itself', () => {
  const ledger = { covers: 'connection', id: 'ledger', form: 'pause', reason: 'They install a new version.' }
  const moved = (stopId: string, until: string | null, who = otto, reason = 'It takes longer.') => call(program, who, 'PUT', `${STOPS}/${stopId}/until`, { until, reason })

  test('says until when, gets another end, then none, and the record says who did it', async () => {
    const [soon, later] = [inHours(1), inHours(5)]
    const { status, body } = await set({ ...ledger, until: soon })
    expect([status, body.stop]).toEqual([201, expect.objectContaining({ until: soon, plan: null })])
    const { stopId } = body.stop
    expect(await moved(stopId, later, key)).toMatchObject({ status: 200, body: { stop: { stopId, until: later } } })
    expect(await list()).toMatchObject([{ stopId, until: later }])
    expect(await moved(stopId, null)).toMatchObject({ status: 200, body: { stop: { until: null } } })
    const events = await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['stop.set', 'stop.until_changed'], limit: 3 }))
    expect(events.reverse()).toMatchObject([
      { type: 'stop.set', actor: { id: otto.id }, details: { until: soon } },
      { type: 'stop.until_changed', actor: { kind: 'access_key', id: key.id }, details: { until: later, why: 'It takes longer.' } },
      { type: 'stop.until_changed', actor: { id: otto.id }, details: { until: null } },
    ])
  })

  test('ends at its time in the program that runs, without anybody', async () => {
    const stop = (await set({ ...ledger, until: new Date(Date.now() + 2_000).toISOString() })).body.stop
    expect(await list()).toHaveLength(1)
    await until('the pause is over', async () => (await list()).length === 0)
    expect(Date.now()).toBeGreaterThanOrEqual(Date.parse(stop.until))
    expect(await moved(stop.stopId, inHours(1))).toMatchObject({ status: 409, body: { error: { message: 'This stop is over already.' } } })
  }, 30_000)

  test.each([
    ['a time that is over', () => ({ until: inHours(-1) }), 'until'],
    ['more than a year', () => ({ until: inHours(24 * 367) }), 'until'],
    ['a day without its time zone', () => ({ until: '2027-01-10T05:00' }), 'until'],
    ['what cancels the runs', () => ({ covers: 'area', id: null, form: 'end', until: inHours(1) }), 'until'],
  ])('%s is refused, and nothing is stopped', async (_, more, field) => {
    const answer = await set({ ...ledger, ...more() })
    expect([answer.status, answer.body.error.fields.map((one: { field: string }) => one.field)]).toEqual([400, [field]])
    expect(await list()).toEqual([])
  })

  test('another end is refused for one without the role, for a time that is over, for what cancels runs, and for a stop that is not there', async () => {
    const reads = await addPerson(program, 'Aldo', { finance: ['auditor'] })
    const { stopId } = (await set(ledger)).body.stop
    const ends = (await set({ covers: 'area', form: 'end', reason: 'An attack.' })).body.stop.stopId
    expect((await moved(stopId, inHours(1), reads)).status).toBe(403)
    expect(await moved(stopId, inHours(-1))).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'until' }] } } })
    expect((await moved(stopId, inHours(1), otto, ' ')).status).toBe(400)
    expect(await moved(ends, inHours(1))).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'until' }] } } })
    expect((await moved('no-such-stop', inHours(1))).status).toBe(404)
    // of another area: it is not there
    expect((await call(program, otto, 'PUT', `/api/v1/areas/sales/stops/${stopId}/until`, { until: null, reason: 'x' })).status).toBe(403)
    const sven = await addPerson(program, 'Sven', { sales: ['operator'] })
    expect((await call(program, sven, 'PUT', `/api/v1/areas/sales/stops/${stopId}/until`, { until: null, reason: 'x' })).status).toBe(404)
    expect((await list()).map(({ until }) => until)).toEqual([null, null])
  })
})

describe('a pause that is planned', () => {
  const sunday = { covers: 'connection', id: 'ledger', reason: 'The ledger is saved.', eachWeek: { days: [7], from: '02:00', to: '06:00' } }

  test('once and for each week: everybody in the area reads when, the next one first, and it is planned once however often somebody presses', async () => {
    const [from, to] = [inHours(1), inHours(3)]
    const once = await plan({ covers: 'area', reason: 'The whole house moves.', once: { from, to } }, key)
    expect([once.status, once.body.plan]).toEqual([201, expect.objectContaining({ covers: 'area', id: null, once: { from, to }, eachWeek: null, next: [{ from, to }], stopId: null, by: `key:${key.id}` })])
    const [first, second] = [await plan(sunday), await plan({ ...sunday, eachWeek: { ...sunday.eachWeek, days: [7, 7] } })]
    expect(first.body.plan).toMatchObject({ eachWeek: { days: [7], from: '02:00', to: '06:00', weeks: null }, timeZone: 'Europe/Berlin', byName: 'Otto', next: [{}, {}, {}] })
    expect(second.body.plan.planId).toBe(first.body.plan.planId)
    const aldo = await addPerson(program, 'Aldo', { finance: ['auditor'] })
    const read = await plans(aldo)
    expect([read.timeZone, read.plans.map(({ covers }) => covers)]).toEqual(['Europe/Berlin', ['area', 'connection']])
    expect((await plans(otto, 'sales')).plans).toEqual([])
    expect(await list()).toEqual([])
  })

  test('holds by itself when its time comes, is taken away for this time, and deleting the plan leaves nothing', async () => {
    const [from, to] = [new Date(Date.now() + 2_000).toISOString(), inHours(2)]
    const { planId } = (await plan({ covers: 'tool', id: 'book-refund', reason: 'They count.', once: { from, to } })).body.plan
    await until('the pause holds', async () => (await list()).length === 1)
    const [stop] = await list()
    expect(stop).toMatchObject({ covers: 'tool', id: 'book-refund', form: 'pause', reason: 'They count.', until: to, plan: planId, by: otto.id, at: expect.any(String) })
    expect((await plans()).plans).toMatchObject([{ planId, stopId: stop!.stopId, stopUntil: to }])
    // what holds ends sooner or never by itself: the plan says so, and its own times stay
    const moved = async (end: string | null) => (await call(program, otto, 'PUT', `${STOPS}/${String(stop!.stopId)}/until`, { until: end, reason: 'They need less time.' })).status
    const sooner = inHours(1)
    expect([await moved(sooner), (await plans()).plans]).toMatchObject([200, [{ endedEarly: false, stopUntil: sooner, next: [{ from, to }] }]])
    expect((await command('list', '--area', 'finance')).out[1]).toMatch(/ until .* \(Europe\/Berlin\)\. It holds now, until \d.*\. By Otto: "They count\."$/)
    expect([await moved(null), (await plans()).plans]).toMatchObject([200, [{ stopId: stop!.stopId, stopUntil: null }]])
    expect((await command('list', '--area', 'finance')).out[1]).toContain('. It holds now, until somebody takes it away. By Otto')
    expect((await lift(String(stop!.stopId))).status).toBe(204)
    await Bun.sleep(1_500)
    expect([await list(), (await plans()).plans]).toMatchObject([[], [{ planId, stopId: null, stopUntil: null, endedEarly: true }]])
    expect((await command('list', '--area', 'finance')).out[1]).toContain('. This time it is over already. By Otto')
    const gone = () => call(program, otto, 'DELETE', `/api/v1/areas/finance/planned-pauses/${planId}`, { reason: 'Not needed.' })
    expect([(await gone()).status, (await gone()).status, (await plans()).plans]).toEqual([204, 404, []])
  }, 30_000)

  test.each([
    ['neither once nor each week', { ...sunday, eachWeek: undefined }, 'once'],
    ['both', { ...sunday, once: { from: '2027-01-10T01:00:00Z', to: '2027-01-10T02:00:00Z' } }, 'once'],
    ['an end before its beginning', { ...sunday, eachWeek: undefined, once: { from: '2099-01-10T02:00:00Z', to: '2099-01-10T01:00:00Z' } }, 'once'],
    ['what is over', { ...sunday, eachWeek: undefined, once: { from: '2020-01-10T01:00:00Z', to: '2020-01-10T02:00:00Z' } }, 'once'],
    ['no day', { ...sunday, eachWeek: { ...sunday.eachWeek, days: [] } }, 'eachWeek.days'],
    ['an eighth day', { ...sunday, eachWeek: { ...sunday.eachWeek, days: [8] } }, 'eachWeek.days.0'],
    ['25 o’clock', { ...sunday, eachWeek: { ...sunday.eachWeek, to: '25:00' } }, 'eachWeek.to'],
    ['a sixth week', { ...sunday, eachWeek: { ...sunday.eachWeek, weeks: ['sixth'] } }, 'eachWeek.weeks.0'],
    ['a run', { ...sunday, covers: 'run' }, 'covers'],
    ['a connection without its name', { ...sunday, id: undefined }, 'id'],
    ['an area with a name', { ...sunday, covers: 'area' }, 'id'],
    ['a reserve where there is none', { ...sunday, covers: 'agent', allowsReserve: true }, 'allowsReserve'],
    ['no reason', { ...sunday, reason: ' ' }, 'reason'],
  ])('%s is refused with its field, and nothing is planned', async (_, body, field) => {
    const answer = await plan(body)
    expect([answer.status, answer.body.error.fields.map((one: { field: string }) => one.field)]).toEqual([400, [field]])
    expect((await plans()).plans).toEqual([])
  })

  test('only an operator plans and deletes, and nobody of another area', async () => {
    const [aldo, sven] = [await addPerson(program, 'Aldo', { finance: ['auditor'] }), await addPerson(program, 'Sven', { sales: ['operator'] })]
    expect([(await plan(sunday, aldo)).status, (await plan(sunday, sven)).status]).toEqual([403, 404])
    const { planId } = (await plan(sunday)).body.plan
    const gone = (who: TestCaller, area: string) => call(program, who, 'DELETE', `/api/v1/areas/${area}/planned-pauses/${planId}`, { reason: 'x' })
    expect([(await gone(aldo, 'finance')).status, (await gone(sven, 'finance')).status, (await gone(sven, 'sales')).status]).toEqual([403, 404, 404])
    expect((await plans()).plans).toHaveLength(1)
  })
})

describe('the program', () => {
  test('ends the runs of a stop at once, whoever set it, and the record says who and why', async () => {
    const runs = [await start(), await start()]
    const begin = performance.now()
    expect((await set({ covers: 'run', id: runs[0], form: 'end', reason: 'Wrong customer.' })).status).toBe(201)
    await canceled(runs[0]!)
    expect(performance.now() - begin).toBeLessThan(5_000)
    expect(await program.runtime.engine.status(runs[0]!)).toBe('canceled')
    expect((await row(runs[0]!)).error).toEqual({ code: 'canceled', message: 'A person stopped it: Wrong customer.' })
    const events = await program.runtime.record.read({ areaId: 'finance', runId: runs[0]!, after: 0, limit: 10 })
    expect(events.map(({ event }) => event)).toMatchObject([{ type: 'run.stopped', person: otto.id, reason: 'Wrong customer.' }, { type: 'run.finished', result: 'canceled' }])
    expect(await set({ covers: 'run', id: runs[0], form: 'end', reason: 'Again.' })).toMatchObject({ status: 409, body: { error: { message: 'This run is over already.' } } })
    // The other one works on
    expect((await row(runs[1]!)).state).toBe('running')
    expect((await set({ covers: 'workflow', id: 'refund', form: 'end', reason: 'All of them.' }, key)).status).toBe(201)
    await canceled(runs[1]!)
  }, 30_000)
})

describe('the command on the server', () => {
  test('stops everything, in every area; the page shows it and cannot take it away, and the command can', async () => {
    const [ours, theirs] = [await start(), await start('sales')]
    const done = await command('set', '--everything', '--form', 'end', '--reason', 'An attack.', '--by', 'Otto from IT')
    const [stop] = await list()
    expect(done).toEqual({
      code: 0, err: [],
      out: [`The stop ${String(stop!.stopId)} holds now: it ends everything.`, 'A Runtime that runs ends the runs that it covers in the next seconds. One that does not ends them when it starts.', `To let it go on: stops lift --stop ${String(stop!.stopId)} --reason <why>`],
    })
    expect(stop).toMatchObject({ covers: 'runtime', id: null, form: 'end', by: 'server:Otto from IT', byName: 'Otto from IT', reason: 'An attack.' })
    expect(await list(otto, 'sales')).toMatchObject([{ covers: 'runtime' }])
    // Another program than the one that set it carries it out
    await canceled(ours)
    await until('the run of the other area is over', async () => (await program.runtime.engine.status(theirs)) === 'canceled')
    expect(await lift(String(stop!.stopId))).toMatchObject({ status: 409, body: { error: { message: expect.stringContaining('set on the server') } } })
    expect(await command('lift', '--stop', String(stop!.stopId), '--reason', 'It is over.')).toMatchObject({ code: 0, err: [] })
    expect(await command('lift', '--stop', String(stop!.stopId), '--reason', 'Again.')).toEqual({ code: 1, out: [], err: ['This stop is over already.'] })
    expect(await list()).toEqual([])
  }, 30_000)

  test('stops one tool, lists what holds, and takes away what a person set', async () => {
    expect(await command('list')).toEqual({ code: 0, out: ['Nothing is stopped.'], err: [] })
    expect((await command('set', '--area', 'finance', '--tool', 'book-refund', '--form', 'pause', '--reason', 'Odd "amounts".', '--by', 'Otto')).code).toBe(0)
    const byPerson = (await set({ covers: 'area', form: 'pause', reason: 'Audit.' })).body.stop
    const { out } = await command('list', '--area', 'finance')
    expect(out).toEqual([
      expect.stringMatching(/^\S+ {2}finance: pauses the tool book-refund\. Since \S+Z, by Otto: "Odd \\"amounts\\"\."\. No run waits at it\.$/),
      expect.stringMatching(/^\S+ {2}finance: pauses the whole area\. Since \S+Z, by Otto: "Audit\."\. No run waits at it\.$/),
    ])
    expect((await command('list', '--area', 'sales')).out).toEqual(['Nothing is stopped.'])
    expect((await command('lift', '--stop', byPerson.stopId, '--reason', 'Done.')).code).toBe(0)
    expect((await list()).map(({ covers }) => covers)).toEqual(['tool'])
  }, 30_000)

  test('pauses until a time, and lists what is planned', async () => {
    const end = inHours(4)
    const done = await command('set', '--area', 'finance', '--connection', 'ledger', '--form', 'pause', '--reason', 'They install it.', '--until', end)
    expect([done.code, done.err, done.out.join('\n')]).toEqual([0, [], expect.stringContaining(`It ends by itself at ${end}, when a Runtime runs.`)])
    expect(await list()).toMatchObject([{ covers: 'connection', id: 'ledger', until: end }])
    await plan({ covers: 'tool', id: 'book-refund', reason: 'They count.', eachWeek: { days: [7], from: '02:00', to: '06:00' } })
    expect((await command('list', '--area', 'finance')).out).toEqual([
      expect.stringMatching(new RegExp(`pauses the connection ledger\\. Since \\S+Z until ${end}, by `)),
      expect.stringMatching(/^Planned in finance: .*the tool book-refund from .* until .* \(Europe\/Berlin\), and again after that/),
    ])
    expect(await command('set', '--area', 'finance', '--form', 'end', '--reason', 'x', '--until', end)).toMatchObject({ code: 1, out: [], err: [expect.stringContaining('Only a pause ends by itself')] })
    expect(await command('set', '--everything', '--form', 'pause', '--reason', 'x', '--until', inHours(-1))).toMatchObject({ code: 1, out: [] })
    expect(await list()).toHaveLength(1)
  }, 30_000)

  test('says what is wrong, and changes nothing', async () => {
    expect(await command('list', '--area', 'nowhere')).toEqual({ code: 1, out: [], err: ['There is no area "nowhere". There are: finance, sales'] })
    expect(await command('set', '--area', 'finance', '--tool', 'x', '--form', 'end', '--reason', 'x')).toMatchObject({ code: 1, out: [], err: [expect.stringContaining('only paused')] })
    expect(await command('set', '--area', 'finance', '--run', 'x', '--form', 'end', '--reason', 'x')).toEqual({ code: 1, out: [], err: ['There is no such run in this area.'] })
    expect(await command('lift', '--stop', 'x', '--reason', 'x')).toEqual({ code: 1, out: [], err: ['There is no stop "x"'] })
    expect(await list()).toEqual([])
  }, 30_000)

  test('works while no Runtime runs and nobody answers for the sign-in; the next start ends the runs', async () => {
    const [runId, fresh] = [await start(), await start()]
    await didOutside(t.owner, runId)
    await program.stop()
    const done = await command('set', '--area', 'finance', '--form', 'end', '--reason', 'An attack.')
    expect([done.code, done.out[2]]).toEqual([0, '1 of 2 runs has done something in other systems already. That stays there, and the rest of its work is not done. In the Console, it stands under Runs with "Something left behind in other systems".'])
    expect((await command('list')).out).toHaveLength(1)
    program = await t.start({ fetch: () => Promise.reject(new Error('The sign-in service is down')) })
    await Promise.all([canceled(runId), canceled(fresh)])
    const { out: [stop, ended] } = await command('list', '--area', 'finance')
    expect(ended).toBe(`  It has ended 2 runs. 1 of them has left something in other systems: GET /runs with has=left and search=${stop!.split(' ')[0]} finds it.`)
  }, 60_000)
})
