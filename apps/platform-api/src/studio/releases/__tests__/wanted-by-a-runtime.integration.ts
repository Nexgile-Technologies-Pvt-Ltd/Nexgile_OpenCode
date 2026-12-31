/**
 * Somebody at a Runtime wants the tests of a package again, because the models of an area there are other ones now (CNX-2, #2010), with a made-up
 * Runtime that speaks the real messages. Run by `bun run test:platform studio/releases/__tests__/wanted-by-a-runtime`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioLinkOrder, StudioLinkTestsTaken, StudioLinkTestsWanted } from '@nexgile/agent-spec/studio-link'
import type { FlagService } from '../../../flags/flags.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { closePackageReading } from '../../reading/index.ts'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { releasesWorld, reportOf, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(60_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
let runtime: MadeUpRuntime
beforeAll(async () => {
  r = await releasesWorld('wantedtests')
  ;({ A } = r.m.c.members)
  runtime = await connected('Plant one')
  await r.haveKey()
})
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

let number = 0
/** A project with a release that somebody has put to work in a Runtime. */
async function released(): Promise<{ id: string; wanted(more?: Partial<StudioLinkTestsWanted>): StudioLinkTestsWanted }> {
  const id = await r.approved()
  const version = `4.${number++}.0`
  await r.number(id, version)
  await r.addReport(id)
  const { id: release } = await r.ask(id)
  await r.approve(id, release)
  const { digest } = await r.sign(id, release)
  return { id, wanted: (more = {}) => ({ id: Bun.randomUUIDv7(), package: 'refund', version, digest, area: TEST_AREA.id, ...more }) }
}
async function want(wanted: object, by = runtime): Promise<StudioLinkTestsTaken> {
  const answer = await by.send('POST', '/tests', JSON.stringify(wanted))
  expect([answer.status, JSON.stringify(answer.body).slice(0, 500)]).toEqual([200, expect.any(String)])
  return answer.body as StudioLinkTestsTaken
}
type Tests = Extract<StudioLinkOrder, { do: 'tests' }>
const last = async (id: string) => (await r.page(id)).tests.last

test('Studio orders them for the newest version of the project, under the id that the Runtime gave, and their report comes back', async () => {
  const { id, wanted } = await released()
  const one = wanted()
  expect(await want(one)).toEqual({ problem: null })
  expect(await last(id)).toMatchObject({ id: one.id, byRuntime: true, startedBy: null, state: 'waiting', area: TEST_AREA.id, runtime: { id: runtime.id, name: 'Plant one' } })
  // the same request once more, as after an answer that got lost
  expect([await want(one), await want(one)]).toEqual([{ problem: null }, { problem: null }])
  const { orders } = await runtime.news()
  expect(orders).toHaveLength(1)
  const order = orders[0] as Tests
  expect(order).toMatchObject({ do: 'tests', id: one.id, area: TEST_AREA.id, tests: null, times: 3 })
  // no word of the area with real work or of its models. `judged` asks for what a judge could look at in these tests (EVA-5)
  expect(Object.keys(order).sort()).toEqual(['area', 'before', 'do', 'id', 'judged', 'link', 'locked', 'tests', 'times'])
  expect((await runtime.package(order.id)).status).toBe(200)
  const { files, version } = await r.files(id)
  const report = await reportOf(files, { at: new Date(r.m.w.clock.now), locked: (order.locked ?? []) as never })
  expect((await runtime.answer(order.id, { result: { report: new TextDecoder().decode(report) } })).status).toBe(200)
  expect(await last(id)).toMatchObject({ id: one.id, state: 'done', version })
  expect((await r.page(id)).report).toMatchObject({ source: 'runtime', addedBy: null, result: 'passed' })
  // it is over, and the same request does not begin them again
  expect(await want(one)).toEqual({ problem: null })
  expect((await runtime.news()).orders).toEqual([])
  const rows = await r.m.w.t.admin`select action, actor_type, actor_id, details from audit_events where org_id = ${r.m.c.orgA.id} and details ->> 'orderId' = ${one.id}`
  expect(rows.map(({ action, actor_type }: Record<string, any>) => [action, actor_type])).toEqual([['studio.runtime.ordered', 'system']])
})

test('a person who starts them has their name there, and is no Runtime', async () => {
  const { id } = await released()
  const { version } = await r.files(id)
  expect((await r.call(A.editor, 'POST', id, '/test-runs', { version, runtimeId: runtime.id, area: TEST_AREA.id })).status).toBe(201)
  const run = await last(id)
  expect(run).toMatchObject({ startedBy: { id: A.editor.userId } })
  expect(run).not.toHaveProperty('byRuntime')
  await r.call(A.editor, 'POST', id, `/test-runs/${run!.id}/stop`)
})

test('those of the project run already: the Runtime hears it, also when both ask at the same moment', async () => {
  const { id, wanted } = await released()
  const answers = await Promise.all([want(wanted()), want(wanted()), want(wanted())])
  expect(answers.map(({ problem }) => problem).sort()).toEqual([null, 'tests_running', 'tests_running'] as never)
  const run = (await last(id))!
  // a person of Studio stops them, and then others can start
  expect((await r.call(A.editor, 'POST', id, `/test-runs/${run.id}/stop`)).status).toBe(200)
  const next = wanted()
  expect(await want(next)).toEqual({ problem: null })
  await r.call(A.editor, 'POST', id, `/test-runs/${next.id}/stop`)
})

test('what is in the way comes back with a sentence: another package, an area for real work, one that is not there, settings that take no tests', async () => {
  const { id, wanted } = await released()
  expect(await want(wanted({ package: 'no-such-package' }))).toEqual({ problem: 'package_unknown' })
  expect(await want(wanted({ area: REAL_AREA.id }))).toEqual({ problem: 'no_place', message: 'A draft runs only in an area that is marked for tests, and this one is for real work.' })
  expect(await want(wanted({ area: 'nowhere' }))).toEqual({ problem: 'no_place', message: 'This Runtime has no such area.' })
  const without = await connected('Without tests', ['releases', 'try'])
  expect(await want(wanted(), without)).toEqual({ problem: 'no_place', message: 'The settings of this Runtime do not take this. Its administrator can add "tests" to "studio.orders".' })
  expect(await last(id)).toBeNull()
})

test('a Runtime of another organisation finds no project of this one, and one whose key was taken back is not heard', async () => {
  const { id, wanted } = await released()
  const other = await connected('Of the others', ['releases', 'tests'], 'B')
  expect(await want(wanted(), other)).toEqual({ problem: 'package_unknown' })
  expect(await last(id)).toBeNull()
  // nobody signs for another one
  const one = wanted()
  const unsigned = await r.m.w.call(null as never, 'POST', '/api/v1/studio-link/tests', one)
  expect(unsigned.status).toBe(401)
  const gone = await connected('Gone')
  expect((await r.m.w.call(A.owner, 'DELETE', `/api/v1/orgs/${r.m.c.orgA.id}/studio/runtimes/${gone.id}`)).status).toBeLessThan(300)
  expect((await gone.send('POST', '/tests', JSON.stringify(one))).status).toBe(401)
  expect(await last(id)).toBeNull()
})

test('a body that is none is refused', async () => {
  const { wanted } = await released()
  for (const body of ['', '[]', '{}', '{', JSON.stringify(wanted({ id: 'x' })), JSON.stringify(wanted({ digest: 'x' })), JSON.stringify(wanted({ area: 'Try Out' })), JSON.stringify(wanted({ package: '../x' }))]) {
    const { status } = await runtime.send('POST', '/tests', body)
    expect([body.slice(0, 40), status]).toEqual([body.slice(0, 40), 400])
  }
  expect((await runtime.send('POST', '/tests', JSON.stringify({ ...wanted(), more: 'x'.repeat(5_000) }))).status).toBe(413)
})

test('the switch studio.gaps.cnx: off, no Runtime starts tests', async () => {
  const { id, wanted } = await released()
  const { flags } = r.m.w.deps
  const isEnabled = flags.isEnabled.bind(flags)
  flags.isEnabled = ((key, subject) => key !== 'studio.gaps.cnx' && isEnabled(key, subject)) satisfies FlagService['isEnabled']
  try {
    const refused = await runtime.send('POST', '/tests', JSON.stringify(wanted()))
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([403, 'feature_disabled', { flag: 'studio.gaps.cnx' }])
  } finally {
    Object.assign(flags, { isEnabled })
  }
  expect(await last(id)).toBeNull()
  expect(await want(wanted())).toEqual({ problem: null })
})
