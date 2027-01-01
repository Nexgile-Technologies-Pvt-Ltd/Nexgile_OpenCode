/**
 * Connections to models that administrators save on the page "Models" (MDL-1, #2029), through HTTP, with the real program on two copies, made-up vendors
 * and a made-up Azure that knows who has which right. A key goes to the address for which somebody gave it, and stands nowhere that anybody can read.
 */
import { type MadeUpAzure, type MadeUpVendors, goodAtTheTest, startAzure, startVendors, type VendorPlan } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createCertificateDer, derToPem, newRsaKeyPair } from '../../../../infra/dev/certificates.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
type Loose = Record<string, unknown>
const ROLE = 'Cognitive Services OpenAI User'
const MARKER = 'MARKER-6b0f'
const KEYS = [`${MARKER}-first`, `${MARKER}-second`] as const
const MODELS = '/api/v1/areas/finance/models'

let vendors: MadeUpVendors
let elsewhere: MadeUpVendors
let azure: MadeUpAzure
let t: TestInstallation
let program: Program
let ada: TestCaller
let max: TestCaller
let otto: TestCaller
let sue: TestCaller
/** The keys that the made-up vendor takes now. */
let good: ReadonlySet<string> = new Set(KEYS)

const PARTS = { parts: ({ areaSettingsPart }: { areaSettingsPart: never }) => [areaSettingsPart] }
const settings = (more = '', lines = '    connectionHosts: [127.0.0.1]\n') => t.settings((text) => `${text.replace(/^( {2}finance:\n)/m, `$1${lines}`)}${models(more)}`)
const models = (more: string) => `models:
  connections:
    house: { kind: openai-compatible, address: '${vendors.address}/v1/secret-path', key: none }
    here: { kind: on-this-machine, folder: /made-up }
  areas:
    finance:
      main: { connection: house, model: large }
${more}`
const start = (own = settings()) => t.start({ ...PARTS, env: t.env } as never, own)

beforeAll(async () => {
  ;[vendors, elsewhere, azure] = await Promise.all([startVendors(), startVendors(), startAzure({ tenant: 'tenant-1', audiences: ['https://cognitiveservices.azure.com'], roles: [ROLE], takesKeys: true })])
  azure.identities.push({ clientId: 'id-1', name: 'agents-finance', tenant: 'tenant-1', roles: [ROLE] })
  t = await createInstallation(withFeatures('models', 'settings'))
  Object.assign(t.env, azure.appEnv)
  program = await start()
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  max = await addPerson(program, 'Max', { finance: ['administrator'] })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  sue = await addPerson(program, 'Sue', { sales: ['administrator'] })
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([vendors?.close(), elsewhere?.close(), azure?.close()])
})
beforeEach(() => {
  good = new Set(KEYS)
  azure.identities[0]!.roles = [ROLE]
  for (const one of [vendors, elsewhere]) {
    one.reset()
    one.otherwise = ({ headers, body }): VendorPlan => {
      const [key, token] = [headers['api-key'] ?? headers['x-api-key'], headers.authorization]
      const no = key === undefined ? azure.refuses(token, false) : good.has(String(key)) ? null : { status: 401, code: '401', message: 'Access denied due to invalid subscription key.' }
      return no ? { kind: 'error', ...no } : goodAtTheTest({ body }) ?? { kind: 'text' }
    }
  }
})

const at = (server: MadeUpVendors, more: Loose = { key: 'stored' }): Loose => ({ kind: 'azure-openai', address: server.address, ...more })
const pathOf = (name: string) => `${MODELS}/connections/${name}`
const get = async (name: string, by = ada, on = program) => (await call(on, by, 'GET', pathOf(name))).body
interface Save { keys?: Record<string, string> | null; by?: TestCaller; on?: Program; replaces?: number | null }
async function save(name: string, value: Loose, { keys = null, by = ada, on = program, ...more }: Save = {}) {
  const replaces = more.replaces === undefined ? ((await get(name)).change ?? null) : more.replaces
  const { status, body } = await call(on, by, 'PUT', pathOf(name), { value, keys, replaces, reason: 'We need models' })
  return body.error ? { status, reason: body.error.reason, message: body.error.message as string, fields: body.error.fields } : { status, ...body }
}
const withKey = (key: string = KEYS[0]) => ({ keys: { key } })
const giveKey = async (name: string, key: string, by = ada) => call(program, by, 'PUT', `${pathOf(name)}/key`, { keys: { key }, seen: (await get(name)).change })
const list = async (by = ada, on = program) => (await call(on, by, 'GET', by === sue ? '/api/v1/areas/sales/models' : MODELS)).body
const card = async (name: string, on = program) => (await list(ada, on)).connections.find((one: { name: string }) => one.name === name)
const ask = async (connection: string, model = 'made-up', by = ada, on = program) => (await call(on, by, 'POST', `${MODELS}/test`, { connection, model, thinking: 'off' })).body.test
const setting = async (name: string, value: unknown, by = ada) => {
  const now = (await call(program, by, 'GET', '/api/v1/areas/finance/settings')).body.settings.find((one: Loose) => one.name === name)
  return call(program, by, 'PUT', `/api/v1/areas/finance/settings/${name}`, { value, replaces: now?.change?.number ?? null, reason: 'Another model' })
}
const takeAway = async (name: string, by = ada) => {
  const { status, body } = await call(program, by, 'POST', `/api/v1/areas/finance/settings/modelConnections.${name}/back`, { to: 0, replaces: (await get(name)).change, reason: 'Not needed' })
  return body.error ? { status, reason: body.error.reason, fields: body.error.fields } : { status, ...body }
}
async function agree(name: string) {
  const { proposals } = (await call(program, max, 'GET', '/api/v1/areas/finance/settings/proposals')).body
  const asked = proposals.find((one: Loose) => one.name === `modelConnections.${name}`)
  return (await call(program, max, 'POST', `/api/v1/areas/finance/settings/proposals/${asked.id}/approve`, { digest: asked.digest })).body
}
const sent = (server: MadeUpVendors) => server.seen.map(({ headers }) => headers['api-key'] ?? headers['x-api-key'] ?? headers.authorization)
const kept = async (name: string): Promise<number> => ((await t.owner`select count(*)::int as count from secrets where area_id = 'finance' and name = ${`model:${name}`}`) as Array<{ count: number }>)[0]!.count
const eventsOf = async (name: string) => ((await t.owner`select type from area_events where area_id = 'finance' and details->>'connection' = ${name} order by number`) as Array<{ type: string }>).map(({ type }) => type)

describe('a connection from a page', () => {
  test('answers with its key at once, on every copy and after a new start, and a role works with it', async () => {
    const second = await start()
    expect(await save('eu', at(vendors), withKey())).toMatchObject({ status: 200, state: 'changed', proposal: null, key: 'kept' })
    expect(await card('eu')).toMatchObject({ kind: 'azure-openai', from: 'page', signIn: 'key', signsInAs: null, key: 'kept', secrets: [{ part: 'key', named: null }], tested: [], good: 0, at: new URL(vendors.address).host, change: { by: { id: ada.id, name: 'Ada' }, reason: 'We need models' }, waits: null })
    expect(await ask('eu')).toMatchObject({ problem: null })
    expect(sent(vendors)).toEqual([KEYS[0], KEYS[0], KEYS[0]])
    expect((await setting('models.main', { connection: 'eu', model: 'gpt-eu' })).status).toBe(200)
    expect((await list()).roles.find(({ role }: Loose) => role === 'main').models).toMatchObject([{ connection: 'eu', model: 'gpt-eu' }])
    await until('the other copy knows it', async () => (await card('eu', second)) !== undefined, 6_000)
    expect(await ask('eu', 'gpt-eu', ada, second)).toMatchObject({ problem: null })
    expect(await card('eu', second)).toMatchObject({ good: 2, tested: [{ model: 'gpt-eu', problem: null }, { model: 'made-up', problem: null }] })
    await second.stop()
    const third = await start()
    expect(await ask('eu', 'after-a-start', ada, third)).toMatchObject({ problem: null })
    await third.stop()
    expect(await get('eu')).toMatchObject({ from: 'page', parts: ['key'], key: 'kept', value: { kind: 'azure-openai', address: vendors.address, key: 'stored' } })
  })

  test('its key is in no answer, no line of the log and no row that is not encrypted', async () => {
    const said = JSON.stringify([await list(), await get('eu'), (await call(program, ada, 'GET', '/api/v1/areas/finance/settings')).body, (await call(program, ada, 'GET', '/api/v1/areas/finance/settings/changes')).body, (await call(program, ada, 'GET', '/api/v1/areas/finance/connections')).body, t.lines])
    expect(said).not.toContain(MARKER)
    const tables = (await t.owner`select table_name as name from information_schema.tables where table_schema = 'agents' or table_schema = 'public'`) as Array<{ name: string }>
    let rows = 0
    for (const { name } of tables) {
      const all = (await t.owner.unsafe(`select t::text as text from "${name}" t`)) as Array<{ text: string }>
      rows += all.length
      // bytes are written as hexadecimal numbers
      for (const text of [MARKER, Buffer.from(MARKER).toString('hex')]) expect([name, all.some((row) => row.text.includes(text))]).toEqual([name, false])
    }
    expect(rows).toBeGreaterThan(20)
    expect(await eventsOf('eu')).toEqual(['model_connection.key_stored'])
    // what stands among the secrets is no connection to a business system, and is not shown as one that nobody uses
    expect((await call(program, ada, 'GET', '/api/v1/areas/finance/connections')).body.unused).toEqual([])
  })

  test('with the identity of the machine: no key is asked for or kept, and the card has its name and how many models it may use', async () => {
    expect(await save('identity', at(vendors, { access: 'machine' }))).toMatchObject({ status: 200, state: 'changed', key: 'none' })
    expect(await card('identity')).toMatchObject({ signIn: 'machine', signsInAs: null, key: 'none', good: 0 })
    for (const model of ['one', 'two', 'three']) expect(await ask('identity', model)).toMatchObject({ problem: null })
    expect(await card('identity')).toMatchObject({ signIn: 'machine', signsInAs: 'agents-finance', key: 'none', good: 3 })
    expect([await kept('identity'), await eventsOf('identity')]).toEqual([0, []])
    // another copy of the Runtime has made no test. It knows the name too, and does without it while nobody can sign in
    const another = await start()
    azure.identities[0]!.name = 'agents-anew'
    expect([(await card('identity', another)).signsInAs, (await card('identity')).signsInAs]).toEqual(['agents-anew', 'agents-finance'])
    azure.identities[0]!.name = 'agents-finance'
    await another.stop()
    const third = await start()
    azure.service.fault = { status: 429 }
    expect((await card('identity', third)).signsInAs).toBeNull()
    azure.service.fault = 'none'
    expect((await card('identity', third)).signsInAs).toBe('agents-finance')
    await third.stop()
    expect(sent(vendors).every((header) => String(header).startsWith('Bearer '))).toBe(true)
    // a right that is missing: the sentence names the identity and the right, and the models with a problem come first
    azure.identities[0]!.roles = []
    expect(await ask('identity', 'two')).toMatchObject({ problem: { code: 'not_allowed', message: expect.stringMatching(/agents-finance.* lacks the role "Cognitive Services OpenAI User"/) } })
    expect(await card('identity')).toMatchObject({ good: 2, tested: [{ model: 'two', problem: { code: 'not_allowed' } }, { model: 'one' }, { model: 'three' }] })
  })

  test('two names for the same resource and the same identity: what is tested over one of them holds for both, also when one goes', async () => {
    for (const name of ['north', 'south']) await save(name, at(vendors, { access: 'machine', labels: [name] }))
    expect(await ask('north', 'shared')).toMatchObject({ problem: null })
    expect(await ask('south', 'of-south')).toMatchObject({ problem: null })
    for (const name of ['north', 'south']) expect((await card(name)).tested.map(({ model }: { model: string }) => model)).toEqual(expect.arrayContaining(['of-south', 'shared']))
    // once more under the other name, and the first one is taken away
    expect(await ask('south', 'shared')).toMatchObject({ problem: null })
    expect(await takeAway('north')).toMatchObject({ status: 200 })
    expect((await card('south')).tested.map(({ model }: { model: string }) => model)).toEqual(expect.arrayContaining(['of-south', 'shared']))
    // with a key of its own each one is another place, also at the same resource
    for (const [index, name] of (['east', 'west'] as const).entries()) await save(name, at(vendors), withKey(KEYS[index]))
    expect(await ask('east', 'shared')).toMatchObject({ problem: null })
    expect([(await card('east')).good, (await card('west')).tested]).toEqual([1, []])
  })

  test('another key alone, and the one before is gone: what was tested with that one counts no more', async () => {
    await save('turning', at(vendors), withKey())
    await ask('turning')
    const { change } = await get('turning')
    expect((await giveKey('turning', KEYS[1])).status).toBe(204)
    expect(await card('turning')).toMatchObject({ key: 'kept', tested: [] })
    expect((await get('turning')).change).toBe(change)
    good = new Set([KEYS[1]])
    expect(await ask('turning', 'other')).toMatchObject({ problem: null })
    // the same connection once more with another key: nothing is another setting
    expect(await save('turning', at(vendors), withKey(KEYS[0]))).toMatchObject({ status: 200, state: 'changed', number: change, key: 'kept' })
    good = new Set([KEYS[0]])
    expect(await ask('turning', 'third')).toMatchObject({ problem: null })
    expect(await save('turning', at(vendors))).toMatchObject({ status: 409, reason: 'unchanged' })
    good = new Set()
    expect(await ask('turning', 'fourth')).toMatchObject({ problem: { code: 'not_allowed' } })
  })
})

describe('a key goes to the address for which it was given', () => {
  test('another address waits for a second administrator, and the key does not go with it', async () => {
    await save('moving', at(vendors), withKey())
    expect(await save('moving', at(elsewhere))).toMatchObject({ status: 200, state: 'waits', number: null, key: 'missing' })
    expect(await card('moving')).toMatchObject({ at: new URL(vendors.address).host, key: 'kept', waits: { by: { name: 'Ada' }, reason: 'We need models' } })
    expect(await ask('moving')).toMatchObject({ problem: null })
    expect(await agree('moving')).toMatchObject({ state: 'changed' })
    expect(await card('moving')).toMatchObject({ at: new URL(elsewhere.address).host, key: 'missing', tested: [], waits: null })
    expect(await ask('moving')).toMatchObject({ problem: { code: 'not_set_up', message: expect.stringContaining('Nobody has given the Runtime the key for it yet') } })
    expect(sent(elsewhere)).toEqual([])
    expect((await giveKey('moving', KEYS[1])).status).toBe(204)
    expect(await ask('moving')).toMatchObject({ problem: null })
    expect(sent(elsewhere)).toEqual([KEYS[1], KEYS[1], KEYS[1]])
    expect(await eventsOf('moving')).toEqual(['model_connection.key_stored', 'model_connection.key_removed', 'model_connection.key_stored'])
  })

  test('nor does it with a new one of the same name, after somebody took the one before away', async () => {
    await save('stable', at(vendors), withKey())
    expect(await takeAway('stable')).toMatchObject({ state: 'changed' })
    expect([await card('stable'), await kept('stable')]).toEqual([undefined, 0])
    expect(await save('stable', at(elsewhere), withKey(KEYS[1]))).toMatchObject({ state: 'waits', key: 'missing' })
    expect(await card('stable')).toBeUndefined()
    expect((await list()).newOnes).toMatchObject([{ name: 'stable', by: { name: 'Ada' } }])
    await agree('stable')
    expect(await card('stable')).toMatchObject({ key: 'missing' })
    // what was given beside a change that waited was kept nowhere
    expect(await kept('stable')).toBe(0)
  })

  test('another way to sign in at the same address needs nobody else, and the key of before is deleted', async () => {
    await save('ways', at(vendors), withKey())
    expect(await save('ways', at(vendors, { access: 'machine' }))).toMatchObject({ state: 'changed', key: 'none' })
    expect([await kept('ways'), (await card('ways')).signIn]).toEqual([0, 'machine'])
    expect(await save('ways', at(vendors))).toMatchObject({ state: 'changed', key: 'missing' })
    expect(await ask('ways')).toMatchObject({ problem: { code: 'not_set_up' } })
    // what is said about the time to wait is no other way
    await giveKey('ways', KEYS[0])
    expect(await save('ways', at(vendors, { key: 'stored', firstAnswerWithin: 30 }))).toMatchObject({ state: 'changed', key: 'kept' })
    expect(await ask('ways')).toMatchObject({ problem: null })
  })

  test('a server that leads elsewhere is not followed', async () => {
    await save('led', at(vendors), withKey())
    vendors.plan({ kind: 'error', status: 307, headers: { location: `${elsewhere.address}/openai/v1/responses` }, body: '' })
    expect(await ask('led')).toMatchObject({ problem: { code: 'not_set_up', message: expect.stringContaining('leads to another address') } })
    expect(elsewhere.seen).toEqual([])
  })

  test('a row that somebody has copied into another connection, or changed by hand, opens nothing', async () => {
    for (const name of ['copied', 'source']) await save(name, at(name === 'copied' ? elsewhere : vendors), withKey(name === 'copied' ? KEYS[1] : KEYS[0]))
    await t.owner`update secrets set ciphertext = (select ciphertext from secrets where area_id = 'finance' and name = 'model:source') where area_id = 'finance' and name = 'model:copied'`
    expect(await ask('copied')).toMatchObject({ problem: { code: 'not_allowed', message: expect.stringContaining('Its bytes in the database were changed') } })
    expect(elsewhere.seen).toEqual([])
    expect((await giveKey('copied', KEYS[1])).status).toBe(204)
    expect(await ask('copied')).toMatchObject({ problem: null })
  })
})

describe('what is not taken', () => {
  test('a key that cannot be one, with its field, before anything is saved', async () => {
    const pair = newRsaKeyPair()
    const old = `${derToPem(createCertificateDer({ commonName: 'agents', organization: 'Made-up', publicKey: pair.publicKey, signingKey: pair.privateKey, notBefore: new Date('2025-01-01'), notAfter: new Date('2025-06-01'), isCa: false, usage: 'client' }))}${pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string}`
    const client = { access: { tenant: 'tenant-1', clientId: 'one', certificate: 'stored' }, signInAddress: azure.service.url }
    const all: Array<[Loose, Record<string, string>, string, RegExp]> = [
      [at(vendors), { key: 'two words' }, 'keys.key', /has a space/], [at(vendors), {}, 'keys.key', /is missing/], [at(vendors), { key: KEYS[0], other: 'x' }, 'keys.other', /nothing that this connection signs in with/],
      [{ kind: 'anthropic', key: 'stored', address: vendors.address }, { key: `sk-ant-oat01-${MARKER}` }, 'keys.key', /sign-in of a person/],
      [at(vendors, client), { certificate: old }, 'keys.certificate', /has ended on 2025-06-01/], [at(vendors, client), { certificate: MARKER }, 'keys.certificate', /./], [at(vendors, { access: 'machine' }), { key: KEYS[0] }, 'keys.key', /nothing that/],
    ]
    for (const [value, keys, field, message] of all) {
      const answer = await save('wrong', value, { keys })
      expect(answer).toMatchObject({ status: 400, reason: 'wrong_key', fields: [{ field, message: expect.stringMatching(message) }] })
      expect(JSON.stringify(answer)).not.toContain(MARKER)
    }
    expect([await card('wrong'), await kept('wrong')]).toEqual([undefined, 0])
  })

  test('a place on the machine, an address inside, a name of the settings file, and a key in the value', async () => {
    const fieldOf = async (value: Loose) => (await save('odd', value)).fields?.[0]?.field
    expect(await fieldOf(at(vendors, { key: { env: 'CLIENT_SECRET' } }))).toBe('value.key')
    expect(await fieldOf(at(vendors, { key: KEYS[0] }))).toBe('value.key')
    expect(await fieldOf({ kind: 'openai-compatible', address: 'https://169.254.169.254/v1', key: 'none' })).toBe('value.address')
    expect(await fieldOf(at(vendors, { access: { tenant: 'tenant-1', clientId: 'one', tokenFile: '/etc/passwd' } }))).toBe('value.access.tokenFile')
    expect(await save('house', at(vendors), withKey())).toMatchObject({ status: 403, reason: 'locked' })
    expect(await save('here', at(vendors), withKey())).toMatchObject({ status: 403, reason: 'locked' })
    expect(JSON.stringify(t.lines)).not.toContain(MARKER)
  })

  test('the identity of the installation at a host that the settings file does not name', async () => {
    expect(await save('payroll', { kind: 'azure-openai', address: 'https://acme-payroll.openai.azure.com', access: 'machine' })).toMatchObject({ status: 400, fields: [{ field: 'value.access', message: expect.stringContaining('connectionHosts') }] })
  })

  test('a connection with a role is not taken away, and its key stays', async () => {
    await save('used', at(vendors), withKey())
    await setting('models.judge', { connection: 'used', model: 'small' })
    expect(await takeAway('used')).toMatchObject({ status: 400, fields: [{ message: 'has the models of the role "judge". Give it other models first' }] })
    expect(await ask('used', 'small')).toMatchObject({ problem: null })
    expect((await setting('models.judge', { connection: 'house', model: 'small' })).status).toBe(200)
    expect(await takeAway('used')).toMatchObject({ state: 'changed' })
    expect((await setting('models.judge', { connection: 'used', model: 'small' })).body.error).toMatchObject({ reason: 'not_usable', fields: [{ field: 'value.connection' }] })
  })
})

describe('who may do it, and when two do it at once', () => {
  test('an administrator of the area alone: an operator sees the card, and another area sees nothing', async () => {
    await save('ours', at(vendors), withKey())
    expect((await list(otto)).connections.map(({ name }: Loose) => name)).toContain('ours')
    expect((await list(otto)).canAdd && (await list(ada)).canAdd).toBe(true)
    for (const [method, path, body] of [['GET', pathOf('ours')], ['PUT', pathOf('ours'), { value: at(vendors), keys: null, replaces: null, reason: 'no' }], ['PUT', `${pathOf('ours')}/key`, { keys: { key: 'x' }, seen: null }]] as const) {
      expect((await call(program, otto, method, path, body)).status).toBe(403)
      expect([403, 404]).toContain((await call(program, sue, method, path, body)).status)
    }
    expect((await list(sue)).connections.map(({ name }: Loose) => name)).toEqual(['house'])
    expect((await call(program, sue, 'GET', '/api/v1/areas/sales/models/connections/ours')).status).toBe(404)
    expect((await call(program, sue, 'POST', '/api/v1/areas/sales/models/test', { connection: 'ours', model: 'made-up', thinking: 'off' })).body.error.message).toContain('is no connection to models of this area')
    // whoever only looks after the runs does not try names of models at the cost of the company
    expect((await call(program, otto, 'POST', `${MODELS}/test`, { connection: 'ours', model: 'never-seen', thinking: 'off' })).status).toBe(403)
  })

  test('ten at the same moment: one change, one key, and nobody writes over another one', async () => {
    const answers = await Promise.all(Array.from({ length: 10 }, (_, at_) => save('race', at(vendors, { key: 'stored', firstAnswerWithin: 10 + at_ }), { keys: { key: `${MARKER}-race-${at_}` }, replaces: null, by: at_ % 2 === 0 ? ada : max })))
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1)
    expect(answers.filter(({ reason }) => reason === 'behind')).toHaveLength(9)
    const winner = answers.findIndex(({ status }) => status === 200)
    expect((await get('race')).value.firstAnswerWithin).toBe(10 + winner)
    good = new Set([`${MARKER}-race-${winner}`])
    expect(await ask('race')).toMatchObject({ problem: null })
    // a key that somebody gives for what they saw a moment ago does not go to what holds now
    const { change } = await get('race')
    await save('race', at(vendors, { key: 'stored', firstAnswerWithin: 99 }))
    expect(await call(program, max, 'PUT', `${pathOf('race')}/key`, { keys: { key: KEYS[1] }, seen: change })).toMatchObject({ status: 409, body: { error: { reason: 'behind' } } })
    expect(await ask('race')).toMatchObject({ problem: null })
  })
})

describe('the settings file', () => {
  test('names it at a later start: it stays with the file, and an administrator still gives the key', async () => {
    await save('later', at(vendors), withKey())
    const own = await start(settings(`  areaConnections:\n    finance:\n      later: { kind: azure-openai, address: '${vendors.address}', key: stored }\n`))
    expect(await card('later', own)).toMatchObject({ from: 'file', key: 'kept', change: null })
    expect(await get('later', ada, own)).toMatchObject({ from: 'file', value: null, parts: ['key'] })
    expect(await ask('later', 'made-up', ada, own)).toMatchObject({ problem: null })
    expect(await save('later', at(elsewhere), { on: own })).toMatchObject({ status: 403, reason: 'locked' })
    expect((await call(own, ada, 'PUT', `${pathOf('later')}/key`, { keys: { key: KEYS[1] }, seen: (await get('later', ada, own)).change })).status).toBe(204)
    good = new Set([KEYS[1]])
    expect(await ask('later', 'made-up', ada, own)).toMatchObject({ problem: null })
    expect((await call(own, ada, 'PUT', `${pathOf('house')}/key`, { keys: { key: KEYS[1] }, seen: null })).body.error).toMatchObject({ reason: 'not_stored' })
    await own.stop()
  })

  test('with a lock on it, or without the part "settings", nobody adds one, and what was saved holds only with the part', async () => {
    const locked = await start(settings('', '    connectionHosts: [127.0.0.1]\n    locked: [modelConnections]\n'))
    expect(await list(ada, locked)).toMatchObject({ canAdd: false })
    expect(await save('new-one', at(vendors), { on: locked, replaces: null, ...withKey() })).toMatchObject({ status: 403, reason: 'locked' })
    await locked.stop()
    const closed = await t.start({ ...PARTS, env: t.env } as never, t.settings((text) => `${text.replaceAll('features: [models, settings]', 'features: [models]')}${models('')}`, ['settings']))
    expect((await list(ada, closed)).connections.map(({ name }: Loose) => name)).toEqual(['house'])
    expect((await list(ada, closed)).canAdd).toBe(false)
    expect(await save('new-one', at(vendors), { on: closed, replaces: null, ...withKey() })).toMatchObject({ status: 409, reason: 'only_in_file' })
    await closed.stop()
    // and all of it holds again with the part
    expect(await ask('eu')).toMatchObject({ problem: null })
  })
})
