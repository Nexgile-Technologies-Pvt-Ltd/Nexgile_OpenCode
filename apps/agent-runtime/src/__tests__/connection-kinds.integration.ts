/**
 * An administrator sets up a connection of every kind on a page (CNX-1, #2009), over the routes of the real program: a database, ServiceNow,
 * SharePoint, a server for files, a system of the catalogue, an MCP server and a worker. Nobody touches the server, and what is saved works in the same moment.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { siteSecretName } from '@nexgile/agent-connectors/secrets'
import type { Json, JsonObject, ToolCall } from '@nexgile/agent-runtime/contracts'
import { listSecrets } from '@nexgile/agent-runtime/store'
import { addTestRelease, addTestRun } from '@nexgile/agent-runtime/store/testing'
import { readTool } from '@nexgile/agent-spec/mcp'
import { DEV_TODOIST, type FakeApps, n8nKey, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { DEV_SERVICELY, type FakeBusiness, startFakeBusiness, type World } from '../../../../infra/dev/fake-business.ts'
import { KEY, type MadeUpServers, partsShop, startFakeOAuthMcp } from '../../../../infra/dev/fake-oauth-mcp.ts'
import { DEV_GIT_TOKEN, type FakeGitHost, startFakeGitHost } from '../../../../infra/dev/fake-git-host.ts'
import { DEV_SFTP, type FakeSftp, startFakeSftp } from '../../../../infra/dev/fake-sftp.ts'
import type { PartsBase, Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { everyRow } from './killed-letters.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(60_000)

const AREA = '/api/v1/areas/finance'
const PASSWORD = `Reader-MARKER-${crypto.randomUUID()}`
const PARTS = ({ areaSettingsPart, actions, workers }: PartsBase) => [areaSettingsPart, actions, workers]
let business: FakeBusiness
let world: World
let apps: FakeApps
let servers: MadeUpServers
let files: FakeSftp
let closeServers: () => Promise<void>
let code: FakeGitHost
let t: TestInstallation
let program: Program
let ada: TestCaller
let max: TestCaller
let database: { host: string; port: number; database: string; user: string }

beforeAll(async () => {
  ;[business, apps, { servers, close: closeServers }, files] = await Promise.all([startFakeBusiness({ port: 0 }), startFakeApps({ port: 0 }), startFakeOAuthMcp({ port: 0 }), startFakeSftp({ port: 0 })])
  world = business.openWorld()
  code = startFakeGitHost()
  t = await createInstallation()
  program = await t.start({ parts: PARTS, fetch: undefined }, t.settings((text) => withFeatures('computers', 'connections', 'files', 'mcp', 'settings', 'web')(text).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1, localhost]\n')))
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  max = await addPerson(program, 'Max', { finance: ['administrator'] })
  const { hostname, port, pathname } = new URL(t.env.DB_OWNER_URL!)
  database = { host: hostname, port: Number(port), database: pathname.slice(1), user: `nexgile_test_reads_${crypto.randomUUID().slice(0, 8)}` }
  await t.owner.unsafe(`create role ${database.user} login password '${PASSWORD}'; create table test_prices (part text, price int); insert into test_prices values ('P-100', 14); grant select on test_prices to ${database.user}`)
})
afterAll(async () => {
  await program?.stop()
  await t?.owner.unsafe(`drop table test_prices; drop owned by ${database.user}; drop role ${database.user}`)
  await t?.drop()
  await Promise.all([business?.stop(), apps?.stop(), closeServers?.(), files?.stop(), code?.stop()])
})

const api = async (method: string, path: string, body?: unknown, who = ada) => {
  const { status, body: said } = await call(program, who, method, `${AREA}${path}`, body)
  return { status, ...said }
}
const get = (name: string) => api('GET', `/connections/${name}`)
const save = async (name: string, kind: string, settings: object, secret: object | null, more: object = {}) =>
  api('PUT', `/connections/${name}`, { kind, settings, secret, test: false, replaces: (await get(name)).change ?? null, reason: 'We need it', ...more })
/** What the gateway would get for a read of this connection. */
async function read(name: string, operation: JsonObject, input: JsonObject = {}, forPerson: string | null = null): Promise<Json> {
  const connector = await program.runtime.connectors.of('finance', name)
  if (!connector) return 'no connection'
  const asked: ToolCall = { areaId: 'finance', connection: name, operation, input, outputSchema: null, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000 }
  const outcome = await connector.read(asked)
  return outcome.kind === 'done' ? outcome.output : `${outcome.kind} ${outcome.code}`
}
const rowsOfSecrets = async () => (await program.runtime.store.inArea('finance', (tx) => listSecrets(tx))).map(({ name }) => name)

/** The answers of the test of a connection, in the order of its questions. */
async function tested(name: string, who = ada): Promise<Array<boolean | string>> {
  const { status, ok, steps } = await api('POST', `/connections/${name}/test`, undefined, who)
  if (status !== 200) return [String(status)]
  return [ok, ...(steps as Array<{ state: string; code?: string }>).map(({ state, code }) => (code === undefined ? state : `${state} ${code}`))]
}

test('a database: a mistake in the way to sign in is said at its field, and then an agent reads', async () => {
  const settings = { system: 'postgresql', ...database, tls: 'off' }
  expect(await save('prices', 'sql', settings, {})).toMatchObject({ status: 400, error: { reason: 'wrong_secret', fields: [{ field: 'secret.password', message: 'is missing' }] } })
  expect(await save('prices', 'sql', { ...settings, sign_in: 'certificate' }, { certificate: 'x' })).toMatchObject({ status: 400, error: { reason: 'not_usable' } })
  expect((await get('prices')).status).toBe(404)
  expect(await save('prices', 'sql', settings, { password: PASSWORD })).toMatchObject({ status: 200, state: 'changed', secret: 'kept' })
  expect(await read('prices', { query: 'select part as "part", price as "price" from test_prices', limit: 5 })).toEqual([{ part: 'P-100', price: 14 }])
  expect(await api('POST', '/connections/prices/test')).toMatchObject({ ok: true, steps: [{ state: 'yes' }, {}, { state: 'yes' }, { state: 'yes' }, { state: 'yes' }] })
  expect(await get('prices')).toMatchObject({ kind: 'sql', from: 'page', settings, parts: [{ name: 'password', isRequired: true, isLong: false }], secret: 'kept', missing: [] })
})

test('ServiceNow, with a name and a password', async () => {
  const settings = { url: world.urls.servicely!, sign_in: { basic: { user: 'svc.agents' } }, tls: 'off' }
  expect(await save('desk', 'servicenow', settings, { password: DEV_SERVICELY.users['svc.agents'].password })).toMatchObject({ status: 200, secret: 'kept' })
  expect(await tested('desk')).toEqual([true, 'yes', 'not_tested', 'yes', 'yes', 'not_tested'])
  const found = await read('desk', { table: 'incident', columns: { id: 'sys_id', state: 'state' }, where: [], limit: 1 })
  expect(found).toEqual([{ id: expect.any(String), state: expect.anything() }])
})

test('SharePoint, where the secret is the one of the client and each person signs in', async () => {
  const person = { authorize_url: 'https://login.example.com/a', token_url: 'https://login.example.com/t', client_id: 'one', scope: 'offline_access Files.ReadWrite.All' }
  const settings = (scope: string) => ({ sites: ['https://example.sharepoint.com/sites/handbook'], url: `${world.urls.servicely}/graph`, tls: 'off', sign_in: { person: { ...person, authorize_url: `${business.url}/a`, token_url: `${business.url}/t`, scope } } })
  // it only reads, so it may not ask for more
  expect(await save('sites', 'sharepoint', settings(person.scope), null)).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.sign_in.person.scope' }] } })
  expect(await save('sites', 'sharepoint', settings('offline_access Sites.Read.All'), { secret: 'of-the-client-MARKER' })).toMatchObject({ status: 200, secret: 'kept' })
  expect((await api('GET', '/connections')).connections.find(({ name }: { name: string }) => name === 'sites')).toMatchObject({ kind: 'sharepoint', isOfPeople: true })
  expect(await read('sites', { search: 'x', limit: 3 }, {}, ada.id!)).toBe('not_sent no_person_access')
  // nobody has connected an account yet, so only the way there is known
  expect(await tested('sites')).toEqual([true, 'yes', 'not_tested', 'not_tested no_person_access', 'not_tested', 'not_tested'])
})

test('a server for files, with a password and then with a key: the test says how many files are there, and an agent finds them', async () => {
  files.put(`${DEV_SFTP.home}/claims/Contract.pdf`, '%PDF-1.7')
  files.put(`${DEV_SFTP.home}/other.pdf`, '%PDF-1.7')
  const settings = { host: '127.0.0.1', port: files.port, user: DEV_SFTP.clerk.user, host_key: files.hostKey, folder: `${DEV_SFTP.home}/claims`, sign_in: 'password' }
  expect(await save('archive', 'sftp', { ...settings, host: 'sftp://127.0.0.1' }, null)).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.host' }] } })
  expect(await save('archive', 'sftp', settings, {})).toMatchObject({ status: 400, error: { reason: 'wrong_secret', fields: [{ field: 'secret.password' }] } })
  expect(await save('archive', 'sftp', settings, { password: DEV_SFTP.clerk.password })).toMatchObject({ status: 200, state: 'changed', secret: 'kept' })
  expect(await tested('archive')).toEqual([true, 'yes', 'yes', 'yes', 'yes', 'not_tested'])
  expect(await read('archive', { files_in: '/', limit: 5 })).toMatchObject([{ id: 'Contract.pdf', size: 8 }])
  expect(await get('archive')).toMatchObject({ kind: 'sftp', from: 'page', settings, parts: [{ name: 'password', isRequired: true, isLong: false }], missing: [] })
  // to put files there is more than before, so a second administrator says yes
  expect(await save('archive', 'sftp', { ...settings, may_write: true }, null)).toMatchObject({ state: 'waits' })
  // and a key alone takes the account of a program
  const robot = { ...settings, user: DEV_SFTP.robot.user, sign_in: 'key' }
  expect(await save('robots', 'sftp', robot, { private_key: 'no-key-MARKER' })).toMatchObject({ status: 400 })
  expect(await save('robots', 'sftp', robot, { private_key: files.robotKey })).toMatchObject({ status: 200, secret: 'kept' })
  expect(await tested('robots')).toEqual([true, 'yes', 'yes', 'yes', 'yes', 'not_tested'])
})

test('a Git server, with a token: the test says which repositories are there, an agent reads an issue and pushes nothing that is not allowed', async () => {
  const settings = { server: 'github', url: code.url, tls: 'off', repositories: ['acme/shop'] }
  expect(await save('code', 'git', { ...settings, repositories: ['https://github.com/acme/shop'] }, null)).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.repositories.0' }] } })
  expect(await save('code', 'git', settings, {})).toMatchObject({ status: 400, error: { reason: 'wrong_secret', fields: [{ field: 'secret.token' }] } })
  expect(await save('code', 'git', settings, { token: DEV_GIT_TOKEN })).toMatchObject({ status: 200, state: 'changed', secret: 'kept' })
  expect(await get('code')).toMatchObject({ kind: 'git', from: 'page', settings, parts: [{ name: 'token', isRequired: true, isLong: false }], missing: [] })
  expect(await tested('code')).toEqual([true, 'yes', 'not_tested', 'yes', 'yes', 'not_tested'])
  expect(await read('code', { git: 'issue' }, { repository: 'acme/shop', issue: '214' })).toMatchObject({ number: '214', title: 'The price of a lamp is far too high' })
  expect(await read('code', { git: 'issue' }, { repository: 'acme/prices', issue: '1' })).toBe('refused repository_not_allowed')
  // where one more is allowed, a second administrator says yes
  expect(await save('code', 'git', { ...settings, repositories: ['acme/shop', 'acme/none'] }, null)).toMatchObject({ state: 'waits' })
  const { proposals } = await api('GET', '/settings/proposals', undefined, max)
  const asked = proposals.find(({ name }: { name: string }) => name === 'connections.code')
  expect(await api('POST', `/settings/proposals/${asked.id}/approve`, { digest: asked.digest }, max)).toMatchObject({ state: 'changed' })
  expect(await tested('code')).toEqual([false, 'yes', 'not_tested', 'yes', 'no not_found', 'not_tested'])
  expect(await save('code', 'git', settings, null)).toMatchObject({ state: 'changed', secret: 'kept' })
  code.fault = 'refuses_token'
  expect(await tested('code')).toEqual([false, 'yes', 'not_tested', 'no sign_in_needed', 'not_tested', 'not_tested'])
  code.fault = null
})

test('a system of the catalogue: with a key, at a made-up copy that only tests may reach', async () => {
  const settings = { app: 'todoist', sign_in: 'key', made_up: apps.url, actions: ['find-tasks'] }
  const key = { token: DEV_TODOIST.personalToken('mia') }
  expect(await save('todo', 'app', settings, key)).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.made_up' }] } })
  expect(await save('todo', 'app', settings, key, { test: true })).toMatchObject({ status: 200, secret: 'kept' })
  expect(await api('POST', '/connections/todo/test')).toMatchObject({ ok: true, steps: [{ state: 'yes' }, {}, { state: 'yes', message: expect.stringContaining('It is "') }, {}, {}], ready: { app: 'todoist', look: { account: { name: expect.any(String) } } } })
})

test('a system on a server of the company: only at a host that the settings file names, and the second address of it is held to the same (#2148)', async () => {
  const key = { key: n8nKey() }
  const at = (fields: object) => save('flows', 'app', { app: 'n8n', sign_in: 'key', fields }, key)
  for (const [field, fields] of [['host', { host: '10.20.30.40:5678' }], ['webhooks', { host: '127.0.0.1:5678', webhooks: '10.20.30.40/flows' }]] as const) {
    expect(await at(fields)).toMatchObject({ status: 400, error: { fields: [{ field: `settings.fields.${field}`, message: expect.stringMatching(/leads into the network of the Runtime.*"connectionHosts"/) }] } })
  }
  // where a cloud gives its machines their keys: nobody can name it
  expect(await at({ host: '169.254.169.254' })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.fields.host', message: expect.stringContaining('never calls') }] } })
  expect(await get('flows')).toMatchObject({ status: 404 })
  expect(await at({ host: '127.0.0.1:5678' })).toMatchObject({ status: 200, secret: 'kept' })
})

test('an MCP server with every field of its settings', async () => {
  const settings = { url: servers.of('ledger').url, sign_in: 'bearer', protocol: '2025-11-25', tls: 'off', allow: { tools: ['part_stock'] } }
  expect(await save('parts', 'mcp', settings, { token: KEY })).toMatchObject({ status: 200, secret: 'kept' })
  expect(await tested('parts')).toEqual([true, 'yes', 'not_tested', 'yes', 'yes', 'not_tested'])
  const { digest } = (await readTool(partsShop().tools.find((one) => one.name === 'part_stock')!))!
  expect(await read('parts', { tool: 'part_stock', digest: digest! }, { part: 'P-100' })).toMatchObject({ stock: 14 })
})

describe('a worker', () => {
  const FUNCTIONS = { functions: { careless: { secrets: ['table'] }, about: { secrets: ['table', 'bank'] } } }
  const given = async (name: string): Promise<Record<string, string> | string> => {
    const { store, workers } = program.runtime
    const releaseId = await addTestRelease(store, 'finance')
    const by = await addKey(program, 'finance', 'worker', { worker: { connection: 'taxes', functions: [name] } })
    const scope = { areaId: 'finance', runId: await addTestRun(store, 'finance', { releaseId }) }
    const id = await workers.ask({ scope, question: 'step', step: 'tax', connection: 'taxes', input: {}, outputSchema: null, endsWithRun: true, name, version: '1', kind: 'read' }, { repeatKey: crypto.randomUUID(), timeoutMs: 60_000, beginWithinMs: null })
    const { body } = await call(program, by, 'POST', '/api/v1/worker/next', { worker: 'w-1', connection: 'taxes', functions: [{ name, version: '1', kind: 'read' }], waitSeconds: 0 })
    if (body.call) return body.call.secrets
    const ended = await workers.wait('finance', id, 0)
    return ended?.state === 'failed' ? ended.error.code : 'nothing'
  }

  test('each secret of its functions is given by its name, one after the other', async () => {
    expect(await save('taxes', 'worker', FUNCTIONS, { table: 'of-the-table-MARKER' })).toMatchObject({ status: 200, state: 'changed', secret: 'missing' })
    expect(await get('taxes')).toMatchObject({ kind: 'worker', secret: 'missing', missing: ['bank'], parts: [{ name: 'table', isRequired: true, isLong: true }, { name: 'bank', isRequired: true, isLong: true }] })
    expect(await tested('taxes')).toEqual([false, 'no no_worker', 'not_tested', 'not_tested', 'not_tested', 'not_tested'])
    expect(await given('careless')).toEqual({ table: 'of-the-table-MARKER' })
    expect(await tested('taxes')).toEqual([true, 'yes', 'not_tested', 'yes', 'yes', 'not_tested'])
    expect(await given('about')).toBe('no_secret')
    expect(await api('PUT', '/connections/taxes/secret', { parts: { safe: 'x' } })).toMatchObject({ status: 400, error: { reason: 'wrong_secret', fields: [{ field: 'parts.safe' }] } })
    expect(await api('PUT', '/connections/taxes/secret', { value: 'x' })).toMatchObject({ status: 400, error: { reason: 'wrong_secret', fields: [{ field: 'value', message: 'The functions of "taxes" have a secret each. Give them by their names.' }] } })
    expect(await api('PUT', '/connections/taxes/secret', { parts: { bank: 'of-the-bank-MARKER\n' } })).toMatchObject({ status: 200, wasCut: true })
    expect(await given('about')).toEqual({ table: 'of-the-table-MARKER', bank: 'of-the-bank-MARKER' })
    expect(await get('taxes')).toMatchObject({ secret: 'kept', missing: [] })
    const listed = (await api('GET', '/connections')).connections.find(({ name }: { name: string }) => name === 'taxes')
    expect(listed).toMatchObject({ secret: null, functionSecrets: [{ name: 'table', source: 'stored', kept: { changedBy: { id: ada.id } } }, { name: 'bank', kept: {} }] })
  })

  test('one is forgotten alone, one that no function names any more goes with the change, and all go with the connection', async () => {
    expect((await api('DELETE', '/connections/taxes/secret?part=nothing')).status).toBe(404)
    expect((await api('DELETE', '/connections/taxes/secret?part=bank')).status).toBe(204)
    expect(await given('careless')).toEqual({ table: 'of-the-table-MARKER' })
    expect(await given('about')).toBe('no_secret')
    await api('PUT', '/connections/taxes/secret', { parts: { bank: 'again' } })
    expect((await rowsOfSecrets()).filter((name) => name.startsWith('taxes'))).toEqual(['taxes-bank', 'taxes-table'])
    expect(await save('taxes', 'worker', { functions: { careless: { secrets: ['table'] } } }, null)).toMatchObject({ state: 'changed', secret: 'kept' })
    expect((await rowsOfSecrets()).filter((name) => name.startsWith('taxes'))).toEqual(['taxes-table'])
    expect(await given('careless')).toEqual({ table: 'of-the-table-MARKER' })
    const { change } = await get('taxes')
    expect(await api('POST', '/settings/connections.taxes/back', { to: 0, replaces: change, reason: 'Not needed' })).toMatchObject({ state: 'changed' })
    expect((await rowsOfSecrets()).filter((name) => name.startsWith('taxes'))).toEqual([])
    const events = (await t.owner`select type, details from area_events where details->>'connection' = 'taxes' and type like 'connection.%' order by number`) as Array<{ type: string; details: { part?: string } }>
    expect(events.map(({ type, details }) => `${type.slice('connection.secret_'.length)} ${details.part}`)).toEqual(['stored table', 'stored bank', 'removed bank', 'stored bank', 'removed bank', 'removed table'])
  })

  test('the name of another connection and the one of its secret never meet', async () => {
    await save('payer', 'worker', { functions: { pay: { secrets: ['key'] } } }, { key: 'x' })
    expect(await save('payer-key', 'mcp', { url: servers.of('ledger').url, sign_in: 'bearer', tls: 'off' }, { token: KEY })).toMatchObject({ status: 400, error: { reason: 'not_usable' } })
    await save('desk-two', 'mcp', { url: servers.of('ledger').url, sign_in: 'bearer', tls: 'off' }, { token: KEY })
    expect(await save('desk', 'worker', { functions: { pay: { secrets: ['two'] } } }, null)).toMatchObject({ status: 400, error: { reason: 'not_usable', fields: [{ field: 'secrets.two', message: 'makes the name "desk-two", which another connection or secret of this area has already' }] } })
  })
})

describe('the web, with the passwords of its sites', () => {
  const SITES = { sites: ['portal.example.com', 'orders.example.com'], browser: true }
  const WITH = { ...SITES, search: 'brave', sign_ins: { 'portal.example.com': { name: 'clerk' }, 'orders.example.com': { name: 'buyer' } } }
  const webRows = async () => (await rowsOfSecrets()).filter((name) => name === 'pages' || name.startsWith('site:'))
  const agree = async () => {
    const asked = (await api('GET', '/settings/proposals', undefined, max)).proposals.find(({ name }: { name: string }) => name === 'connections.pages')
    return api('POST', `/settings/proposals/${asked.id}/approve`, { digest: asked.digest }, max)
  }

  test('each password is given by the name of its site, at once or later, and the key of the search beside them', async () => {
    expect(await save('pages', 'web', WITH, { key: ' ' })).toMatchObject({ status: 400, error: { reason: 'wrong_secret', fields: [{ field: 'secret.key', message: 'is missing' }] } })
    expect(await save('pages', 'web', WITH, { 'other.example.com': 'x', key: 'a-key' })).toMatchObject({ status: 400, error: { reason: 'wrong_secret', fields: [{ field: 'secret.other.example.com' }] } })
    expect(await save('pages', 'web', WITH, { key: 'key-MARKER', 'portal.example.com': 'of-the-portal-MARKER' })).toMatchObject({ status: 200, state: 'changed', secret: 'missing' })
    expect(await webRows()).toEqual(['pages', 'site:pages:portal.example.com'])
    expect(await get('pages')).toMatchObject({ kind: 'web', settings: WITH, secret: 'missing', missing: ['orders.example.com'], mayGoOn: true, parts: [{ name: 'key' }, { name: 'orders.example.com' }, { name: 'portal.example.com' }] })
    expect(await api('PUT', '/connections/pages/secret', { parts: { 'orders.example.com': 'of-the-orders-MARKER\n' } })).toMatchObject({ status: 200, wasCut: true })
    expect(await get('pages')).toMatchObject({ secret: 'kept', missing: [] })
    const listed = (await api('GET', '/connections')).connections.find(({ name }: { name: string }) => name === 'pages')
    expect(listed).toMatchObject({ secret: { source: 'stored', kept: { changedBy: { id: ada.id } } }, functionSecrets: [{ name: 'orders.example.com', kept: {} }, { name: 'portal.example.com', kept: {} }] })
    const { secrets } = program.runtime
    expect(await Promise.all(['pages', ...Object.keys(WITH.sign_ins).map((site) => siteSecretName('pages', site))].map((name) => secrets.read('finance', name)))).toEqual(['key-MARKER', 'of-the-portal-MARKER', 'of-the-orders-MARKER'])
  })

  test('an account on a site has one password, so the one of before never goes on', async () => {
    const oldUntil = new Date(Date.now() + 86_400_000).toISOString()
    expect(await api('PUT', '/connections/pages/secret', { parts: { 'portal.example.com': 'another-MARKER' }, oldUntil })).toMatchObject({ status: 400, error: { fields: [{ field: 'oldUntil', message: expect.stringContaining('takes one secret') }] } })
    expect(await api('PUT', '/connections/pages/secret', { parts: { key: 'another-key-MARKER' }, oldUntil })).toMatchObject({ status: 200 })
    // many sites want a new password every few months, so each has a day of its own
    expect(await api('PUT', '/connections/pages/secret/end', { endsAt: oldUntil, part: 'portal.example.com' })).toMatchObject({ status: 204 })
    const ends = async () => (await api('GET', '/connections')).connections.find(({ name }: { name: string }) => name === 'pages').functionSecrets.map(({ name, kept }: any) => [name, kept && kept.endsAt])
    expect(await ends()).toEqual([['orders.example.com', null], ['portal.example.com', oldUntil]])
    expect(await api('DELETE', '/connections/pages/secret?part=orders.example.com')).toMatchObject({ status: 204 })
    expect([await ends(), (await get('pages')).missing]).toEqual([[['orders.example.com', null], ['portal.example.com', oldUntil]], ['orders.example.com']])
  })

  test('one more account needs a second administrator, and a site that is taken away takes its password with it', async () => {
    const { 'orders.example.com': _, ...one } = WITH.sign_ins
    expect(await api('PUT', '/connections/pages/secret', { parts: { 'orders.example.com': 'of-the-orders-MARKER' } })).toMatchObject({ status: 200 })
    expect(await save('pages', 'web', { ...WITH, sign_ins: one }, null)).toMatchObject({ state: 'changed', secret: 'kept' })
    expect(await webRows()).toEqual(['pages', 'site:pages:portal.example.com'])
    expect(await save('pages', 'web', WITH, null)).toMatchObject({ state: 'waits' })
    expect(await agree()).toMatchObject({ state: 'changed' })
    expect(await get('pages')).toMatchObject({ secret: 'missing', missing: ['orders.example.com'] })
    // without a search, there is only what the sites need
    expect(await save('pages', 'web', { ...SITES, sign_ins: one }, null)).toMatchObject({ state: 'waits' })
    expect(await agree()).toMatchObject({ state: 'changed' })
    expect(await get('pages')).toMatchObject({ secret: 'kept', missing: [], mayGoOn: false, parts: [{ name: 'portal.example.com' }] })
    expect(await webRows()).toEqual(['site:pages:portal.example.com'])
    expect(await api('PUT', '/connections/pages/secret', { parts: { 'portal.example.com': ' ' } })).toMatchObject({ status: 400, error: { fields: [{ field: 'parts.portal.example.com', message: 'is missing' }] } })
    expect(await save('pages', 'web', { ...SITES, sign_ins: { 'elsewhere.example.com': { name: 'clerk' } } }, null)).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.sign_ins.elsewhere.example.com' }] } })
    // the password of one account is never tried for another one
    expect(await save('pages', 'web', { ...SITES, sign_ins: { 'portal.example.com': { name: 'another' } } }, null)).toMatchObject({ state: 'waits' })
    expect(await agree()).toMatchObject({ state: 'changed' })
    expect([await get('pages'), await webRows()]).toMatchObject([{ secret: 'missing', missing: ['portal.example.com'] }, []])
  })
})

test('another kind under the same name leads elsewhere: a second administrator agrees, and the secret of the one before is gone', async () => {
  await save('changing', 'mcp', { url: servers.of('ledger').url, sign_in: 'bearer', tls: 'off' }, { token: KEY })
  const settings = { system: 'postgresql', ...database, tls: 'off' }
  expect(await save('changing', 'sql', settings, { password: PASSWORD })).toMatchObject({ state: 'waits' })
  const { proposals } = await api('GET', '/settings/proposals', undefined, max)
  const asked = proposals.find(({ name }: { name: string }) => name === 'connections.changing')
  expect(await api('POST', `/settings/proposals/${asked.id}/approve`, { digest: asked.digest }, max)).toMatchObject({ state: 'changed' })
  expect(await get('changing')).toMatchObject({ kind: 'sql', secret: 'missing', missing: ['password'] })
  expect((await rowsOfSecrets()).includes('changing')).toBe(false)
})

test('no secret of any kind stands in an answer, in the log or in a row of the database', async () => {
  const { connections } = await api('GET', '/connections')
  const names = connections.map(({ name }: { name: string }) => name)
  expect([...new Set(connections.map(({ kind }: { kind: string }) => kind))].sort()).toEqual(['app', 'git', 'mcp', 'servicenow', 'sftp', 'sharepoint', 'sql', 'web', 'worker'])
  const answers = [api('GET', '/connections'), api('GET', '/settings'), api('GET', '/settings/changes'), ...names.flatMap((name: string) => [get(name), ...['test', 'changes', 'uses'].map((what) => api(what === 'test' ? 'POST' : 'GET', `/connections/${name}/${what}`))])]
  const texts = [['an answer', JSON.stringify(await Promise.all(answers))], ['the log', JSON.stringify(t.lines)]]
  for await (const { table, text } of everyRow(t.owner)) texts.push([`the table ${table}`, text])
  for (const secret of ['MARKER', KEY, DEV_SFTP.clerk.password, files.robotKey.split('\n')[2]!, DEV_SERVICELY.users['svc.agents'].password, DEV_TODOIST.personalToken('mia'), DEV_GIT_TOKEN]) expect(texts.filter(([, text]) => text!.includes(secret)).map(([where]) => where)).toEqual([])
})
