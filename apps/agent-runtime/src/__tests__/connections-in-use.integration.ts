/**
 * Nobody takes away a connection that a release needs, or makes one of another kind of it (CNX-1, #2009): with the real program over its routes,
 * by one person and by two, with runs that are still open, with an account of an agent's own, and while somebody activates a release.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { HTTP_FILES, startHttpShop } from './http-shop.ts'
import { installedRelease } from './installed-release.ts'
import { activate } from './orders.ts'
import { killAll, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { openFilesIn, shopWorkflow } from './worker-shop.ts'

setDefaultTimeout(60_000)

const AREA = '/api/v1/areas/finance'
const shop = startHttpShop('key-1')
let file = ''
let t: TestInstallation
let program: Program
let ada: TestCaller
let abe: TestCaller
let mia: TestCaller

beforeAll(async () => {
  t = await createInstallation((text) => (file = `${text.replace(/^( {2}(?:finance|sales):\n)/gm, '$1    connectionHosts: [127.0.0.1]\n    features: [connections, settings]\n')}models:
  connections: { made-up: { kind: openai-compatible, address: "http://127.0.0.1:9/v1", key: none } }
  exchangeRates: { EUR: "1.10" }
  areas: { finance: { main: { connection: made-up, model: made-up, prices: { input: "1.00", output: "5.00" } } } }
`))
  program = await t.start({ fetch: undefined, env: t.env, repairTimes: { roundMs: 200, fineMs: 500 } })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
  abe = await addPerson(program, 'Abe', { finance: ['administrator'] })
  mia = await addPerson(program, 'Mia', { finance: ['operator'] })
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await shop.stop()
})
beforeEach(() => {
  shop.key = 'key-1'
})

const api = async (caller: TestCaller, method: string, path: string, body?: unknown, on: Program = program) => {
  const answer = await call(on, caller, method, `${AREA}/${path}`, body)
  if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const refusal = ({ status, body }: { status: number; body: any }) => ({ status, ...(status >= 300 && { reason: body.error.reason, message: body.error.message }) })
const HTTP = (more: object = {}) => ({ kind: 'http', settings: { url: shop.url, sign_in: 'bearer', test_path: '/me', ...more } })
const numberOf = async (name: string) => (await call(program, ada, 'GET', `${AREA}/connections/${name}`)).body.change ?? null
const save = async (name: string, value: object = HTTP(), secret: string | null = 'key-1') =>
  call(program, ada, 'PUT', `${AREA}/connections/${name}`, { secret: secret === null ? null : { token: secret }, test: false, replaces: await numberOf(name), reason: 'We need it', ...value })
const remove = async (name: string, by = ada, on: Program = program, replaces?: number) =>
  call(on, by, 'POST', `${AREA}/settings/connections.${name}/back`, { to: 0, replaces: replaces ?? (await numberOf(name)), reason: 'Nobody needs it' })
const names = async () => (await api(mia, 'GET', 'connections')).connections.map(({ name }: { name: string }) => name)
const READS = shopWorkflow('looks', ['read'], '{ amount: "${steps.order.output.amount}" }')
const begin = async (order: string): Promise<string> => (await api(mia, 'POST', 'workflows/looks/runs', { input: { order } })).runId
const stateOf = async (runId: string) => (await api(mia, 'GET', `runs/${runId}`)).state
/** A version that works without any connection. */
const without = () => activate(program, workflow())

test('one that was taken away is added again under its name, and once more because the answer got lost: it is there, and nobody is blamed', async () => {
  const add = (caller = ada) => call(program, caller, 'PUT', `${AREA}/connections/again`, { ...HTTP(), secret: { token: 'key-1' }, test: false, replaces: null, reason: 'We need it' })
  expect((await add()).status).toBe(200)
  expect((await remove('again')).status).toBe(200)
  const added = await add()
  expect(added.status).toBe(200)
  expect(await add()).toMatchObject({ status: 200, body: added.body })
  // whoever has not seen it is told that there is one
  expect(await add(await addPerson(program, 'Bo', { finance: ['administrator'] }))).toMatchObject({ status: 409 })
  expect((await remove('again')).status).toBe(200)
})

test('what an active release needs stays, and stays of its kind, and everything else of it can change', async () => {
  expect((await save('shop')).status).toBe(200)
  await openFilesIn('finance', program, HTTP_FILES, [READS])
  const version = (await api(mia, 'GET', 'releases')).releases.find((one: { isActive: boolean }) => one.isActive).version
  const said = `The connection "shop" is in use: orders ${version} needs it. First activate a version that works without it, or retire the release, and let its open runs come to their end.`
  const secret = async () => (await api(ada, 'GET', 'connections/shop')).secret
  expect(refusal(await remove('shop'))).toEqual({ status: 409, reason: 'in_use', message: said })
  expect(refusal(await save('shop', { kind: 'worker', settings: {} }, null))).toEqual({ status: 409, reason: 'in_use', message: `The connection "shop" cannot be one of the kind worker: orders ${version} as http needs it.` })
  expect([await names(), await secret()]).toEqual([['shop'], 'kept'])
  // nobody but the area is asked: the other area has none, and its own of this name can go
  expect((await call(program, ada, 'PUT', '/api/v1/areas/sales/connections/shop', { ...HTTP(), secret: null, test: false, replaces: null, reason: 'Ours' })).status).toBe(200)
  expect((await call(program, ada, 'POST', '/api/v1/areas/sales/settings/connections.shop/back', { to: 0, replaces: 1, reason: 'Not ours' })).status).toBe(200)
  expect((await save('shop', HTTP({ test_path: '/orders/1' }), null)).status).toBe(200)
  const runId = await begin('A-1')
  await until('it is done', async () => (await stateOf(runId)) === 'done')
})

test('a list says in one answer where each connection comes from, how it stands and who works with it, and the changes say what became of it', async () => {
  await save('listed', { ...HTTP(), test: true })
  await openFilesIn('finance', program, HTTP_FILES, [READS])
  const listed = async (name: string) => (await api(mia, 'GET', 'connections')).connections.find((one: { name: string }) => one.name === name)
  expect(await listed('shop')).toMatchObject({ kind: 'http', from: 'page', test: false, system: null, usedBy: [expect.any(String)], lastTest: null, waiting: 0 })
  expect(await listed('listed')).toMatchObject({ test: true, usedBy: [] })
  expect((await save('listed', HTTP(), null)).body.state).toBe('changed')
  expect(await listed('listed')).toMatchObject({ test: false })
  const whatOf = async () => (await api(mia, 'GET', 'connections/listed/changes')).changes.map(({ what }: { what: string }) => what)
  expect(await whatOf()).toEqual(['changed', 'secret_stored', 'added'])
  expect((await remove('listed')).status).toBe(200)
  await save('listed')
  expect(await whatOf()).toEqual(['secret_stored', 'added', 'removed', 'secret_removed', 'changed', 'secret_stored', 'added'])
  const older = (await api(mia, 'GET', 'connections/listed/changes')).changes[4].number
  expect((await api(mia, 'GET', `connections/listed/changes?before=${older}`)).changes.map(({ what }: { what: string }) => what)).toEqual(['secret_stored', 'added'])
  await remove('listed')
})

test('a run that is still open needs it too, also when another version is active or the release is retired', async () => {
  shop.key = 'key-2'
  const runId = await begin('A-2')
  await until('it waits', async () => (await api(mia, 'GET', 'connections/shop/uses')).runs.length === 1)
  expect((await api(mia, 'GET', 'connections/shop/uses')).runs).toEqual([{ id: runId, workflow: 'looks', workflowTitle: expect.any(String), since: expect.stringMatching(/Z$/) }])
  await without()
  // the list names those who work with it from now on
  expect((await api(mia, 'GET', 'connections')).connections).toMatchObject([{ name: 'shop', usedBy: [] }])
  const answer = refusal(await remove('shop'))
  expect(answer).toMatchObject({ status: 409, reason: 'in_use', message: expect.stringContaining('(runs that are still open) needs it') })
  await api(ada, 'PUT', 'connections/shop/secret', { value: 'key-2' })
  await until('it is done', async () => (await stateOf(runId)) === 'done')
  expect((await remove('shop')).status).toBe(200)
  expect(await names()).toEqual([])
  expect(await t.owner`select name from secrets where area_id = 'finance'`).toHaveLength(0)
})

test('a release that is only installed does not need it, and says when somebody activates it that it is not there', async () => {
  await save('shop')
  const release = await installedRelease(program, { files: packageOf({ ...READS, ...HTTP_FILES }) })
  expect((await remove('shop')).status).toBe(200)
  const answer = await call(program, mia, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'Now' })
  expect(answer.status).toBe(409)
  expect(answer.body.error.message).toContain('"shop"')
  await save('shop')
  expect((await call(program, mia, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'Now' })).status).toBe(200)
  expect((await remove('shop')).status).toBe(409)
  expect((await call(program, mia, 'POST', `${AREA}/releases/${release}/retire`, { reason: 'No more' })).status).toBe(200)
  expect((await remove('shop')).status).toBe(200)
})

test('the account of an agent of its own is needed by the name that the area gives it', async () => {
  await save('shop')
  await save('shop-of-the-clerk')
  await openFilesIn('finance', program, HTTP_FILES, [READS])
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  const give = (account: string) => call(program, ada, 'PUT', `${AREA}/identities/agent/orders/clerk`, { sponsor: ada.id, until: day, connections: { shop: account } })
  expect((await give('shop-of-the-clerk')).status).toBe(200)
  expect(refusal(await remove('shop-of-the-clerk'))).toMatchObject({ status: 409, reason: 'in_use', message: expect.stringContaining('"shop-of-the-clerk" is in use: orders ') })
  expect((await give('shop')).status).toBe(200)
  expect((await remove('shop-of-the-clerk')).status).toBe(200)
  // nobody gives an account that is not there any more
  expect((await give('shop-of-the-clerk')).status).toBeGreaterThanOrEqual(400)
  await without()
  expect((await remove('shop')).status).toBe(200)
})

test('while somebody activates a release, only one of the two gets through, in one copy of the Runtime and in two', async () => {
  const own = await startProcess(t, file)
  const second = own as unknown as Program
  const errors = () => [...t.lines, ...own.lines].filter(({ level }) => level === 'error')
  const release = await installedRelease(program, { files: packageOf({ ...READS, ...HTTP_FILES }) })
  const other = await installedRelease(program, { files: packageOf(workflow()) })
  const seen = new Set<string>()
  for (let i = 0; i < 40; i++) {
    expect((await save('shop')).status).toBe(200)
    const number = await numberOf('shop')
    const wait = (ms: number) => Bun.sleep(ms)
    const [activated, removed] = await Promise.all([
      wait(i % 4 === 0 ? 3 : 0).then(() => call(program, mia, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'Now' })),
      wait(i % 4 === 1 ? 3 : 0).then(() => remove('shop', abe, i % 2 === 0 ? program : second, number)),
    ])
    const both = `${activated.status} ${removed.status}`
    expect([['200 409', '409 200'].includes(both) ? '' : both, errors()]).toEqual(['', []])
    seen.add(both)
    if (activated.status === 200) {
      expect(await names()).toEqual(['shop'])
      expect((await call(program, mia, 'POST', `${AREA}/releases/${other}/activate`, { reason: 'Back' })).status).toBe(200)
      expect((await remove('shop')).status).toBe(200)
    }
  }
  expect([...seen].toSorted()).toEqual(['200 409', '409 200'])
})

test('where two administrators decide, both hear it: the one who asks, and the one who agrees too late', async () => {
  await program.stop()
  program = await t.start({ fetch: undefined, env: t.env }, t.settings((text) => text.replace(/^( {4}features: .*\n)/m, '$1    twoPeople: [connections]\n')))
  const agree = async (proposal: string) => {
    const { digest } = (await api(ada, 'GET', 'settings/proposals')).proposals.find((one: { id: string }) => one.id === proposal)
    return call(program, abe, 'POST', `${AREA}/settings/proposals/${proposal}/approve`, { digest })
  }
  const saved = await save('shop')
  expect(saved.body).toMatchObject({ state: 'waits' })
  expect((await agree(saved.body.proposal)).status).toBe(200)
  await api(ada, 'PUT', 'connections/shop/secret', { value: 'key-1' })
  const asked = await remove('shop')
  expect(asked.body).toMatchObject({ state: 'waits' })
  const release = await installedRelease(program, { files: packageOf({ ...READS, ...HTTP_FILES }) })
  expect((await call(program, mia, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'Now' })).status).toBe(200)
  expect(refusal(await agree(asked.body.proposal))).toMatchObject({ status: 409, reason: 'in_use' })
  expect(refusal(await remove('shop', abe))).toMatchObject({ status: 409 })
  expect(await names()).toEqual(['shop'])
  await call(program, mia, 'POST', `${AREA}/releases/${release}/retire`, { reason: 'No more' })
  expect((await agree(asked.body.proposal)).status).toBe(200)
  expect(await names()).toEqual([])
})
