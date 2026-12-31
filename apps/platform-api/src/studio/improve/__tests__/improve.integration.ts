/**
 * An agent gets better from what went wrong in its real work (QUA-5), on Studio's side: a look at what goes wrong, a change that is tried, and what a
 * person says to it. The Runtime is made up here; `real-runtime.integration.ts` has the true one. Run by `bun run test:platform studio/improve` with
 * TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CAUSES, CHANGE_LIMITS, type GroupsReport, IMPROVE_LIMITS, type ImproveReport, type ImproveState, ImproveStateSchema, type ProposedEdit, type TriedRun, type Way, type WrongGroup } from '@nexgile/agent-spec/improve'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { STUDIO_IMPROVE_LIMITS as L, STUDIO_WRONG_CAUSES, StudioImproveChange, StudioImproveChangeLook, StudioImprove, StudioImproveDecision, StudioWrongLook, type StudioFileInput } from '@nexgile/platform-client'
import type { ExportPartContext } from '../../../privacy/index.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { judgesWorld, type JudgesWorld } from '../../judges/__tests__/judges-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { reportOf } from '../../releases/__tests__/releases-world.ts'
import { REAL_AREA, TEST_AREA, type MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'
import { TRIES, WAITS_MS } from '../../runtimes/orders.ts'
import { IMPROVE_DECISIONS_FILE, improveDecisionsPart, MY_IMPROVE_DECISIONS_FILE, myImproveDecisionsPart } from '../privacy.ts'

setDefaultTimeout(60_000)

const HELPDESK = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1/helpdesk')
/** An agent that answers people about invoices and returns, and books refunds. */
const helpdesk = (): StudioFileInput[] =>
  readdirSync(HELPDESK, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => join(item.parentPath, item.name))
    .map((path) => ({ path: path.slice(HELPDESK.length + 1).replaceAll('\\', '/'), content: readFileSync(path, 'utf8') }))
const AGENT = 'agents/refunds.yaml'

type Groups = Extract<StudioLinkOrder, { do: 'groups' }>
type Improve = Extract<StudioLinkOrder, { do: 'improve' }>
let j: JudgesWorld
let A: JudgesWorld['A']
let org: string
let runtime: MadeUpRuntime
let project: string
beforeAll(async () => {
  j = await judgesWorld('improve')
  ;({ A } = j)
  org = j.m.c.orgA.id
  runtime = await j.runtime('Help desk machine', {
    link: 11, areas: [{ ...REAL_AREA, active: [{ package: 'helpdesk', version: '1.0.0', digest: 'a'.repeat(64) }] }, { ...TEST_AREA, improves: [REAL_AREA.id] }],
  })
})
beforeEach(async () => {
  j.m.w.clock.now += 61_000
  // what the test before left open is nobody's any more
  await j.m.w.t.admin`update studio_runtime_orders set state = 'stopped', taken_until = null, ended_at = now() where org_id = ${org} and state in ('waiting', 'taken')`
  await runtime.news()
  project = await j.project(helpdesk())
})
afterAll(async () => {
  closePackageReading()
  await j?.m.w.deps.studioLink.close()
  await j?.m.w.close()
})

const at = (rest = '', id = project) => `/projects/${id}/improve${rest}`
const page = async (who = A.viewer, id = project) => StudioImprove.parse(await j.ok(who, 'GET', at('', id)))
const wanted = (over: object = {}) => ({ runtimeId: runtime.id, area: REAL_AREA.id, days: 14, usd: '1.50', ...over })
const startLook = async (over: object = {}, who = A.editor) => StudioWrongLook.parse(await j.ok(who, 'POST', at('/looks'), wanted(over), 201))
const taken = async <O extends StudioLinkOrder>(): Promise<O> => (await j.taken(runtime)) as unknown as O
const conflict = async (reason: string, who: Person, method: string, rest: string, body?: object) => {
  const error = await j.refused(who, method, rest, body, 409, 'conflict')
  expect([rest, error.details?.reason, error.message]).toEqual([rest, reason, expect.stringMatching(/\w+ \w+.*\.$/)])
}

const NONE = { low_score: 0, mark: 0, repair: 0, said_no: 0, test: 0, error: 0, asked_again: 0, handed_over: 0 }
const group = (name: string, over: Partial<WrongGroup> = {}): WrongGroup => ({
  id: crypto.randomUUID(), name, cause: 'instructions', cases: 14, from: { ...NONE, low_score: 14 }, agent: 'refunds', since: { version: '1.0.0', isNew: true }, last: '2026-12-27', ...over,
})
const found = (groups: WrongGroup[], over: Partial<GroupsReport> = {}): { result: GroupsReport } => ({
  result: { end: 'all', looked: { ...NONE, low_score: 38, test: 3 }, groups, alone: 4, waiting: 0, unreadable: 1, costUsd: '0.08', model: 'careful-1', ...over },
})
/** A look that found these groups. */
async function looked(...groups: WrongGroup[]): Promise<string> {
  const { id } = await startLook()
  await taken()
  expect((await runtime.answer(id, found(groups))).status).toBe(200)
  return id
}

const run = (isGood: boolean, usd = '0.01'): TriedRun => ({ result: isGood ? 'good' : 'not_good', usd, ms: 900 })
const SAY: ProposedEdit = { do: 'say', agent: 'refunds', text: 'Ask which device it is about before you look anything up.' }
const way = (over: Partial<Way> = {}): Way => ({ edits: [SAY], missing: null, why: '12 of 14 cases name the device only later.', left: null, runs: [run(true), run(true)], ...over })
/** Two cases of the group, one way that repaired both, and one test of the package. */
const tried = (over: Partial<ImproveState> = {}): ImproveState => ({
  cases: [crypto.randomUUID(), crypto.randomUUID()], before: [run(false), run(false)], ways: [way()], best: 0,
  tests: [{ id: 'says-where-it-stands', title: 'Says where it stands', of: 'package', before: [run(true)], after: [run(true)], why: null }], testsOf: 1, spentUsd: '0.4', ...over,
})
const over = (state = tried(), end: ImproveReport['end'] = 'all'): { result: ImproveReport } => ({ result: { end, state, models: { writer: 'careful-1', main: 'careful-1' } } })
const ordered = (look: string, of: WrongGroup, more: object = {}) => ({ lookId: look, group: of.id, version: 1, usd: '2.50', ways: 3, ...more })
const begin = async (look: string, of: WrongGroup, more: object = {}, who = A.editor) => StudioImproveChange.parse(await j.ok(who, 'POST', at('/changes'), ordered(look, of, more), 201))
const lookAt = async (id: string, who = A.viewer) => StudioImproveChangeLook.parse(await j.ok(who, 'GET', at(`/changes/${id}`)))
/** A change that was tried and is over. */
async function changed(look: string, of: WrongGroup, state = tried(), more: object = {}): Promise<{ id: string; order: Improve }> {
  const { id } = await begin(look, of, more)
  const order = await taken<Improve>()
  expect((await runtime.answer(id, over(state))).status).toBe(200)
  return { id, order }
}
const take = async (id: string, newestVersion = 1, who = A.editor) => StudioImproveDecision.parse(await j.ok(who, 'POST', at(`/changes/${id}/take`), { newestVersion }))
const refuse = async (id: string, why: string, who = A.editor) => StudioImproveDecision.parse(await j.ok(who, 'POST', at(`/changes/${id}/refuse`), { why }))
const tell = (id: string, body: object) => runtime.send('POST', `/orders/${id}/progress`, JSON.stringify(body))
const audited = async (action: string) => (await j.m.w.t.admin`select details from audit_events where org_id = ${org} and (target_id = ${project} or details->>'projectId' = ${project}) and action = ${action} order by id`).map(({ details }: Record<string, any>) => details)

test('the limits and the words of Studio are those of the format', () => {
  expect(L).toMatchObject({ days: IMPROVE_LIMITS.days, ways: IMPROVE_LIMITS.ways, usd: IMPROVE_LIMITS.usd, edits: CHANGE_LIMITS.edits })
  expect(L.why).toBeLessThanOrEqual(IMPROVE_LIMITS.whyChars)
  expect([...STUDIO_WRONG_CAUSES]).toEqual([...CAUSES])
})

test('the page of the Runtimes has nothing of it, and still opens', async () => {
  const { runtimes } = await j.ok(A.viewer, 'GET', '/runtimes')
  expect(runtimes).toMatchObject([{ id: runtime.id, areas: [{ id: REAL_AREA.id }, { id: TEST_AREA.id }] }])
  expect(JSON.stringify(runtimes)).not.toContain('improves')
})

describe('a look at what goes wrong', () => {
  test('is an order for the area for tests, tells how far it is, and leaves the groups', async () => {
    expect(await page()).toMatchObject({
      package: 'helpdesk', places: [{ runtimeId: runtime.id, name: 'Help desk machine', area: REAL_AREA.id, testArea: TEST_AREA.id, isThere: true, hasPackage: true }], now: null, look: null, changes: [], decisions: [], newestVersion: 1,
    })
    const look = await startLook()
    expect(look).toMatchObject({ runtime: { id: runtime.id }, area: REAL_AREA.id, testArea: TEST_AREA.id, days: 14, usd: '1.5', costUsd: '0', state: 'waiting', progress: null, report: null, message: null, startedBy: { id: A.editor.userId } })
    const order = await taken<Groups>()
    expect(order).toEqual({ do: 'groups', id: look.id, link: 11, area: TEST_AREA.id, from: REAL_AREA.id, groups: { package: 'helpdesk', days: 14, usd: '1.50', tests: [] } })
    expect((await tell(look.id, { groups: { looked: 10, of: 41 }, spentUsd: '0.03' })).status).toBe(200)
    // an older message that arrives later
    await tell(look.id, { groups: { looked: 5, of: 41 }, spentUsd: '0.01' })
    expect((await page()).now).toMatchObject({ state: 'running', progress: { looked: 10, of: 41 }, costUsd: '0.03' })

    const groups = [group('Mac steps for Windows users'), group('No document about returns from abroad', { cause: 'document', cases: 9, since: null })]
    await runtime.answer(look.id, found(groups))
    const done = await page()
    expect(done.now).toBeNull()
    expect(done.look).toMatchObject({ id: look.id, state: 'done', costUsd: '0.08', report: { end: 'all', looked: { low_score: 38, test: 3 }, alone: 4, waiting: 0, unreadable: 1 } })
    // this Runtime says no days, so nothing is a finding
    expect(done.look!.report!.groups).toEqual(groups.map((one) => ({ ...one, findingId: null })))
    expect(await audited('studio.runtime.ordered')).toEqual([{ kind: 'groups', orderId: look.id, projectId: project, version: 1 }])
  })

  test('has the tests that failed in the newest report, each with why, and none that could not run or is not there any more', async () => {
    const files = new Map(helpdesk().map(({ path, content }) => [path, new TextEncoder().encode(content)]))
    const report = await reportOf(files, { at: new Date(j.m.w.clock.now - 3_600_000), failed: ['large-refund-refused', 'says-where-it-stands'] })
    await j.ok(A.editor, 'POST', `/projects/${project}/test-reports`, { content: Buffer.from(report).toString('base64') }, 201)
    await j.ok(A.editor, 'POST', `/projects/${project}/versions`, { base: 1, message: 'One test less', files: [], deleted: ['tests/says-where-it-stands.yaml'] })
    await startLook()
    const { groups } = await taken<Groups>()
    expect(groups.tests).toEqual([{ id: 'large-refund-refused', title: expect.any(String), why: 'large-refund-refused ended as "refused", and "booked" was expected.' }])
  })

  test('goes on with what it has cost when another program takes it, and fails after three', async () => {
    const look = await startLook()
    await taken()
    await tell(look.id, { groups: { looked: 20, of: 41 }, spentUsd: '0.05' })
    const given: Groups[] = []
    for (let i = 0; i < 200 && (await page()).now?.state !== 'failed'; i++) {
      j.m.w.clock.now += 5 * 60_000
      await watchRuntimes(j.m.w.t.db, j.m.w.clock.now)
      given.push(...((await runtime.news()).orders as Groups[]))
    }
    expect(given.map(({ id, groups }) => [id, groups.spentUsd])).toEqual(Array.from({ length: TRIES - 1 }, () => [look.id, '0.05']))
    expect((await page()).now).toMatchObject({ state: 'failed', costUsd: '0.05', message: expect.stringContaining('again and again') })
  })

  test('that nobody takes, that cannot be done or that nobody can read says why, and the look before stays', async () => {
    const first = await looked(group('Forgets the number'))
    const second = await startLook()
    j.m.w.clock.now += WAITS_MS + 1_000
    await watchRuntimes(j.m.w.t.db, j.m.w.clock.now)
    expect(await page()).toMatchObject({ now: { id: second.id, state: 'failed', message: expect.stringContaining('within 15 minutes') }, look: { id: first } })
    await runtime.news()
    const third = await startLook()
    await taken()
    await runtime.answer(third.id, { failed: 'could_not_run', message: 'The setting "improvesIn" of the area "finance" does not name this area any more.' })
    expect((await page()).now).toMatchObject({ id: third.id, state: 'failed', message: 'The setting "improvesIn" of the area "finance" does not name this area any more.' })
    const fourth = await startLook()
    await taken()
    await runtime.answer(fourth.id, { result: { groups: 'many' } })
    expect(await page()).toMatchObject({ now: { id: fourth.id, state: 'failed', message: expect.stringContaining('Studio cannot read') }, look: { id: first } })
  })

  test('is one at a time, also when two people press together, and either of them stops it', async () => {
    const both = await Promise.all([A.editor, A.admin].map((who) => j.call(who, 'POST', at('/looks'), wanted())))
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409])
    const { now } = await page()
    await conflict('under_way', A.editor, 'POST', at('/looks'), wanted())
    await j.refused(A.viewer, 'POST', at(`/orders/${now!.id}/stop`), undefined, 403, 'forbidden')
    await j.ok(A.owner, 'POST', at(`/orders/${now!.id}/stop`), undefined, 204)
    expect((await page()).now).toMatchObject({ state: 'stopped', report: null })
    // once more changes nothing, and what arrives after it is kept nowhere
    await j.ok(A.owner, 'POST', at(`/orders/${now!.id}/stop`), undefined, 204)
    await runtime.answer(now!.id, found([group('Too late')]))
    expect((await page()).look).toBeNull()
    const stopped = await j.m.w.t.admin`select details from audit_events where org_id = ${org} and action = 'studio.runtime.order_stopped' and details->>'orderId' = ${now!.id}`
    expect(stopped).toHaveLength(1)
    // an order of another project, and one that is no look
    const other = await j.project(helpdesk())
    const elsewhere = StudioWrongLook.parse(await j.ok(A.editor, 'POST', at('/looks', other), wanted(), 201))
    await j.refused(A.editor, 'POST', at(`/orders/${elsewhere.id}/stop`), undefined, 404, 'not_found')
  })

  test('needs an area that allows it, and a package with a name', async () => {
    await conflict('not_allowed', A.editor, 'POST', at('/looks'), wanted({ area: 'sales' }))
    const other = await j.runtime('Says nothing', { link: 11 })
    await conflict('not_allowed', A.editor, 'POST', at('/looks'), wanted({ runtimeId: other.id }))
    // one that is not a test area cannot be the place of a trial, whatever it says
    const odd = await j.runtime('Odd one', { link: 11, areas: [{ ...REAL_AREA, improves: [REAL_AREA.id] }] })
    expect((await page()).places.map(({ runtimeId }) => runtimeId)).toEqual([runtime.id])
    await conflict('not_allowed', A.editor, 'POST', at('/looks'), wanted({ runtimeId: odd.id }))
    const head = helpdesk().find(({ path }) => path === 'agent-package.yaml')!
    await j.ok(A.editor, 'POST', `/projects/${project}/versions`, { base: 1, message: 'No name', files: [{ path: head.path, content: head.content.replace('name: helpdesk\n', '') }], deleted: [] })
    expect(await page()).toMatchObject({ package: null, places: [{ hasPackage: false }] })
    await conflict('no_package', A.editor, 'POST', at('/looks'), wanted())
    for (const wrong of [{ usd: '0' }, { usd: '500.01' }, { usd: '1e2' }, { days: 0 }, { days: 91 }, { area: 'Finance!' }, { more: true }]) await j.refused(A.editor, 'POST', at('/looks'), wanted(wrong), 400, 'validation_failed')
  })
})

describe('a change for a group', () => {
  test('is tried, tells what is known, and is shown with the files before and after', async () => {
    const mac = group('Mac steps for Windows users')
    const look = await looked(mac)
    const change = await begin(look, mac)
    expect(change).toMatchObject({ version: 1, group: { id: mac.id, name: mac.name, cause: 'instructions', cases: 14 }, ways: 3, isOwn: false, usd: '2.5', costUsd: '0', state: 'waiting', ended: null, verdict: null, decision: null, area: REAL_AREA.id })
    expect(await taken<Improve>()).toEqual({ do: 'improve', id: change.id, link: 11, area: TEST_AREA.id, from: REAL_AREA.id, improve: { package: 'helpdesk', group: mac.id, ways: 3, usd: '2.50', refused: [], others: [] } })
    expect((await runtime.package(change.id)).status).toBe(200)
    expect(await lookAt(change.id)).toMatchObject({ change: { state: 'running' }, tried: null, files: null, decision: null, isOutdated: false })

    const half = tried({ ways: [way({ runs: [run(true)] })], best: null, tests: [], testsOf: 0, spentUsd: '0.2' })
    expect((await tell(change.id, { improve: half })).status).toBe(200)
    const running = await lookAt(change.id)
    expect(running).toMatchObject({ change: { state: 'running', costUsd: '0.2' }, files: null })
    expect(ImproveStateSchema.parse(running.tried)).toEqual(half)
    // before it is over nobody can say anything to it
    await conflict('under_way', A.editor, 'POST', at(`/changes/${change.id}/take`), { newestVersion: 1 })
    await conflict('under_way', A.editor, 'POST', at(`/changes/${change.id}/refuse`), { why: 'No.' })

    const state = tried()
    await runtime.answer(change.id, over(state))
    const done = await lookAt(change.id)
    expect(done).toMatchObject({ change: { state: 'done', ended: 'all', verdict: 'better', costUsd: '0.4' }, models: { writer: 'careful-1' }, isOutdated: false, newestVersion: 1 })
    expect(ImproveStateSchema.parse(done.tried)).toEqual(state)
    expect(done.files!.map(({ path }) => path)).toEqual([AGENT])
    const { before, after } = done.files![0]!
    expect(before).toBe(helpdesk().find(({ path }) => path === AGENT)!.content)
    // only the sentence is new, and what somebody wrote stands as it stood
    expect(after.split('\n').filter((line) => !before.includes(line)).map((line) => line.trim())).toEqual([SAY.text])
    expect((await page()).changes).toEqual([done.change])
    // neither what was tried nor the name of the group stands anywhere in clear
    const [row] = await j.m.w.t.admin`select i.about_encrypted, i.state_encrypted, o.answer_encrypted, o.order_encrypted from studio_improvements i join studio_runtime_orders o on o.id = i.id where i.id = ${change.id}`
    expect(row!.state_encrypted).toBeNull()
    expect(Buffer.concat([row!.about_encrypted, row!.answer_encrypted, row!.order_encrypted]).toString('latin1')).not.toMatch(/Mac steps|which device/)
  })

  test('becomes a version of the project when a person takes it over, and nothing else happens by itself', async () => {
    const mac = group('Mac steps for Windows users')
    const { id } = await changed(await looked(mac), mac)
    expect((await j.files(project)).version).toBe(1)
    await j.refused(A.viewer, 'POST', at(`/changes/${id}/take`), { newestVersion: 1 }, 403, 'forbidden')
    await conflict('changed', A.editor, 'POST', at(`/changes/${id}/take`), { newestVersion: 2 })
    const decision = await take(id)
    expect(decision).toMatchObject({ changeId: id, decision: 'taken', version: 2, edits: [SAY], missing: null, reason: null, group: { id: mac.id }, by: { id: A.editor.userId } })
    const { version, files } = await j.files(project)
    expect(version).toBe(2)
    expect(files.get(AGENT)).toContain(SAY.text)
    const versions = await j.ok(A.viewer, 'GET', `/projects/${project}/versions`)
    expect(versions.versions[0]).toMatchObject({ version: 2, madeBy: 'assistant', message: 'Better after real work: Mac steps for Windows users' })
    expect(await audited('studio.improvement.taken')).toEqual([{ changeId: id, version: 2, verdict: 'better' }])
    // pressing twice makes no second version, and the page shows what it was beside what it became
    expect((await take(id, 2)).id).toBe(decision.id)
    expect((await j.files(project)).version).toBe(2)
    await conflict('taken', A.editor, 'POST', at(`/changes/${id}/refuse`), { why: 'After all not.' })
    await conflict('taken', A.editor, 'DELETE', at(`/decisions/${decision.id}`))
    expect(await lookAt(id)).toMatchObject({ change: { decision: 'taken' }, decision: { version: 2 }, isOutdated: false, files: [{ path: AGENT }] })
    // it is a version like any other: no release was asked for, and none is there
    expect((await j.ok(A.viewer, 'GET', `/projects/${project}/releases`)).releases).toEqual([])
    // two people at the same moment
    const again = await changed(await looked(mac), mac, tried(), { version: 2 })
    await j.m.w.t.admin`update studio_improvements set verdict = 'same' where id = ${again.id}`
    const other = group('Forgets the number')
    const last = await changed(await looked(mac, other), other, tried({ ways: [way({ edits: [{ do: 'know', agent: 'refunds', what: 'object:refund' }, { do: 'limit', agent: 'refunds', limit: 'max_model_calls', to: 20 }] })] }), { version: 2 })
    expect(await lookAt(last.id)).toMatchObject({ files: null, isOutdated: true })
    await conflict('outdated', A.editor, 'POST', at(`/changes/${last.id}/take`), { newestVersion: 2 })
  })

  test('can tell an agent of an object of the package, and raise a limit of a step', async () => {
    const of = group('Does not know the invoice', { cause: 'limit' })
    const without = helpdesk().find(({ path }) => path === AGENT)!.content.replace('knows: [object:invoice]\n', '')
    await j.ok(A.editor, 'POST', `/projects/${project}/versions`, { base: 1, message: 'Knows nothing', files: [{ path: AGENT, content: without }], deleted: [] })
    const { id } = await changed(await looked(of), of, tried({ ways: [way({ edits: [{ do: 'know', agent: 'refunds', what: 'object:invoice' }, { do: 'limit', agent: 'refunds', limit: 'max_model_calls', to: 20 }] })] }), { version: 2 })
    expect((await lookAt(id)).files).toMatchObject([{ path: AGENT, before: without }])
    await take(id, 2)
    const text = (await j.files(project)).files.get(AGENT)!
    expect(text).toMatch(/knows:\s*(?:\[object:invoice\]|\n\s*- object:invoice)/)
    expect(text).toContain('max_model_calls: 20')
  })

  test('that somebody refused goes with the next ten orders, that of the same group first, until it is allowed again', async () => {
    const [mac, other] = [group('Mac steps for Windows users'), group('Forgets the number')]
    const look = await looked(mac, other)
    const no: ProposedEdit = { do: 'say', agent: 'refunds', text: 'Always answer with the steps for a Mac.' }
    const elsewhere = await changed(look, other, tried({ ways: [way({ edits: [no] })] }))
    await refuse(elsewhere.id, 'Half of our people have Windows.')
    const { id } = await changed(look, mac)
    await j.refused(A.viewer, 'POST', at(`/changes/${id}/refuse`), { why: 'No.' }, 403, 'forbidden')
    for (const why of ['', '   ', 'x'.repeat(L.why + 1), 'turn\u202Earound']) await j.refused(A.editor, 'POST', at(`/changes/${id}/refuse`), { why }, 400, 'validation_failed')
    const said = await refuse(id, '  We sell no device.  ')
    expect(said).toMatchObject({ decision: 'refused', reason: 'We sell no device.', edits: [SAY], version: null })
    expect((await refuse(id, 'We sell no device.')).id).toBe(said.id)
    for (const who of [A.editor, A.admin]) await conflict('refused', who, 'POST', at(`/changes/${id}/refuse`), { why: who === A.editor ? 'Once more.' : 'We sell no device.' })
    await conflict('refused', A.editor, 'POST', at(`/changes/${id}/take`), { newestVersion: 1 })
    expect(await audited('studio.improvement.refused')).toEqual([{ changeId: elsewhere.id }, { changeId: id }])

    for (let round = 0; round < 10; round++) {
      j.m.w.clock.now += 61_000
      const { order } = await changed(look, mac, tried({ ways: [way({ left: 'refused_before', runs: [] })], best: null, before: [], tests: [], testsOf: 0 }))
      expect(order.improve.refused).toEqual([{ edits: [SAY], why: 'We sell no device.' }, { edits: [no], why: 'Half of our people have Windows.' }])
    }
    // what is deleted after 30 days takes the refusal with it neither
    await j.m.w.t.admin`delete from studio_runtime_orders where project_id = ${project} and kind = 'improve'`
    expect((await page()).decisions.map(({ reason }) => reason)).toEqual(['We sell no device.', 'Half of our people have Windows.'])
    await j.refused(A.viewer, 'DELETE', at(`/decisions/${said.id}`), undefined, 403, 'forbidden')
    await j.ok(A.admin, 'DELETE', at(`/decisions/${said.id}`), undefined, 204)
    await j.refused(A.admin, 'DELETE', at(`/decisions/${said.id}`), undefined, 404, 'not_found')
    expect(await audited('studio.improvement.allowed')).toEqual([{ decisionId: said.id }])
    j.m.w.clock.now += 61_000
    expect((await changed(look, mac)).order.improve.refused).toEqual([{ edits: [no], why: 'Half of our people have Windows.' }])
  })

  test('that wants a document changes nothing, and a no to it is only for its own group', async () => {
    const [abroad, other] = [group('Returns from abroad', { cause: 'document' }), group('Forgets the number')]
    const look = await looked(abroad, other)
    const missing = { kind: 'document', what: 'Who pays the way back from another country' } as const
    const asks = tried({ ways: [way({ edits: null, missing, runs: [] })], best: 0, tests: [], testsOf: 0 })
    const { id } = await changed(look, abroad, asks)
    expect(await lookAt(id)).toMatchObject({ files: null, isOutdated: false, change: { verdict: 'missing' } })
    expect((await lookAt(id)).change).toMatchObject({ ended: 'all', verdict: 'missing' })
    await conflict('missing', A.editor, 'POST', at(`/changes/${id}/take`), { newestVersion: 1 })
    expect(await refuse(id, 'We send nothing abroad.')).toMatchObject({ edits: null, missing })
    j.m.w.clock.now += 61_000
    expect((await changed(look, abroad, asks)).order.improve.refused).toEqual([{ edits: null, missing, why: 'We send nothing abroad.' }])
    expect((await changed(look, other)).order.improve.refused).toEqual([])
  })

  test('is tried with the groups that an earlier one has repaired, and with what a person has written themselves', async () => {
    const [mac, other] = [group('Mac steps for Windows users'), group('Forgets the number')]
    const look = await looked(mac, other)
    const first = await changed(look, mac)
    await take(first.id)
    const own: ProposedEdit[] = [{ do: 'example', agent: 'refunds', asked: 'My laptop is broken.', answer: 'Is it a Mac or a Windows laptop?' }]
    const { id, order } = await changed(look, other, tried({ ways: [way({ edits: own })] }), { version: 2, own })
    expect(order.improve).toMatchObject({ others: [mac.id], ways: 1, own, refused: [] })
    expect((await lookAt(id)).change).toMatchObject({ isOwn: true, ways: 1 })
    await take(id, 2)
    // a person wrote it, so it is theirs
    expect((await j.ok(A.viewer, 'GET', `/projects/${project}/versions`)).versions[0]).toMatchObject({ version: 3, madeBy: 'person', author: { id: A.editor.userId } })
    // for its own group it is no other one
    j.m.w.clock.now += 61_000
    expect((await changed(look, mac, tried(), { version: 3 })).order.improve.others).toEqual([other.id])
    for (const wrong of [[], [{ do: 'delete', agent: 'refunds' }], [{ do: 'say', agent: 'refunds', text: '' }], [{ ...SAY, agent: '../x' }], Array.from({ length: 6 }, () => SAY)]) {
      await j.refused(A.editor, 'POST', at('/changes'), ordered(look, mac, { own: wrong }), 400, 'validation_failed')
    }
  })

  test('goes on where another program stopped, with everything that was paid for', async () => {
    const mac = group('Mac steps for Windows users')
    const change = await begin(await looked(mac), mac)
    await taken()
    const half = tried({ ways: [way({ runs: [run(true)] })], best: null, tests: [], testsOf: 0, spentUsd: '0.2' })
    await tell(change.id, { improve: half })
    // an older message that arrives later
    await tell(change.id, { improve: tried({ ways: null, best: null, before: [], tests: [], testsOf: 0, spentUsd: '0.1' }) })
    let again: Improve | undefined
    for (let i = 0; i < 40 && !again; i++) {
      j.m.w.clock.now += 60_000
      await watchRuntimes(j.m.w.t.db, j.m.w.clock.now)
      again = (await runtime.news()).orders[0] as Improve | undefined
    }
    expect(again).toMatchObject({ id: change.id, improve: { state: half } })
    await runtime.answer(change.id, over())
    expect((await lookAt(change.id)).change).toMatchObject({ state: 'done', verdict: 'better' })
  })

  test('that is not complete, or that makes a test worse, says so', async () => {
    const mac = group('Mac steps for Windows users')
    const look = await looked(mac)
    const money = await begin(look, mac)
    await taken()
    await runtime.answer(money.id, over(tried({ tests: [], testsOf: 3 }), 'money'))
    expect((await lookAt(money.id)).change).toMatchObject({ state: 'done', ended: 'money', verdict: 'unknown' })
    const worse = await changed(look, mac, tried({ tests: [{ id: 'large-refund-refused', title: 'Refuses a large refund', of: 'package', before: [run(true)], after: [run(false), run(false), run(false)], why: 'It booked it.' }] }))
    expect((await lookAt(worse.id)).change.verdict).toBe('worse')
    const nothing = await changed(look, mac, tried({ ways: [], best: null, before: [], tests: [], testsOf: 0 }))
    await conflict('nothing_proposed', A.editor, 'POST', at(`/changes/${nothing.id}/take`), { newestVersion: 1 })
    await conflict('nothing_proposed', A.editor, 'POST', at(`/changes/${nothing.id}/refuse`), { why: 'No.' })
    // the page has the newest of the group alone
    expect((await page()).changes.map(({ id }) => id)).toEqual([nothing.id])
    expect((await lookAt(worse.id)).change.id).toBe(worse.id)
  })

  test('is one at a time for a group, and stops', async () => {
    const [mac, other] = [group('Mac steps for Windows users'), group('Forgets the number')]
    const look = await looked(mac, other)
    const both = await Promise.all([A.editor, A.admin].map((who) => j.call(who, 'POST', at('/changes'), ordered(look, mac))))
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409])
    await conflict('under_way', A.editor, 'POST', at('/changes'), ordered(look, mac))
    const second = await begin(look, other)
    await j.ok(A.editor, 'POST', at(`/orders/${second.id}/stop`), undefined, 204)
    expect((await lookAt(second.id)).change).toMatchObject({ state: 'stopped', message: null })
    await conflict('nothing_proposed', A.editor, 'POST', at(`/changes/${second.id}/take`), { newestVersion: 1 })
    // a group that is not in the look, a look that is not there, a version that is not there
    await j.refused(A.editor, 'POST', at('/changes'), ordered(look, group('Not there')), 404, 'not_found')
    await j.refused(A.editor, 'POST', at('/changes'), ordered(crypto.randomUUID(), mac), 404, 'not_found')
    await j.refused(A.editor, 'POST', at('/changes'), ordered(look, other, { version: 9 }), 404, 'not_found')
  })
})

describe('who sees and does what', () => {
  test('another organisation sees nothing, and who only reads starts nothing', async () => {
    const mac = group('Mac steps for Windows users')
    const look = await looked(mac)
    const { id } = await changed(look, mac)
    const said = await refuse(id, 'We sell no device.')
    const grace = j.m.c.members.B.owner
    const every: Array<[string, string, object?]> = [
      ['GET', at()], ['POST', at('/looks'), wanted()], ['POST', at('/changes'), ordered(look, mac)], ['GET', at(`/changes/${id}`)], ['POST', at(`/orders/${id}/stop`)], ['POST', at(`/changes/${id}/take`), { newestVersion: 1 }],
      ['POST', at(`/changes/${id}/refuse`), { why: 'No.' }], ['DELETE', at(`/decisions/${said.id}`)],
    ]
    for (const [method, path, body] of every) {
      for (const orgId of [org, j.m.c.orgB.id]) {
        const answer = await j.call(grace, method, path, body, orgId)
        expect([path, answer.status, answer.text.includes(mac.name)]).toEqual([path, 404, false])
      }
      if (method !== 'GET') await j.refused(A.viewer, method, path, body, 403, 'forbidden')
    }
    expect((await page()).decisions).toHaveLength(1)
  })

  test('the exports have what people said, with the title of a project only for who sees it', async () => {
    const mac = group('Mac steps for Windows users')
    const { id } = await changed(await looked(mac), mac)
    await refuse(id, 'We sell no device.', A.admin)
    const decrypt: Parameters<typeof improveDecisionsPart>[0] = (tx, ctx, value) => j.m.w.deps.keys.decryptForOrg(tx, ctx, value)
    const files: Record<string, any> = {}
    const run = (part: (ctx: ExportPartContext) => Promise<void>, over: object) =>
      part({
        db: j.m.w.t.db, orgId: org, signal: new AbortController().signal, count: () => {}, ...over,
        archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value), async addStream(name: string, stream: ReadableStream<Uint8Array>) { files[name] = await new Response(stream).text() } },
      } as unknown as ExportPartContext)
    await run(improveDecisionsPart(decrypt), { userId: A.owner.userId })
    const lines = (files[IMPROVE_DECISIONS_FILE] as string).trim().split('\n').map((line) => JSON.parse(line))
    expect(lines.find(({ projectId }) => projectId === project)).toMatchObject({ area: REAL_AREA.id, decision: 'refused', reason: 'We sell no device.', edits: [SAY], group: { name: mac.name }, by: A.admin.userId })
    const mine = async (who: Person) => (await run(myImproveDecisionsPart(decrypt), { userId: who.userId, orgId: null }), files[MY_IMPROVE_DECISIONS_FILE] as Array<Record<string, unknown>>)
    expect(await mine(A.admin)).toMatchObject([{ orgId: org, projectId: project, project: expect.any(String), decision: 'refused', version: null, words: 'We sell no device.' }])
    expect(JSON.stringify(await mine(A.admin))).not.toContain(mac.name)
    await j.m.w.t.admin`update studio_projects set access = 'people' where id = ${project}`
    expect(await mine(A.admin)).toMatchObject([{ project: null, words: 'We sell no device.' }])
    expect(await mine(A.viewer)).toEqual([])
  })
})

test('stays quick with everything that a project may keep', async () => {
  const mac = group('Mac steps for Windows users')
  const groups = [mac, ...Array.from({ length: IMPROVE_LIMITS.groups - 1 }, (_, n) => group(`Group ${n}`))]
  const { id } = await changed(await looked(...groups), mac)
  const said = await refuse(id, 'We sell no device.')
  const s = j.m.w.t.admin
  // 1,000 changes that were tried, of 400 groups, and as many decisions as are kept
  await s`insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, state, created_at, expires_at, ended_at)
    select gen_random_uuid(), ${org}, ${runtime.id}, 'improve', 11, ${TEST_AREA.id}, ${project}, 1, 'x', 'stopped', now(), now(), now() from generate_series(1, 1000)`
  await s`insert into studio_improvements (org_id, id, project_id, area, group_id, ways, usd, about_encrypted)
    select o.org_id, o.id, o.project_id, ${REAL_AREA.id}, md5((row_number() over () % 400)::text)::uuid, 1, 1, 'x' from studio_runtime_orders o where o.project_id = ${project} and o.order_encrypted = 'x'`
  const [about] = await s`select about_encrypted from studio_improvements where id = ${id}`
  const [body] = await s`select body_encrypted from studio_improve_decisions where improvement_id = ${id}`
  const { deps } = j.m.w
  const { packEncrypted, unpackEncrypted } = await import('../../../notifications/email-data.ts')
  const seal = (label: string, of: string, plain: Uint8Array) => j.m.w.t.db.withOrg(org, async (tx) => packEncrypted(await deps.keys.encryptForOrg(tx, { label, id: of }, new TextDecoder().decode(plain))), { name: 'test' })
  const open = (label: string, of: string, value: Uint8Array) => j.m.w.t.db.withOrg(org, (tx) => deps.keys.decryptForOrg(tx, { label, id: of }, unpackEncrypted(new Uint8Array(value))), { name: 'test' })
  const [plainAbout, plainBody] = [await open('studio-improve-about', id, about!.about_encrypted), await open('studio-improve-decision', said.id, body!.body_encrypted)]
  const rows = (await s`select id from studio_improvements where project_id = ${project} and id <> ${id}`) as unknown as Array<{ id: string }>
  for (let from = 0; from < rows.length; from += 100) {
    await Promise.all(rows.slice(from, from + 100).map(async (row) => s`update studio_improvements set about_encrypted = ${await seal('studio-improve-about', row.id, plainAbout)} where id = ${row.id}`))
  }
  for (const { id: of } of rows.slice(0, L.decided - 1)) {
    const own = Bun.randomUUIDv7()
    await s`insert into studio_improve_decisions (org_id, id, project_id, improvement_id, area, group_id, decision, body_encrypted, decided_at)
      values (${org}, ${own}, ${project}, ${of}, ${REAL_AREA.id}, gen_random_uuid(), 'refused', ${await seal('studio-improve-decision', own, plainBody)}, now() - interval '1 day')`
  }
  await s`analyze studio_improvements`
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const began = performance.now()
    const now = await page()
    times.push(performance.now() - began)
    if (i === 0) expect([now.look!.report!.groups.length, now.changes.length, now.decisions.length]).toEqual([groups.length, L.changes, L.decided])
  }
  expect(times.sort((a, b) => a - b)[18]!).toBeLessThan(1_000)
  // the oldest decision makes room for a new one
  const other = groups[1]!
  j.m.w.clock.now += 61_000
  const { id: last, order } = await changed((await page()).look!.id, other)
  expect(order.improve.refused).toHaveLength(IMPROVE_LIMITS.refused)
  await refuse(last, 'The newest one.')
  const { decisions } = await page()
  expect([decisions.length, decisions[0]!.reason]).toEqual([L.decided, 'The newest one.'])
})
