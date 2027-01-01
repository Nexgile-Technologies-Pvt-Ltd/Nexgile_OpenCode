/** Releases through HTTP, through the watched folder, and in the runs of the running program, with real signatures and a real database. */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { PROGRAM, type RunStart } from '@nexgile/agent-runtime/interpreter'
import { refundFiles, TESTED, testKey, testRelease, type TestReleaseOptions } from '@nexgile/agent-runtime/releases/testing'
import { addRun, getRelease, getRun, listAreaEvents, putConnection, releaseForNewRun, type RunRow, takeCase } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Program } from '../program.ts'
import { releasesPart } from '../releases-part.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease, newRelease } from './installed-release.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const MODELS = `models:
  connections:
    claude: { kind: anthropic, address: 'https://models.example.com', key: { env: MODEL_KEY } }
  areas:
    finance:
      main: { connection: claude, model: made-up, prices: { input: "3.00", output: "15.00" } }
`
/** Ten times as fast, so that nobody waits for the looks into the folder. It begins on a day on which the rule of the example holds. */
const began = Date.now()
const firstDay = new Date('2027-01-04T09:00:00Z').getTime()
const quick = {
  now: () => new Date(firstDay + (Date.now() - began) * 10),
  waitUntil: (time: Date, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason)
      const timer = setTimeout(resolve, Math.max(0, (time.getTime() - quick.now().getTime()) / 10))
      signal?.addEventListener('abort', () => (clearTimeout(timer), reject(signal.reason)), { once: true })
    }),
}

let t: TestInstallation
let program: Program
let operator: TestCaller
let server: TestCaller
let auditor: TestCaller
const at = '/api/v1/areas/finance/releases'
const inFinance = (work: Parameters<Program['runtime']['store']['inArea']>[1]) => program.runtime.store.inArea('finance', work) as Promise<any>
const events = async () => ((await inFinance((tx) => listAreaEvents(tx, { limit: 200 }))) as Array<{ type: string; actor: unknown; details: Record<string, unknown> }>).filter(({ type }) => type.startsWith('release.')).reverse()

beforeAll(async () => {
  t = await createInstallation((text) => text.replace('  finance:\n', '  finance:\n    releasesFolder: ./drop\n') + MODELS)
  await mkdir(join(t.folder, 'drop'))
  program = await t.start({ env: {}, clock: quick, connectionsIn: 'database' })
  operator = await addPerson(program, 'Olga', { finance: ['operator'] })
  server = await addKey(program, 'finance', 'operator')
  auditor = await addPerson(program, 'Ada', { finance: ['auditor'] })
}, 30_000)
afterAll(() => t?.drop())

test('a build server installs a release and does it again; an operator sets the connection up, activates it, and steps back', async () => {
  const file = await newRelease({ version: '2.0.0' })
  const first = await call(program, server, 'POST', at, file)
  expect(first.status).toBe(201)
  expect(first.body).toEqual({
    release: {
      id: expect.any(String), package: 'refund', version: '2.0.0', digest: expect.stringMatching(/^[0-9a-f]{64}$/), signer: 'Test', signedAt: '2026-12-20T10:00:00.000Z', releasedBy: 'person:mia@acme.test', state: 'installed', stateReason: null,
      installedAt: expect.any(String), installedBy: { id: server.id, name: 'operator of finance' }, bytes: file.length, isActive: false, activated: null, before: null,
    },
    missingConnections: ['ledgerly'], missingSystems: [{ connection: 'ledgerly', kind: 'http', access: 'itself' }], missingModels: [], missingReserves: ['reserve'], missingAccess: [{ kind: 'agent', id: 'letter-reader' }, { kind: 'workflow', id: 'refund', title: 'Refund a customer', connections: ['ledgerly'] }].map((one) => expect.objectContaining({ package: 'refund', ...one })), missingAsks: null,
  })
  expect(await call(program, server, 'POST', at, file)).toMatchObject({ status: 200, body: first.body })

  const { id } = first.body.release
  const activate = (release: string, body: object, who = operator) => call(program, who, 'POST', `${at}/${release}/activate`, body)
  const refused = await activate(id, { reason: 'New limit' })
  expect(refused).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'missing_connections', message: 'This release needs the connection "ledgerly", which this area does not have, or has as another kind. Set it up first.', fields: [{ field: 'ledgerly', message: 'is missing in this area' }] } } })
  await inFinance((tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: {}, by: 'olga', at: quick.now() }))
  expect(await activate(id, { reason: 'New limit', instead: null })).toMatchObject({ status: 200, body: { release: { id, isActive: true, activated: { by: { id: operator.id, name: 'Olga' }, reason: 'New limit' } }, before: null, missingReserves: ['reserve'], warnings: [] } })

  const next = (await call(program, operator, 'POST', at, await newRelease({ version: '2.1.0' }))).body.release.id
  // somebody who still sees the page from before the first one was active
  expect(await activate(next, { reason: 'Mine', instead: null })).toMatchObject({ status: 409, body: { error: { reason: 'another_is_active', message: expect.stringContaining('refund 2.0.0') } } })
  expect(await activate(next, { reason: 'Mine', instead: id }, server)).toMatchObject({ status: 200, body: { release: { version: '2.1.0', isActive: true }, before: { version: '2.0.0', isActive: false } } })
  expect(await activate(id, { reason: 'It asks too often' })).toMatchObject({ status: 200, body: { release: { version: '2.0.0' }, before: { version: '2.1.0' } } })

  const list = await call(program, auditor, 'GET', `${at}?package=refund`)
  expect(list.body.releases.map((one: any) => [one.version, one.isActive, one.openRuns])).toEqual([['2.1.0', false, 0], ['2.0.0', true, 0]])
  expect(list.body.space).toEqual({ releases: 2, bytes: list.body.releases.reduce((all: number, one: any) => all + one.bytes, 0) })
  const page = await call(program, auditor, 'GET', `${at}?limit=1`)
  expect((await call(program, auditor, 'GET', `${at}?limit=1&before=${encodeURIComponent(page.body.next)}`)).body).toMatchObject({ releases: [{ version: '2.0.0' }], next: null })

  expect(await call(program, operator, 'POST', `${at}/${id}/delete`, { reason: 'Old' })).toMatchObject({ status: 409, body: { error: { reason: 'in_use', message: 'This release cannot be deleted. It is the active one.' } } })
  expect(await call(program, operator, 'POST', `${at}/${id}/retire`, { reason: 'It books twice' })).toMatchObject({ status: 200, body: { release: { state: 'retired', stateReason: 'It books twice', isActive: false }, openRuns: 0 } })
  expect((await call(program, operator, 'POST', `${at}/${id}/delete`, { reason: 'Old' })).status).toBe(204)
  expect(await call(program, auditor, 'GET', `${at}/${id}`)).toMatchObject({ status: 404, body: { error: { reason: 'not_found' } } })
  expect(await call(program, auditor, 'GET', `${at}/${next}`)).toMatchObject({ status: 200, body: { version: '2.1.0', needsConnections: ['ledgerly'], missingConnections: [], canBeOpened: true, openRuns: 0, tests: { result: 'passed', testedAt: TESTED.toISOString(), testedBy: 'person:mia@acme.test', reasons: [] } } })
  expect((await events()).map(({ type, actor }) => [type, actor])).toEqual([
    ['release.installed', { kind: 'access_key', id: server.id }],
    ['release.activated', { kind: 'person', id: operator.id }],
    ['release.installed', { kind: 'person', id: operator.id }],
    ['release.activated', { kind: 'access_key', id: server.id }],
    ['release.activated', { kind: 'person', id: operator.id }],
    ['release.retired', { kind: 'person', id: operator.id }],
    ['release.deleted', { kind: 'person', id: operator.id }],
  ])
})

test('a file that is refused says why, for a person and for a program, and only the refusal stays', async () => {
  const send = async (body: Uint8Array) => {
    const { status, body: answer } = await call(program, server, 'POST', at, body)
    return [status, answer.error.code, answer.error.reason]
  }
  const before = (await events()).length
  const good = await newRelease({ version: '3.0.0' })
  const { body } = await call(program, server, 'POST', at, good)
  expect(await send(new TextEncoder().encode('no archive'))).toEqual([400, 'bad_request', 'not_a_release'])
  expect(await send(await newRelease({ version: '3.0.0', add: { 'skills/more/SKILL.md': '---\nname: more\ndescription: More words.\n---\nMore.\n' } }))).toEqual([409, 'conflict', 'version_taken'])
  expect(await send(await testRelease(await testKey('Somebody'), { version: '3.1.0' }))).toEqual([400, 'bad_request', 'unknown_key'])
  expect(await send(await newRelease({ version: '3.2.0', report: null }))).toEqual([400, 'bad_request', 'test_report_missing'])
  // signed, and wrong all the same: the answer names the file and its line
  const wrong = await call(program, server, 'POST', at, await newRelease({ version: '3.3.0', change: { 'workflows/refund.yaml': ['read: get-invoice', 'read: get-nothing'] } }))
  expect(wrong).toMatchObject({ status: 400, body: { error: { reason: 'package_invalid', fields: [{ field: expect.stringMatching(/^workflows\/refund\.yaml:\d+:\d+$/), message: expect.stringContaining('get-nothing') }] } } })
  expect((await events()).slice(before).map(({ type, details }) => details.reason ?? type)).toEqual(['release.installed', 'not_a_release', 'version_taken', 'unknown_key', 'test_report_missing', 'package_invalid'])
  expect((await call(program, auditor, 'GET', at)).body.releases.filter((one: any) => one.version.startsWith('3.')).map((one: any) => one.id)).toEqual([body.release.id])
})

test('what is no file of this type, or larger than any release, is refused before it is read', async () => {
  const send = (headers: Record<string, string>, body: string | Uint8Array<ArrayBuffer>) => fetch(`${program.url}${at}`, { method: 'POST', headers: { ...server.headers, ...headers }, body })
  expect((await send({ 'content-type': 'application/json' }, '{}')).status).toBe(415)
  expect((await send({ 'content-type': 'multipart/form-data; boundary=x' }, 'x')).status).toBe(415)
  const big = await send({ 'content-type': 'application/gzip' }, new Uint8Array(35 * 1024 * 1024))
  expect([big.status, ((await big.json()) as { error: { code: string } }).error.code]).toEqual([413, 'too_large'])
})

test('a file that somebody copies into the folder of the area is installed by the program', async () => {
  await writeFile(join(t.folder, 'drop', 'refund-4.0.0.release.tar.gz'), await newRelease({ version: '4.0.0' }))
  await writeFile(join(t.folder, 'drop', 'strange.tar.gz'), await testRelease(await testKey('Somebody'), { version: '4.1.0' }))
  const found = async () => (await call(program, auditor, 'GET', at)).body.releases.find((one: any) => one.version === '4.0.0')
  await until('the release is there', async () => (await found()) !== undefined)
  expect(await found()).toMatchObject({ isActive: false, installedBy: { id: 'folder:refund-4.0.0.release.tar.gz', name: null } })
  await until('the other one is refused', async () => (await call(program, operator, 'GET', '/api/v1/areas/finance/troubles')).body.troubles.some((one: any) => one.code === 'release.refused' && one.about.file === 'strange.tar.gz'))
})

test('a release whose tests are no proof here stays installed and does not become active, and everybody can read why', async () => {
  const send = async (options: TestReleaseOptions) => (await call(program, server, 'POST', at, await newRelease(options))).body.release.id as string
  const activate = (release: string) => call(program, operator, 'POST', `${at}/${release}/activate`, { reason: 'New limit' })
  const other = await send({ version: '8.0.0', models: { main: 'made-up-older' } })
  const message = 'The model of "main" is made-up here. The tests ran with made-up-older. Run them with made-up.'
  expect(await activate(other)).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'tests_not_passed', message: `The tests of refund 8.0.0 do not allow it here. ${message}`, fields: [{ field: 'tests.another_model', message }] } } })
  expect((await call(program, auditor, 'GET', `${at}/${other}`)).body).toMatchObject({ isActive: false, tests: { result: 'passed', reasons: [{ code: 'another_model', message }] } })
  const { status, body } = await call(program, auditor, 'GET', `${at}/${other}/report`)
  expect(status).toBe(200)
  expect(body.markdown).toStartWith('# refund 8.0.0 passed its tests\n')
  expect(body.markdown).toContain('made-up-older')

  const strange = await send({ version: '8.1.0', report: '{"passed":true}' })
  expect((await call(program, auditor, 'GET', `${at}/${strange}`)).body.tests).toMatchObject({ result: null, testedAt: null, testedBy: null, reasons: [{ code: 'not_a_report' }] })
  expect(await call(program, auditor, 'GET', `${at}/${strange}/report`)).toMatchObject({ status: 404, body: { error: { reason: 'not_found', message: 'This release has no test report that can be read.' } } })
  expect((await activate(strange)).body.error.reason).toBe('tests_not_passed')
  expect((await events()).filter(({ type, details }) => type === 'release.activated' && String(details.version).startsWith('8.'))).toEqual([])
})

const SHORT = `id: short
title: A short one
time_zone: Europe/Berlin
case: { key: "\${input.amount}", keep: 1d }
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties: { amount: { type: string, format: decimal, currency: EUR } }
  required: [amount]
steps:
  - { id: decide, title: Is it allowed?, kind: rule, rule: refund-allowed, with: { amount: "\${input.amount}", status: paid } }
  - { id: over, title: It is decided, kind: end, result: decided, message: "\${steps.decide.output.reason}" }
deadline: 1d
`
/** Waits for the word of somebody outside, and decides then. */
const PATIENT = SHORT.replace('id: short', 'id: patient').replace('steps:\n', 'steps:\n  - { id: word, title: A word from outside, kind: wait, event: go, key: "${input.amount}", deadline: 10d }\n').replace('deadline: 1d\n', 'deadline: 20d\n')
/** Its first step fails each time: no system stands behind the connection. */
const BROKEN = SHORT.replace('id: short', 'id: broken').replace('steps:\n', 'steps:\n  - { id: look, title: Look at it, kind: read, read: get-invoice, with: { invoiceId: INV-1 } }\n')
const FILES = { 'workflows/short.yaml': SHORT, 'workflows/patient.yaml': PATIENT, 'workflows/broken.yaml': BROKEN, 'policies/broken.cedar': 'permit (principal == Workflow::"broken", action == Action::"get-invoice", resource);\n' }
/** The same package with another limit: 10 euros in place of 5,000. */
const RULE = 'ontology/rules/refund-allowed.yaml'
const LOW_LIMIT = { [RULE]: new TextDecoder().decode(refundFiles().get(RULE)).replaceAll('5000.00', '10.00') }

/** As the start of runs does it (RTM-7): first the row, then the engine. Without a release it takes the active one, as every new run does. */
async function start(releaseId: string | null, workflow = 'short', amount = '20.00'): Promise<string> {
  const { engine } = program.runtime
  const runId = Bun.randomUUIDv7()
  const now = quick.now()
  const { caseId, digest } = await inFinance(async (tx) => {
    const taken = await takeCase(tx, { package: 'refund', workflow, key: runId, caseId: Bun.randomUUIDv7(), runId, until: now, at: now })
    const active = await releaseForNewRun(tx, 'refund')
    const release = releaseId === null ? (active.kind === 'ready' ? active.release : null) : await getRelease(tx, releaseId)
    await addRun(tx, { id: runId, caseId: taken.caseId, releaseId: release!.id, package: 'refund', workflow, state: 'queued', startedBy: { kind: 'person', id: operator.id }, input: { inline: { amount } }, at: now })
    return { caseId: taken.caseId, digest: release!.digest }
  })
  const input: RunStart = { scope: { areaId: 'finance', runId, caseId, releaseDigest: digest }, workflow, startedBy: { kind: 'person', id: operator.id }, forPerson: null, input: { amount }, content: null, startedAt: now.toISOString(), level: 1, parentRunId: null }
  await engine.start({ runId, program: PROGRAM, input: input as unknown as Json })
  return runId
}
const activated = async (options: TestReleaseOptions): Promise<string> => {
  const id = await installedRelease(program, options)
  expect((await call(program, operator, 'POST', `${at}/${id}/activate`, { reason: 'Go' })).status).toBe(200)
  return id
}
const rowsOf = (runs: string[]): Promise<RunRow[]> => inFinance((tx) => Promise.all(runs.map((id) => getRun(tx, id))))
const areAll = (runs: string[], state: string) => until(`${runs.length} runs are ${state}`, async () => (await rowsOf(runs)).every((run) => run.state === state))
/** The word from outside, for every run that waits for it with this amount. */
const sayGo = (amount: string, eventId: string) => program.runtime.workflows.events.tell({ areaId: 'finance', event: 'go', key: amount, value: {}, eventId, by: { kind: 'person', id: 'person-1' } })
/** The row of the table that has decided, out of the record of the run. */
const rowOf = async (runId: string): Promise<string | null | undefined> =>
  (await program.runtime.record.read({ areaId: 'finance', runId, after: 0, limit: 50 })).flatMap(({ event }) => (event.type === 'rule.decided' ? [event.row] : []))[0]

test('what a release does that the active one does not, with what lets it do more first; the active one says what it replaced', async () => {
  const text = (files: Map<string, Uint8Array>, path: string, change: (text: string) => string) => files.set(path, new TextEncoder().encode(change(new TextDecoder().decode(files.get(path)))))
  const files = (more: (files: Map<string, Uint8Array>) => void = () => {}) => {
    const all = new Map(refundFiles())
    text(all, 'agent-package.yaml', (yaml) => yaml.replace(/^name: .*$/m, 'name: compared'))
    more(all)
    return all
  }
  const install = async (version: string, more?: (files: Map<string, Uint8Array>) => void): Promise<string> => (await call(program, operator, 'POST', at, await newRelease({ version, files: files(more) }))).body.release.id
  const changes = (id: string, query = '', who = auditor) => call(program, who, 'GET', `${at}/${id}/changes${query}`)
  const activate = async (id: string) => expect((await call(program, operator, 'POST', `${at}/${id}/activate`, { reason: 'Next' })).status).toBe(200)
  const words = 'Take only what the letter says. '.repeat(20)
  const first = await install('1.0.0', (all) => text(all, 'agents/letter-reader.yaml', (yaml) => yaml.replace(/^role: .*$/m, `role: "${words}Then stop."`)))
  const second = await install('1.1.0', (all) => {
    text(all, 'agents/letter-reader.yaml', (yaml) => yaml.replace(/^role: .*$/m, `role: "${words}Then wait."`))
    text(all, 'ontology/actions/book-refund.yaml', (yaml) => yaml.replace('max: "5000.00"', 'max: "8000.00"').replace(/quote: [^}]*/, 'quote: "Words that not everybody may read" '))
  })
  await inFinance((tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: {}, by: 'olga', at: quick.now() }))
  // nothing is active yet, so there is nothing to compare it with
  expect((await changes(first)).body).toEqual({ before: null, total: { riskier: 0, unclear: 0, neutral: 0, safer: 0 }, changes: [] })
  await activate(first)
  expect((await changes(first)).body.before).toBeNull()

  const { status, body } = await changes(second)
  expect(status).toBe(200)
  expect(body.before).toEqual({ id: first, version: '1.0.0' })
  expect(body.total).toEqual({ riskier: 1, unclear: 0, neutral: 2, safer: 0 })
  expect(body.changes[0]).toMatchObject({ key: 'action.limit', kind: 'changed', risk: 'riskier', part: 'actions', id: 'book-refund', title: 'Book a refund', inside: [], before: { max: '5000.00' }, after: { max: '8000.00' }, isCut: false })
  // of a long text only the words, and never the words of a source
  expect(body.changes.find(({ key }: { key: string }) => key === 'agent.role')).toMatchObject({ words: [{ kind: 'gap' }, { kind: 'same' }, { kind: 'removed', text: 'stop' }, { kind: 'added', text: 'wait' }, { kind: 'same', text: '.' }] })
  expect(body.changes.map(({ key }: { key: string }) => key).sort()).toEqual(['action.limit', 'agent.role', 'entry.source'])
  expect(JSON.stringify(body)).not.toContain('not everybody')

  // back is the same way, and the page knows which one was active before
  await activate(second)
  const [active] = (await call(program, auditor, 'GET', `${at}?only=active&package=compared`)).body.releases
  expect(active).toMatchObject({ id: second, before: { id: first, version: '1.0.0', state: 'installed' } })
  expect((await changes(first)).body).toMatchObject({ before: { id: second, version: '1.1.0' }, total: { riskier: 0, safer: 1 }, changes: [{ key: 'action.limit', risk: 'safer', before: { max: '8000.00' }, after: { max: '5000.00' } }, {}, {}] })
  expect((await changes(second)).body).toMatchObject({ before: { id: first }, total: { riskier: 1 } })
  await activate(first)
  expect((await call(program, auditor, 'GET', `${at}/${first}`)).body.before).toEqual({ id: second, version: '1.1.0', state: 'installed' })
  expect((await changes(second, `?from=${second}`)).body).toMatchObject({ before: { id: second }, changes: [] })

  const other = (await call(program, operator, 'POST', at, await newRelease())).body.release.id
  expect((await changes(second, `?from=${other}`)).status).toBe(404)
  expect((await changes(second, '?from=gone')).status).toBe(404)
  expect((await changes('gone')).status).toBe(404)
  await t.owner`update releases set archive_digest = ${'0'.repeat(64)} where id = ${first}`
  expect(await changes(second)).toMatchObject({ status: 409, body: { error: { reason: 'release_unusable' } } })
  await t.owner`delete from active_releases where package = 'compared'`
}, 30_000)

test('two large releases are compared beside the program: everybody else is answered meanwhile', async () => {
  // texts in which every word is another one: the slowest that a comparison has to do for its size
  const words = (letter: string, skill: number) => Array.from({ length: 14_000 }, (_, word) => `${letter}${(word * 7_919 + skill) % 100_000}`).join(' ')
  const large = (letter: string) => {
    const all = new Map(refundFiles())
    all.set('agent-package.yaml', new TextEncoder().encode(new TextDecoder().decode(all.get('agent-package.yaml')).replace(/^name: .*$/m, 'name: large')))
    for (let skill = 0; skill < 60; skill++) all.set(`skills/s${skill}/SKILL.md`, new TextEncoder().encode(`---\nname: s${skill}\ndescription: Words.\n---\n${words(letter, skill)}\n`))
    return all
  }
  const install = async (version: string, letter: string): Promise<string> => (await call(program, operator, 'POST', at, await newRelease({ version, files: large(letter) }))).body.release.id
  const [first, second] = [await install('1.0.0', 'a'), await install('1.1.0', 'b')]

  // the program and this test share one thread, so whatever holds the program holds this clock too
  let [last, longest, isDone] = [performance.now(), 0, false]
  const timer = setInterval(() => {
    longest = Math.max(longest, performance.now() - last)
    last = performance.now()
  }, 5)
  const began = performance.now()
  const comparison = call(program, auditor, 'GET', `${at}/${second}/changes?from=${first}`).finally(() => (isDone = true))
  let answers = 0
  for (; !isDone; answers++) expect((await call(program, auditor, 'GET', `${at}?limit=1`)).status).toBe(200)
  const took = performance.now() - began
  clearInterval(timer)

  const { status, body } = await comparison
  expect(status).toBe(200)
  expect(body).toMatchObject({ before: { id: first, version: '1.0.0' }, total: { riskier: 0, unclear: 0, safer: 0, neutral: 60 } })
  expect(body.changes).toHaveLength(60)
  expect(took).toBeGreaterThan(500)
  expect(longest).toBeLessThan(took / 3)
  expect(answers).toBeGreaterThan(10)

  // whoever closes the page in the middle ends it, and the log does not call that a fault of the Runtime
  const from = t.lines.length
  const page = new AbortController()
  const left = fetch(`${program.url}${at}/${first}/changes?from=${second}`, { headers: auditor.headers, signal: page.signal }).then(({ status }) => status, () => 'left')
  await Bun.sleep(200)
  page.abort()
  expect(await left).toBe('left')
  await until('the program has noticed it', async () => t.lines.slice(from).some(({ event }) => event === 'request'))
  expect(t.lines.slice(from).map(({ event, route, status }) => [event, route, status])).toEqual([['caller_gone', 'releases.changes', undefined], ['request', 'releases.changes', 400]])
}, 60_000)

test('a run of the program takes its steps from the installed release, and its page has their names', async () => {
  const releaseId = await installedRelease(program, { version: '5.0.0', add: { 'workflows/short.yaml': SHORT } })
  const runId = await start(releaseId)
  await until('the run is over', async () => ['done', 'failed'].includes(String(await program.runtime.engine.status(runId))))
  const { body } = await call(program, auditor, 'GET', `/api/v1/areas/finance/runs/${runId}`)
  expect(body).toMatchObject({ state: 'done', error: null, release: { version: '5.0.0' }, names: { workflows: { short: 'A short one', refund: 'Refund a customer' }, steps: { decide: { title: 'Is it allowed?', kind: 'rule' } }, agents: { 'letter-reader': expect.any(String) } } })
  // its record names the release
  expect(await call(program, operator, 'POST', `${at}/${releaseId}/delete`, { reason: 'Old' })).toMatchObject({ status: 409, body: { error: { message: 'This release cannot be deleted. The record still has runs of it, or of a package that uses it.' } } })
})

test('20 runs that wait on version 1 end with its limit although version 2 with another limit is active, also over a restart; a new run takes version 2', async () => {
  const first = await activated({ version: '7.0.0', add: FILES })
  const old = await Promise.all(Array.from({ length: 20 }, () => start(null, 'patient')))
  await areAll(old, 'waiting')
  const second = await activated({ version: '7.1.0', add: { ...FILES, ...LOW_LIMIT } })
  const between = await start(null, 'patient')
  await areAll([between], 'waiting')
  expect((await call(program, auditor, 'GET', `${at}?limit=2`)).body.releases.map((one: any) => [one.version, one.isActive, one.openRuns])).toEqual([['7.1.0', true, 1], ['7.0.0', false, 20]])

  // another process goes on with them, and reads both packages again
  await program.stop()
  program = await t.start({ env: {}, clock: quick, connectionsIn: 'database' })
  expect(await sayGo('20.00', 'go-1')).toBe(21)
  const next = await start(null)
  await areAll([...old, between, next], 'done')
  const rows = await rowsOf([...old, between, next])
  expect(rows.map(({ releaseId }) => releaseId)).toEqual([...Array(20).fill(first), second, second])
  expect(await Promise.all([...old, between, next].map(rowOf))).toEqual([...Array(20).fill('paid'), 'too-much', 'too-much'])
}, 60_000)

test('tests that have become too old: the program says so once to the operators, and the active release goes on', async () => {
  const id = await activated({ version: '9.0.0', add: FILES })
  const DAY = 86_400_000
  const ahead = TESTED.getTime() + 100 * DAY - firstDay
  const later = { ...quick, now: () => new Date(quick.now().getTime() + ahead), waitUntil: (time: Date, signal?: AbortSignal) => quick.waitUntil(new Date(time.getTime() - ahead), signal) }
  const startLater = () => t.start({ parts: (base) => [releasesPart(base)], env: {}, clock: later }, t.settings((text) => text.replace('    releasesFolder: ./drop\n', '')))
  const told = async () => ((await call(program, operator, 'GET', '/api/v1/areas/finance/troubles')).body.troubles as any[]).filter(({ code }) => code === 'release.tests')
  const second = await startLater()
  await until('the operators are told', async () => (await told()).length > 0)
  const [one] = await told()
  expect(one).toMatchObject({ about: { release: id, package: 'refund', version: '9.0.0', why: 'too_old' }, message: expect.stringMatching(new RegExp(`^refund 9\\.0\\.0 is active and goes on\\. The tests ran on ${TESTED.toISOString().slice(0, 10)}, and they count for 90 days\\.`)) })
  expect(t.lines).toContainEqual(expect.objectContaining({ level: 'warn', event: 'release_tests', area: 'finance', release: id, why: 'too_old' }))
  // every sign-in of today is over by then
  expect((await call(second, await addPerson(second, 'Lea', { finance: ['auditor'] }), 'GET', `${at}/${id}`)).body).toMatchObject({ isActive: true, tests: { result: 'passed', reasons: [{ code: 'too_old' }] } })
  expect((await call(program, operator, 'POST', `/api/v1/areas/finance/troubles/${one.id}/note`, { times: one.times })).status).toBe(204)
  await second.stop()
  await (await startLater()).stop()
  expect(await told()).toEqual([])
  const next = await start(null)
  await areAll([next], 'done')
})

test('the time of a key that signs the active release ends soon: the program tells the operators, and with a later day in the settings the entry is gone', async () => {
  await activated({ version: '14.0.0', add: FILES })
  const startUntil = (days: number) => t.start({ parts: (base) => [releasesPart(base)], env: {}, clock: quick }, t.settings((text) => `${text.replace('    releasesFolder: ./drop\n', '')}releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem }, validUntil: "${new Date(quick.now().getTime() + days * 86_400_000).toISOString()}" }\n`))
  const told = async () => ((await call(program, operator, 'GET', '/api/v1/areas/finance/troubles')).body.troubles as any[]).filter(({ code }) => code === 'release.key_ends_soon')
  const second = await startUntil(10)
  await until('the operators are told', async () => (await told()).length > 0)
  expect(await told()).toEqual([expect.objectContaining({ about: { name: 'Test', key: expect.stringMatching(/^[0-9a-f]{16}$/) }, times: 1, message: expect.stringMatching(/^The time of the release key "Test" is over on 2027-01-\d\d at .* Nobody else has signed the newest version of: refund\. /) })])
  expect((await call(second, server, 'POST', at, await newRelease({ version: '14.1.0' }))).status).toBe(201)
  await second.stop()
  const third = await startUntil(20)
  await until('the entry is gone', async () => (await told()).length === 0)
  await third.stop()
})

test('a key that is revoked in the settings takes its releases along at the next start, and the operators are told', async () => {
  const id = await activated({ version: '6.0.0', add: FILES })
  const runs = [await start(null, 'patient', '31.00'), await start(null, 'patient', '32.00')]
  await areAll(runs, 'waiting')
  // the program with the engine goes on beside it, and knows nothing of the other settings
  const startWith = (state: string) => t.start({ parts: (base) => [releasesPart(base)], env: {}, clock: quick }, t.settings((text) => text.replace('    releasesFolder: ./drop\n', '') + `releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem }, state: ${state} }\n`))
  const second = await startWith('revoked')
  expect((await inFinance((tx) => releaseForNewRun(tx, 'refund'))).kind).toBe('revoked')
  expect((await call(second, auditor, 'GET', `${at}/${id}`)).body).toMatchObject({ state: 'revoked', stateReason: 'The key "Test" was revoked.', isActive: true, canBeOpened: true })
  expect(await call(second, server, 'POST', at, await newRelease({ version: '6.1.0' }))).toMatchObject({ status: 400, body: { error: { reason: 'key_revoked' } } })
  expect(await call(second, operator, 'POST', `${at}/${id}/activate`, { reason: 'Still' })).toMatchObject({ status: 409, body: { error: { reason: 'release_revoked' } } })
  expect((await call(second, operator, 'GET', '/api/v1/areas/finance/troubles')).body.troubles).toContainEqual(expect.objectContaining({ code: 'release.revoked', about: { release: id, package: 'refund', version: '6.0.0' } }))
  expect(t.lines).toContainEqual(expect.objectContaining({ event: 'release_revoked', area: 'finance', release: id }))

  // the open runs do nothing more until an operator decides: one goes on to its end with its release, and the others are ended
  expect(await sayGo('31.00', 'go-31')).toBe(1)
  await areAll([runs[0]!], 'paused')
  const stops = async () => (await call(program, operator, 'GET', '/api/v1/areas/finance/stops')).body.stops
  const [held] = await stops()
  expect(await stops()).toEqual([{ ...held, covers: 'release', id, form: 'pause', by: 'server:settings', byName: 'settings', reason: 'Nobody trusts refund 6.0.0 any more. The key "Test" was revoked.', openRuns: 2, waitingRuns: 1 }])
  const mails = async () => Promise.all((await readdir(join(t.folder, 'mail')).catch(() => [])).filter((name) => name.endsWith('.txt')).map((name) => readFile(join(t.folder, 'mail', name), 'utf8')))
  await until('the email is there', async () => (await mails()).some((mail) => mail.startsWith(`To: ${operator.id}@acme.test\nSubject: `) && mail.includes('Runs are stopped until you decide. Let them go on, or end them.\n') && mail.includes('/areas/finance/agents\n')))
  expect((await mails()).join()).not.toContain('refund')
  expect(await call(program, auditor, 'DELETE', `/api/v1/areas/finance/stops/${held.stopId}`, { reason: 'Mine' })).toMatchObject({ status: 403 })
  expect((await call(program, operator, 'DELETE', `/api/v1/areas/finance/stops/${held.stopId}`, { reason: 'I know this one.' })).status).toBe(204)
  await areAll([runs[0]!], 'done')
  expect(await rowOf(runs[0]!)).toBe('paid')
  expect((await call(program, operator, 'POST', '/api/v1/areas/finance/stops', { covers: 'release', id, form: 'end', reason: 'The key was stolen.' })).status).toBe(201)
  await areAll([runs[1]!], 'canceled')
  await until('the stop ends itself', async () => (await stops()).length === 0)
  // a start with the same settings asks nobody again
  await second.stop()
  await (await startWith('revoked')).stop()
  expect(await stops()).toEqual([])
  await (await startWith('active')).stop()
  expect((await inFinance((tx) => releaseForNewRun(tx, 'refund'))).kind).toBe('ready')
  expect(RELEASE_KEY.trust.state).toBe('active')
})

test('a run that had failed before its key was revoked: whoever lets it go on finds it stopped, and an operator decides once', async () => {
  const id = await activated({ version: '6.5.0', add: FILES })
  const runId = await start(null, 'broken')
  await areAll([runId], 'failed')
  const startWith = (state: string) => t.start({ parts: (base) => [releasesPart(base)], env: {}, clock: quick }, t.settings((text) => text.replace('    releasesFolder: ./drop\n', '') + `releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem }, state: ${state} }\n`))
  const stops = async () => (await call(program, operator, 'GET', '/api/v1/areas/finance/stops')).body.stops
  const words = async () => (await program.runtime.record.read({ areaId: 'finance', runId, after: 0, limit: 500 })).flatMap(({ event }) => (['step.retried', 'run.stopped', 'run.continued', 'run.finished'].includes(event.type) ? [event.type] : []))
  /** Until the engine and the row both say that the run is over. */
  const letGoOn = () => until('the step may run again', async () => (await call(program, operator, 'POST', `/api/v1/areas/finance/runs/${runId}/retry-step`, { step: 'look', reason: 'It answers again.' })).status === 204)
  const lift = async (stopId: string) => expect((await call(program, operator, 'DELETE', `/api/v1/areas/finance/stops/${stopId}`, { reason: 'I know this one.' })).status).toBe(204)

  // trusted: it goes on at once
  await letGoOn()
  await until('it failed again', async () => (await words()).length === 3)
  await (await startWith('revoked')).stop()
  // no run was open, so nobody had to decide
  expect(await stops()).toEqual([])

  await letGoOn()
  await areAll([runId], 'paused')
  const [held] = await stops()
  expect(await stops()).toMatchObject([{ covers: 'release', id, form: 'pause', by: 'server:settings', reason: 'Nobody trusts refund 6.5.0 any more. The key "Test" was revoked.', openRuns: 1, waitingRuns: 1 }])
  expect((await t.owner`select person_id from notices where about_id = ${held.stopId}`).map((notice: { person_id: string }) => notice.person_id)).toEqual([operator.id])
  await lift(held.stopId)
  await areAll([runId], 'failed')

  // this decision counts for the runs of the release from now on
  await letGoOn()
  await until('it failed again', async () => (await words()).filter((type) => type === 'run.finished').length === 4)
  expect(await words()).toEqual(['run.finished', 'step.retried', 'run.finished', 'step.retried', 'run.stopped', 'run.continued', 'run.finished', 'step.retried', 'run.finished'])
  expect(await stops()).toEqual([])

  // until an operator decides otherwise
  expect((await call(program, operator, 'POST', '/api/v1/areas/finance/stops', { covers: 'release', id, form: 'end', reason: 'The key was stolen.' })).status).toBe(201)
  await until('the stop ends itself', async () => (await stops()).length === 0)
  await letGoOn()
  await areAll([runId], 'paused')
  await lift((await stops())[0].stopId)
  await areAll([runId], 'failed')

  // trusted again, and revoked a second time: what was decided about the first time is over
  await (await startWith('active')).stop()
  await (await startWith('revoked')).stop()
  await letGoOn()
  await areAll([runId], 'paused')
  // trusted again: it goes on by itself
  await (await startWith('active')).stop()
  await areAll([runId], 'failed')
  expect(await stops()).toEqual([])
}, 30_000)

test('the object store is away while a release comes: the answer names it and not the database, the log has the reason, and it works again after', async () => {
  const file = await newRelease({ version: '9.9.9' })
  const objects = join(t.folder, 'objects')
  // root may write everywhere, so the folder becomes something that is no folder
  await rename(objects, `${objects}.away`)
  await writeFile(objects, '')
  try {
    const { status, body } = await call(program, server, 'POST', at, file)
    expect({ status, body }).toEqual({ status: 503, body: { error: { code: 'unavailable', message: 'The Runtime cannot reach its object store now. Try again in a moment.', requestId: expect.any(String) } } })
    expect(t.lines.find((line) => line.request === body.error.requestId)).toMatchObject({ event: 'request_failed', route: 'releases.install', error: 'StoreError', code: 'unreachable', objectStore: expect.stringMatching(/^E[A-Z]+$/) })
  } finally {
    await rm(objects)
    await rename(`${objects}.away`, objects)
  }
  expect(await call(program, server, 'POST', at, file)).toMatchObject({ status: 201 })
})

test('a company changes its key while cases wait: nothing stops, and each case ends as the release says that it began with; two people step back at once', async () => {
  const mine = { first: { version: '8.6.0', add: FILES }, second: { version: '8.7.0', add: { ...FILES, ...LOW_LIMIT } } }
  const first = await activated(mine.first)
  const old = [await start(null, 'patient', '81.00'), await start(null, 'patient', '82.00')]
  const second = await activated(mine.second)
  const young = [await start(null, 'patient', '83.00')]
  await areAll([...old, ...young], 'waiting')
  const revoked = async () => ((await call(program, operator, 'GET', '/api/v1/areas/finance/troubles')).body.troubles as any[]).filter(({ code, about }) => code === 'release.revoked' && [first, second].includes(about.release))

  // 1. the new key beside the old one
  const next = await testKey('Next')
  await writeFile(join(t.folder, 'next-key.pem'), next.trust.public_key)
  const startWith = async (old: string) => {
    await program.stop()
    program = await t.start({ env: {}, clock: quick, connectionsIn: 'database' }, t.settings((text) => `${text}releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem }, state: ${old} }\n    - { name: Next, publicKey: { file: ./next-key.pem } }\n`))
  }
  await startWith('active')
  // 2. the same files with it, also by a pipeline that sends them twice. The one with the old key comes once more, and changes nothing
  const signedAt = new Date('2026-12-28T10:00:00Z')
  for (const [id, options] of [[first, mine.first], [second, mine.second]] as const) {
    for (const file of [await testRelease(next, { ...options, signedAt }), await testRelease(next, { ...options, signedAt }), await newRelease(options)]) {
      expect(await call(program, server, 'POST', at, file)).toMatchObject({ status: 200, body: { release: { id, signer: 'Next', state: 'installed' } } })
    }
  }
  expect((await events()).filter(({ type, details }) => type === 'release.signed_again' && [first, second].includes(String(details.releaseId)))).toHaveLength(2)
  // 3. nobody trusts the old one any more
  await startWith('revoked')
  expect(await revoked()).toEqual([])
  expect((await call(program, operator, 'GET', '/api/v1/areas/finance/stops')).body.stops).toEqual([])
  expect(await call(program, server, 'POST', at, await newRelease({ version: '8.8.0' }))).toMatchObject({ status: 400, body: { error: { reason: 'key_revoked' } } })
  // Studio takes the active one back while its case waits: nothing new starts, and the case goes on. An operator can bring it back
  const { digest } = (await call(program, operator, 'GET', `${at}/${second}`)).body
  expect(await program.runtime.releases.takeBack('finance', [digest])).toMatchObject([{ id: second }])
  expect((await call(program, operator, 'GET', `${at}/${second}`)).body).toMatchObject({ state: 'retired', isActive: false, openRuns: 1 })
  for (const amount of ['81.00', '83.00']) expect(await sayGo(amount, `go-${amount}`)).toBe(1)
  await areAll([old[0]!, ...young], 'done')
  expect([await rowOf(old[0]!), await rowOf(young[0]!)]).toEqual(['paid', 'too-much'])

  expect(await call(program, operator, 'POST', `${at}/${second}/activate`, { reason: 'It is right here.' })).toMatchObject({ status: 200, body: { release: { isActive: true } } })

  // then it is wrong all the same, and two people bring the old one back, which somebody has retired
  expect((await call(program, operator, 'POST', `${at}/${first}/retire`, { reason: 'Old' })).status).toBe(200)
  const back = await Promise.all([1, 2].map(() => call(program, operator, 'POST', `${at}/${first}/activate`, { reason: 'The new one pays too little.', instead: second })))
  expect(back.map(({ status, body }) => [status, body.release.version, body.release.isActive])).toEqual(Array(2).fill([200, '8.6.0', true]))
  const again = await start(null)
  expect(await sayGo('82.00', 'go-82.00')).toBe(1)
  await areAll([again, old[1]!], 'done')
  expect([await rowOf(again), await rowOf(old[1]!)]).toEqual(['paid', 'paid'])
  expect((await rowsOf([...old, ...young, again])).map(({ releaseId }) => releaseId)).toEqual([first, first, second, first])
}, 60_000)
