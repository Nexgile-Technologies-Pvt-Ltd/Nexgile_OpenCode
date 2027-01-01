/**
 * The tests of a draft in a connected Runtime (STU-8, #1470), with a made-up Runtime that speaks the real messages. With the real program:
 * `runtimes/__tests__/real-runtime.integration.ts`. Run by `bun run test:platform studio/releases/__tests__/test-runs`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { STUDIO_RUNTIME_LIMITS, StudioTestRun } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'
import { TRIES, WAITS_MS } from '../../runtimes/orders.ts'
import { closePackageReading } from '../../reading/index.ts'
import { HEAD, releasesWorld, reportOf, textOf, type ReleasesWorld, type ReportOptions } from './releases-world.ts'

setDefaultTimeout(60_000)

const MINUTE = 60_000
let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
let runtime: MadeUpRuntime
beforeAll(async () => {
  r = await releasesWorld('testruns')
  ;({ A } = r.m.c.members)
  runtime = await connected('Test machine')
})
// a person may change 30 things in a minute. A Runtime that says nothing for five minutes is silent
beforeEach(async () => {
  r.m.w.clock.now += 61_000
  await runtime.news()
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.deps.studioLink.close()
  await r?.m.w.close()
})

async function connected(name: string, takes = ['releases', 'tests'], org: 'A' | 'B' = 'A'): Promise<MadeUpRuntime> {
  const made = await r.m.w.call(r.m.c.members[org].owner, 'POST', `/api/v1/orgs/${(org === 'A' ? r.m.c.orgA : r.m.c.orgB).id}/studio/runtimes`, { name })
  const program = new MadeUpRuntime(r.m.w, r.m.w.clock)
  program.takes = takes
  expect((await program.pair(made.body.pairing.code)).status).toBe(200)
  await program.news()
  return program
}
const PLACE = () => ({ runtimeId: runtime.id, area: TEST_AREA.id })
const startIt = async (id: string, body: object = {}, who = A.editor) => r.call(who, 'POST', id, '/test-runs', { version: (await r.files(id)).version, ...PLACE(), ...body })
async function start(id: string, body: object = {}, who = A.editor): Promise<StudioTestRun> {
  const answer = await startIt(id, body, who)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([201, expect.any(String)])
  return StudioTestRun.parse(answer.body)
}
const stop = async (id: string, run: string, who = A.editor) => StudioTestRun.parse((await r.call(who, 'POST', id, `/test-runs/${run}/stop`)).body)
const last = async (id: string) => (await r.page(id)).tests.last!
type Tests = Extract<StudioLinkOrder, { do: 'tests' }>
/** The order that the Runtime takes now. */
async function taken(): Promise<Tests> {
  const { orders } = await runtime.news()
  expect(orders).toHaveLength(1)
  return orders[0] as Tests
}
/** The Runtime ran them, and sends the report. */
async function answer(order: Tests, files: Awaited<ReturnType<ReleasesWorld['files']>>['files'], options: ReportOptions = {}) {
  const report = await reportOf(files, { at: new Date(r.m.w.clock.now), locked: (order.locked ?? []) as never, ...options })
  expect((await runtime.answer(order.id, { result: { report: new TextDecoder().decode(report) } })).status).toBe(200)
}

describe('the tests of a draft', () => {
  test('run in a connected Runtime, and their report lets the release be asked for', async () => {
    const id = await r.approved()
    const page = await r.page(id)
    expect(page.tests).toEqual({ places: [{ runtimeId: runtime.id, name: 'Test machine', area: 'try-out', isThere: true }], last: null })
    expect(await r.missing(id)).toContain('tests')
    const { version, files } = await r.files(id)
    const run = await start(id)
    expect(run).toMatchObject({ version, runtime: { id: runtime.id, name: 'Test machine' }, area: 'try-out', startedBy: { id: A.editor.userId }, state: 'waiting', takenAt: null, endedAt: null, message: null })

    const order = await taken()
    expect(order).toEqual({ do: 'tests', id: run.id, link: 1, area: 'try-out', tests: null, times: 3, locked: [], judged: true })
    expect((await runtime.package(order.id)).status).toBe(200)
    expect(await last(id)).toMatchObject({ id: run.id, state: 'running', takenAt: new Date(r.m.w.clock.now).toISOString() })
    await answer(order, files)
    expect(await last(id)).toMatchObject({ id: run.id, state: 'done', endedAt: expect.any(String), message: null })

    const { report } = await r.page(id)
    expect(report).toMatchObject({ source: 'runtime', addedBy: { id: A.editor.userId }, result: 'passed', reasons: [], comparedWith: null })
    expect(await r.missing(id)).not.toContain('tests')
    expect((await r.ask(id)).state).toBe('asked')
    // who ordered it, and that the report came through the connection
    const rows = await r.m.w.t.admin`select action, actor_type, details from audit_events where org_id = ${r.m.c.orgA.id} and action in ('studio.runtime.ordered', 'studio.test_report.added') order by id desc limit 2`
    expect(rows.map(({ action, actor_type, details }: Record<string, any>) => [action, actor_type, details.kind ?? details.source])).toEqual([['studio.test_report.added', 'system', 'runtime'], ['studio.runtime.ordered', 'user', 'tests']])
    // the report stands once, and not in the answer of the order too
    const [stored] = await r.m.w.t.admin`select octet_length(answer_encrypted) as bytes from studio_runtime_orders where id = ${run.id}`
    expect(stored.bytes).toBeLessThan(500)
  })

  test('come with the locked cases and with the release before, and the report names a locked one by a number', async () => {
    await r.haveKey()
    const id = await r.approved()
    const locked = await r.lockedCases(id)
    // another number, because a release of another test can have the first one
    await r.number(id, '3.0.0')
    await r.addReport(id, { locked })
    const { id: release } = await r.ask(id)
    await r.approve(id, release)
    const { published, digest } = await r.sign(id, release)
    await r.number(id, '3.1.0')
    await start(id)
    const order = await taken()
    expect(order.locked).toEqual(locked as never)
    expect(order.before).toEqual({ version: '3.0.0', digest, file: published!.file })
    // the Runtime gets that file as it gets every release
    expect((await runtime.send('GET', `/releases/${digest}`)).bytes.length).toBe(published!.file.bytes)
    await answer(order, (await r.files(id)).files, { before: { version: '3.0.0', digest }, failed: [locked[0]!.id] })
    const { report } = await r.page(id)
    expect(report).toMatchObject({ source: 'runtime', counts: { locked: 2 }, comparedWith: { version: '3.0.0', digest }, notPassed: [{ id: '#1', title: null, locked: true }] })
    expect(JSON.stringify(await r.page(id, A.editor))).not.toContain(locked[0]!.id)
  })

  test('that failed are a report too, and the page says which', async () => {
    const id = await r.approved()
    await start(id)
    const order = await taken()
    await answer(order, (await r.files(id)).files, { failed: ['small-refund'] })
    expect((await last(id)).state).toBe('done')
    expect((await r.page(id)).report).toMatchObject({ result: 'failed', reasons: [{ code: 'failed' }], notPassed: [{ id: 'small-refund', passed: 2, runs: 3 }] })
    expect(await r.missing(id)).toContain('tests')
  })
})

describe('meanwhile', () => {
  test('the project is changed: the report belongs to the version that ran, and the newest one has none', async () => {
    const id = await r.approved()
    const { version, files } = await r.files(id)
    await start(id)
    const order = await taken()
    await r.m.save(id, [{ path: HEAD, content: `${textOf(files, HEAD)}# later\n` }])
    await answer(order, files)
    const page = await r.page(id)
    expect(page.tests.last).toMatchObject({ version, state: 'done' })
    expect([page.version, page.report]).toEqual([version + 1, null])
    // the files are the same again, and the report counts for them
    expect((await r.m.w.call(A.editor, 'POST', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}/versions/${version}/restore`, { base: version + 1, message: 'Back' })).status).toBe(200)
    expect((await r.page(id)).report).toMatchObject({ source: 'runtime', result: 'passed' })
  })

  test('the project is deleted: the answer changes nothing', async () => {
    const id = await r.approved()
    const { files } = await r.files(id)
    await start(id)
    const order = await taken()
    expect((await r.m.w.call(A.owner, 'DELETE', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}`)).status).toBeLessThan(300)
    await answer(order, files)
    const [row] = await r.m.w.t.admin`select state, failed, (select count(*)::int from studio_test_reports where project_id = ${id}) as reports from studio_runtime_orders where id = ${order.id}`
    // deleting it stopped its orders, so that nothing of it goes on costing money
    expect(row).toMatchObject({ state: 'stopped', failed: null, reports: 0 })
  })

  test('the program stops and another one takes the order: there is one report', async () => {
    const id = await r.approved()
    const { files } = await r.files(id)
    const run = await start(id)
    const order = await taken()
    r.m.w.clock.now += 2 * MINUTE
    expect((await taken()).id).toBe(run.id)
    await answer(order, files)
    await answer(order, files, { failed: ['small-refund'] })
    expect((await r.page(id)).report).toMatchObject({ result: 'passed' })
    const [{ n }] = await r.m.w.t.admin`select count(*)::int as n from studio_test_reports where project_id = ${id}`
    expect(n).toBe(1)
  })

  test('somebody stops them: the Runtime hears it, its answer changes nothing, and the next ones can start', async () => {
    const id = await r.approved()
    const { files } = await r.files(id)
    const run = await start(id)
    const order = await taken()
    expect(await r.conflict(startIt(id, {}, A.admin))).toMatchObject({ reason: 'tests_running', testRun: { id: run.id, state: 'running' }, message: expect.stringContaining('run already') })
    expect(await stop(id, run.id, A.admin)).toMatchObject({ id: run.id, state: 'stopped', message: null })
    expect((await runtime.news({ busy: [order.id] })).stopped).toEqual([order.id])
    await answer(order, files)
    expect(await r.page(id)).toMatchObject({ report: null, tests: { last: { state: 'stopped' } } })
    // a second click
    expect((await stop(id, run.id)).state).toBe('stopped')
    const next = await start(id, {}, A.admin)
    expect(next).toMatchObject({ state: 'waiting', startedBy: { id: A.admin.userId } })
    await stop(id, next.id)
  })

  test('somebody tries the draft in the same Runtime: a try is no run of the tests, and keeps nobody from starting them', async () => {
    const id = await r.approved()
    const run = await start(id)
    r.m.w.clock.now += 1000
    runtime.takes = ['releases', 'tests', 'try']
    try {
      await runtime.news()
      const { version } = await r.files(id)
      const tried = await r.call(A.editor, 'POST', id, '/tries', { version, ...PLACE(), start: { kind: 'workflow', id: 'refund' }, models: [null], input: { letterId: 'letter-1', customerId: 'cus-1', letter: 'It is broken.' } })
      expect([tried.status, tried.body.error]).toEqual([201, undefined])
      const { id: tryId } = tried.body.tries[0]
      expect((await last(id)).id).toBe(run.id)
      expect(await r.refused(r.call(A.editor, 'POST', id, `/test-runs/${tryId}/stop`))).toMatchObject({ status: 404 })
      await stop(id, run.id)
      expect((await start(id)).state).toBe('waiting')
      expect((await r.call(A.editor, 'POST', id, `/tries/${tryId}/stop`)).status).toBe(200)
      await stop(id, (await last(id)).id)
    } finally {
      runtime.takes = ['releases', 'tests']
    }
  })

  test('two people start them at the same moment: one run', async () => {
    const id = await r.approved()
    const answers = await Promise.all([startIt(id), startIt(id, {}, A.admin)])
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409])
    expect(answers.find(({ status }) => status === 409)!.body.error.details.reason).toBe('tests_running')
    await stop(id, (await last(id)).id)
  })
})

describe('there is no report, and the page says why', () => {
  test('the Runtime could not run them, sent nothing, or sent what proves nothing about them', async () => {
    const id = await r.approved()
    const { version, files } = await r.files(id)
    const why = async (body: object) => {
      r.m.w.clock.now += MINUTE
      await start(id)
      const order = await taken()
      expect((await runtime.answer(order.id, body)).status).toBe(200)
      const run = await last(id)
      expect([run.state, (await r.page(id)).report]).toEqual(['failed', null])
      return run.message
    }
    expect(await why({ failed: 'package_refused', message: 'The package has no tests.' })).toBe('The package has no tests.')
    expect(await why({ result: { passed: true } })).toBe('The Runtime ran the tests and sent no report.')
    expect(await why({ result: { report: 'It went well.' } })).toStartWith('The tests ran, and their report cannot be used: ')
    const changed = new Map(files).set(HEAD, new TextEncoder().encode(`${textOf(files, HEAD)}# another\n`))
    expect(await why({ result: { report: new TextDecoder().decode(await reportOf(changed, { at: new Date(r.m.w.clock.now) })) } })).toContain('A file of refund 1.0.0 was changed after the tests.')
    expect((await r.files(id)).version).toBe(version)
  })

  test('the Runtime is older than Studio: what came later than it is no mistake of the package, in tests and in a try', async () => {
    const id = await r.approved()
    const { version } = await r.files(id)
    const FLOW = 'workflows/refund.yaml'
    const says = `${FLOW}: There is no field "swiftly" here. Possible here: id, title, steps.`
    const older = `This Runtime is older than Studio, and version ${version} says something that came later. Install a newer version of the Runtime.`
    const why = async (body: { failed: string; message: string }, project = id): Promise<string | null> => {
      r.m.w.clock.now += MINUTE
      await start(project)
      expect((await runtime.answer((await taken()).id, body)).status).toBe(200)
      return (await last(project)).message
    }
    expect(await why({ failed: 'could_not_run', message: says })).toBe(`${older} It does not know this yet: ${FLOW}: There is no field "swiftly" here.`)
    expect(await why({ failed: 'could_not_run', message: 'This version of the package has mistakes, so nothing can be tried with it. Repair them first.' })).toBe(older)
    // about something else, its own words stay, and so do those about a file that is not in the package
    for (const message of ['The settings of the area "tests" name no model for the role "main".', says.replace(FLOW, 'workflows/other.yaml')]) expect(await why({ failed: 'could_not_run', message })).toBe(message)

    const takes = runtime.takes
    runtime.takes = [...takes, 'try']
    await runtime.news()
    const tried = await r.call(A.editor, 'POST', id, '/tries', { ...PLACE(), version, start: { kind: 'workflow', id: 'refund' }, models: [null], input: {} })
    expect([tried.status, tried.status === 201 ? '' : tried.text]).toEqual([201, ''])
    const found = says.replace(FLOW, `${FLOW}:7`)
    await runtime.answer((await runtime.news()).orders[0]!.id, { failed: 'package_refused', message: `The check of the package finds an error: ${found}` })
    expect((await r.call(A.editor, 'GET', id, `/tries/${tried.body.tries[0].id}?after=0`)).body).toMatchObject({
      try: { state: 'not_run' }, failure: { reason: 'package_refused', message: `${older} It does not know this yet: ${FLOW}:7: There is no field "swiftly" here.` },
    })

    runtime.takes = takes
    await runtime.news()

    // and a mistake that Studio finds too is one
    await r.m.save(id, [{ path: FLOW, content: `${textOf((await r.files(id)).files, FLOW)}swiftly: true\n` }], [], A.editor)
    expect(await why({ failed: 'could_not_run', message: says })).toBe(says)
  })

  test('nobody took them, the program was lost, or the Runtime was disconnected', async () => {
    const id = await r.approved()
    await start(id)
    r.m.w.clock.now += WAITS_MS + MINUTE
    await watchRuntimes(r.m.w.t.db, r.m.w.clock.now)
    expect(await last(id)).toMatchObject({ state: 'failed', takenAt: null, message: expect.stringContaining('did not take the tests within 15 minutes') })
    await runtime.news()
    await start(id)
    for (let tries = 0; tries < TRIES; tries++) {
      await taken()
      r.m.w.clock.now += 2 * MINUTE
    }
    await watchRuntimes(r.m.w.t.db, r.m.w.clock.now)
    expect(await last(id)).toMatchObject({ state: 'failed', message: expect.stringContaining('The program of the Runtime stopped') })
    const other = await connected('Another machine')
    await start(id, { runtimeId: other.id })
    expect((await r.m.w.call(A.owner, 'POST', `/api/v1/orgs/${r.m.c.orgA.id}/studio/runtimes/${other.id}/take-back`)).status).toBe(200)
    const page = await r.page(id)
    expect(page.tests.last).toMatchObject({ state: 'failed', message: 'The Runtime was disconnected before the tests were over.' })
    expect(page.tests.places.map(({ name }) => name)).not.toContain('Another machine')
  })
})

describe('where they can run', () => {
  test('only in an area for tests of a Runtime that takes them, and a silent one is named as such', async () => {
    const id = await r.approved()
    const places = async () => (await r.page(id)).tests.places.map(({ name, area, isThere }) => [name, area, isThere])
    const without = await connected('Without tests', ['releases'])
    expect((await places()).map(([name]) => name)).not.toContain('Without tests')
    expect(await r.conflict(startIt(id, { runtimeId: without.id }))).toMatchObject({ reason: 'no_place', message: expect.stringContaining('do not take this') })
    expect(await r.conflict(startIt(id, { area: REAL_AREA.id }))).toMatchObject({ reason: 'no_place', message: expect.stringContaining('this one is for real work') })
    expect(await r.conflict(startIt(id, { area: 'nowhere' }))).toMatchObject({ reason: 'no_place' })
    expect(await r.refused(startIt(id, { runtimeId: Bun.randomUUIDv7() }))).toMatchObject({ status: 404 })
    r.m.w.clock.now += (STUDIO_RUNTIME_LIMITS.silentMinutes + 1) * MINUTE
    expect(await places()).toContainEqual(['Test machine', 'try-out', false])
    expect(await r.conflict(startIt(id))).toMatchObject({ reason: 'no_place', message: expect.stringContaining('Nothing is heard of this Runtime now') })
    expect((await r.page(id)).tests.last).toBeNull()
  })

  test('in every area for tests of a Runtime that has sixty of them, and the page names them all', async () => {
    const id = await r.approved()
    const many = await connected('With many areas')
    many.areas = [...Array.from({ length: 60 }, (_, n) => ({ ...TEST_AREA, id: `try-${String(n + 1).padStart(2, '0')}` })), REAL_AREA]
    await many.news()
    const places = (await r.page(id)).tests.places.filter(({ runtimeId }) => runtimeId === many.id)
    expect([places.length, places[0]!.area, places.at(-1)!.area]).toEqual([60, 'try-01', 'try-60'])
    expect((await startIt(id, { runtimeId: many.id, area: 'try-60' })).status).toBe(201)
    expect((await r.m.w.call(A.owner, 'POST', `/api/v1/orgs/${r.m.c.orgA.id}/studio/runtimes/${many.id}/take-back`)).status).toBe(200)
  })

  test('the test Runtime of ours, which every organisation may try its drafts in, is no place for tests, also when its settings take them', async () => {
    const id = await r.approved()
    const ours = await connected('Of ours', ['releases', 'try', 'tests'], 'B')
    await r.m.w.t.admin`update studio_runtimes set is_ours = true where id = ${ours.id}`
    try {
      const { places } = (await r.page(id)).tests
      expect([places.length > 0, places.some(({ runtimeId }) => runtimeId === ours.id)]).toEqual([true, false])
      expect(await r.conflict(startIt(id, { runtimeId: ours.id }))).toMatchObject({ reason: 'no_place', message: 'Our test Runtime does tries alone. The tests of a draft run in a Runtime that your organisation has connected.' })
      expect((await ours.news()).orders).toEqual([])
      expect((await r.page(id)).tests.last).toBeNull()
    } finally {
      await r.m.w.t.admin`update studio_runtimes set is_ours = false where id = ${ours.id}`
    }
  })

  test('whoever may only read starts and stops none, and a run is found only under its own project', async () => {
    const [id, other] = [await r.approved(), await r.approved()]
    expect(await r.refused(startIt(id, {}, A.viewer))).toMatchObject({ status: 403 })
    expect(await r.conflict(startIt(id, { version: 1 }))).toMatchObject({ reason: 'newer_version', version: (await r.files(id)).version })
    const run = await start(id)
    expect(await r.refused(r.call(A.viewer, 'POST', id, `/test-runs/${run.id}/stop`))).toMatchObject({ status: 403 })
    expect(await r.refused(r.call(A.editor, 'POST', other, `/test-runs/${run.id}/stop`))).toMatchObject({ status: 404 })
    expect(await r.refused(r.m.w.call(r.m.c.members.B.owner, 'POST', `/api/v1/orgs/${r.m.c.orgB.id}/studio/projects/${id}/test-runs/${run.id}/stop`))).toMatchObject({ status: 404 })
    expect((await last(id)).state).toBe('waiting')
    await stop(id, run.id)
  })
})
