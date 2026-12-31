/**
 * OPN-1 on PostgreSQL through platform-api, with a made-up Runtime: a build server waits for the report of its tests, asks for the release and
 * follows it until a Runtime works with it, and never does what only people may do. Run by `bun run test:platform studio/programs/__tests__/follow`.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_RUNTIME_LIMITS, StudioPlacesForPrograms, StudioProject, StudioRelease, StudioTestReport, type StudioSentTests } from '@nexgile/platform-client'
import type { Answer } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { ENTRIES, HEAD } from '../../releases/__tests__/releases-world.ts'
import { REAL_AREA, TEST_AREA, type MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { pipelineWorld, type PipelineWorld } from './pipeline-world.ts'

setDefaultTimeout(120_000)

let p: PipelineWorld
let runtime: MadeUpRuntime
beforeAll(async () => {
  p = await pipelineWorld('programs-follow')
  runtime = await p.runtime('Test machine')
})
afterAll(() => p?.close())
beforeEach(async () => {
  p.r.m.w.clock.now += 61_000
  await runtime.news()
})

let n = 0
/** The example with a number of its own, because a release takes its number away from every other project. */
const another = () => {
  const version = `${100 + ++n}.0.0`
  return { version, files: REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace(/^version: .*$/m, `version: "${version}"`) } : file)) }
}
const empty = async (): Promise<string> => StudioProject.parse((await p.call(p.build, 'POST', '/projects', { title: 'Refunds' })).body).id
const errorOf = ({ status, body }: Answer) => [status, body?.error?.code]
const started = (tests: StudioSentTests) => {
  if (tests.state !== 'started') throw new Error(`no tests began: ${tests.why}, ${tests.message}`)
  return tests
}
const approveMap = async (id: string) => {
  p.A.owner = await p.r.fresh(p.A.owner)
  p.A.admin = await p.r.fresh(p.A.admin)
  for (const key of ENTRIES) await p.r.m.approve(id, key, p.A.admin)
  await p.r.m.approve(id, 'action/book-refund', p.A.owner)
}
/** Waits a moment, then does something: the request before it is waiting already. */
const meanwhile = async <T>(work: () => Promise<T>): Promise<T> => { await Bun.sleep(400); return work() }

describe('the tests of a package', () => {
  test('begin with it, and the build server gets the report as soon as it is there', async () => {
    const id = await empty()
    const { files } = another()
    const { run, isNew } = started((await p.send(id, files, { message: 'Build 1' })).tests)
    expect([isNew, run.state, run.version, run.area, run.runtime?.name, run.startedBy?.id]).toEqual([true, 'waiting', 2, TEST_AREA.id, 'Test machine', p.A.editor.userId])
    expect(await p.tests(id, run.id)).toMatchObject({ run: { id: run.id, state: 'waiting' }, isOver: false, report: null })
    const order = await p.taken(runtime)
    expect(order.id).toBe(run.id)
    const from = performance.now()
    const [waited] = await Promise.all([p.tests(id, run.id, 40), meanwhile(() => p.answer(runtime, order, id))])
    expect(performance.now() - from).toBeLessThan(10_000)
    expect(waited).toMatchObject({ run: { state: 'done' }, isOver: true, report: { result: 'passed', reasons: [], source: 'runtime', addedBy: { token: 'build-server' } } })
    // whoever asks later gets the same, also with another token and after the first connection broke
    const other = await p.token(p.A.viewer, ['studio:read'])
    expect(await p.tests(id, run.id, 40, other)).toEqual(waited)
    // the record says that the token ordered them
    const rows = await p.r.m.w.t.admin`select actor_type, actor_id from audit_events where action = 'studio.runtime.ordered' and details->>'kind' = 'tests' order by id desc limit 1`
    expect([rows[0].actor_type, rows[0].actor_id]).toEqual(['api_token', p.build.id])
    // the same package again: its tests ran already
    expect(started((await p.send(id, files)).tests)).toMatchObject({ isNew: false, run: { id: run.id, state: 'done' } })
  })

  test('that failed are a report too', async () => {
    const id = await empty()
    const { run } = started((await p.send(id, another().files)).tests)
    await p.answer(runtime, await p.taken(runtime), id, { failed: ['small-refund'] })
    expect((await p.tests(id, run.id, 40)).report).toMatchObject({ result: 'failed', reasons: [{ code: 'failed' }], notPassed: [{ id: 'small-refund' }] })
  })

  test('that could not run, or that somebody stopped, end the wait without a report', async () => {
    const id = await empty()
    const { files } = another()
    const first = started((await p.send(id, files)).tests).run
    const order = await p.taken(runtime)
    const [failed] = await Promise.all([p.tests(id, first.id, 40), meanwhile(() => runtime.answer(order.id, { failed: 'could_not_run', message: 'The model did not answer.' }))])
    expect(failed).toMatchObject({ run: { state: 'failed', message: 'The model did not answer.' }, isOver: true, report: null })
    // the same version again: those tests said nothing about it, so they begin anew
    const second = started((await p.send(id, files)).tests)
    expect([second.isNew, second.run.id === first.id]).toEqual([true, false])
    const [stopped] = await Promise.all([p.tests(id, second.run.id, 40), meanwhile(() => p.call(p.build, 'POST', `/projects/${id}/test-runs/${second.run.id}/stop`))])
    expect(stopped).toMatchObject({ run: { state: 'stopped' }, isOver: true, report: null })
  })

  test('the wait ends after the seconds that were asked for, and never lasts longer than the route says', async () => {
    const id = await empty()
    const { run } = started((await p.send(id, another().files)).tests)
    const from = performance.now()
    expect(await p.tests(id, run.id, 2)).toMatchObject({ isOver: false, report: null })
    expect(performance.now() - from).toBeGreaterThan(1_900)
    expect(performance.now() - from).toBeLessThan(6_000)
    for (const wait of ['46', '-1', 'x', '1.5']) expect([wait, ...errorOf(await p.call(p.build, 'GET', `/projects/${id}/test-runs/${run.id}?wait=${wait}`))]).toEqual([wait, 400, 'validation_failed'])
    await p.taken(runtime)
  })

  test('a token that ends while it waits hears that, and the tests go on for the next one', async () => {
    const id = await empty()
    const { run } = started((await p.send(id, another().files)).tests)
    const order = await p.taken(runtime)
    const short = await p.token(p.A.editor)
    const revoked = await p.token(p.A.editor)
    const waiting = [short, revoked].map((token) => p.call(token, 'GET', `/projects/${id}/test-runs/${run.id}?wait=40`))
    await meanwhile(async () => {
      expect((await p.r.m.w.call(p.A.editor, 'DELETE', `/api/v1/orgs/${p.r.m.c.orgA.id}/me/api-tokens/${revoked.id}`)).status).toBe(204)
      await p.r.m.w.t.admin`update api_tokens set expires_at = ${new Date(p.r.m.w.clock.now - 1)}, created_at = ${new Date(p.r.m.w.clock.now - 86_400_000)} where id = ${short.id}`
    })
    for (const answer of await Promise.all(waiting)) {
      expect(errorOf(answer)).toEqual([401, 'unauthenticated'])
      expect(answer.text).not.toContain('"run"')
    }
    await p.answer(runtime, order, id)
    expect((await p.tests(id, run.id, 40)).report?.result).toBe('passed')
  })

  test('a person who may not see the project any more gets nothing that came later', async () => {
    const id = await empty()
    const { run } = started((await p.send(id, another().files)).tests)
    await p.taken(runtime)
    const viewer = await p.token(p.A.viewer, ['studio:read'])
    const waiting = p.call(viewer, 'GET', `/projects/${id}/test-runs/${run.id}?wait=40`)
    const closed = await meanwhile(() => p.r.m.w.t.admin`update studio_projects set access = 'people' where id = ${id} returning id`)
    expect(closed).toHaveLength(1)
    expect((await waiting).status).toBe(404)
  })
})

describe('where the tests run', () => {
  test('nowhere without a Runtime that takes them, or without tests; and the version is kept', async () => {
    const id = await empty()
    const noTests = another().files.filter(({ path }) => !path.startsWith('tests/'))
    expect((await p.send(id, noTests)).tests).toMatchObject({ state: 'not_started', why: 'no_tests', run: null })
    // nothing was heard of the Runtime for a while
    p.r.m.w.clock.now += (STUDIO_RUNTIME_LIMITS.silentMinutes + 1) * 60_000
    const sent = await p.send(id, another().files)
    expect([sent.saved, sent.tests]).toEqual([true, { state: 'not_started', why: 'no_place', message: expect.stringContaining('nexgile-agents test'), run: null }])
  })

  test('with two of them the request has to say which, by its name or its id; a wrong name is told before anything is kept', async () => {
    const second = await p.runtime('Second machine')
    const id = await empty()
    const { files } = another()
    const which = await p.send(id, files)
    expect(which.tests).toMatchObject({ state: 'not_started', why: 'several_places', message: expect.stringContaining('"Second machine"') })
    for (const [fields, field] of [[{ runtime: 'Nobody' }, 'body.runtime'], [{ runtime: 'Second machine', area: 'nowhere' }, 'body.area'], [{ area: REAL_AREA.id }, 'body.area']] as const) {
      const refused = await p.sending(id, another().files, fields)
      expect([field, ...errorOf(refused), refused.body.error.details?.[0]?.path]).toEqual([field, 400, 'validation_failed', field])
    }
    expect(await p.version(id)).toBe(2)
    expect(started((await p.send(id, files, { runtime: 'Second machine', area: TEST_AREA.id })).tests).run.runtime?.id).toBe(second.id)
    expect((await p.taken(second)).do).toBe('tests')
    // tests of a version before run at the moment: they are not thrown away
    const next = await p.send(id, another().files, { runtime: runtime.id })
    expect(next.tests).toMatchObject({ state: 'not_started', why: 'others_run', run: { version: 2, state: 'running' } })
    expect(next.version).toBe(3)
    // for the tests that come after this one there is one Runtime again
    expect((await p.r.m.w.call(p.A.owner, 'DELETE', `/api/v1/orgs/${p.r.m.c.orgA.id}/studio/runtimes/${second.id}`)).status).toBeLessThan(300)
  })
})

describe('the release', () => {
  test('is asked for by the token, approved and signed by people, and followed to the Runtime that works with it', async () => {
    const id = await empty()
    const { version, files } = another()
    const sent = await p.send(id, files)
    await p.answer(runtime, await p.taken(runtime), id)
    await approveMap(id)
    await p.r.haveKey()
    // the approvals made versions of their own. The files are as they were tested, or the page says what is missing
    const missing = await p.r.missing(id)
    if (missing.includes('tests')) await p.r.addReport(id)
    const asked = await p.call(p.build, 'POST', `/projects/${id}/releases`, { version: await p.version(id), words: 'Build 4711' }, { 'idempotency-key': 'build-4711' })
    expect([asked.status, asked.text.slice(0, 600)]).toEqual([201, expect.any(String)])
    const release = StudioRelease.parse(asked.body)
    expect((await p.call(p.build, 'POST', `/projects/${id}/releases`, { version: await p.version(id), words: 'Build 4711' }, { 'idempotency-key': 'build-4711' })).body).toEqual(asked.body)
    expect(await p.progress(id, release.id)).toMatchObject({ step: 'asked', isReached: false, isOver: false, release: { id: release.id, version } })

    // nothing that only people may do goes with a token, not even with that of an Owner
    const owner = await p.token(p.A.owner)
    const report = (await p.r.get(id, release.id)).report!.id
    for (const token of [p.build, owner]) {
      for (const [rest, body] of [['approve', { words: 'I read it.', report }], ['sign', { keyId: crypto.randomUUID() }], ['refuse', { words: 'No.' }]] as const) {
        const refused = await p.call(token, 'POST', `/projects/${id}/releases/${release.id}/${rest}`, body)
        expect([rest, ...errorOf(refused)]).toEqual([rest, 401, 'unauthenticated'])
      }
    }
    expect((await p.progress(id, release.id)).step).toBe('asked')
    // and the person of the token changed it, so somebody else has to approve
    const own = await p.r.call(p.A.editor, 'POST', id, `/releases/${release.id}/approve`, { words: 'I read it.', report })
    expect(own.status).toBe(403)

    const [approved] = await Promise.all([p.progress(id, release.id, '?wait=40&until=approved'), meanwhile(() => p.r.approve(id, release.id))])
    expect(approved).toMatchObject({ step: 'approved', isReached: true, isOver: true })
    const worksWith = (active: { version: string; digest: string }) => {
      runtime.areas = [{ ...REAL_AREA, active: [{ package: release.package, ...active }] }, TEST_AREA]
      return runtime.news()
    }
    await worksWith({ version: '1.4.0', digest: 'a'.repeat(64) })
    const [published] = await Promise.all([p.progress(id, release.id, '?wait=40'), meanwhile(() => p.r.sign(id, release.id))])
    expect(published).toMatchObject({ step: 'published', isReached: true, isOver: true })
    expect(published.places.map(({ runtime: { name }, area, isTest, isThere, version: works, isThis }) => [name, area, isTest, isThere, works, isThis])).toContainEqual(['Test machine', REAL_AREA.id, false, true, '1.4.0', false])

    const [working] = await Promise.all([
      p.progress(id, release.id, '?wait=40&until=working'),
      meanwhile(() => worksWith({ version, digest: published.release.digest })),
    ])
    expect(working).toMatchObject({ step: 'working', isReached: true, isOver: true })
    // the ones that work with it come first
    expect(working.places[0]).toMatchObject({ runtime: { id: runtime.id }, area: REAL_AREA.id, version, isThis: true })
    runtime.areas = [REAL_AREA, TEST_AREA]
    expect(sent.version).toBe(2)
  })

  test('that somebody refuses, takes back or that is out of date ends the wait: it will never get there', async () => {
    const id = await empty()
    await p.send(id, another().files, { tests: 'no' })
    await approveMap(id)
    await p.r.addReport(id)
    const asking = async () => StudioRelease.parse((await p.call(p.build, 'POST', `/projects/${id}/releases`, { version: await p.version(id), words: 'Again' })).body)
    const first = await asking()
    const [refused] = await Promise.all([p.progress(id, first.id, '?wait=40'), meanwhile(() => p.r.call(p.A.admin, 'POST', id, `/releases/${first.id}/refuse`, { words: 'The limit is wrong.' }))])
    expect(refused).toMatchObject({ step: 'refused', isReached: false, isOver: true })
    const second = await asking()
    // the token may take its own request back
    expect((await p.call(p.build, 'POST', `/projects/${id}/releases/${second.id}/withdraw`)).status).toBeLessThan(300)
    expect(await p.progress(id, second.id, '?wait=40')).toMatchObject({ step: 'withdrawn', isReached: false, isOver: true })
    const third = await asking()
    await p.r.m.save(id, [{ path: 'tests/later.yaml', content: REFUND.find(({ path }) => path === 'tests/small-refund.yaml')!.content.replaceAll('small-refund', 'later') }])
    expect(await p.progress(id, third.id, '?wait=40')).toMatchObject({ step: 'outdated', isReached: false, isOver: true })
  })

  test('of a package whose map nobody approved is refused, and the answer says what is missing', async () => {
    const id = await empty()
    await p.send(id, another().files, { tests: 'no' })
    const refused = await p.call(p.build, 'POST', `/projects/${id}/releases`, { version: 2, words: 'Too early' })
    expect(errorOf(refused)).toEqual([409, 'conflict'])
    expect(refused.body.error.details.needs?.map(({ code }: { code: string }) => code) ?? []).toEqual(expect.arrayContaining(['map', 'tests']))
  })
})

describe('who sees it', () => {
  test('nobody of another organisation, no token without the right, and nothing under a guessed id', async () => {
    const id = await empty()
    const { run } = started((await p.send(id, another().files)).tests)
    const ready = await p.r.ready()
    const release = await p.r.ask(ready)
    const path = { run: `/projects/${id}/test-runs/${run.id}`, release: `/projects/${ready}/releases/${release.id}/progress` }
    const { members, orgB } = p.r.m.c
    for (const rest of Object.values(path)) {
      expect((await p.r.m.w.call(members.B.owner, 'GET', `/api/v1/orgs/${p.r.m.c.orgA.id}/studio${rest}`)).status).toBe(404)
      expect((await p.r.m.w.call(members.B.owner, 'GET', `/api/v1/orgs/${orgB.id}/studio${rest}`)).status).toBe(404)
      expect((await p.r.m.w.call(null, 'GET', `/api/v1/orgs/${p.r.m.c.orgA.id}/studio${rest}`)).status).toBe(401)
    }
    const reads = await p.token(p.A.editor, ['studio:read'])
    expect((await p.call(reads, 'GET', path.run)).status).toBe(200)
    const refused = await p.call(reads, 'GET', path.release)
    expect([refused.status, refused.text.includes('studio:release')]).toEqual([403, true])
    // the run of one project under the id of another one
    expect((await p.call(p.build, 'GET', `/projects/${ready}/test-runs/${run.id}?wait=40`)).status).toBe(404)
    expect((await p.call(p.build, 'GET', `/projects/${id}/releases/${release.id}/progress?wait=40`)).status).toBe(404)
    expect((await p.call(p.build, 'GET', `/projects/${id}/test-runs/${crypto.randomUUID()}`)).status).toBe(404)
    await p.taken(runtime)
  })
})

describe('where the package works, for a program that calls it (TLK-3)', () => {
  const CONSOLE = 'https://agents.acme.example/console'
  const places = async (id: string, token = p.build) => {
    const answer = await p.call(token, 'GET', `/projects/${id}/places`)
    expect([answer.status, answer.text.slice(0, 400)]).toEqual([200, expect.any(String)])
    return StudioPlacesForPrograms.parse(answer.body).places
  }
  const says = async (areas: object[], console: string | null) => expect((await runtime.send('POST', '/now', JSON.stringify({ keepsBack: [], areas: areas.map((area) => ({ waiting: null, budget: null, ...area })), ...(console && { console }) }))).status).toBe(200)
  /** A project with a published release. */
  const released = async () => {
    const id = await empty()
    const { version, files } = another()
    await p.send(id, files)
    await p.answer(runtime, await p.taken(runtime), id)
    await approveMap(id)
    await p.r.haveKey()
    if ((await p.r.missing(id)).includes('tests')) await p.r.addReport(id)
    const asked = StudioRelease.parse((await p.call(p.build, 'POST', `/projects/${id}/releases`, { version: await p.version(id), words: 'For the shop' })).body)
    await p.r.approve(id, asked.id)
    await p.r.sign(id, asked.id)
    return { id, version, release: (await p.r.get(id, asked.id)).release }
  }
  afterEach(() => { runtime.areas = [REAL_AREA, TEST_AREA] })

  test('names each area with its release, the files of that release, the address and what is open there, and nothing of another package', async () => {
    const { id, version, release } = await released()
    expect(await places(id)).toEqual([])
    const active = { package: release.package, version, digest: release.digest }
    runtime.areas = [{ ...TEST_AREA, active: [active] }, { ...REAL_AREA, active: [active, { package: 'other', version: '1.0.0', digest: 'b'.repeat(64) }] }]
    await runtime.news()
    const of = { runtime: { id: runtime.id, name: 'Test machine' }, isThere: true, package: release.package, version, files: { projectId: id, version: release.projectVersion }, address: null, programs: null }
    // the area with real work comes first, and a Runtime that says no address has none
    expect(await places(id)).toEqual([{ ...of, area: REAL_AREA.id, isTest: false }, { ...of, area: TEST_AREA.id, isTest: true }])

    const open = [{ kind: 'workflow', package: release.package, name: 'refund', address: 'refund' }, { kind: 'agent', package: 'other', name: 'secret-one', address: 'secret-one' }]
    await says([{ id: REAL_AREA.id, programs: { has: ['files', 'a2a', 'a-part-of-tomorrow'], open } }, { id: TEST_AREA.id }], CONSOLE)
    expect(await places(id)).toEqual([
      { ...of, address: CONSOLE, area: REAL_AREA.id, isTest: false, programs: { has: ['files', 'a2a'], open: [{ kind: 'workflow', name: 'refund', address: 'refund' }] } },
      { ...of, address: CONSOLE, area: TEST_AREA.id, isTest: true },
    ])
    // somebody changes the project: the area works with the files of its release all the same
    const head = (await p.files(id))[HEAD]!
    await p.r.m.save(id, [{ path: HEAD, content: `${head}\n# tomorrow\n` }])
    expect((await places(id))[0]!.files.version).toBe(release.projectVersion)

    // the Runtime does not say its address any more: what could be used there is forgotten at once
    await says([{ id: REAL_AREA.id, programs: { has: ['files'], open: [] } }, { id: TEST_AREA.id }], null)
    expect((await places(id)).map(({ address, programs }) => [address, programs])).toEqual([[null, null], [null, null]])
    // and one that says nothing for a while is named as one that is away
    p.r.m.w.clock.now += (STUDIO_RUNTIME_LIMITS.silentMinutes + 1) * 60_000
    expect((await places(id)).map(({ isThere }) => isThere)).toEqual([false, false])
  })

  test('is for everybody who may see the project, with the right to read, and for nobody else', async () => {
    const { id } = await released()
    expect(await places(id, await p.token(p.A.viewer, ['studio:read']))).toEqual([])
    expect(errorOf(await p.call(await p.token(p.A.viewer, ['studio:release']), 'GET', `/projects/${id}/places`))).toEqual([403, 'forbidden'])
    expect(errorOf(await p.call(p.build, 'GET', `/projects/${crypto.randomUUID()}/places`))).toEqual([404, 'not_found'])
  })
})

test('a report of the tests that the build server ran itself goes with the package too', async () => {
  const id = await empty()
  await p.send(id, another().files, { tests: 'no' })
  const { reportOf } = await import('../../releases/__tests__/releases-world.ts')
  const report = await reportOf((await p.r.files(id)).files, { at: new Date(p.r.m.w.clock.now - 60_000) })
  const added = await p.call(p.build, 'POST', `/projects/${id}/test-reports`, { content: Buffer.from(report).toString('base64') })
  expect([added.status, StudioTestReport.parse(added.body).result]).toEqual([201, 'passed'])
  expect(await p.r.missing(id)).not.toContain('tests')
})
