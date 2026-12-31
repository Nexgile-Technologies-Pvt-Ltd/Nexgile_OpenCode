/**
 * "Try it" on the page of a system (ACT-8, #2142), over its routes, with the real program and its real engine against the made-up systems: what comes
 * back, what is refused before the system is asked, what a person is asked first, and that nothing reaches a connection for real work.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { DEV_GITHUB, type FakeApps, githubToken, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import type { Tries } from '@nexgile/agent-runtime/tries'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const LEFT_MS = 4_000
let apps: FakeApps
let t: TestInstallation
let program: Program
let otto: TestCaller
let bea: TestCaller

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  const line = (settings: object, more: object = { test: true }) => JSON.stringify({ kind: 'app', settings: { app: 'github', sign_in: 'key', made_up: apps.url, ...settings }, secret: { env: 'SHOP_KEY' }, ...more })
  t = await createInstallation((text) => text
    .replace(/^( {2}finance:\n)/m, `$1    forTests: true
    features: [connections, files]
    connections:
      code: ${line({})}
      narrow: ${line({ actions: ['read-issue', 'write-comment'], only: { 'write-comment': { repo: ['acme/shop'] } } })}
      own: ${line({ sign_in: { person: { client_id: DEV_GITHUB.clientId } } })}
      live: ${line({ made_up: undefined }, {})}
`)
    .replace(/^( {2}sales:\n)/m, `$1    features: [connections]\n    connections: { code: ${line({})} }\n`))
  program = await t.start({ env: { ...t.env, SHOP_KEY: githubToken('eddie') }, tryTimes: { leftMs: LEFT_MS } })
  otto = await addPerson(program, 'Otto', { finance: ['operator'], sales: ['operator'] })
  bea = await addPerson(program, 'Bea', { finance: ['builder'] })
})
afterAll(async () => {
  await t?.drop()
  await apps?.stop()
})

const state = () => apps.state('github') as any
const path = (connection: string, area = 'finance') => `/api/v1/areas/${area}/connections/${connection}/tries`
const start = (action: string, input: object, { connection = 'code', by = otto, id = crypto.randomUUID() as string, area = 'finance', files }: { connection?: string; by?: TestCaller; id?: string; area?: string; files?: object[] } = {}) =>
  call(program, by, 'POST', path(connection, area), { id, action, input, ...(files && { files }) })
const look = (id: string, connection = 'code', by = otto) => call(program, by, 'GET', `${path(connection)}/${id}`)
/** What the page shows when it is over, or waits for somebody. */
async function tried(action: string, input: object, more: Parameters<typeof start>[2] = {}): Promise<any> {
  const { status, body } = await start(action, input, more)
  if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`)
  let seen: any
  await until(`${action} is tried`, async () => ((seen = (await look(body.id, more.connection)).body).state !== 'works'))
  return { id: body.id, ...seen }
}

const SHOP = { repo: 'acme/shop' }
const refusal = ({ status, body }: { status: number; body: any }) => [status, body.error?.reason, body.error?.message]

test('a read gives what the system says', async () => {
  const seen = await tried('read-issue', { ...SHOP, issue: 1 })
  expect(seen).toMatchObject({ state: 'done', problem: null, asks: null, output: { value: { issue: 1, title: expect.any(String) } }, endedAt: expect.any(String) })
  // whoever builds agents may see what an action does, too
  expect(await tried('read-issue', { ...SHOP, issue: 1 }, { by: bea })).toMatchObject({ state: 'done' })
})

test('an action changes the system once, and what the system says is enough: the same try that is sent again is the same one', async () => {
  const comments = () => state().issues.find(({ issue }: { issue: string }) => issue === 'acme/shop#1').comments.length
  const [before, id, input] = [comments(), crypto.randomUUID(), { ...SHOP, issue: 1, text: 'Tried on the page.' }]
  const seen = await tried('write-comment', input, { id })
  expect(seen).toMatchObject({ state: 'done', problem: null, output: { value: { repo: 'acme/shop', link: expect.stringContaining('/issues/1#issuecomment-') } } })
  expect(await tried('write-comment', input, { id })).toEqual(seen)
  expect(comments()).toBe(before + 1)
  // and another try is another one
  await tried('write-comment', input)
  expect(comments()).toBe(before + 2)
})

test('what the settings and the system refuse is told in their words, and no right is named that would not help', async () => {
  const main = state().branches['acme/shop'].main
  const refused = await tried('make-commit', { ...SHOP, branch: 'main', message: 'Tried', files: [{ path: 'a.txt', text: 'a' }] })
  expect(refused).toMatchObject({ state: 'failed', output: null, problem: { code: 'not_allowed', message: expect.stringMatching(/^The settings of this connection let an agent write only to these branches: .* so GitHub was not asked\. An administrator can name others\.$/) } })
  expect(state().branches['acme/shop'].main).toEqual(main)
  expect(await tried('find-issues', { words: 'a' }, { connection: 'narrow' })).toMatchObject({ state: 'failed', problem: { code: 'action_not_allowed', message: 'The settings of the connection "narrow" do not allow "find-issues".' } })
  expect(await tried('write-comment', { repo: 'acme/docs', issue: 1, text: 'No' }, { connection: 'narrow' })).toMatchObject({ state: 'failed', problem: { code: 'value_not_allowed', message: 'The settings of the connection "narrow" do not allow this value of "repo". An administrator has listed the possible ones.' } })
  expect(await tried('read-issue', { ...SHOP, issue: 999 })).toMatchObject({ state: 'failed', problem: { code: 'not_found' } })
})

/** So many runs of workflows GitHub has. */
const runs = async (): Promise<number> => (await tried('list-workflow-runs', { repo: 'acme/tools' })).output.value.length
const START = { repo: 'acme/tools', workflow: 'ci.yml', branch: 'main' }
/** It waits for a yes. Gives its number, and that of the question. */
async function asked(action: string, input: object): Promise<{ id: string; ask: string }> {
  const { id, asks } = await tried(action, input)
  return { id, ask: asks.id }
}
const answer = (id: string, ask: string, yes: 'yes' | 'no', connection = 'code') => call(program, otto, 'POST', `${path(connection)}/${id}/answer`, { ask, answer: yes })

test('where the system asks a person first, whoever tries it is asked, and only a yes sends it', async () => {
  const before = await runs()
  const { id, ask } = await asked('start-workflow', START)
  expect((await look(id)).body).toMatchObject({ state: 'waits', output: null, asks: { title: 'Start a workflow', input: { value: START }, shows: null }, endedAt: null })
  // another question, and the same one at another connection
  expect((await answer(id, crypto.randomUUID(), 'yes')).status).toBe(409)
  expect((await answer(id, ask, 'yes', 'narrow')).status).toBe(404)
  // somebody else who may try it too: the run is in the name of Otto, and so is the yes
  expect(await call(program, await addPerson(program, 'Olga', { finance: ['operator'] }), 'POST', `${path('code')}/${id}/answer`, { ask, answer: 'yes' })).toMatchObject({ status: 409, body: { error: { message: expect.stringContaining('only they answer') } } })
  expect(await runs()).toBe(before)
  expect((await answer(id, ask, 'no')).status).toBe(200)
  await until('it is refused', async () => (await look(id)).body.state === 'failed')
  expect((await answer(id, ask, 'yes')).status).toBe(409)
  expect(await runs()).toBe(before)
  const again = await asked('start-workflow', START)
  expect((await answer(again.id, again.ask, 'yes')).status).toBe(200)
  await until('it is done', async () => (await look(again.id)).body.state === 'done')
  expect(await runs()).toBe(before + 1)
})

test('what would come of a yes stands beside the question, as the system says it', async () => {
  const draft = await tried('make-release', { ...SHOP, tag: 'v9.0.0', title: 'Nine', text: 'What is new' })
  const waits = await tried('publish-release', { ...SHOP, release: draft.output.value.release })
  expect(waits).toMatchObject({ state: 'waits', asks: { shows: expect.any(Object) } })
})

test('a try that nobody looks at any more is ended, and nothing goes out', async () => {
  const before = await runs()
  const { id } = await asked('start-workflow', START)
  const tries = program.runtime.tries as unknown as Tries
  // as long as the page is open, it goes on
  for (let i = 0; i < 3; i++) (await Bun.sleep(LEFT_MS / 2), expect((await look(id)).body.state).toBe('waits'), await tries.endLeft())
  await Bun.sleep(LEFT_MS + 200)
  expect(await tries.endLeft()).toBeGreaterThan(0)
  await until('it is ended', async () => (await look(id)).body.state === 'stopped')
  expect(await runs()).toBe(before)
})

test('a file for a try is a made-up one with a name and a text', async () => {
  const draft = await tried('make-release', { ...SHOP, tag: 'v9.1.0', title: 'Nine one', text: 'What is new' })
  const seen = await tried('add-release-file', { ...SHOP, release: draft.output.value.release }, { files: [{ path: ['file'], name: 'notes.txt', text: 'Made up' }] })
  expect(seen).toMatchObject({ state: 'done' })
})

test('nothing reaches a connection for real work, or one of an area for real work', async () => {
  const input = { ...SHOP, issue: 1 }
  expect(refusal(await start('read-issue', input, { connection: 'live' }))).toEqual([409, 'connection_not_for_tests', 'The connection "live" is for real work. Mark one for tests in its settings, and try the action with that one.'])
  expect(refusal(await start('read-issue', input, { area: 'sales' }))).toEqual([409, 'area_not_for_tests', 'This area is for real work. Try an action in an area for tests.'])
  // the page of the connections knows it before anybody presses
  for (const [area, isForTests] of [['finance', true], ['sales', false]] as const) expect((await call(program, otto, 'GET', `/api/v1/areas/${area}/connections`)).body.isForTests).toBe(isForTests)
  expect(refusal(await start('read-issue', input, { connection: 'own' }))).toEqual([409, 'own_account_missing', 'With "own" each person works with an account of their own. Connect yours first.'])
})

test('a wrong input says at each field what is wrong, and nothing begins', async () => {
  const { status, body } = await start('make-pull-request', { ...SHOP, draft: 'yes', colour: 'red' })
  expect([status, body.error.reason]).toEqual([400, 'input_refused'])
  expect(body.error.fields.map(({ field, code }: { field: string; code: string }) => [field, code]).sort()).toEqual([['input.colour', 'unknown_field'], ['input.draft', 'wrong_type'], ['input.from', 'missing'], ['input.title', 'missing']])
  expect((await start('nothing', {})).status).toBe(404)
  expect((await start('read-issue', {}, { connection: 'nowhere' })).status).toBe(404)
  expect((await start('read-issue', { ...SHOP, issue: 1 }, { id: 'one' })).status).toBe(400)
  expect((await start('read-issue', { ...SHOP, issue: 1 }, { files: [{ path: ['issue'], name: 'a.txt', text: 'a' }] })).body.error.fields).toMatchObject([{ field: 'input.issue' }])
})

test('only a person who builds or looks after agents may try, in the own area, and sees only tries of this connection', async () => {
  const input = { ...SHOP, issue: 1 }
  const { id } = await tried('read-issue', input)
  const [auditor, other, key] = [await addPerson(program, 'Ada', { finance: ['auditor'] }), await addPerson(program, 'Sam', { sales: ['operator'] }), await addKey(program, 'finance', 'operator')]
  // of an area in which somebody has no part they hear nothing
  for (const [by, status] of [[auditor, 403], [key, 403], [other, 404]] as const) expect([(await start('read-issue', input, { by })).status, (await look(id, 'code', by)).status]).toEqual([status, status])
  expect((await look(id, 'narrow')).status).toBe(404)
  expect((await look(crypto.randomUUID())).status).toBe(404)
})

test('it counts as a try everywhere: its run says so, no release is there to activate, and the connection was not used by an agent', async () => {
  const { id } = await tried('read-issue', { ...SHOP, issue: 1 })
  const get = async (what: string) => (await call(program, otto, 'GET', `/api/v1/areas/finance/${what}`)).body
  expect((await get('runs')).runs.find((run: { id: string }) => run.id === id)).toMatchObject({ isTest: true, workflow: 'read:read-issue', startedBy: { kind: 'person', id: otto.id } })
  expect((await get('releases')).releases).toEqual([])
  expect((await get('connections')).connections.find(({ name }: { name: string }) => name === 'code').ready.usedAt).toBeNull()
})
