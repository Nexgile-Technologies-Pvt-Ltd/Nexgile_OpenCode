/**
 * What administrators have saved on pages, for the tests of a draft that somebody starts in Studio (found in the walk of #2116): the box "Tests of packages and
 * drafts may use it too" on the page of a connection says that they reach it. They run in a program of their own, which reads the settings file and has an
 * empty database, so the Runtime tells it what stands on the pages: the parts of the area, its connections, and what those for tests sign in with.
 */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { packPackage } from '@nexgile/agent-spec/release'
import { readReport } from '@nexgile/agent-spec/test-report'
import { DEV_TODOIST, type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import type { Program } from '../program.ts'
import { readSettings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { TASK_FILES } from './task-files.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const of = (area: string, path = '') => `/api/v1/areas/${area}${path}`
const TITLE = 'Order the chairs'
const draft = (() => {
  const files = packageOf({ ...TASK_FILES, 'tests/comes-back.yaml': `id: comes-back\ntitle: It is written down\nworkflow: note\ninput: { order: ${TITLE} }\nexpect: { result: taken, actions: [{ action: add-task, times: 1, with: { title: ${TITLE} } }] }\n` })
  const packed = packPackage(files)
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  return packed.archive
})()

let t: TestInstallation
let apps: FakeApps
let studio: MadeUpStudio
let server: ReturnType<MadeUpStudio['serve']>
let program: Program
let ada: TestCaller
const { TMPDIR } = process.env

beforeAll(async () => {
  process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'nexgile-studio-tests-'))
  studio = new MadeUpStudio(systemClock)
  server = studio.serve()
  apps = await startFakeApps({ port: 0 })
  t = await createInstallation((text) => `${text.replace('https://studio.example.com', `${server.url}\n  orders: [tests]\n  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }`)}
${['office', 'desk', 'shop'].map((id) => `  ${id}: { name: ${id}, timeZone: Europe/Berlin, forTests: true, features: [settings], connectionHosts: [127.0.0.1], roles: { administrator: { people: [owner@acme.test] } } }`).join('\n')}
network: { noProxy: [127.0.0.1] }
releases:
  keys:
    - { name: Test, publicKey: { file: ./release-key.pem } }
`)
  const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
  Object.assign(t.env, { TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!) })
  let text = ''
  t.settings((sound) => (text = sound))
  const file = join(t.folder, 'runtime.yaml')
  writeFileSync(file, text)
  const settings = () => readSettings(file, t.env)
  program = await t.start({ env: t.env, stopMs: 60_000 }, settings())
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, settings(), { out: () => {}, err: (words) => console.error(words) }, t.env)).toBe(0)
  await until('it is connected', () => studio.open === 1)
  ada = await addPerson(program, 'Ada', { office: ['administrator'], desk: ['administrator'], shop: ['administrator'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([apps?.stop(), server?.stop()])
  rmSync(process.env.TMPDIR!, { recursive: true, force: true })
  if (TMPDIR === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = TMPDIR
}, 60_000)

/** Every secret that went to a program of tests, for the look at the end of each test: none is in a log, an answer to Studio, a file or the settings of the tests. */
const secrets = new Set<string>()
afterEach(() => {
  const written = JSON.stringify([t.lines, [...studio.answers.values()], readdirSync(process.env.TMPDIR!), readFileSync(join(t.folder, 'runtime.yaml'), 'utf8')])
  for (const secret of secrets) expect(written).not.toContain(secret)
  expect(readdirSync(process.env.TMPDIR!).filter((name) => name.startsWith('nexgile-'))).toEqual([])
})

/** The result, and what the program of the tests says of itself where the test did not pass. */
async function ranTo(area: string): Promise<[string, string | null | undefined]> {
  const id = studio.order({ do: 'tests', id: crypto.randomUUID(), link: 1, area, tests: null, times: 1 }, draft)
  await until('the answer is there', () => studio.answers.has(id), 60_000)
  const answer = studio.answers.get(id)!.at(-1)!
  if (!('result' in answer)) throw new Error(JSON.stringify(answer))
  const read = readReport(new TextEncoder().encode(answer.result.report as string))
  if (!read.ok) throw new Error(read.message)
  const [run] = read.report.parts[0]!.cases[0]!.runs
  return [run!.result, run!.problem?.message ?? (run!.failures?.length ? JSON.stringify(run) : undefined)]
}
const written = () => (apps.state('todoist').tasks as Array<{ content: string; owner?: string }>).filter(({ content }) => content === TITLE).length
const turnOn = async (area: string) => expect((await call(program, ada, 'POST', of(area, '/new-parts'), { parts: [{ part: 'connections', on: true, replaces: null }], reason: 'For the tasks' })).status).toBe(200)
async function save(area: string, signIn: unknown, forTests = true): Promise<void> {
  const { status, body } = await call(program, ada, 'PUT', of(area, '/connections/to-dos'), { kind: 'app', settings: { app: 'todoist', sign_in: signIn, ...(forTests && { made_up: apps.url }) }, secret: null, test: forTests, replaces: null, reason: 'For the team' })
  expect([status, body]).toMatchObject([200, { state: 'changed' }])
}
async function giveSecret(area: string, value: string): Promise<void> {
  secrets.add(value)
  expect((await call(program, ada, 'PUT', of(area, '/connections/to-dos/secret'), { value })).status).toBe(200)
}

test('a connection of a page is reached with its key, as soon as somebody has given one, and only while it is marked for tests', async () => {
  expect(await ranTo('office')).toEqual(['could_not_run', 'The connection "to-dos" is not set up here. A test never touches it.'])
  // the part of the area that such a connection needs is turned on with a button, too
  await turnOn('office')
  await save('office', 'key')
  expect(await ranTo('office')).toEqual(['could_not_run', 'Nobody has given the secret of the connection "to-dos" yet. An administrator of the area does it on the page of the connection.'])
  expect(written()).toBe(0)
  await giveSecret('office', DEV_TODOIST.personalToken('eddie'))
  expect(await ranTo('office')).toEqual(['passed', undefined])
  expect(written()).toBe(1)
  // one for real work is known by its name alone
  await turnOn('shop')
  await save('shop', 'key', false)
  await giveSecret('shop', 'MARKER-key-for-real-work')
  expect(await ranTo('shop')).toEqual(['could_not_run', 'The connection "to-dos" is not marked as test. A test never touches it.'])
}, 120_000)

test('the account of the area is lent to them: they renew nothing, so it goes on for the real work', async () => {
  await turnOn('desk')
  await save('desk', { area: { client_id: DEV_TODOIST.clientId } })
  await giveSecret('desk', DEV_TODOIST.clientSecret)
  expect(await ranTo('desk')).toEqual(['could_not_run', 'No account of the area is connected to "to-dos" yet. An administrator of the area connects one.'])
  const give = async (seconds: number) => {
    const { access_token: access, refresh_token: refresh } = (await (await fetch(`${apps.url}/_dev/accounts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ system: 'todoist', account: 'nora' }) })).json()) as Record<string, string>
    for (const one of [access!, refresh!]) secrets.add(one)
    expect(await program.runtime.areaAccess.give('desk', 'to-dos', 'ada', { access: access!, refresh: refresh!, seconds })).toBe(true)
  }
  const kept = async () => (await t.owner`select state, changed_at::text as at, md5(ciphertext) as is from area_access where area_id = 'desk'`)[0] as { state: string; at: string; is: string }
  const before = written()
  await give(3600)
  const lent = await kept()
  expect(await ranTo('desk')).toEqual(['passed', undefined])
  expect([written(), await kept()]).toEqual([before + 1, lent])
  // it has ended: the Runtime renews it before the tests begin, and keeps what it got
  await give(0)
  const old = await kept()
  expect(await ranTo('desk')).toEqual(['passed', undefined])
  const now = await kept()
  expect([written(), now.state, now.is === old.is]).toEqual([before + 2, 'ready', false])
  expect((await call(program, ada, 'POST', of('desk', '/connections/to-dos/test'))).body).toMatchObject({ ok: true })
}, 120_000)
