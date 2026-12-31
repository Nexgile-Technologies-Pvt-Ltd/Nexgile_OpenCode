/**
 * The real runs of a project in the tests of a release (EVA-6): a Runtime gets them with the order, and its report names them only by a number. The project
 * knows who they are. Run by `bun run test:platform studio/releases/__tests__/real-runs`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import type { StudioSetPart } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { idOf, refusal, type Row, row, runTest, withRealRuns } from '../../tests/__tests__/sets-world.ts'
import { releasesWorld, reportOf, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(60_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
let runtime: MadeUpRuntime
beforeAll(async () => {
  r = await releasesWorld('realruns')
  ;({ A } = r.m.c.members)
  await r.haveKey()
  const made = await r.m.w.call(A.owner, 'POST', `/api/v1/orgs/${r.m.c.orgA.id}/studio/runtimes`, { name: 'Test machine' })
  runtime = new MadeUpRuntime(r.m.w, r.m.w.clock)
  expect((await runtime.pair(made.body.pairing.code)).status).toBe(200)
})
beforeEach(async () => {
  r.m.w.clock.now += 61_000
  await runtime.news()
})
afterAll(async () => {
  await r?.m.w.deps.studioLink.close()
  await r?.m.w.close()
})

const tests = (id: string) => (who: 'editor' | 'admin', method: string, rest: string, body?: unknown) => r.m.w.call(A[who], method, `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}/tests${rest}`, body)
const take = (id: string, rows: Row[], as?: StudioSetPart) => withRealRuns(tests(id), rows, as)
/** The order for the tests of the newest version, as the Runtime takes it. */
async function ordered(id: string): Promise<Extract<StudioLinkOrder, { do: 'tests' }>> {
  const { version } = await r.files(id)
  expect((await r.call(A.editor, 'POST', id, '/test-runs', { version, runtimeId: runtime.id, area: TEST_AREA.id })).status).toBe(201)
  const { orders } = await runtime.news()
  expect(orders).toHaveLength(1)
  return orders[0] as Extract<StudioLinkOrder, { do: 'tests' }>
}
async function answer(id: string, order: { id: string; locked?: unknown[] }, failed: string[] = []): Promise<void> {
  const report = await reportOf((await r.files(id)).files, { at: new Date(r.m.w.clock.now), locked: (order.locked ?? []) as PackageTest[], failed })
  expect((await runtime.answer(order.id, { result: { report: new TextDecoder().decode(report) } })).status).toBe(200)
}

test('a report without them is too old when they come, they run with the next tests, and the page names those that did not pass', async () => {
  const id = await r.approved()
  await r.addReport(id)
  expect(await r.missing(id)).toEqual([])
  const set = await take(id, [row(1), row(2), row(3), row(4)])
  expect((await tests(id)('admin', 'POST', `/sets/${set}/locks`, { cases: [idOf(3)], locked: true })).status).toBe(200)
  expect(await r.missing(id)).toEqual(['tests'])
  expect((await r.page(id)).report!.reasons).toEqual([{ code: 'another_test_set', message: 'The test set was changed after the tests. Run them again.' }])

  const order = await ordered(id)
  expect(order.locked!.map((one) => one.id)).toEqual([1, 2, 3, 4].map((n) => `row-${idOf(n)}`))
  // whoever runs the tests with a program of their own gets the same ones, when they may read the locked one
  expect((await tests(id)('admin', 'GET', '/files?part=release')).body.tests).toEqual(order.locked)
  expect((await tests(id)('editor', 'GET', '/files?part=release')).status).toBe(403)
  expect(order.locked![1]).toMatchObject({ workflow: 'refund', input: { invoiceId: 'INV-2' }, expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { invoiceId: 'INV-2' } }] } })
  await answer(id, order, [`row-${idOf(2)}`, `row-${idOf(3)}`])
  for (const who of [A.admin, A.editor, A.viewer]) {
    const { report } = await r.page(id, who)
    expect(report).toMatchObject({
      result: 'failed', counts: { cases: 6, locked: 1, rows: 3, runs: 18 },
      notPassed: [
        { id: '#2', title: 'A refund of 102.00 euros', locked: false, passed: 2, runs: 3, why: 'Something came out that the case does not expect.', row: { setId: set, caseId: idOf(2) } },
        { id: '#3', title: null, locked: true, why: null },
      ],
    })
    expect(JSON.stringify(report)).not.toContain(idOf(3))
  }
  // what a person says of one of them later is another test
  const { revision } = (await tests(id)('admin', 'GET', `/sets/${set}/cases`)).body.cases.find((one: { id: string }) => one.id === idOf(4))
  expect((await tests(id)('admin', 'POST', `/sets/${set}/cases/${idOf(4)}`, { revision, who: 'other', right: { result: 'refused' } })).status).toBe(200)
  const { report } = await r.page(id)
  expect(report!.reasons.map(({ code }) => code)).toContain('another_test_set')
  // then nobody knows any more who a number was
  expect(report).toMatchObject({ counts: { locked: 4, withOpen: true }, notPassed: [{ id: '#2', title: null }, { id: '#3', title: null }] })
})

test('with judges in the package the report still knows its rows, and a row says where they look as long as the newest version has the judge and the place', async () => {
  const { REFUND } = await import('../../ontology/__tests__/map-world.ts')
  const judge = (name: string, of?: string) => ({ path: `judges/${name}.yaml`, content: `id: ${name}\ntitle: ${name}\nquestion: Does it say what the letter says?\nscale: yes_no\n${of ? `of: "${of}"\n` : ''}for: ${name === 'named' ? 'named' : 'every_test'}\n` })
  const id = await r.approved([...REFUND, judge('careful'), judge('named')])
  const looks = (...judges: string[]) => runTest(judges.length).replace('expect:\n', `expect:\n  judges:\n${judges.map((one) => `    - ${one}\n`).join('')}`)
  const careful = { judge: 'careful', of: '${steps.read-letter.output}' }
  const written = `{ judge: careful, of: "${careful.of}" }`
  const set = await take(id, [
    row(1, 'confirmed', { test: looks(written) }),
    row(2, 'confirmed', { test: looks(written, '{ judge: gone, of: "${steps.read-letter.output}" }') }),
    row(3, 'confirmed', { test: looks('{ judge: named, of: "${steps.read-letter.output}" }', '{ judge: careful, of: "${steps.older-step.output}" }', '{ judge: gone }') }),
  ])
  const order = await ordered(id)
  expect(order.locked!.map((one) => (one.expect as PackageTest['expect']).judges)).toEqual([[careful], [careful], undefined])
  await answer(id, order, [`row-${idOf(2)}`])
  const { report } = await r.page(id)
  expect(report).toMatchObject({ counts: { locked: 0, rows: 3 }, notPassed: [{ locked: false, row: { setId: set, caseId: idOf(2) } }] })
  expect(report!.reasons.map(({ code }) => code)).not.toContain('another_test_set')
})

test('those that are files of the package run once, as files, and the report says everything about them', async () => {
  const id = await r.approved()
  await take(id, [row(1), row(2)], 'files')
  const order = await ordered(id)
  expect(order.locked).toEqual([])
  await answer(id, order, ['refund-2'])
  expect((await r.page(id)).report).toMatchObject({ counts: { cases: 4, locked: 0 }, notPassed: [{ id: 'refund-2', title: 'A refund of 102.00 euros', why: expect.stringContaining('"booked" was expected') }] })
})

test('a project without a single file of tests can test with its real runs alone, and one without either says so', async () => {
  const { REFUND } = await import('../../ontology/__tests__/map-world.ts')
  const id = await r.approved(REFUND.filter(({ path }) => !path.startsWith('tests/')))
  await take(id, [row(1)])
  const order = await ordered(id)
  await answer(id, order)
  expect((await r.page(id)).report).toMatchObject({ counts: { cases: 1, locked: 0, rows: 1 }, notPassed: [] })
})

test('runs that nobody has accepted yet, or whose workflow is gone, do not run', async () => {
  const id = await r.approved()
  const call = tests(id)
  // decided and proposed: no test before somebody else has said yes
  await withRealRuns(call, [row(2)], 'rows', 'asked')
  const before = await ordered(id)
  expect(before.locked).toEqual([])
  await answer(id, before)
  expect(await r.missing(id)).toEqual([])
  const set = await take(id, [row(1)])
  expect(await r.missing(id)).toEqual(['tests'])
  r.m.w.clock.now += 61_000
  const with1 = await ordered(id)
  expect(with1.locked).toHaveLength(1)
  await answer(id, with1)
  expect(await r.missing(id)).toEqual([])
  const again = await call('editor', 'POST', `/sets/${set}/change`, { as: 'rows' })
  expect(refusal(again)).toEqual([409, 'conflict', 'nothing_decided'])
  // one that somebody leaves out is none of the tests from now on, and leaving it out makes the report older than the tests
  const { revision } = (await call('admin', 'GET', `/sets/${set}/cases`)).body.cases[0]
  expect((await call('admin', 'POST', `/sets/${set}/cases/${idOf(1)}`, { revision, who: 'nobody' })).status).toBe(200)
  expect(await r.missing(id)).toEqual(['tests'])
  expect((await ordered(id)).locked).toEqual([])
})
