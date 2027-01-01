/**
 * All cases of a test set run with a release (#2412): who may say so and what they see before, which cases an order for a Runtime takes then, what comes
 * out of each, and what a set does that has more cases than one run of the tests has room for.
 * Run by `bun run test:platform studio/releases/__tests__/all-with-release`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { inJsonLines, type SavedCase } from '@nexgile/agent-spec/make-tests'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { STUDIO_TESTS_LIMITS as L, StudioSetWithRelease, StudioTestCases, StudioTestFiles, StudioTests, StudioTestSet } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { idOf, packed, refusal, row, withRealRuns } from '../../tests/__tests__/sets-world.ts'
import { releasesWorld, reportOf, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(60_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
let runtime: MadeUpRuntime
beforeAll(async () => {
  r = await releasesWorld('allcases')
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

const FLAG = 'studio.gaps.qua'
const base = (id: string): string => `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}/tests`
const call = (id: string, method: string, rest: string, body?: unknown, who = A.admin): Promise<Answer> => r.m.w.call(who, method, `${base(id)}${rest}`, body)
async function ok(asked: Promise<Answer>): Promise<any> {
  const answer = await asked
  expect([answer.status, answer.text.slice(0, 600)]).toEqual([200, expect.any(String)])
  return answer.body
}
const kase = (n: number, over: Partial<SavedCase> = {}): SavedCase => ({
  nexgile_case: 1, id: n.toString(16).padStart(16, '0'), tests: { kind: 'workflow', id: 'refund' }, state: 'ready', because: null, locked: false,
  input: { invoiceId: `INV-${n}`, letter: `I want ${n} euros back.` }, start: null, day: '2027-02-15', said: [{ decision: { result: 'booked' }, day: '2027-02-15', times: 1 }], right: { result: 'booked' }, who: 'person', note: '',
  decided_by: null, decided_at: null, run: null, ...over,
})
/** A set of these cases, as a file brings them in. */
async function take(id: string, cases: SavedCase[], title = 'Refunds of last year'): Promise<string> {
  const content = packed(inJsonLines(cases))
  const { seen, problems } = await ok(call(id, 'POST', '/saved/look', { content }))
  expect([seen, problems]).toEqual([expect.any(String), []])
  return (await ok(call(id, 'POST', '/saved', { content, seen, title }))).setId
}
const say = (id: string, set: string, allWithRelease: boolean, who = A.admin): Promise<Answer> => call(id, 'PATCH', `/sets/${set}`, { allWithRelease }, who)
const withRelease = async (id: string, set: string, who = A.viewer): Promise<StudioSetWithRelease> => StudioSetWithRelease.parse(await ok(call(id, 'GET', `/sets/${set}/release`, undefined, who)))
const casesOf = async (id: string, set: string, who = A.viewer) => StudioTestCases.parse(await ok(call(id, 'GET', `/sets/${set}/cases`, undefined, who))).cases
const setOf = async (id: string, set: string, who = A.viewer): Promise<StudioTestSet> => StudioTests.parse(await ok(call(id, 'GET', '', undefined, who))).sets.find((one) => one.id === set)!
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
const inputs = (order: { locked?: unknown[] }): string[] => (order.locked as PackageTest[]).map(({ input }) => String((input as { invoiceId: string }).invoiceId))

test('a set says what of it runs, somebody who may lock cases lets all of it run, and an order takes the open ones too', async () => {
  const id = await r.approved()
  const set = await take(id, [kase(1), kase(2), kase(3, { locked: true }), kase(4, { state: 'open', because: 'two_decisions', right: null, who: null })])
  const before = { ready: 3, locked: 1, open: 0, noRoom: 0, notThere: 0, ifAll: { open: 2, noRoom: 0 }, times: 3, inAll: 1, last: null }
  for (const who of [A.viewer, A.admin]) expect(await withRelease(id, set, who)).toEqual(before)
  expect((await setOf(id, set)).allWithRelease).toBeUndefined()
  expect(inputs({ locked: StudioTestFiles.parse(await ok(call(id, 'GET', '/files?part=release'))).tests })).toEqual(['INV-3'])

  // whoever may only change the package, or only look, does not decide about the exam
  for (const who of [A.editor, A.viewer]) expect((await say(id, set, true, who)).status).toBe(403)
  expect(StudioTestSet.parse(await ok(say(id, set, true)))).toMatchObject({ id: set, allWithRelease: true })
  expect(await withRelease(id, set)).toEqual({ ...before, open: 2, inAll: 3 })
  expect((await setOf(id, set)).allWithRelease).toBe(true)
  // the same once more changes nothing, and writes nothing down
  await ok(say(id, set, true))
  const rows = (await auditRows(r.m.w.t.admin, r.m.c.orgA.id, 'studio.tests.set_changed')).filter((one) => one.target_id === id)
  expect(rows.map(({ actor_id: actor, details }) => [actor, details])).toEqual([[A.admin.userId, { setId: set, changed: ['allWithRelease'], ownerId: A.admin.userId, allWithRelease: true }]])

  const order = await ordered(id)
  expect(inputs(order)).toEqual(['INV-1', 'INV-2', 'INV-3'])
  const files = StudioTestFiles.parse(await ok(call(id, 'GET', '/files?part=release')))
  expect(files.tests).toEqual(order.locked!)
  expect(files.noRoom).toBeUndefined()

  const [first, second] = (order.locked as PackageTest[]).map((one) => one.id)
  await answer(id, order, [second!])
  const { report, tests } = await r.page(id, A.viewer)
  expect(tests.noRoom).toBeUndefined()
  expect(report).toMatchObject({
    result: 'failed', counts: { cases: 5, locked: 1, rows: 2, runs: 15 },
    notPassed: [{ title: 'Refund a customer: a past case of 2027-02-15', locked: false, passed: 2, runs: 3, why: 'Something came out that the case does not expect.', row: { setId: set, caseId: kase(2).id } }],
  })
  // the page of the set has what came out of each open case, and nothing about the locked one
  const last = { report: report!.id, at: report!.testedAt, version: (await r.files(id)).version, runs: 3 }
  const all = await casesOf(id, set, A.admin)
  expect(all.map((one) => one.lastTests)).toEqual([{ ...last, passed: 3, why: null }, { ...last, passed: 2, why: 'Something came out that the case does not expect.' }, undefined, undefined])
  expect((await casesOf(id, set)).map((one) => one.lastTests?.passed)).toEqual([3, 2, undefined])
  expect((await withRelease(id, set)).last).toEqual({ report: last.report, at: last.at, version: last.version, cases: 2, passed: 1 })
  expect(first).not.toBe(second)

  // another answer to a case is another test: what came out of the old one says nothing about it
  const one = all[1]!
  await ok(call(id, 'POST', `/sets/${set}/cases/${one.id}`, { revision: one.revision, who: 'other', right: { result: 'refused' } }))
  expect((await casesOf(id, set)).map((each) => each.lastTests?.passed)).toEqual([3, undefined, undefined])
  const stale = (await r.page(id)).report!
  expect([stale.counts.locked, stale.counts.withOpen, stale.counts.rows, stale.reasons.map(({ code }) => code)]).toEqual([3, true, undefined, ['another_test_set', 'failed']])
  // and a case that is locked from now on says nothing of it either
  await ok(call(id, 'POST', `/sets/${set}/locks`, { cases: [all[0]!.id], locked: true }))
  expect((await casesOf(id, set, A.admin)).map((each) => each.lastTests)).toEqual([undefined, undefined, undefined, undefined])

  // back again: the locked ones alone
  await ok(say(id, set, false))
  expect(inputs(await ordered(id))).toEqual(['INV-1', 'INV-3'])
})

test('the choice is a part of the set: a branch has it, a report from a file counts as one of a Runtime, and the tests of before do not prove a release any more', async () => {
  const id = await r.ready()
  const set = await take(id, [kase(1), kase(2)])
  // open cases alone change nothing about the tests of a release
  expect(await r.missing(id)).toEqual([])
  await ok(say(id, set, true))
  expect(await r.missing(id)).toEqual(['tests'])
  const { tests } = StudioTestFiles.parse(await ok(call(id, 'GET', '/files?part=release')))
  await r.addReport(id, { locked: tests as unknown as PackageTest[], at: new Date(r.m.w.clock.now) })
  expect(await r.missing(id)).toEqual([])
  expect((await casesOf(id, set)).map(({ lastTests }) => lastTests?.passed)).toEqual([3, 3])

  const made = await r.call(A.editor, 'POST', id, '/branches', { name: 'higher-limit' })
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  const branch: string = made.body.id ?? made.body.project?.id ?? made.body.branch?.id
  const [copy] = StudioTests.parse(await ok(call(branch, 'GET', ''))).sets
  expect(copy).toMatchObject({ allWithRelease: true })
  expect(await withRelease(branch, copy!.id)).toMatchObject({ open: 2, last: null })
})

test('a set of real runs has nothing to turn on, and a rule, an agent that is gone and a switch that is off have their own answers', async () => {
  const id = await r.approved()
  const runs = await withRealRuns((who, method, rest, body) => call(id, method, rest, body, A[who]), [row(1), row(2), row(3)])
  expect(await withRelease(id, runs)).toEqual({ ready: 3, locked: 0, open: 3, noRoom: 0, notThere: 0, ifAll: null, times: 3, inAll: 3, last: null })
  expect(await say(id, runs, true).then(({ status, body }) => [status, body.error.code, body.error.details])).toEqual([400, 'validation_failed', { field: 'allWithRelease' }])
  expect(refusal(await say(id, runs, false))).toEqual([200, undefined, null])
  // what came out of a real run stands at it too
  const order = await ordered(id)
  await answer(id, order, [`row-${idOf(2)}`])
  expect((await casesOf(id, runs)).map(({ lastTests }) => lastTests?.passed)).toEqual([3, 2, 3])

  const rule = await take(id, [kase(7, { tests: { kind: 'rule', id: 'refund-allowed' }, input: { amount: '10.00', status: 'paid' }, said: [{ decision: { allowed: true }, day: null, times: 1 }], right: { allowed: true }, day: null })], 'Of the rule')
  expect(await withRelease(id, rule)).toMatchObject({ ready: 1, locked: 0, open: 0, ifAll: { open: 1, noRoom: 0 } })
  await ok(say(id, rule, true))
  expect((await ordered(id)).locked).toHaveLength(4)

  // without the switch nobody turns it on. What is on goes on, and can be turned off
  const { flags } = r.m.w.deps
  const isEnabled = flags.isEnabled.bind(flags)
  flags.isEnabled = ((key, who) => key !== FLAG && isEnabled(key, who)) as typeof isEnabled
  try {
    expect(refusal(await say(id, rule, true))[1]).toBe('feature_disabled')
    expect(await withRelease(id, rule)).toMatchObject({ open: 1 })
    expect((await say(id, rule, false)).status).toBe(200)
  } finally {
    flags.isEnabled = isEnabled
  }
  expect(await withRelease(id, rule)).toMatchObject({ open: 0 })

  // an agent that the newest version does not have any more: nothing of its set can run, and it takes no room of the others
  const agent = await take(id, [kase(8, { tests: { kind: 'agent', id: 'letter-reader' }, said: [{ decision: { amount: '8.00' }, day: null, times: 1 }], right: { amount: '8.00' }, day: null })], 'Of the agent')
  await ok(say(id, agent, true))
  expect(await withRelease(id, agent)).toMatchObject({ ready: 1, open: 1, notThere: 0, inAll: 4 })
  const { version } = await r.files(id)
  await ok(r.call(A.editor, 'POST', id, '/versions', { base: version, message: 'Without the agent', files: [], deleted: ['agents/letter-reader.yaml'] }))
  expect(await withRelease(id, agent)).toMatchObject({ ready: 1, open: 0, noRoom: 0, notThere: 1, ifAll: { open: 0, noRoom: 0 }, inAll: 3 })
})

test('a set with more cases than one run has room for: what does not run is counted wherever the cases are named, and the locked ones and the others keep their place', async () => {
  const id = await r.approved()
  const many = L.releaseCases + 100
  const large = await take(id, Array.from({ length: many }, (_, n) => kase(n + 1, { locked: n < 10 })))
  const small = await take(id, Array.from({ length: 20 }, (_, n) => kase(n + 1, { input: { invoiceId: `SMALL-${n}`, letter: 'x' } })), 'A small one')
  expect(await withRelease(id, large)).toMatchObject({ ready: many, locked: 10, open: 0, noRoom: 0, ifAll: { open: L.releaseCases - 10, noRoom: 100 } })
  await ok(say(id, large, true))
  await ok(say(id, small, true))
  const [ofLarge, ofSmall] = [await withRelease(id, large), await withRelease(id, small)]
  expect(ofSmall).toMatchObject({ open: 20, noRoom: 0, inAll: L.releaseCases })
  expect(ofLarge).toMatchObject({ locked: 10, open: L.releaseCases - 30, noRoom: many - 10 - (L.releaseCases - 30), inAll: L.releaseCases })
  expect((await r.page(id)).tests.noRoom).toBe(ofLarge.noRoom)
  const files = StudioTestFiles.parse(await ok(call(id, 'GET', '/files?part=release')))
  expect([files.tests.length, files.noRoom]).toEqual([L.releaseCases, ofLarge.noRoom])

  const order = await ordered(id)
  expect(order.locked).toEqual(files.tests)
  await answer(id, order, (order.locked as PackageTest[]).slice(100, 400).map((one) => one.id))
  const { report, tests } = await r.page(id)
  expect(report!.counts).toMatchObject({ locked: 10, rows: L.releaseCases - 10 })
  expect([report!.more, tests.noRoom]).toEqual([true, ofLarge.noRoom])
  // the ones that had no room say so by having nothing
  const { last } = await withRelease(id, large)
  expect(last).toMatchObject({ cases: L.releaseCases - 30 })
  expect(last!.passed + (await withRelease(id, small)).last!.passed).toBe(L.releaseCases - 10 - 300)
})
