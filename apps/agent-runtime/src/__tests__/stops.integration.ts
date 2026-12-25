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
import { bank, startTestRun, until } from './test-runs.ts'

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
  const { switches, stops } = program.runtime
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
      { ...mine.body.stop, byName: 'Otto', openRuns: null, waitingRuns: 0, actions: { running: 0, done: 0, failed: 0, unknown: 0 }, remindedAt: null },
      { ...theirs.body.stop, by: `key:${key.id}`, byName: 'operator of finance', openRuns: null, waitingRuns: 0, actions: null, remindedAt: null },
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

  test('says what is wrong, and changes nothing', async () => {
    expect(await command('list', '--area', 'nowhere')).toEqual({ code: 1, out: [], err: ['There is no area "nowhere". There are: finance, sales'] })
    expect(await command('set', '--area', 'finance', '--tool', 'x', '--form', 'end', '--reason', 'x')).toMatchObject({ code: 1, out: [], err: [expect.stringContaining('only paused')] })
    expect(await command('set', '--area', 'finance', '--run', 'x', '--form', 'end', '--reason', 'x')).toEqual({ code: 1, out: [], err: ['There is no such run in this area.'] })
    expect(await command('lift', '--stop', 'x', '--reason', 'x')).toEqual({ code: 1, out: [], err: ['There is no stop "x"'] })
    expect(await list()).toEqual([])
  }, 30_000)

  test('works while no Runtime runs and nobody answers for the sign-in; the next start ends the runs', async () => {
    const runId = await start()
    await program.stop()
    expect((await command('set', '--area', 'finance', '--form', 'end', '--reason', 'An attack.')).code).toBe(0)
    expect((await command('list')).out).toHaveLength(1)
    program = await t.start({ fetch: () => Promise.reject(new Error('The sign-in service is down')) })
    await canceled(runId)
  }, 60_000)
})
