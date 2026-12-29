/**
 * A database on a page (DAT-2, #2004), over the routes of the real program: it is tested with what a person has typed, and it is kept only when it
 * refuses every change. A PostgreSQL with real accounts, and a made-up Snowflake that counts what it is asked.
 */
import { generateKeyPairSync } from 'node:crypto'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Json, JsonObject, ToolCall } from '@nexgile/agent-runtime/contracts'
import { listSecrets } from '@nexgile/agent-runtime/store'
import { readsOnly, startDynamo } from '../../../../infra/dev/fake-warehouses/dynamodb.ts'
import { type FakeSnowflake, startSnowflake } from '../../../../infra/dev/fake-warehouses/snowflake.ts'
import type { PartsBase, Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(60_000)

const PASSWORD = `Reader-MARKER-${crypto.randomUUID()}`
const PARTS = ({ areaSettingsPart, actions }: PartsBase) => [areaSettingsPart, actions]
let t: TestInstallation
let program: Program
let ada: TestCaller
let max: TestCaller
let snow: FakeSnowflake
/** The settings of an account that can only read, and of one that can write. */
let reads: JsonObject
let writes: JsonObject

beforeAll(async () => {
  snow = await startSnowflake({ url: process.env.TEST_DATABASE_URL! })
  t = await createInstallation()
  program = await t.start({ parts: PARTS, fetch: undefined }, t.settings((text) => withFeatures('connections', 'settings')(text).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1, localhost]\n')))
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  max = await addPerson(program, 'Max', { finance: ['administrator'] })
  const { hostname, port, pathname } = new URL(t.env.DB_OWNER_URL!)
  const [reader, writer] = ['reads', 'writes'].map((name) => `nexgile_test_${name}_${crypto.randomUUID().slice(0, 8)}`) as [string, string]
  const place = { system: 'postgresql', host: hostname, port: Number(port), database: pathname.slice(1), tls: 'off' }
  reads = { ...place, user: reader }
  writes = { ...place, user: writer }
  await t.owner.unsafe(`create role ${reader} login password '${PASSWORD}'; create role ${writer} login password '${PASSWORD}'; create table test_parts (part text, price int); insert into test_parts values ('P-100', 14); grant select on test_parts to ${reader}, ${writer}; grant insert on test_parts to ${writer}`).simple()
})
afterAll(async () => {
  await program?.stop()
  if (reads) for (const { user } of [reads, writes]) await t.owner.unsafe(`drop owned by ${String(user)}; drop role ${String(user)}`).simple()
  await t?.drop()
  await snow?.close()
})

const api = async (method: string, path: string, body?: unknown, who = ada) => {
  const { status, body: said } = await call(program, who, method, `/api/v1/areas/finance${path}`, body)
  return { status, ...said }
}
const get = (name: string) => api('GET', `/connections/${name}`)
const body = async (name: string, settings: object, secret: object | null) => ({ kind: 'sql', settings, secret, test: false, replaces: (await get(name)).change ?? null })
const tryOut = async (name: string, settings: object, secret: object | null) => api('POST', `/connections/${name}/try`, await body(name, settings, secret))
const save = async (name: string, settings: object, secret: object | null) => api('PUT', `/connections/${name}`, { ...(await body(name, settings, secret)), reason: 'We need it' })
const agree = async (name: string) => {
  const { proposals } = await api('GET', '/settings/proposals', undefined, max)
  const asked = (proposals as Array<{ id: string; name: string; digest: string }>).find((one) => one.name === `connections.${name}`)!
  return api('POST', `/settings/proposals/${asked.id}/approve`, { digest: asked.digest }, max)
}
const kept = async () => (await program.runtime.store.inArea('finance', (tx) => listSecrets(tx))).map(({ name }) => name)
/** The PostgreSQL of a developer may let everybody in without a password, so nobody can be wrong there by a password alone. */
const nobody = () => ({ ...reads, user: 'nexgile_test_nobody' })
const newPair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
  return { privateKey, body: publicKey.replace(/-----[^-]+-----|\s/g, '') }
}
const answers = ({ ok, steps = [] }: { ok?: boolean; steps?: Array<{ question: string; state: string; code?: string }> }) => [ok, ...steps.map(({ question, state, code }) => `${question} ${code ?? state}`)]
async function read(name: string, query: string | JsonObject): Promise<Json> {
  const asked: ToolCall = { areaId: 'finance', connection: name, operation: typeof query === 'string' ? { query, limit: 5 } : query, input: {}, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000 }
  const outcome = await (await program.runtime.connectors.of('finance', name))!.read(asked)
  return outcome.kind === 'done' ? outcome.output : `${outcome.kind} ${outcome.code}`
}

test('is tested before anything of it is kept', async () => {
  expect(answers(await tryOut('parts', reads, { password: PASSWORD }))).toEqual([true, 'reached yes', 'certificate not_tested', 'sign_in yes', 'can_read yes', 'no_write yes'])
  expect(answers(await tryOut('parts', nobody(), { password: PASSWORD }))).toEqual([false, 'reached yes', 'certificate not_tested', 'sign_in no_login', 'can_read not_tested', 'no_write not_tested'])
  expect((await get('parts')).status).toBe(404)
  expect(await kept()).toEqual([])
  expect(t.lines.filter(({ event }) => event === 'connection_tried').map(({ connection, ok, code }) => [connection, ok, code])).toEqual([['parts', true, undefined], ['parts', false, 'no_login']])
})

test('is not kept with an account that may write, with a wrong password or when it does not answer', async () => {
  expect(answers(await tryOut('parts', writes, { password: PASSWORD })).at(-1)).toBe('no_write too_many_rights')
  expect(await save('parts', writes, { password: PASSWORD })).toMatchObject({ status: 409, error: { reason: 'too_many_rights', message: expect.stringContaining('Nothing was kept') } })
  expect(await save('parts', nobody(), { password: PASSWORD })).toMatchObject({ status: 409, error: { reason: 'test_failed' } })
  expect(await save('parts', { ...reads, port: 1 }, { password: PASSWORD })).toMatchObject({ status: 409, error: { reason: 'test_failed', message: expect.stringContaining('does not answer') } })
  expect((await get('parts')).status).toBe(404)
  expect(await kept()).toEqual([])
})

test('nothing is sent to an address that no page may name, and what is missing is said at its field', async () => {
  expect(await tryOut('parts', { ...reads, host: '10.0.0.1' }, { password: PASSWORD })).toMatchObject({ status: 400, error: { reason: 'not_usable', fields: [{ field: 'settings.host' }] } })
  expect(await tryOut('parts', { ...reads, most_rows: 0 }, { password: PASSWORD })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.most_rows' }] } })
  expect(await tryOut('parts', reads, { password: '' })).toMatchObject({ status: 400, error: { reason: 'wrong_secret', fields: [{ field: 'secret.password' }] } })
  expect(await tryOut('parts', reads, null)).toMatchObject({ status: 400, error: { reason: 'wrong_secret', fields: [{ field: 'secret.password', message: 'is missing' }] } })
  expect(await tryOut('parts', { system: 'bigquery', project: 'acme-sales', location: 'EU' }, null)).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.sign_in' }] } })
  expect((await api('POST', '/connections/parts/try', { ...(await body('parts', reads, null)), kind: 'http' })).status).toBe(400)
})

test('one that is kept is tried with its own secret, and never at another place', async () => {
  expect(await save('parts', reads, { password: PASSWORD })).toMatchObject({ status: 200, state: 'changed', secret: 'kept' })
  // what was asked before it was kept stands there as its last test
  const { lastTest } = await get('parts')
  expect([answers(lastTest), lastTest.by.name]).toEqual([[true, 'reached yes', 'certificate not_tested', 'sign_in yes', 'can_read yes', 'no_write yes'], 'Ada'])
  expect(await read('parts', 'select part as "part", price as "price" from test_parts')).toEqual([{ part: 'P-100', price: 14 }])
  expect((await tryOut('parts', reads, null)).ok).toBe(true)
  expect((await tryOut('parts', { ...reads, most_rows: 10 }, null)).ok).toBe(true)
  for (const other of [{ host: 'localhost' }, { user: writes.user }, { database: 'postgres' }]) expect(await tryOut('parts', { ...reads, ...other }, null)).toMatchObject({ status: 400, error: { reason: 'wrong_secret' } })
})

test('another account waits for a second administrator, and its password is tried when somebody gives it', async () => {
  expect(await save('parts', writes, null)).toMatchObject({ status: 200, state: 'waits' })
  expect(await agree('parts')).toMatchObject({ state: 'changed' })
  expect(await get('parts')).toMatchObject({ secret: 'missing', settings: writes })
  expect(await api('PUT', '/connections/parts/secret', { parts: { password: PASSWORD } })).toMatchObject({ status: 409, error: { reason: 'too_many_rights' } })
  expect(await kept()).toEqual([])
  await t.owner.unsafe(`revoke insert on test_parts from ${String(writes.user)}`)
  const { lastTest: before } = await get('parts')
  expect((await api('PUT', '/connections/parts/secret', { parts: { password: PASSWORD } })).status).toBe(200)
  const { lastTest } = await get('parts')
  expect([lastTest.ok, lastTest.at > before.at]).toEqual([true, true])
  expect(await read('parts', 'select price as "price" from test_parts')).toEqual([{ price: 14 }])
})

test('a warehouse: a test that has just found nothing wrong counts, and another limit asks nothing', async () => {
  const { privateKey, body: key } = newPair()
  await snow.run(`create warehouse ASKS; create role ASKS; create user ASKS type = service default_role = ASKS default_secondary_roles = () rsa_public_key = '${key}'; grant role ASKS to user ASKS; grant usage on warehouse ASKS to role ASKS; grant usage on database WORLD to role ASKS; create schema PARTS; grant usage on schema PARTS to role ASKS; create table PARTS.STOCK (PART varchar(20), PIECES int); insert into PARTS.STOCK values ('P-100', 14); grant select on table PARTS.STOCK to role ASKS`)
  const { hostname, port } = new URL(snow.url)
  const settings = { system: 'snowflake', host: hostname, port: Number(port), tls: 'off', account: 'ACME-EU1', warehouse: 'ASKS', database: 'WORLD', user: 'ASKS', role: 'ASKS' }
  const tried = await tryOut('stock', settings, { private_key: privateKey })
  expect(answers(tried)).toEqual([true, 'reached yes', 'certificate not_tested', 'sign_in yes', 'can_read yes', 'no_write yes'])
  const asked = snow.called()
  expect(await save('stock', settings, { private_key: privateKey })).toMatchObject({ status: 200, state: 'changed', secret: 'kept' })
  expect(await save('stock', { ...settings, most_rows: 10 }, null)).toMatchObject({ status: 200, state: 'changed', secret: 'kept' })
  expect(snow.called()).toBe(asked)
  expect((await get('stock')).lastTest).toMatchObject({ ok: true })
  expect(await read('stock', 'select PIECES as "pieces" from PARTS.STOCK')).toEqual([{ pieces: 14 }])

  // another key alone is tried before it takes the place of the one that works
  const next = newPair()
  const put = () => api('PUT', '/connections/stock/secret', { parts: { private_key: next.privateKey } })
  expect(await put()).toMatchObject({ status: 409, error: { reason: 'test_failed' } })
  expect(await read('stock', 'select PIECES as "pieces" from PARTS.STOCK')).toEqual([{ pieces: 14 }])
  await snow.run(`alter user ASKS set rsa_public_key = '${next.body}'`)
  expect(await put()).toMatchObject({ status: 200 })
  expect(await read('stock', 'select PIECES as "pieces" from PARTS.STOCK')).toEqual([{ pieces: 14 }])
  for (const text of [JSON.stringify(tried), JSON.stringify(t.lines), JSON.stringify(await t.owner`select details from area_events`)]) for (const secret of ['PRIVATE KEY', 'MARKER', privateKey.split('\n')[3]!]) expect(text).not.toContain(secret)
})

test('a machine that proves itself needs nothing that somebody keeps: a page connects a DynamoDB with its role, and it is read (DAT-3, #2005)', async () => {
  const dynamo = await startDynamo()
  const names = ['AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_ROLE_ARN', 'AWS_WEB_IDENTITY_TOKEN_FILE', 'AWS_SHARED_CREDENTIALS_FILE', 'AWS_CONFIG_FILE']
  const before = names.map((one) => [one, process.env[one]] as const)
  try {
    await dynamo.run('CreateTable', { TableName: 'stock', KeySchema: [{ AttributeName: 'part', KeyType: 'HASH' }], AttributeDefinitions: [{ AttributeName: 'part', AttributeType: 'S' }], BillingMode: 'PAY_PER_REQUEST' })
    await dynamo.run('PutItem', { TableName: 'stock', Item: { part: { S: 'P-100' }, pieces: { N: '14' } } })
    // the made-up service gives the first of its keys to the machine
    dynamo.keyFor('machine', readsOnly('stock'), { sessionToken: 'made-up-session' })
    const key = dynamo.keyFor('key', readsOnly('stock'))
    for (const one of names) delete process.env[one]
    Object.assign(process.env, { AWS_CONTAINER_CREDENTIALS_FULL_URI: `${dynamo.url}/machine`, AWS_SHARED_CREDENTIALS_FILE: '/nowhere', AWS_CONFIG_FILE: '/nowhere' })
    const place = { system: 'dynamodb', region: dynamo.api.region, host: '127.0.0.1', port: dynamo.port, tls: 'off' }
    const byKey = { table: 'stock', columns: { pieces: 'pieces' }, where: [{ column: 'part', is: 'equals', value: 'P-100' }], limit: 5 }
    expect(await save('shelves', { ...place, sign_in: 'machine' }, null)).toMatchObject({ status: 200, state: 'changed', secret: 'none' })
    expect(await read('shelves', byKey)).toEqual([{ pieces: 14 }])
    expect(await api('POST', '/connections/shelves/test')).toMatchObject({ status: 200, ok: true })
    expect(dynamo.asked.at(-1)!.role).toBe('machine')
    expect(await kept()).not.toContain('shelves')
    // with a key of its own, and back to the role of the machine
    expect(await save('shelves', { ...place, sign_in: 'access_key' }, { access_key_id: key.accessKeyId, secret_access_key: key.secretAccessKey })).toMatchObject({ status: 200 })
    expect(await agree('shelves')).toMatchObject({ status: 200 })
  } finally {
    for (const [one, value] of before) if (value === undefined) delete process.env[one]; else process.env[one] = value
    await dynamo.close()
  }
})
