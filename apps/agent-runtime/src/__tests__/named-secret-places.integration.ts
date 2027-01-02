/**
 * Each kind of place that can use a secret of the area (TOL-1, #2150), over HTTP and against the made-up systems: it signs in with the secret, its page says so, the
 * new value is tried there before it holds, and from then on the place uses it. `secret-uses.test.ts` looks for places that are missing here.
 */
import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { goodAtTheTest, type MadeUpVendors, madeUpMem0, startVendors } from '@nexgile/agent-runtime/testing'
import { DEV_ENTRA, type FakeApps, startFakeApps, type World } from '../../../../infra/dev/fake-apps.ts'
import { KEY as MCP_KEY, type MadeUpServers, startFakeOAuthMcp } from '../../../../infra/dev/fake-oauth-mcp.ts'
import type { Program } from '../program.ts'
import type { Fetch } from '../sign-in/service.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { BY_SHOP, shopFiles } from './event-address-things.ts'
import { order } from './keyed-system.ts'
import { TEAMS } from './made-up-channels.ts'
import { activate } from './orders.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(120_000)

const SIGNING = ['a-secret-of-the-made-up-shop-4711', 'another-secret-of-the-made-up-shop'] as const
let vendors: MadeUpVendors
let memory: ReturnType<typeof madeUpMem0>
let servers: MadeUpServers
let closeServers: () => Promise<void>
let apps: FakeApps
let teams: World
let t: TestInstallation
let program: Program
/** A second copy of the program, that never looks at the settings by itself: a real one does it every two seconds, and is asked in between. */
let copy: Program
let ada: TestCaller
/** The keys that the vendor of the models takes. */
const good = new Set(['model-key-1', 'model-key-2'])

beforeAll(async () => {
  vendors = await startVendors()
  vendors.otherwise = ({ headers, body }) => (good.has(String(headers.authorization).replace('Bearer ', '')) ? goodAtTheTest({ body }) ?? { kind: 'text' } : { kind: 'error', status: 401, code: '401', message: 'Access denied due to invalid key.' })
  memory = madeUpMem0({ keys: { 'm0-first': 'first', 'm0-again': 'first', 'm0-other': 'other' } })
  await memory.service.open()
  ;({ servers, close: closeServers } = await startFakeOAuthMcp({ port: 0 }))
  apps = await startFakeApps({ port: 0 })
  teams = apps.openWorld()
  teams.limits(false)
  t = await createInstallation((text) => `${withFeatures('connections', 'settings', 'models', 'memory', 'chat', 'channels', 'files', 'event_addresses', 'mcp')(text)
    .replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1, localhost]\n    mcpServers: { hosts: [127.0.0.1] }\n')}models:
  connections:
    house: { kind: openai-compatible, address: '${vendors.address}/v1', key: none }
  areas:
    finance:
      main: { connection: house, model: large }
`)
  const isOfSignIn = (url: unknown): boolean => String(url).startsWith('https://sign-in.example.com')
  const fetchAll: Fetch = (url, init) => (isOfSignIn(url) ? quietSignInService(url, init) : fetch(url as string, init as RequestInit))
  program = await t.start({ fetch: fetchAll, channels: { madeUp: teams.url } })
  copy = await t.start({ fetch: fetchAll, channels: { madeUp: teams.url }, parts: () => [] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator', 'operator'] })
  await activate(program, shopFiles(), 'finance', 'shop')
}, 90_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([vendors?.close(), memory?.service.close(), closeServers?.(), apps?.stop()])
})

const api = async (method: string, path: string, body?: unknown, who = ada) => {
  const { status, body: said } = await call(program, who, method, `/api/v1/areas/finance${path}`, body)
  return { status, ...said }
}
const why = { reason: 'One for all' }
const make = async (name: string, value: string) => expect(await api('POST', '/secrets', { name, value, ...why })).toMatchObject({ status: 201 })
const usesOf = async (name: string) => (await api('GET', `/secrets/${name}`)).uses
/** Tries a value at each place that uses the secret, and says what each one says. */
async function tried(name: string, value: string): Promise<{ id: string; said: string[]; messages: Array<string | null> }> {
  const { next } = await api('GET', `/secrets/${name}`)
  const { id } = await api('POST', `/secrets/${name}/value`, { value, replaces: next?.id ?? null })
  const { status, places } = await api('POST', `/secrets/${name}/test`)
  expect(status).toBe(200)
  return { id, said: places.map((one: { id: string; state: string }) => `${one.id}: ${one.state}`), messages: places.map(({ message }: { message: string | null }) => message) }
}
const take = async (name: string, id: string) => expect(await api('POST', `/secrets/${name}/take`, { id })).toMatchObject({ status: 200 })
const deleteRefused = async (name: string, words: string) => expect(await api('DELETE', `/secrets/${name}`, why)).toMatchObject({ status: 409, error: { message: expect.stringContaining(words) } })

describe('a connection to models', () => {
  const CONNECTION = '/models/connections/ours'
  test('signs in with it, refuses a wrong new one, and goes on with the right one', async () => {
    await make('model-key', 'model-key-1')
    const value = { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: { named: 'model-key' } }
    expect(await api('PUT', CONNECTION, { value, keys: null, replaces: null, reason: 'Our models' })).toMatchObject({ status: 200 })
    expect(await api('PUT', '/settings/models.main', { value: { connection: 'ours', model: 'large' }, replaces: null, reason: 'Our models' })).toMatchObject({ status: 200 })
    expect(await usesOf('model-key')).toEqual([{ id: 'modelConnections.ours#key', of: 'model', title: 'ours', page: 'ours', part: 'key', from: 'page', takesOld: false }])
    expect(await tried('model-key', 'not-the-key')).toMatchObject({ said: ['modelConnections.ours#key: refused'] })
    const right = await tried('model-key', 'model-key-2')
    expect(right.said).toEqual(['modelConnections.ours#key: works'])
    await take('model-key', right.id)
    good.delete('model-key-1')
    const answer = await api('POST', '/secrets/model-key/test')
    expect(answer).toMatchObject({ isNew: false, isGood: true })
    await deleteRefused('model-key', 'the connection to models "ours"')
  })
  test('can move its own key into one, and has its own again when somebody types it', async () => {
    const value = { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: 'stored' }
    expect(await api('PUT', '/models/connections/more', { value, keys: { key: 'model-key-2' }, replaces: null, reason: 'More' })).toMatchObject({ status: 200 })
    expect(await api('POST', '/secrets/move', { from: 'modelConnections.more#key', name: 'moved-model-key', ...why })).toMatchObject({ status: 201 })
    expect(await api('GET', '/models/connections/more')).toMatchObject({ value: { key: { named: 'moved-model-key' } } })
    expect(await api('POST', '/secrets/moved-model-key/test')).toMatchObject({ places: [{ id: 'modelConnections.more#key', state: 'cannot_try' }] })
    const { change } = await api('GET', '/models/connections/more')
    expect(await api('PUT', '/models/connections/more', { value, keys: { key: 'model-key-2' }, replaces: change, reason: 'Its own again' })).toMatchObject({ status: 200 })
    expect(await usesOf('moved-model-key')).toEqual([])
    expect(await api('DELETE', '/secrets/moved-model-key', why)).toMatchObject({ status: 200 })
  })
})

describe('a memory service', () => {
  const SERVICE = '/memory-service'
  test('opens with it, refuses one of another account, and goes on with the new one', async () => {
    await make('memory-key', 'm0-first')
    const body = { address: memory.service.url, key: { named: 'memory-key' }, textsLeaveTheNetwork: true, replaces: null, reason: 'We have a contract' }
    expect(await api('PUT', `${SERVICE}/mem0`, body)).toMatchObject({ status: 200, state: 'connected' })
    expect((await api('GET', SERVICE)).service).toMatchObject({ key: 'named', secret: 'memory-key' })
    expect(await usesOf('memory-key')).toMatchObject([{ id: 'memoryServices.mem0', of: 'memory', takesOld: false }])
    expect((await tried('memory-key', 'm0-nobodys')).said).toEqual(['memoryServices.mem0: refused'])
    const right = await tried('memory-key', 'm0-again')
    expect(right.said).toEqual(['memoryServices.mem0: works'])
    await take('memory-key', right.id)
    // nobody gives this service a key of its own beside it
    expect(await api('PUT', `${SERVICE}-key`, { value: 'm0-first' })).toMatchObject({ status: 409, error: { reason: 'named' } })
    await deleteRefused('memory-key', 'the memory service "mem0"')
  })
  test('has a key of its own again when somebody types one and says why, and one that does not open the account changes nothing', async () => {
    const reason = 'It gets its own again'
    expect(await api('PUT', `${SERVICE}-key`, { value: 'm0-nobodys', reason })).toMatchObject({ status: 400 })
    expect((await api('GET', SERVICE)).service).toMatchObject({ key: 'named', secret: 'memory-key' })
    expect(await api('PUT', `${SERVICE}-key`, { value: 'm0-again', reason })).toMatchObject({ status: 200, state: 'given' })
    expect((await api('GET', SERVICE)).service).toMatchObject({ key: 'kept', secret: null })
    expect(await usesOf('memory-key')).toEqual([])
    // and it can go the other way as often as somebody likes
    expect(await api('POST', '/secrets/memory-key/use', { place: 'memoryServices.mem0', ...why })).toMatchObject({ status: 200 })
    expect((await api('GET', SERVICE)).service).toMatchObject({ key: 'named', secret: 'memory-key' })
  })
})

describe('an MCP server', () => {
  const save = async (more: object) => api('PUT', '/mcp-servers/parts', { address: servers.of('ledger').url, signIn: { way: 'key', secret: null }, passOn: [], allow: { tools: ['find_part'], texts: [], prompts: [] }, test: false, replaces: (await api('GET', '/connections/parts')).change ?? null, reason: 'We need parts', ...more })
  const looks = async () => (await api('POST', '/mcp-servers/parts/look')).problem?.code ?? 'answers'
  test('is signed in to with it, and keeps it when only what is opened changes', async () => {
    await make('parts-key', 'an-old-key')
    expect(await save({ named: 'parts-key' })).toMatchObject({ status: 200, state: 'changed', secret: 'kept' })
    expect(await looks()).toBe('sign_in_needed')
    expect(await save({ signIn: null, allow: { tools: ['find_part', 'part_stock'], texts: [], prompts: [] } })).toMatchObject({ status: 200, secret: 'kept' })
    expect((await api('GET', '/mcp-servers')).connections).toMatchObject([{ name: 'parts', named: 'parts-key', needsSecret: false }])
    expect(await usesOf('parts-key')).toMatchObject([{ id: 'connections.parts', of: 'mcp', page: 'parts', takesOld: true }])
    expect((await tried('parts-key', 'a-wrong-key')).said).toEqual(['connections.parts: refused'])
    const right = await tried('parts-key', MCP_KEY)
    expect(right.said).toEqual(['connections.parts: works'])
    await take('parts-key', right.id)
    expect(await looks()).toBe('answers')
    await deleteRefused('parts-key', 'the MCP server "parts"')
  })
  test('has a key of its own again when somebody types one', async () => {
    expect(await save({ signIn: { way: 'key', secret: MCP_KEY } })).toMatchObject({ status: 200, secret: 'kept' })
    expect(await usesOf('parts-key')).toEqual([])
    expect(await looks()).toBe('answers')
  })
})

describe('a channel', () => {
  const save = async (more: object = {}) => api('PUT', '/channels/teams', { settings: TEAMS, secrets: {}, replaces: (await api('GET', '/channels/teams')).change, reason: 'We work in Teams', ...more })
  const secretOf = async () => (await api('GET', '/channels/teams')).secrets.find(({ name }: { name: string }) => name === 'secret')
  test('signs in with it, keeps it when its name changes, and is asked before a new one holds', async () => {
    await make('bot-secret', 'not-the-secret-of-this-bot')
    expect(await save({ named: { secret: 'bot-secret' } })).toMatchObject({ status: 200, state: 'changed' })
    expect(await secretOf()).toMatchObject({ state: 'kept', named: 'bot-secret' })
    expect(await save({ settings: { ...TEAMS, name: 'Agents of finance' } })).toMatchObject({ status: 200 })
    expect(await secretOf()).toMatchObject({ named: 'bot-secret' })
    expect(await usesOf('bot-secret')).toEqual([{ id: 'channels.teams#secret', of: 'channel', title: 'Microsoft Teams', page: 'teams', part: 'secret', from: 'page', takesOld: false }])
    expect((await tried('bot-secret', 'still-not-the-right-one')).said).toEqual(['channels.teams#secret: refused'])
    const right = await tried('bot-secret', DEV_ENTRA.bot.clientSecret)
    expect(right.said).toEqual(['channels.teams#secret: works'])
    await take('bot-secret', right.id)
    // nobody gives the bot another one beside it
    expect(await api('PUT', '/channels/teams/secrets/secret', { value: 'another' })).toMatchObject({ status: 409, error: { reason: 'named' } })
    await deleteRefused('bot-secret', 'the channel "teams"')
  })
  test('refuses a secret of the area that cannot be right by its form, and one that is not there', async () => {
    await make('a-number', crypto.randomUUID())
    expect(await api('POST', '/secrets/a-number/use', { place: 'channels.teams#secret', ...why })).toMatchObject({ status: 400, error: { reason: 'wrong_value' } })
    expect(await save({ named: { secret: 'nobody' } })).toMatchObject({ status: 409, error: { message: 'The area has no secret "nobody".' } })
    expect(await save({ named: { other: 'bot-secret' } })).toMatchObject({ status: 400, error: { reason: 'wrong_secret' } })
  })
  test('has its own again, and that one can be moved', async () => {
    expect(await save({ secrets: { secret: DEV_ENTRA.bot.clientSecret } })).toMatchObject({ status: 200 })
    expect(await secretOf()).toMatchObject({ state: 'kept', named: null, changedBy: { name: 'Ada' } })
    expect(await api('POST', '/secrets/move', { from: 'channels.teams#secret', name: 'moved-bot-secret', ...why })).toMatchObject({ status: 201 })
    expect(await secretOf()).toMatchObject({ state: 'kept', named: 'moved-bot-secret' })
    expect(await api('POST', '/secrets/moved-bot-secret/test')).toMatchObject({ isGood: true })
    expect(await t.owner`select name from channel_secrets where area_id = 'finance'`).toHaveLength(0)
  })
})

describe('an address for events', () => {
  const PLACE = 'eventAddresses.shop_returns_shop'
  const send = async (secret: string, by = program) => {
    const body = JSON.stringify({ type: 'order.returned', id: `A-${crypto.randomUUID().slice(0, 8)}` })
    const headers = { 'content-type': 'application/json', 'x-shop-id': crypto.randomUUID(), 'x-shop-signature': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` }
    return (await fetch(`${by.url}/api/v1/events/finance.${BY_SHOP}`, { method: 'POST', headers, body })).status
  }
  test('checks signatures with it, and takes both while its sender changes to the new one', async () => {
    const value = { sign: { form: 'hmac', header: 'x-shop-signature', before: 'sha256=' }, event: 'body.type', id: 'headers.x-shop-id', input: { order: { from: 'body.id' }, note: { value: 'none' } } }
    expect(await api('PUT', `/settings/${PLACE}`, { value, replaces: null, reason: 'The shop is new' })).toMatchObject({ status: 200 })
    await make('signing-short', 'too-short')
    expect((await api('POST', '/secrets/signing-short/use', { place: PLACE, ...why })).error).toMatchObject({ reason: 'wrong_value', message: 'The secret "signing-short" does not fit here. Somebody could find it out by trying: it needs at least 24 bytes.' })
    await make('signing', SIGNING[0])
    expect(await api('POST', '/secrets/signing/use', { place: PLACE, ...why })).toMatchObject({ status: 200, proposal: null })
    expect(await usesOf('signing')).toMatchObject([{ id: PLACE, of: 'event_address', page: BY_SHOP, takesOld: true }])
    // the page calls the address by its title, and the search finds the secret by what the page says
    const [{ title }] = await usesOf('signing')
    expect(title).not.toContain('shop_returns_shop')
    expect((await api('GET', `/secrets?search=${encodeURIComponent(title.toUpperCase())}`)).secrets.map(({ name }: { name: string }) => name)).toEqual(['signing'])
    expect(await send(SIGNING[0])).toBe(202)
    expect(await send(SIGNING[1])).toBe(401)
    expect((await tried('signing', 'too-short')).said).toEqual([`${PLACE}: refused`])
    const right = await tried('signing', SIGNING[1])
    expect(right.said).toEqual([`${PLACE}: cannot_try`])
    // what waits signs nothing yet
    expect(await send(SIGNING[1])).toBe(401)
    await take('signing', right.id)
    expect([await send(SIGNING[0]), await send(SIGNING[1])]).toEqual([202, 202])
    expect(await api('POST', '/secrets/signing/end-old')).toMatchObject({ status: 200 })
    expect([await send(SIGNING[0]), await send(SIGNING[1])]).toEqual([401, 202])
    await deleteRefused('signing', 'the address for events')
  })
})

describe('Another copy of the program has not looked at the settings since', () => {
  const known = () => copy.runtime.areaSettings.look()
  const changeOf = async (path: string) => (await api('GET', path)).change ?? null
  /** Changes something with the one copy, and says how the other one does right after it. */
  const after = async <T>(change: () => Promise<{ status: number }>, look: () => Promise<T>): Promise<T> => {
    await known()
    expect((await change()).status).toBeOneOf([200, 201])
    return look()
  }
  test('and its list has what was made and what was deleted a moment ago', async () => {
    const names = async () => Object.fromEntries((await call(copy, ada, 'GET', '/api/v1/areas/finance/secrets')).body.secrets.map(({ name, hasValue }: { name: string; hasValue: boolean }) => [name, hasValue]))
    const isThere = async () => [(await names())['a-moment-ago'], (await call(copy, ada, 'GET', '/api/v1/areas/finance/secrets/a-moment-ago')).status]
    expect(await after(() => api('POST', '/secrets', { name: 'a-moment-ago', value: 'some-value-of-it', ...why }), isThere)).toEqual([true, 200])
    expect(await after(() => api('DELETE', '/secrets/a-moment-ago', why), isThere)).toEqual([undefined, 404])
    // whoever needs the value has it as soon, without that anybody has opened the page
    const read = () => copy.runtime.secrets.readPlace('finance', 'whoever', { source: 'named', reference: 'just-made' }, 'nothing works')
    expect(await after(() => api('POST', '/secrets', { name: 'just-made', value: 'some-value-of-it', ...why }), read)).toBe('some-value-of-it')
  })
  test('and a call of it is never without a secret, whichever way a connection changes to another one', async () => {
    const shop = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => Response.json({ number: 'A-7' }, { status: /^Bearer key-of-the-shop-[1-3]$/.test(request.headers.get('authorization') ?? '') ? 200 : 401 }) })
    const save = async (more: object) => api('PUT', '/connections/stock', { kind: 'http', settings: { url: `http://127.0.0.1:${shop.port}`, sign_in: 'bearer' }, secret: null, test: false, replaces: await changeOf('/connections/stock'), ...why, ...more })
    const orders = () => order(copy, 'finance', 'stock')
    await make('stock-key', 'key-of-the-shop-2')
    // one that is new, its own given a name, another one of the area, its own again and the one of before deleted
    expect(await after(() => save({ secret: { token: 'key-of-the-shop-1' } }), orders)).toBe('A-7')
    expect(await after(() => api('POST', '/secrets/move', { from: 'connections.stock', name: 'was-its-own', ...why }), orders)).toBe('A-7')
    expect(await after(() => api('POST', '/secrets/stock-key/use', { place: 'connections.stock', ...why }), orders)).toBe('A-7')
    expect(await after(async () => (await save({ secret: { token: 'key-of-the-shop-3' } }), api('DELETE', '/secrets/stock-key', why)), orders)).toBe('A-7')
    await shop.stop(true)
  })
  test('and a secret that was given for another address never goes to the one of before', async () => {
    const got: Array<[from: string, key: string | null]> = []
    const system = (name: string) => Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => (got.push([name, request.headers.get('authorization')]), Response.json({ number: name })) })
    const [first, second] = [system('first'), system('second')]
    const save = async ({ port }: { port?: number | undefined }, secret: string) => api('PUT', '/connections/moves-house', { kind: 'http', settings: { url: `http://127.0.0.1:${port}`, sign_in: 'bearer' }, secret: { token: secret }, test: false, replaces: await changeOf('/connections/moves-house'), ...why })
    expect(await after(() => save(first, 'for-the-first'), () => order(copy, 'finance', 'moves-house'))).toBe('first')
    const { status, change, proposal } = { change: null, proposal: null, ...(await save(second, 'for-the-second')) }
    expect([status, change === null && proposal === null]).toEqual([200, false])
    got.length = 0
    await order(copy, 'finance', 'moves-house')
    expect(got.filter(([name, key]) => (name === 'first') !== (key === 'Bearer for-the-first'))).toEqual([])
    await Promise.all([first.stop(true), second.stop(true)])
  })
  test('and it asks a model with the key of now', async () => {
    const value = { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: 'stored' }
    const says = async () => (await copy.runtime.models.call({ areaId: 'finance', releaseDigest: 'made-up', role: 'main', instructions: 'x', messages: [{ role: 'user', text: 'Hello' }], tools: [], maxOutputTokens: 100 })).kind
    const save = async (more: object) => api('PUT', '/models/connections/ours', { value, keys: null, replaces: await changeOf('/models/connections/ours'), reason: 'Our models', ...more })
    good.add('model-key-3')
    expect(await after(() => save({ keys: { key: 'model-key-2' } }), says)).toBe('answer')
    expect(await after(() => api('POST', '/secrets/move', { from: 'modelConnections.ours#key', name: 'model-key-now', ...why }), says)).toBe('answer')
    expect(await after(async () => (await save({ keys: { key: 'model-key-3' } }), api('DELETE', '/secrets/model-key-now', why)), says)).toBe('answer')
  })
  test('and its bot signs in with the secret of now', async () => {
    const bot = async () => {
      await copy.runtime.channels.lookAtBot('finance', 'teams')
      return (await t.owner`select state from channels where area_id = 'finance' and kind = 'teams'`)[0].state
    }
    const save = async (more: object) => api('PUT', '/channels/teams', { settings: TEAMS, secrets: {}, replaces: await changeOf('/channels/teams'), reason: 'We work in Teams', ...more })
    expect(await after(() => save({ secrets: { secret: DEV_ENTRA.bot.clientSecret } }), bot)).toBe('works')
    expect(await after(() => api('POST', '/secrets/move', { from: 'channels.teams#secret', name: 'bot-secret-now', ...why }), bot)).toBe('works')
    expect(await after(async () => (await save({ secrets: { secret: DEV_ENTRA.bot.clientSecret } }), api('DELETE', '/secrets/bot-secret-now', why)), bot)).toBe('works')
  })
})

test('no place uses a secret that its system refuses, and one that nobody can ask now uses it all the same', async () => {
  await make('wrong-everywhere', 'nobody-takes-this-one')
  const use = async (place: string) => {
    const { status, error } = await api('POST', '/secrets/wrong-everywhere/use', { place, ...why })
    return [status, error?.reason, error?.message.startsWith('The place refuses the secret "wrong-everywhere".')]
  }
  const shop = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => new Response('{}', { status: request.headers.get('authorization') === 'Bearer the-right-one' ? 200 : 401 }) })
  const http = async (name: string, url: string) => expect(await api('PUT', `/connections/${name}`, { kind: 'http', settings: { url, sign_in: 'bearer', test_path: '/me' }, secret: { token: 'the-right-one' }, test: false, replaces: null, ...why })).toMatchObject({ status: 200 })
  await http('shop-there', `http://127.0.0.1:${shop.port}`)
  for (const place of ['connections.shop-there', 'connections.parts', 'modelConnections.ours#key', 'memoryServices.mem0', 'channels.teams#secret']) expect([place, ...(await use(place))]).toEqual([place, 400, 'wrong_value', true])
  // nothing has changed for the place, and nobody else is told
  expect(await api('POST', '/connections/shop-there/test', {})).toMatchObject({ ok: true })
  expect(await usesOf('wrong-everywhere')).toEqual([])
  await shop.stop(true)
  await http('shop-away', `http://127.0.0.1:${shop.port}`)
  expect(await use('connections.shop-away')).toEqual([200, undefined, undefined])
  expect(await usesOf('wrong-everywhere')).toMatchObject([{ id: 'connections.shop-away' }])
})

test('no value of these tests stands in an answer, in the log or in the database', async () => {
  const values = ['nobody-takes-this-one', 'the-right-one', 'model-key-1', 'model-key-2', 'm0-first', 'm0-again', 'm0-nobodys', 'an-old-key', 'a-wrong-key', MCP_KEY, 'not-the-secret-of-this-bot', 'still-not-the-right-one', DEV_ENTRA.bot.clientSecret, ...SIGNING]
  const answers = JSON.stringify([await api('GET', '/secrets?limit=200'), ...(await Promise.all(['model-key', 'memory-key', 'parts-key', 'bot-secret', 'signing', 'wrong-everywhere'].map(async (name) => [await api('GET', `/secrets/${name}`), await api('GET', `/secrets/${name}/history`)])))])
  const log = JSON.stringify(t.lines)
  const tables = (await t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
  for (const value of values) {
    expect([value, answers.includes(value), log.includes(value)]).toEqual([value, false, false])
    for (const { s, n } of tables) expect([value, n, (await t.owner.unsafe(`select count(*)::int as n from "${s}"."${n}" x where x::text like '%' || $1 || '%'`, [value]))[0].n]).toEqual([value, n, 0])
  }
})
