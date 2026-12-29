/**
 * A page takes over a connection of the settings file (CNX-1, #2009): with the real program over its routes. What works with it goes on, its
 * secrets are copied without anybody seeing them, and the file counts again when an administrator gives it back.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEV_TODOIST, todoistSignature } from '../../../../infra/dev/fake-apps.ts'
import { main } from '../main.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { HTTP_FILES, startHttpShop } from './http-shop.ts'
import { killAll, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { openFilesIn, shopWorkflow } from './worker-shop.ts'

setDefaultTimeout(60_000)

const AREA = '/api/v1/areas/finance'
const KEY = 'a-key-that-stands-nowhere'
const EVENTS = 'a secret of events that is long enough'
const WORKER = 'a-secret-of-a-worker'
const PORTAL = 'a-password-of-a-portal'
const shop = startHttpShop(KEY)
const at = (more: string, url = shop.url) => `{ kind: http, settings: { url: "${url}", sign_in: bearer, test_path: /me }, ${more} }`
const CONNECTIONS = {
  shop: at('secret: { env: SHOP_KEY }, test: true'),
  'from-a-file': at('secret: { file: ./shop-key }'),
  kept: at('secret: stored'),
  nowhere: at('secret: { env: NOBODY_SET_IT }'),
  twice: at('secret: { env: SHOP_KEY }'),
  waits: at('secret: { env: SHOP_KEY }'),
  inside: at('secret: { env: SHOP_KEY }', 'http://localhost:8080'),
  machine: '{ kind: http, settings: { url: "https://orders.example.com", sign_in: { aws: { service: execute-api, region: eu-central-1, access: machine } } } }',
  worlds: at('secret: { env: SHOP_KEY }, test: { worlds: "http://127.0.0.1:9/worlds", system: shop }'),
  jobs: '{ kind: worker, settings: { functions: { send-tax: { secrets: [table, bank] } } }, secrets: { table: { env: TABLE_KEY }, bank: { env: NOBODY_SET_IT } } }',
  pages: '{ kind: web, settings: { sites: [portal.example.com, orders.example.com], browser: true, sign_ins: { portal.example.com: { name: clerk }, orders.example.com: { name: buyer } } }, secrets: { portal.example.com: { env: PORTAL_PASSWORD }, orders.example.com: { env: NOBODY_SET_IT } } }',
  tasks: '{ kind: app, settings: { app: todoist, sign_in: key, made_up: "http://127.0.0.1:9" }, secret: { env: TODOIST_KEY }, events: { secret: { env: TODOIST_EVENTS } }, test: true }',
}
type Name = keyof typeof CONNECTIONS
const file = (connections: Partial<Record<Name, string>>, more = '') => (text: string): string =>
  text.replace(/^( {2}finance:\n)/m, `$1    connectionHosts: [127.0.0.1]\n    features: [computers, connections, settings, web]\n${more}    connections:\n${Object.entries(connections).map(([name, value]) => `      ${name}: ${value}\n`).join('')}`)

let t: TestInstallation
let program: Program
let [ada, abe, mia, bea]: TestCaller[] = []
const start = (connections: Partial<Record<Name, string>> = CONNECTIONS, more?: string) => t.start({ fetch: undefined, env: t.env, repairTimes: { roundMs: 200, fineMs: 500 } }, t.settings(file(connections, more)))
/** The same settings as a text, for a program that is a process of its own. */
const textOf = (connections: Partial<Record<Name, string>>): string => {
  let whole = ''
  t.settings((text) => (whole = file(connections)(text)))
  return whole
}
const restart = async (...as: Parameters<typeof start>) => {
  await program.stop()
  program = await start(...as)
}
beforeAll(async () => {
  t = await createInstallation((text) => `${text}models:
  connections: { made-up: { kind: openai-compatible, address: "http://127.0.0.1:9/v1", key: none } }
  exchangeRates: { EUR: "1.10" }
  areas: { finance: { main: { connection: made-up, model: made-up, prices: { input: "1.00", output: "5.00" } } } }
`)
  Object.assign(t.env, { SHOP_KEY: KEY, TABLE_KEY: WORKER, PORTAL_PASSWORD: PORTAL, TODOIST_KEY: DEV_TODOIST.personalToken('eddie'), TODOIST_EVENTS: EVENTS })
  writeFileSync(join(t.folder, 'shop-key'), `${KEY}\n`)
  program = await start()
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  abe = await addPerson(program, 'Abe', { finance: ['administrator'] })
  mia = await addPerson(program, 'Mia', { finance: ['operator', 'auditor'] })
  bea = await addPerson(program, 'Bea', { finance: ['builder'], sales: ['administrator'] })
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await shop.stop()
})

const ask = (caller: TestCaller | undefined, method: string, path: string, body?: unknown, on: Program = program) => call(on, caller!, method, `${AREA}/${path}`, body)
const get = async (name: Name) => (await ask(ada, 'GET', `connections/${name}`)).body
const takeOver = (name: Name, by = ada, replaces: number | null = null, on?: Program) => ask(by, 'POST', `connections/${name}/take-over`, { replaces, reason: 'We look after it ourselves' }, on)
const giveBack = async (name: Name) => ask(ada, 'POST', `settings/connections.${name}/back`, { to: 0, replaces: (await get(name)).change, reason: 'The file knows better' })
const answers = async (name: Name) => (await ask(mia, 'POST', `connections/${name}/test`)).body.ok
const refusal = ({ status, body }: { status: number; body: any }) => ({ status, reason: body.error?.reason, message: body.error?.message })
const secretsOf = async (name: string) => (await t.owner`select name, source from secrets where area_id = 'finance' and (name = ${name} or name like ${`%:${name}`} or name like ${`${name}:%`} or name like ${`${name}-%`}) order by name`) as Array<{ name: string; source: string }>

describe('taking over', () => {
  test('its secret comes along, and a run that works with it notices nothing', async () => {
    await openFilesIn('finance', program, HTTP_FILES, [shopWorkflow('looks', ['read'], '{ amount: "${steps.order.output.amount}" }')])
    const run = async () => {
      const { runId } = (await ask(mia, 'POST', 'workflows/looks/runs', { input: { order: 'A-7' } })).body
      await until('it is done', async () => (await ask(mia, 'GET', `runs/${runId}`)).body.state === 'done')
    }
    await run()
    expect(await get('shop')).toMatchObject({ from: 'file', change: null, secret: 'elsewhere', takeOver: { problem: null }, test: true })
    const answer = await takeOver('shop')
    expect([answer.status, answer.body]).toEqual([200, { state: 'changed', number: 1, proposal: null, secret: 'kept' }])
    expect(await get('shop')).toMatchObject({ from: 'page', change: 1, secret: 'kept', takeOver: null, isInFile: true, test: true, settings: { url: shop.url, sign_in: 'bearer', test_path: '/me' } })
    expect(await answers('shop')).toBe(true)
    await run()
    // from now on it is changed as every other one of a page
    expect((await ask(ada, 'PUT', 'connections/shop', { kind: 'http', settings: { url: shop.url, sign_in: 'bearer', test_path: '/orders/1' }, secret: null, test: true, replaces: 1, reason: 'Another look' })).body).toEqual({ state: 'changed', number: 2, proposal: null, secret: 'kept' })
    expect(await answers('shop')).toBe(true)
    // who has done it stands in the record, without a word of the secret
    expect((await ask(mia, 'GET', 'connections/shop/changes')).body.changes).toMatchObject(['changed', 'taken_over', 'secret_stored'].map((what) => ({ what, by: { name: 'Ada' } })))
    expect((await ask(mia, 'GET', 'settings/changes?name=connections.shop')).body.changes).toMatchObject([{ reason: 'Another look' }, { reason: 'We look after it ourselves' }])
  })

  test('each place of a secret: a file, the Runtime itself, and one where nothing is', async () => {
    expect((await takeOver('from-a-file')).body).toMatchObject({ secret: 'kept' })
    expect(await answers('from-a-file')).toBe(true)
    // the new line at the end of the file is no part of it
    expect((await ask(ada, 'PUT', 'connections/kept/secret', { value: KEY })).status).toBe(200)
    expect(await answers('kept')).toBe(true)
    expect((await takeOver('kept')).body).toMatchObject({ secret: 'kept' })
    expect(await answers('kept')).toBe(true)
    expect((await takeOver('nowhere')).body).toMatchObject({ state: 'changed', secret: 'missing' })
    expect(await get('nowhere')).toMatchObject({ from: 'page', secret: 'missing', missing: ['token'] })
    expect((await ask(ada, 'PUT', 'connections/nowhere/secret', { value: KEY })).status).toBe(200)
    expect(await answers('nowhere')).toBe(true)
  })

  test('each secret of a worker, each password of a site, and the one with which a system signs its events', async () => {
    expect((await takeOver('jobs')).body).toMatchObject({ state: 'changed', secret: 'missing' })
    expect(await get('jobs')).toMatchObject({ from: 'page', missing: ['bank'] })
    // and the password of each site where an agent signs in
    expect((await takeOver('pages')).body).toMatchObject({ state: 'changed', secret: 'missing' })
    expect(await get('pages')).toMatchObject({ from: 'page', missing: ['orders.example.com'] })
    expect(await program.runtime.secrets.read('finance', 'site:pages:portal.example.com')).toBe(PORTAL)
    const body = JSON.stringify({ event_name: 'item:completed', user_id: 'x', event_data: {} })
    const post = async () => (await fetch(`${program.url}/api/v1/connection-events/finance.tasks`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-todoist-hmac-sha256': todoistSignature(body, EVENTS) }, body })).status
    const before = await post()
    expect(before).toBe(200)
    expect(await get('tasks')).toMatchObject({ eventSecret: { state: 'elsewhere' } })
    expect((await takeOver('tasks')).body).toMatchObject({ state: 'changed', secret: 'kept' })
    expect(await get('tasks')).toMatchObject({ from: 'page', secret: 'kept', eventSecret: { state: 'kept', endsAt: null, oldUntil: null } })
    expect(await post()).toBe(200)
    // a new one, with the old one beside it for a while
    const next = `${EVENTS} too`
    const later = new Date(Date.now() + 3_600_000).toISOString()
    expect((await ask(ada, 'PUT', 'connections/tasks/secret', { parts: { events: 'too short' } })).status).toBe(400)
    expect((await ask(ada, 'PUT', 'connections/tasks/secret', { parts: { events: next }, oldUntil: later })).status).toBe(200)
    expect([await post(), (await get('tasks')).eventSecret.oldUntil]).toEqual([200, later])
    expect((await ask(ada, 'DELETE', 'connections/tasks/secret/old?part=events')).status).toBe(204)
    expect(await post()).toBe(401)
  })

  test('what a page cannot say is not taken over, and the page says why before', async () => {
    for (const [name, words] of [['inside', 'leads into the network of the Runtime'], ['machine', 'signs in as its own machine'], ['worlds', 'Only the settings file can name systems that are made for each test']] as const) {
      expect((await get(name)).takeOver.problem).toContain(words)
      const answer = refusal(await takeOver(name))
      expect([name, answer.status]).toEqual([name, 400])
      expect(await get(name)).toMatchObject({ from: 'file', change: null })
    }
    expect((await ask(ada, 'POST', 'connections/nobody-has-it/take-over', { replaces: null, reason: 'x' })).status).toBe(404)
    expect((await ask(ada, 'POST', 'connections/twice/take-over', { replaces: null, reason: ' ' })).status).toBe(400)
    expect(refusal(await takeOver('twice', ada, 7))).toMatchObject({ status: 409, reason: 'behind' })
    // what is a page's own already
    expect(refusal(await takeOver('kept', ada, (await get('kept')).change))).toMatchObject({ status: 409, reason: 'unchanged' })
  })

  test('only administrators of this area, and never a key of a program', async () => {
    const key = await addKey(program, 'finance', 'administrator')
    for (const caller of [mia!, bea!, key]) expect([403, 404]).toContain((await takeOver('twice', caller)).status)
    expect(await get('twice')).toMatchObject({ from: 'file' })
  })

  test('two at the same moment, in two copies: one of them has done it, and there is one secret', async () => {
    const second = (await startProcess(t, textOf(CONNECTIONS))) as unknown as Program
    const both = await Promise.all([takeOver('twice', ada), takeOver('twice', abe, null, second)])
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409])
    expect(await secretsOf('twice')).toEqual([{ name: 'twice', source: 'stored' }])
    expect(await answers('twice')).toBe(true)
    expect((await ask(mia, 'POST', 'connections/twice/test', undefined, second)).body.ok).toBe(true)
  })
})

test('a connection that a page makes has the secret of its events too: with it from the start, or later', async () => {
  const settings = { app: 'todoist', sign_in: 'key', made_up: 'http://127.0.0.1:9' }
  const save = (secret: object | null, replaces: number | null, more: object = {}) => ask(ada, 'PUT', 'connections/own-tasks', { kind: 'app', settings: { ...settings, ...more }, secret, test: true, replaces, reason: 'Our own' })
  const token = DEV_TODOIST.personalToken('eddie')
  const own = async () => (await ask(ada, 'GET', 'connections/own-tasks')).body
  const post = async (secret: string) => {
    const body = JSON.stringify({ event_name: 'item:completed', user_id: 'x', event_data: {} })
    return (await fetch(`${program.url}/api/v1/connection-events/finance.own-tasks`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-todoist-hmac-sha256': todoistSignature(body, secret) }, body })).status
  }
  expect((await save({ token }, null)).body).toMatchObject({ state: 'changed', secret: 'kept' })
  expect(await own()).toMatchObject({ secret: 'kept', eventSecret: { state: 'missing' } })
  expect(await post(EVENTS)).toBe(401)
  expect((await ask(ada, 'PUT', 'connections/own-tasks/secret', { parts: { events: EVENTS }, endsAt: new Date(Date.now() + 9 * 86_400_000).toISOString() })).status).toBe(200)
  expect([await post(EVENTS), await post(token), (await own()).eventSecret.state]).toEqual([200, 401, 'kept'])
  // the one that signs in is another one, and the one of the events stays with it
  expect((await ask(ada, 'PUT', 'connections/own-tasks/secret', { parts: { token: DEV_TODOIST.personalToken('nora') } })).status).toBe(200)
  expect(await post(EVENTS)).toBe(200)
  const ends = new Date(Date.now() + 86_400_000).toISOString()
  expect((await ask(ada, 'PUT', 'connections/own-tasks/secret/end', { endsAt: ends, part: 'events' })).status).toBeLessThan(300)
  expect(await own()).toMatchObject({ endsAt: null, eventSecret: { state: 'kept', endsAt: ends } })
  expect((await ask(ada, 'DELETE', 'connections/own-tasks/secret?part=events')).status).toBe(204)
  expect([await post(EVENTS), await own()]).toMatchObject([401, { secret: 'kept', eventSecret: { state: 'missing' } }])
  expect((await ask(ada, 'DELETE', 'connections/own-tasks/secret?part=nothing')).status).toBeGreaterThanOrEqual(400)
  // both at once, as the form of the page sends them
  expect((await save({ token, events: EVENTS }, (await own()).change, { starts: ['task-finished'] })).body).toMatchObject({ secret: 'kept' })
  expect([await post(EVENTS), (await own()).eventSecret.state]).toEqual([200, 'kept'])
  expect((await ask(ada, 'POST', 'settings/connections.own-tasks/back', { to: 0, replaces: (await own()).change, reason: 'No more' })).status).toBe(200)
  expect(await secretsOf('own-tasks')).toEqual([])
  expect(await post(EVENTS)).toBe(401)
})

describe('the file beside it', () => {
  test('what the file says of it does not count, neither changed nor gone, and it comes back when a page gives it back', async () => {
    const { shop: _, ...others } = CONNECTIONS
    await restart(others)
    expect(await get('shop')).toMatchObject({ from: 'page', isInFile: false, secret: 'kept', change: 2 })
    expect(await answers('shop')).toBe(true)
    await restart({ ...CONNECTIONS, twice: at('secret: { env: NOBODY_SET_IT }', 'http://127.0.0.1:9') })
    expect(await get('twice')).toMatchObject({ from: 'page', settings: { url: shop.url }, isInFile: true })
    expect(await answers('twice')).toBe(true)
    // to another server only with a second person
    expect((await giveBack('twice')).body).toMatchObject({ state: 'waits' })
    await restart()
    expect((await giveBack('from-a-file')).body).toMatchObject({ state: 'changed' })
    expect(await get('from-a-file')).toMatchObject({ from: 'file', secret: 'elsewhere', change: expect.any(Number), takeOver: { problem: null } })
    expect(await secretsOf('from-a-file')).toEqual([{ name: 'from-a-file', source: 'file' }])
    expect(await answers('from-a-file')).toBe(true)
    // and over again
    expect((await takeOver('from-a-file', ada, (await get('from-a-file')).change)).body).toMatchObject({ state: 'changed', secret: 'kept' })
    expect(await answers('from-a-file')).toBe(true)
  })

  test('a lock of the file holds, and after it the page has it again', async () => {
    await restart(CONNECTIONS, '    locked: [connections]\n')
    expect(await get('shop')).toMatchObject({ from: 'file', secret: 'elsewhere', takeOver: { problem: expect.stringContaining('locks') } })
    expect(refusal(await takeOver('waits'))).toMatchObject({ status: 403, reason: 'locked' })
    expect(await answers('shop')).toBe(true)
    await restart()
    // the place that the file named has held meanwhile, so somebody gives the secret once more
    expect(await get('shop')).toMatchObject({ from: 'page', secret: 'missing', missing: ['token'] })
    expect((await ask(ada, 'PUT', 'connections/shop/secret', { value: KEY })).status).toBe(200)
    expect(await answers('shop')).toBe(true)
  })

  test('where two administrators decide, the secret is copied when the second one agrees, and not before', async () => {
    await restart(CONNECTIONS, '    twoPeople: [connections]\n')
    const answer = await takeOver('waits')
    expect(answer.body).toEqual({ state: 'waits', number: null, proposal: expect.any(String), secret: 'missing' })
    expect(await secretsOf('waits')).toEqual([{ name: 'waits', source: 'environment' }])
    const { digest } = (await ask(abe, 'GET', 'settings/proposals')).body.proposals.find((one: { id: string }) => one.id === answer.body.proposal)
    expect((await ask(ada, 'POST', `settings/proposals/${answer.body.proposal}/approve`, { digest })).status).toBe(403)
    expect((await ask(abe, 'POST', `settings/proposals/${answer.body.proposal}/approve`, { digest })).status).toBe(200)
    expect(await secretsOf('waits')).toEqual([{ name: 'waits', source: 'stored' }])
    await restart()
    expect(await answers('waits')).toBe(true)
  })

  test('the way back into a file writes them as every other one', async () => {
    await program.stop()
    const path = join(t.folder, 'whole.yaml')
    writeFileSync(path, textOf(CONNECTIONS))
    const said: string[] = []
    const to = join(t.folder, 'written.yaml')
    expect(await main(['settings', 'write', '--settings', path, '--to', to], { out: (line) => said.push(line), err: (line) => said.push(line) }, t.env), said.join('\n')).toBe(0)
    const written = readFileSync(to, 'utf8')
    expect(written).not.toContain('instead_of_file')
    expect(written).toMatch(/shop: \{ kind: http, .*, secret: stored, test: true \}/)
    // a program with this file alone finds what is kept
    program = await t.start({ fetch: undefined, env: t.env }, t.settings(() => written))
    expect([(await get('shop')).secret, await answers('shop')]).toEqual(['kept', true])
  })
})

test('no secret stands in an answer, in the log or in the database', async () => {
  const all = await Promise.all([...Object.keys(CONNECTIONS).map((name) => ask(ada, 'GET', `connections/${name}`)), ask(ada, 'GET', 'connections'), ask(ada, 'GET', 'settings'), ask(ada, 'GET', 'settings/changes')])
  const tables = (await t.owner`select table_schema as schema, table_name as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`) as Array<{ schema: string; name: string }>
  const rows = await Promise.all(tables.map(({ schema, name }) => t.owner.unsafe(`select row_to_json(one)::text as row from "${schema}"."${name}" one`)))
  const text = JSON.stringify([all, t.lines, rows])
  expect(text).toContain('connection_taken_over')
  for (const secret of [KEY, EVENTS, WORKER, PORTAL, DEV_TODOIST.personalToken('eddie')]) expect([secret, text.includes(secret)]).toEqual([secret, false])
})
