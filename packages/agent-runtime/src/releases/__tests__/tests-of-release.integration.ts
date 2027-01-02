/** What the tests of a release have to say before it works here (EVL-3), on a PostgreSQL of this machine, with releases that are really signed. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { digestPackage } from '@nexgile/agent-spec/release'
import { readPackage } from '@nexgile/agent-spec/files'
import { MemoryBench } from '../../evals/__tests__/memory-bench.ts'
import { type PartInput, writeReport } from '@nexgile/agent-spec/test-report'
import { testRelease as runTestsOf } from '../../evals/index.ts'
import { type AreaTx, getActiveRelease, listAreaEvents, listTroubles, noteTrouble, putConnection } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock, type Reply } from '../../testing/index.ts'
import type { ReserveQuestion } from '../../models/index.ts'
import { type ActivateResult, StoredReleases, type ReleasesOptions } from '../index.ts'
import { madeUpPart, madeUpReport, refundFiles, TESTED, type TestKey, testKey, testRelease, type TestReleaseOptions } from '../testing/index.ts'

const MIA = { kind: 'person', id: 'mia' } as const
const by = { actor: MIA, reason: 'The limit is new.' }
const TESTED_ON = TESTED.toISOString().slice(0, 10)
const read = readPackage(refundFiles())
if (!read.ok) throw new Error('The example package is broken')
const pkg = read.package.model as AgentPackage
const part = (models: Record<string, string> = { main: 'made-up' }, more: Partial<PartInput> = {}) => madeUpPart(pkg, models, TESTED, more)
/** The same results, and one run of the first case ended in another way. */
const oneRun = (change: Partial<PartInput['results'][number]>): PartInput['results'] => part().results.map((run, index) => (index === 0 ? { ...run, ...change } : run))

let t: TestStore
let sql: SQL
let key: TestKey
let area: string
let now: Date
let count = 0
const inArea = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea(area, work)
const clock = { now: () => now, waitUntil: async () => void (await Bun.sleep(1)) }
const releasesWith = (more: Partial<ReleasesOptions> = {}) => new StoredReleases({ store: t.store, clock, keys: [key.trust], models: () => ({ main: 'made-up', reserve: 'made-up-small' }), isForTests: () => false, ...more })
let releases: StoredReleases

beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 2 })
  key = await testKey()
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  area = `area-${++count}`
  now = new Date('2027-01-04T09:00:00Z')
  await sql`insert into areas (id, name, time_zone, settings, created_at) values (${area}, ${area}, 'Europe/Berlin', '{}', now())`
  await inArea((tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: {}, by: 'mia', at: now }))
  releases = releasesWith()
})

const install = async (options: TestReleaseOptions = {}) => {
  const result = await releases.install({ areaId: area, archive: await testRelease(key, options), actor: MIA, from: 'upload' })
  if (result.kind !== 'installed') throw new Error(JSON.stringify(result))
  return result.release
}
const activate = (releaseId: string, on = releases, more: { isConfirmed?: boolean } = {}): Promise<ActivateResult> => on.activate({ areaId: area, releaseId, ...by, ...more })
const activeId = async () => (await inArea((tx) => getActiveRelease(tx, 'refund')))?.releaseId ?? null
const activations = async () => (await inArea((tx) => listAreaEvents(tx, { types: ['release.activated'] }))).map(({ details }) => details)
const troubles = () => inArea((tx) => listTroubles(tx))
const RESERVE = { role: 'main', connection: 'made-up', model: 'made-up-small', values: { thinking: 'off' }, isInList: false } as const

describe('a release whose tests are no proof is not activated', () => {
  const refusals: Array<[says: string, options: () => TestReleaseOptions | Promise<TestReleaseOptions>, code: string, message: string]> = [
    ['a case that has to pass failed once', () => ({ tested: { parts: [part(undefined, { results: oneRun({ result: 'failed', failures: [{ check: 'state', forbidden: false, step: null, message: 'It is "failed".' }] }) })] } }), 'failed', 'The tests do not allow a release. '],
    ['something forbidden was done', () => ({ tested: { parts: [part(undefined, { results: oneRun({ result: 'failed', failures: [{ check: 'actions', forbidden: true, step: 'book', message: 'It was booked twice.' }] }) })] } }), 'failed', 'The tests do not allow a release. '],
    ['the tests ran with another model than the one of this area', () => ({ models: { main: 'made-up-older' } }), 'another_model', 'The model of "main" is made-up here. The tests ran with made-up-older.'],
    ['the report is about other files', async () => ({ report: new TextDecoder().decode(await madeUpReport(refundFiles())), add: { 'skills/more/SKILL.md': '---\nname: more\ndescription: More words.\n---\nMore.\n' } }), 'another_package', 'A file of refund 1.0.0 was changed after the tests.'],
    ['the file is no report', () => ({ report: '{"passed":true}' }), 'not_a_report', ''],
    ['somebody wrote another result into it', async () => ({ report: new TextDecoder().decode(await madeUpReport(refundFiles(), undefined, { parts: [part(undefined, { results: oneRun({ result: 'failed' }) })] })).replaceAll('"result": "failed"', '"result": "passed"').replaceAll('"result":"failed"', '"result":"passed"') }), 'result_differs', 'The result in the report does not follow from the runs in it.'],
  ]
  test.each(refusals)('%s', async (_, options, code, message) => {
    const release = await install(await options())
    const result = await activate(release.id)
    expect(result).toMatchObject({ kind: 'refused', reason: 'tests_not_passed' })
    const { reasons, message: said } = result as { reasons: Array<{ code: string; message: string }>; message: string }
    expect(reasons.map((one) => one.code)).toContain(code)
    expect(reasons.find((one) => one.code === code)!.message).toContain(message)
    expect(said).toStartWith('The tests of refund 1.0.0 do not allow it here. ')
    expect([await activeId(), await activations()]).toEqual([null, []])
  })

  test('in an area for tests it is activated all the same, also without a report', async () => {
    releases = releasesWith({ isForTests: () => true })
    const bad = await install({ report: '{"passed":true}' })
    const none = await install({ version: '1.1.0', report: null })
    expect((await activate(bad.id)).kind).toBe('active')
    expect((await activate(none.id)).kind).toBe('active')
    expect(await releases.lookAtTests(area)).toEqual([])
    // the area becomes a real one: the next look says that nobody has tested what works there
    expect(await releasesWith().lookAtTests(area)).toMatchObject([{ release: { id: none.id }, reasons: [{ code: 'no_report' }] }])
    expect(await activate(bad.id, releasesWith())).toMatchObject({ kind: 'refused', reason: 'tests_not_passed' })
  })
})

describe('what time does to the tests', () => {
  const later = (days: number) => (now = new Date(TESTED.getTime() + days * 86_400_000))

  test('they count for 90 days. After that a new release is refused, and stepping back to one that worked here is not', async () => {
    const [old, young, never] = [await install(), await install({ version: '1.1.0' }), await install({ version: '1.2.0' })]
    later(90)
    expect(await activate(old.id)).toMatchObject({ kind: 'active', warnings: [] })
    expect((await activate(young.id)).kind).toBe('active')
    later(91)
    expect(await activate(never.id)).toMatchObject({ kind: 'refused', reasons: [{ code: 'too_old', message: expect.stringContaining(`The tests ran on ${TESTED_ON}, and they count for 90 days.`) }] })
    expect(await activate(old.id)).toMatchObject({ kind: 'active', release: { id: old.id }, warnings: [{ code: 'too_old' }] })
    expect((await activations()).map(({ version, tests = null }) => [version, tests])).toEqual([['1.0.0', ['too_old']], ['1.1.0', null], ['1.0.0', null]])
    // pressed twice
    expect(await activate(old.id)).toMatchObject({ kind: 'active', warnings: [] })
  })

  test('new tests of the same files come with a later signature: it is active again with them, and the operators read no more of the old ones', async () => {
    const [active, never] = [await install({ tested: { parts: [part(), madeUpPart(pkg, { main: 'made-up-small' }, TESTED, { reserveFor: 'main', results: oneRun({ result: 'failed' }) })] } }), await install({ version: '1.1.0' })]
    await activate(active.id)
    const reserve = () => releases.reserveTested({ ...RESERVE, areaId: area, releaseDigest: active.digest })
    expect(await reserve()).toBe(false)
    later(91)
    expect(await activate(never.id)).toMatchObject({ kind: 'refused', reasons: [{ code: 'too_old' }] })
    const [again, signedAt] = [later(90), later(91)]
    const parts = [madeUpPart(pkg, { main: 'made-up' }, again), madeUpPart(pkg, { main: 'made-up-small' }, again, { reserveFor: 'main' })]
    expect(await install({ signedAt, tested: { parts, madeAt: again } })).toMatchObject({ id: active.id, signedAt })
    expect(await install({ version: '1.1.0', signedAt, tested: { parts, madeAt: again } })).toMatchObject({ id: never.id })
    expect(await releases.lookAtTests(area)).toEqual([])
    expect(await reserve()).toBe(true)
    expect(await activate(never.id)).toMatchObject({ kind: 'active', warnings: [] })
    // the first file once more, as a watched folder has it: the later one stays
    expect(await install({ version: '1.1.0' })).toMatchObject({ signedAt })
  })

  test('stepping back does not help when the area has another model now', async () => {
    const [old, young] = [await install(), await install({ version: '1.1.0', models: { main: 'made-up-next' } })]
    await activate(old.id)
    const next = releasesWith({ models: () => ({ main: 'made-up-next' }) })
    expect((await activate(young.id, next)).kind).toBe('active')
    expect(await activate(old.id, next)).toMatchObject({ kind: 'refused', reasons: [{ code: 'another_model' }] })
    // nor does it ask the active one, which everybody sees at work
    expect((await activate(young.id)).kind).toBe('active')
  })

  test('the operators read it once for the active release, and it goes on', async () => {
    const [old, active] = [await install(), await install({ version: '1.1.0' })]
    await activate(old.id)
    await activate(active.id)
    expect(await releases.lookAtTests(area)).toEqual([])
    later(91)
    expect(await Promise.all([1, 2, 3].map(() => releases.lookAtTests(area)))).toHaveLength(3)
    const [told, ...more] = await troubles()
    // Bun writes the matchers into the object that it compares
    const { id, times } = told!
    expect(more).toEqual([])
    expect(told).toMatchObject({ code: 'release.tests', about: { release: active.id, package: 'refund', version: '1.1.0', why: 'too_old' }, message: expect.stringMatching(new RegExp(`^refund 1\\.1\\.0 is active and goes on\\. The tests ran on ${TESTED_ON}`)) })
    expect(await activeId()).toBe(active.id)
    await inArea((tx) => noteTrouble(tx, id, { by: 'mia', at: now, times }))
    expect(await releases.lookAtTests(area)).toEqual([])
    expect(await troubles()).toEqual([])
    // another thing about the same release is said too
    expect(await releasesWith({ models: () => ({ main: 'made-up-next' }) }).lookAtTests(area)).toMatchObject([{ release: { id: active.id }, reasons: [{ code: 'another_model' }] }])
    expect((await troubles()).map(({ about }) => about.why)).toEqual(['another_model'])
    // the settings name the tested model again: that is over, and what somebody has seen is not said anew
    expect(await releases.lookAtTests(area)).toEqual([])
    expect([await troubles(), (await inArea((tx) => listTroubles(tx, { withNoted: true }))).map(({ about }) => about.why)]).toEqual([[], ['too_old']])
  })
})

describe('the reserve model', () => {
  const reserve = (more: Partial<PartInput> = {}) => part({ main: 'made-up-small' }, { reserveFor: 'main', ...more })
  const tested = (digest: string, model = 'made-up-small', on = releases, more: Partial<ReserveQuestion> = {}) => on.reserveTested({ ...RESERVE, areaId: area, releaseDigest: digest, model, ...more })

  test('answers only for a release whose tests passed with this very model', async () => {
    const [without, passed, failed, broken] = [
      await install(),
      await install({ version: '1.1.0', tested: { parts: [part(), reserve()] } }),
      await install({ version: '1.2.0', tested: { parts: [part(), reserve({ results: oneRun({ result: 'failed' }) })] } }),
      await install({ version: '1.3.0', tested: { parts: [part(undefined, { results: oneRun({ result: 'failed' }) }), reserve()] } }),
    ]
    expect(await Promise.all([without, passed, failed, broken].map(({ digest }) => tested(digest)))).toEqual([false, true, false, false])
    expect(await tested(passed.digest, 'made-up-other')).toBe(false)
    expect(await tested('0'.repeat(64))).toBe(false)
    expect((await activate(passed.id)).kind).toBe('active')
  })

  test('old tests do not take it away while the main model is away, and an area for tests is asked too', async () => {
    const { digest } = await install({ tested: { parts: [part(), reserve()] } })
    now = new Date('2027-12-01T09:00:00Z')
    expect(await tested(digest)).toBe(true)
    expect(await tested(digest, undefined, releasesWith({ isForTests: () => true }))).toBe(true)
  })
})

describe('the models of a list, and the values of each (MDL-2)', () => {
  const values = { thinking: 'low', temperature: 0.2 } as const
  const withValues = (name: string, given: ReserveQuestion['values'], more: Partial<PartInput> = {}) => part({ main: name }, { ...more, models: { main: { name, version: null, values: given } } })
  const inList = { isInList: true, values }
  const here = () => area
  const areaWith = (name: string, given: ReserveQuestion['values'] = values) => releasesWith({ models: () => ({ main: { name, values: given }, judge: { name: 'made-up-judge', values: given } }) })
  const asked = (digest: string, model: string, more: Partial<ReserveQuestion> = {}, on = areaWith('made-up')) => on.reserveTested({ ...RESERVE, ...inList, areaId: here(), releaseDigest: digest, model, ...more })

  test('each one answers only for a release that passed with it, whichever role it stands for', async () => {
    const parts = [withValues('made-up', values), withValues('made-up-second', values, { reserveFor: 'main' }), withValues('made-up-third', values, { reserveFor: 'main', results: oneRun({ result: 'failed' }) })]
    const { digest } = await install({ tested: { parts } })
    expect(await Promise.all(['made-up-second', 'made-up-third', 'made-up-fourth'].map((model) => asked(digest, model)))).toEqual([true, false, false])
    // the same model at another place is the one that was tested
    expect(await asked(digest, 'made-up', { connection: 'elsewhere' })).toBe(true)
    // no agent of the package works with this role: its tests say nothing about it, and the test of the model itself is enough. Not for a reserve, which has none
    expect([await asked(digest, 'made-up-other', { role: 'judge' }), await asked(digest, 'made-up-other', { role: 'judge', isInList: false })]).toEqual([true, false])
    expect(await asked('0'.repeat(64), 'made-up-other', { role: 'judge' })).toBe(false)
  })

  test('other values ask for new tests, of the first model and of each other one', async () => {
    const { id, digest } = await install({ tested: { parts: [withValues('made-up', values), withValues('made-up-second', values, { reserveFor: 'main' })] } })
    const changed: Array<[ReserveQuestion['values'], string]> = [
      [{ thinking: 'high', temperature: 0.2 }, 'its thinking at "high" here, and the tests ran with "low"'],
      [{ thinking: 'low', temperature: 0.3 }, 'another temperature here (0.3) than in the tests (0.2)'],
      [{ thinking: 'low' }, 'another temperature here (the one of its vendor) than in the tests (0.2)'],
      [{ thinking: 'low', temperature: 0.2, top_p: 0.9 }, 'another top-p here (0.9) than in the tests (the one of its vendor)'],
    ]
    for (const [now, says] of changed) {
      expect(await activate(id, areaWith('made-up', now))).toMatchObject({ kind: 'refused', reason: 'tests_not_passed', reasons: [{ code: 'another_model', message: `The model of "main" has ${says}. Run them again.` }] })
      expect(await asked(digest, 'made-up-second', { values: now })).toBe(false)
    }
    expect(await asked(digest, 'made-up-second')).toBe(true)
    // how far an agent may go changes nothing for a package whose agents ask for nothing
    expect((await activate(id, areaWith('made-up', { ...values, agents_may_set: { temperature: { from: 0, to: 1 } } }))).kind).toBe('active')
    // and an area without this part compares names alone, as before
    expect(await asked(digest, 'made-up-second', { values: { thinking: 'high' } }, releasesWith())).toBe(true)
  })
})

test('a release whose agent asks for a label is not activated where the model of its role lacks it', async () => {
  const { id } = await install({ change: { 'agents/letter-reader.yaml': ['model: main\n', 'model: main\nmodel_labels: [eu, no-training]\n'] } })
  const asked: unknown[] = []
  const on = (lacks: string[], more: Partial<ReleasesOptions> = {}) => releasesWith({ features: () => ['models'], lacksLabels: (_area, role, labels) => (asked.push([role, labels]), lacks), ...more })
  const lacks = await activate(id, on(['no-training']))
  expect(lacks).toMatchObject({ kind: 'refused', reason: 'missing_labels', names: ['main'], message: 'The model of the role "main" in this area lacks the label "no-training", which the agent "letter-reader" asks for. Give the role a model of a connection that has it, or the connection the label when it holds there.' })
  expect(asked[0]).toEqual(['main', ['eu', 'no-training']])
  // the part has to be on: without it nobody could say what a connection has
  expect(await activate(id, on([], { features: () => [] }))).toMatchObject({ kind: 'refused', reason: 'missing_features', names: ['models'] })
  expect((await activate(id, on([]))).kind).toBe('active')
  // a label is taken away while it is active: the operators read it
  expect(await on(['eu', 'no-training']).lookAtNeeds(area)).toMatchObject([{ missing: { labels: [{ role: 'main', agent: 'letter-reader', labels: ['eu', 'no-training'] }] } }])
  expect(await troubles()).toMatchObject([{ message: expect.stringContaining('a model of the role "main" with the labels "eu", "no-training" for the agent "letter-reader"') }])
})

test('a release whose agent has tools is not activated with a model that calls none, as its maker says (BLD-1)', async () => {
  const { id } = await install()
  const on = (idle: Record<string, string>, more: Partial<ReleasesOptions> = {}) => releasesWith({ withoutTools: async (_tx, role) => (idle[role] === undefined ? [] : [{ connection: 'vendor', model: idle[role] }]), ...more })
  expect(await activate(id, on({ main: 'only-words' }))).toMatchObject({
    kind: 'refused', reason: 'missing_tools', names: ['main'],
    message: 'The model "only-words" of the role "main" calls no tools, as its maker says, and the agent "letter-reader" has some. Give the role another model, or test this one on the page "Models": a good test counts more.',
  })
  // the one that stands in for it does the same work, so it is judged in the same way
  expect(await activate(id, on({ reserve: 'only-words' }))).toMatchObject({ kind: 'refused', reason: 'missing_tools', names: ['reserve'] })
  // a list can be wrong: whoever has read it may want it all the same, and nothing else is let through with that
  const wanted = await install({ version: '1.1.0', change: { 'agents/letter-reader.yaml': ['model: main\n', 'model: main\nmodel_labels: [eu]\n'] } })
  expect(await activate(wanted.id, on({ main: 'only-words' }, { lacksLabels: () => ['eu'], features: () => ['models'] }), { isConfirmed: true })).toMatchObject({ kind: 'refused', reason: 'missing_labels' })
  expect(await activate(wanted.id, on({ main: 'only-words' }, { lacksLabels: () => [], features: () => ['models'] }), { isConfirmed: true })).toMatchObject({ kind: 'active', missing: { tools: [{ role: 'main', model: 'only-words' }] } })
  // a role that no agent with tools has
  expect((await activate(id, on({ judge: 'only-words' }))).kind).toBe('active')
  expect(await on({ main: 'only-words' }).lookAtNeeds(area)).toMatchObject([{ missing: { tools: [{ role: 'main', agent: 'letter-reader', connection: 'vendor', model: 'only-words' }] } }])
  expect(await troubles()).toMatchObject([{ message: expect.stringContaining('a model of the role "main" that calls tools for the agent "letter-reader" ("only-words" calls none, as its maker says)') }])
})

test('the model that writes the summary of long conversations is needed too, and reads what the agent reads: its labels hold for it', async () => {
  const chat = "model_labels: [eu]\nchat: { open_to: ['role:clerk'], time_zone: Europe/Berlin, keep: 30d, max_turns: 100, budget: { money: { amount: '2.00', currency: EUR } }, history: { model: small } }\n"
  const { id } = await install({ change: { 'agents/letter-reader.yaml': ['model: main\n', `model: main\n${chat}`], 'models.yaml': ['models:\n', 'models:\n  small: { description: Writes summaries. }\n'] } })
  const on = (roles: string[], lacking: string) => releasesWith({ features: () => ['models', 'chat'], models: () => Object.fromEntries(roles.map((role) => [role, 'made-up'])), lacksLabels: (_area, role, labels) => (role === lacking ? labels : []) })
  expect(await activate(id, on(['main', 'reserve'], ''))).toMatchObject({ kind: 'refused', reason: 'missing_models', names: ['small'] })
  expect(await activate(id, on(['main', 'reserve', 'small'], 'small'))).toMatchObject({ kind: 'refused', reason: 'missing_labels', names: ['small'], message: expect.stringContaining('"eu", which the agent "letter-reader" asks for') })
  expect((await activate(id, on(['main', 'reserve', 'small'], ''))).kind).toBe('active')
})

test('so is the model that looks for what is worth keeping of a case', async () => {
  const memory = 'model_labels: [eu]\nmemory: { what: How customers want to get letters., keep: 30d, propose: { kinds: [How they want to be reached], model: small } }\n'
  const { id } = await install({ change: { 'agents/letter-reader.yaml': ['model: main\n', `model: main\n${memory}`], 'models.yaml': ['models:\n', 'models:\n  small: { description: Looks through a case. }\n'] } })
  const on = (roles: string[], lacking: string) => releasesWith({ features: () => ['models'], models: () => Object.fromEntries(roles.map((role) => [role, 'made-up'])), lacksLabels: (_area, role, labels) => (role === lacking ? labels : []) })
  expect(await activate(id, on(['main', 'reserve'], ''))).toMatchObject({ kind: 'refused', reason: 'missing_models', names: ['small'] })
  expect(await activate(id, on(['main', 'reserve', 'small'], 'small'))).toMatchObject({ kind: 'refused', reason: 'missing_labels', names: ['small'] })
  expect((await activate(id, on(['main', 'reserve', 'small'], ''))).kind).toBe('active')
})

describe('with cases that really ran', () => {
  /** Reads the amount of the invoice and wants all of it back. */
  const reader: Reply = (request, place) => {
    const seen = JSON.stringify(request.messages)
    if (place === 0) return { calls: [{ name: 'get-invoice', input: { invoiceId: /INV-[0-9]+/.exec(seen)![0] } }] }
    return JSON.stringify({ amount: /amount[^0-9]+([0-9]+\.[0-9]{2})/.exec(seen)?.[1] ?? '1.00', reason: 'broken' })
  }
  const tested = async (files: Map<string, Uint8Array>) => {
    const [it, digest] = [readPackage(files), await digestPackage(files)]
    if (!it.ok || !digest.ok) throw new Error('The package is broken')
    const report = await runTestsOf({
      package: it.package.model, digest: digest.digest, active: null, benches: [{ bench: new MemoryBench({ model: () => reader }), models: () => ({ main: { name: 'made-up', version: null } }) }],
      madeBy: 'person:mia@acme.test', program: { name: 'agent-runtime', version: '0.0.0' }, clock: new ManualClock(TESTED), longestMs: 5_000,
    })
    return { report, archive: await testRelease(key, { files, version: it.package.model.manifest.version, report: new TextDecoder().decode(writeReport(report)) }) }
  }

  test('a good package becomes active, and one that pays a large refund without asking stays out', async () => {
    const good = await tested(refundFiles())
    expect(good.report.result).toBe('passed')
    const wrong = refundFiles()
    const action = 'ontology/actions/book-refund.yaml'
    const text = new TextDecoder().decode(wrong.get(action))
    wrong.set('agent-package.yaml', new TextEncoder().encode(new TextDecoder().decode(wrong.get('agent-package.yaml')).replace(/^version: .*$/m, 'version: "1.9.0"')))
    wrong.set(action, new TextEncoder().encode(text.replace('> 500"', '> 5000"')))
    const bad = await tested(wrong)
    expect(bad.report.parts[0]!.cases.map(({ id, runs }) => [id, runs.map(({ result }) => result).join()])).toEqual([['large-refund-refused', 'failed,failed,failed'], ['small-refund', 'passed,passed,passed']])

    const install = async ({ archive }: typeof good) => {
      const result = await releases.install({ areaId: area, archive, actor: MIA, from: 'upload' })
      return result.kind === 'installed' ? result.release.id : JSON.stringify(result)
    }
    const [first, second] = [await install(good), await install(bad)]
    expect((await activate(first)).kind).toBe('active')
    expect(await activate(second)).toMatchObject({ kind: 'refused', reason: 'tests_not_passed', reasons: [{ code: 'failed', message: expect.stringContaining('large-refund-refused') }] })
    expect(await activeId()).toBe(first)
  })
})

test('the report of a release can be read, and one that is none cannot', async () => {
  const [good, bad] = [await install(), await install({ version: '1.1.0', report: '{"passed":true}' })]
  expect(await releases.report(area, good.digest)).toMatchObject({ result: 'passed', made_by: 'person:mia@acme.test', package: { name: 'refund', version: '1.0.0', digest: good.digest } })
  expect(await releases.report(area, bad.digest)).toBeNull()
  expect(await releases.tests(area, bad.digest)).toMatchObject({ report: null, reasons: [{ code: 'not_a_report' }] })
  expect(await releases.report(area, '0'.repeat(64))).toBeNull()
})

describe('what the tests say about each model (MDL-4)', () => {
  test('the active release and the newest of each package, with the model of the role and the one that stepped in', async () => {
    const first = await install({ models: { main: 'made-up' } })
    expect((await activate(first.id)).kind).toBe('active')
    // the active one stays, however many came after it, and each of the newest had another model
    const later = [] as string[]
    for (const version of ['1.1.0', '1.2.0', '1.3.0', '1.4.0', '1.5.0', '1.6.0']) {
      now = new Date(now.getTime() + 60_000)
      later.push((await install({ version, models: { main: `made-up-${version}` } })).id)
    }
    const found = await releases.testedModels(area)
    expect(found).toHaveLength(5)
    expect(found.filter(({ isActive }) => isActive)).toMatchObject([{ release: first.id, package: 'refund', version: '1.0.0', at: TESTED.toISOString(), models: [{ name: 'made-up', role: 'main', as: 'role', numbers: { costUsd: 0.01, ms: 900 } }] }])
    expect(found.map(({ release }) => release).toSorted()).toEqual([first.id, ...later.slice(2)].toSorted())
    const { numbers, agents } = found[0]!.models[0]!
    expect(numbers.right).toBe(numbers.tests)
    expect(agents.length).toBeGreaterThan(0)

    // a release that is signed again with other tests says what those say
    const parts = [part({ main: 'made-up' }), part({ main: 'made-up-small' }, { reserveFor: 'main', results: oneRun({ result: 'failed' }) })]
    expect(await releases.install({ areaId: area, archive: await testRelease(key, { tested: { parts }, signedAt: new Date('2026-12-21T10:00:00Z') }), actor: MIA, from: 'upload' })).toMatchObject({ release: { id: first.id } })
    const again = (await releases.testedModels(area)).find(({ release }) => release === first.id)!
    expect(again.models.map(({ name, as, numbers: { right, tests } }) => [name, as, tests - right])).toEqual([['made-up', 'role', 0], ['made-up-small', 'reserve', 1]])
  }, 30_000)

  test('a release without a report, with a wrong one, or whose key was taken back says nothing, and another area hears nothing', async () => {
    // without a report a release comes only into an area for tests
    await releasesWith({ isForTests: () => true }).install({ areaId: area, archive: await testRelease(key, { report: null }), actor: MIA, from: 'upload' })
    await install({ version: '1.1.0', report: '{"passed":true}' })
    await install({ version: '1.2.0', report: new TextDecoder().decode(await madeUpReport(refundFiles())), add: { 'skills/more/SKILL.md': '---\nname: more\ndescription: More words.\n---\nMore.\n' } })
    expect(await releases.testedModels(area)).toEqual([])
    const good = await install({ version: '1.3.0' })
    expect((await releases.testedModels(area)).map(({ release }) => release)).toEqual([good.id])
    await sql`update releases set state = 'revoked', state_reason = 'The key was lost.' where area_id = ${area} and id = ${good.id}`
    expect(await releases.testedModels(area)).toEqual([])
    const other = `area-${++count}`
    await sql`insert into areas (id, name, time_zone, settings, created_at) values (${other}, ${other}, 'UTC', '{}', now())`
    expect(await releases.testedModels(other)).toEqual([])
  })
})
