/** Releases through HTTP, through the watched folder, and in the runs of the running program, with real signatures and a real database. */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { PROGRAM, type RunStart } from '@nexgile/agent-runtime/interpreter'
import { testKey, testRelease } from '@nexgile/agent-runtime/releases/testing'
import { addRun, getRelease, listAreaEvents, putConnection, releaseForNewRun, takeCase } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdir, writeFile } from 'node:fs/promises'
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
/** Ten times as fast, so that nobody waits for the looks into the folder. */
const began = Date.now()
const quick = {
  now: () => new Date(began + (Date.now() - began) * 10),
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
  program = await t.start({ env: {}, clock: quick })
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
      id: expect.any(String), package: 'refund', version: '2.0.0', digest: expect.stringMatching(/^[0-9a-f]{64}$/), signer: 'Test', signedAt: '2026-12-20T10:00:00.000Z', state: 'installed', stateReason: null,
      installedAt: expect.any(String), installedBy: { id: server.id, name: 'operator of finance' }, bytes: file.length, isActive: false, activated: null,
    },
    missingConnections: ['ledgerly'], missingModels: [], missingReserves: ['reserve'],
  })
  expect(await call(program, server, 'POST', at, file)).toMatchObject({ status: 200, body: first.body })

  const { id } = first.body.release
  const activate = (release: string, body: object, who = operator) => call(program, who, 'POST', `${at}/${release}/activate`, body)
  const refused = await activate(id, { reason: 'New limit' })
  expect(refused).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'missing_connections', message: 'This release needs the connection "ledgerly", which this area does not have. Set it up first.', fields: [{ field: 'ledgerly', message: 'is missing in this area' }] } } })
  await inFinance((tx) => putConnection(tx, { name: 'ledgerly', kind: 'openapi', settings: {}, by: 'olga', at: quick.now() }))
  expect(await activate(id, { reason: 'New limit', instead: null })).toMatchObject({ status: 200, body: { release: { id, isActive: true, activated: { by: { id: operator.id, name: 'Olga' }, reason: 'New limit' } }, before: null, missingReserves: ['reserve'] } })

  const next = (await call(program, operator, 'POST', at, await newRelease({ version: '2.1.0' }))).body.release.id
  // somebody who still sees the page from before the first one was active
  expect(await activate(next, { reason: 'Mine', instead: null })).toMatchObject({ status: 409, body: { error: { reason: 'another_is_active', message: expect.stringContaining('refund 2.0.0') } } })
  expect(await activate(next, { reason: 'Mine', instead: id }, server)).toMatchObject({ status: 200, body: { release: { version: '2.1.0', isActive: true }, before: { version: '2.0.0', isActive: false } } })
  expect(await activate(id, { reason: 'It asks too often' })).toMatchObject({ status: 200, body: { release: { version: '2.0.0' }, before: { version: '2.1.0' } } })

  const list = await call(program, auditor, 'GET', `${at}?package=refund`)
  expect(list.body.releases.map((one: any) => [one.version, one.isActive, one.openRuns])).toEqual([['2.1.0', false, 0], ['2.0.0', true, 0]])
  expect(list.body.space).toEqual({ releases: 2, bytes: list.body.releases.reduce((all: number, one: any) => all + one.bytes, 0) })
  const page = await call(program, auditor, 'GET', `${at}?limit=1`)
  expect((await call(program, auditor, 'GET', `${at}?limit=1&before=${encodeURIComponent(page.body.next)}`)).body.releases).toMatchObject([{ version: '2.0.0' }])

  expect(await call(program, operator, 'POST', `${at}/${id}/delete`, { reason: 'Old' })).toMatchObject({ status: 409, body: { error: { reason: 'in_use', message: 'This release cannot be deleted. It is the active one.' } } })
  expect(await call(program, operator, 'POST', `${at}/${id}/retire`, { reason: 'It books twice' })).toMatchObject({ status: 200, body: { release: { state: 'retired', stateReason: 'It books twice', isActive: false }, openRuns: 0 } })
  expect((await call(program, operator, 'POST', `${at}/${id}/delete`, { reason: 'Old' })).status).toBe(204)
  expect(await call(program, auditor, 'GET', `${at}/${id}`)).toMatchObject({ status: 404, body: { error: { reason: 'not_found' } } })
  expect(await call(program, auditor, 'GET', `${at}/${next}`)).toMatchObject({ status: 200, body: { version: '2.1.0', needsConnections: ['ledgerly'], missingConnections: [], canBeOpened: true, openRuns: 0 } })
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
/** As the start of runs does it (RTM-7): first the row, then the engine. */
async function start(releaseId: string): Promise<string> {
  const { engine } = program.runtime
  const runId = Bun.randomUUIDv7()
  const now = quick.now()
  const { caseId, digest } = await inFinance(async (tx) => {
    const taken = await takeCase(tx, { package: 'refund', workflow: 'short', key: runId, caseId: Bun.randomUUIDv7(), runId, until: now, at: now })
    await addRun(tx, { id: runId, caseId: taken.caseId, releaseId, package: 'refund', workflow: 'short', state: 'queued', startedBy: { kind: 'person', id: operator.id }, input: { inline: { amount: '20.00' } }, at: now })
    return { caseId: taken.caseId, digest: (await getRelease(tx, releaseId))!.digest }
  })
  const input: RunStart = { scope: { areaId: 'finance', runId, caseId, releaseDigest: digest }, workflow: 'short', startedBy: { kind: 'person', id: operator.id }, forPerson: null, input: { amount: '20.00' }, content: null, startedAt: now.toISOString(), level: 1, parentRunId: null }
  await engine.start({ runId, program: PROGRAM, input: input as unknown as Json })
  return runId
}

test('a run of the program takes its steps from the installed release, and its page has their names', async () => {
  const releaseId = await installedRelease(program, { version: '5.0.0', add: { 'workflows/short.yaml': SHORT } })
  const runId = await start(releaseId)
  await until('the run is over', async () => ['done', 'failed'].includes(String(await program.runtime.engine.status(runId))))
  const { body } = await call(program, auditor, 'GET', `/api/v1/areas/finance/runs/${runId}`)
  expect(body).toMatchObject({ state: 'done', error: null, release: { version: '5.0.0' }, names: { workflows: { short: 'A short one', refund: 'Refund a customer' }, steps: { decide: { title: 'Is it allowed?', kind: 'rule' } }, agents: { 'letter-reader': expect.any(String) } } })
  // its record names the release
  expect(await call(program, operator, 'POST', `${at}/${releaseId}/delete`, { reason: 'Old' })).toMatchObject({ status: 409, body: { error: { message: 'This release cannot be deleted. The record still has runs of it.' } } })
})

test('a key that is revoked in the settings takes its releases along at the next start, and the operators are told', async () => {
  const id = await installedRelease(program, { version: '6.0.0' })
  expect((await call(program, operator, 'POST', `${at}/${id}/activate`, { reason: 'Go' })).status).toBe(200)
  const start = (state: string) => t.start({ parts: (base) => [releasesPart(base)], env: {}, clock: quick }, t.settings((text) => text.replace('    releasesFolder: ./drop\n', '') + `releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem }, state: ${state} }\n`))
  const second = await start('revoked')
  expect((await inFinance((tx) => releaseForNewRun(tx, 'refund'))).kind).toBe('revoked')
  expect((await call(second, auditor, 'GET', `${at}/${id}`)).body).toMatchObject({ state: 'revoked', stateReason: 'The key "Test" was revoked.', isActive: true, canBeOpened: true })
  expect(await call(second, server, 'POST', at, await newRelease({ version: '6.1.0' }))).toMatchObject({ status: 400, body: { error: { reason: 'key_revoked' } } })
  expect(await call(second, operator, 'POST', `${at}/${id}/activate`, { reason: 'Still' })).toMatchObject({ status: 409, body: { error: { reason: 'release_revoked' } } })
  expect((await call(second, operator, 'GET', '/api/v1/areas/finance/troubles')).body.troubles).toContainEqual(expect.objectContaining({ code: 'release.revoked', about: { release: id, package: 'refund', version: '6.0.0' } }))
  expect(t.lines).toContainEqual(expect.objectContaining({ event: 'release_revoked', area: 'finance', release: id }))
  await second.stop()
  await (await start('active')).stop()
  expect((await inFinance((tx) => releaseForNewRun(tx, 'refund'))).kind).toBe('ready')
  expect(RELEASE_KEY.trust.state).toBe('active')
})
