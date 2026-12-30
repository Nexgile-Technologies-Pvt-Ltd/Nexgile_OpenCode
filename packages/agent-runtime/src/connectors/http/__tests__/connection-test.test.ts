/** The test of a connection to a service with HTTP (CNX-1, #2009), at the made-up systems and at servers that answer as no good one does. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { startFakeBusiness, YARDLY_SIGN_INS, yardlyKeys, type FakeBusiness } from '../../../../../../infra/dev/fake-business.ts'
import type { ConnectionTest, JsonObject } from '../../../contracts/index.ts'
import type { HttpSettings } from '../index.ts'
import { WAYS } from '../sign-ins/__tests__/ways.ts'
import { answer, closedPort, connected, openWire, type SeenRequest } from './world.ts'

setDefaultTimeout(30_000)
let business: FakeBusiness
beforeAll(async () => {
  business = await startFakeBusiness({ port: 0, tlsPort: 0 })
})
afterAll(async () => business.stop())

/** Somebody asks: only a connection of people may take an account of theirs. */
const ONE = { areaId: 'finance', connection: 'ledger', forPerson: 'mia' }
const states = ({ steps }: ConnectionTest) => Object.fromEntries(steps.map(({ question, state, code }) => [question, code === undefined ? state : `${state} ${code}`]))
const wordsOf = ({ steps }: ConnectionTest, question: string) => steps.find((step) => step.question === question)!.message
const { ca } = yardlyKeys()

describe.each(Object.entries(WAYS))('%s', (_, way) => {
  const open = (secret: string, more: Partial<HttpSettings> = {}, old?: { value: string; until: Date }) => {
    const world = business.openWorld({ yardly: { deliveries: [{ number: 'D-1' }] } })
    const url = way.tls ? world.urls.yardly.replace(business.url, business.tlsUrl!) : world.urls.yardly
    const { connection, connector } = connected({ url, test_path: '/export/prices.csv?day=2027-03-01&a+b=%C3%BC%2B1', ...(way.tls && { ca }), ...way.settings({ url }), ...more } as never, secret)
    if (old) connection.old = { ...old, used: () => { throw new Error('A test uses up nothing') } }
    return { world, connector }
  }
  const certificate = way.tls ? 'yes' : 'not_tested'

  test('the right secret', async () => {
    const { world, connector } = open(way.secret)
    const result = await connector.test(ONE)
    const [isIn, canRead] = way.onlySoap ? ['not_tested in_message', 'not_tested no_message'] : ['yes', 'yes']
    expect([result.ok, states(result)]).toEqual([true, { reached: 'yes', certificate, sign_in: isIn, can_read: canRead, no_write: 'not_tested' }])
    for (const hidden of way.hidden) expect(JSON.stringify(result)).not.toContain(JSON.stringify(hidden).slice(1, -1))
    world.close()
  })
  test('another secret, and the one before still works', async () => {
    if (way.onlySoap) return
    const wrong = way.tls ? JSON.stringify({ certificate: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----', certificate_key: 'x' }) : 'made-up-MARKER'
    const until = new Date('2027-01-05T08:30:00Z')
    const alone = open(wrong)
    const refused = await alone.connector.test(ONE)
    expect([refused.ok, refused.old, states(refused)]).toEqual([false, undefined, { reached: 'yes', certificate, sign_in: expect.stringMatching(/^no (sign_in_needed|bad_secret|sign_in_not_possible)$/), can_read: 'not_tested', no_write: 'not_tested' }])
    const beside = open(wrong, {}, { value: way.secret, until })
    const result = await beside.connector.test(ONE)
    expect([result.ok, result.old]).toEqual([false, { works: true, until }])
    expect(wordsOf(result, 'sign_in')).toEndWith('The one before still works, so agents go on with it.')
    const none = await open(wrong, {}, { value: `${wrong}2`, until }).connector.test(ONE)
    expect([none.old, wordsOf(none, 'sign_in').endsWith('The one before is refused, too.')]).toEqual([{ works: false, until }, true])
    expect(JSON.stringify([refused, result, none])).not.toContain('MARKER')
    for (const { world } of [alone, beside]) world.close()
  })
})

describe('what is proven, and what is not', () => {
  const KEY = { header: 'X-Api-Key' }
  const at = async (reply: (request: SeenRequest) => Uint8Array | string | void | Promise<Uint8Array | string>, settings: JsonObject = {}, secret: string | null = 'right-MARKER') => {
    const server = await openWire(reply)
    const { connector } = connected({ url: `${server.url}/api`, sign_in: KEY, ...settings } as never, secret)
    const result = await connector.test(ONE)
    await server.close()
    expect(JSON.stringify(result)).not.toContain('MARKER')
    return { result, states: states(result), seen: server.seen.map(({ line, headers }) => `${line.replace(' HTTP/1.1', '')}${headers['x-api-key'] === undefined ? '' : ' signed'}`) }
  }
  const strict = (good: Uint8Array) => ({ headers }: SeenRequest) => (headers['x-api-key'] === 'right-MARKER' ? good : answer(401))
  const OPEN = { reached: 'yes', certificate: 'not_tested', no_write: 'not_tested' }

  test('a stranger is refused and the account is not: the secret is proven', async () => {
    const { result, states, seen } = await at(strict(answer(200, '{}')), { test_path: '/customers?limit=1' })
    expect([result.ok, states, seen]).toEqual([true, { ...OPEN, sign_in: 'yes', can_read: 'yes' }, ['GET /api/customers?limit=1', 'GET /api/customers?limit=1 signed']])
    expect(result.steps.map(({ message }) => message)).toEqual([
      expect.stringMatching(/^The server answers in \d+ ms\.$/), 'The connection is not encrypted, so there is no certificate.', 'The server takes the account.', 'It can read "/customers?limit=1".',
      'What an agent may change is said by its release: the actions it has, their limits, and who agrees. A test changes nothing.',
    ])
    expect(result.steps[0]!.ms).toBeGreaterThan(0)
  })
  test('a server that answers everybody proves nothing, and the words say what helps', async () => {
    const { result, states } = await at(() => answer(200, '{}'), { test_path: '/health' })
    expect([result.ok, states]).toEqual([true, { ...OPEN, sign_in: 'not_tested not_proven', can_read: 'yes' }])
    const without = await at(() => answer(404))
    expect([without.result.ok, without.states]).toEqual([true, { ...OPEN, sign_in: 'not_tested not_proven', can_read: 'not_tested no_test_path' }])
    expect(wordsOf(without.result, 'can_read')).toBe('Can it read? Not tested: nobody has said what. Name in "test_path" what only the account can read, such as "/customers?limit=1".')
  })
  test('without a path, an address with nothing behind it still says whether the secret is right', async () => {
    expect((await at(strict(answer(404)))).states).toEqual({ ...OPEN, sign_in: 'yes', can_read: 'not_tested no_test_path' })
    expect((await at(strict(answer(200, '{}')))).states).toEqual({ ...OPEN, sign_in: 'yes', can_read: 'yes' })
    expect((await at(strict(answer(403)))).states).toEqual({ ...OPEN, sign_in: 'yes', can_read: 'not_tested no_test_path' })
  })
  test('the description of the service is read where no other path is named', async () => {
    expect((await at(strict(answer(200, '{}')), { openapi: '/openapi.json' })).seen).toEqual(['GET /api/openapi.json', 'GET /api/openapi.json signed'])
    expect((await at(strict(answer(200, '{}')), { openapi: '/openapi.json', test_path: '/me' })).seen).toEqual(['GET /api/me', 'GET /api/me signed'])
  })
  test('the account may not read what is named', async () => {
    expect((await at(strict(answer(403)), { test_path: '/me' })).states).toEqual({ ...OPEN, sign_in: 'yes', can_read: 'no not_allowed' })
    expect((await at(() => answer(403), { test_path: '/me' })).states).toEqual({ ...OPEN, sign_in: 'not_tested not_proven', can_read: 'no not_allowed' })
    expect((await at(strict(answer(404)), { test_path: '/me' })).states).toEqual({ ...OPEN, sign_in: 'yes', can_read: 'no not_found' })
  })
  test('a secret that nobody has stored, and a system that needs none', async () => {
    const none = await at(strict(answer(200)), {}, null)
    expect([none.states, none.seen]).toEqual([{ ...OPEN, sign_in: 'no no_secret', can_read: 'not_tested' }, ['GET /api']])
    expect((await at(() => answer(200, '{}'), { sign_in: 'none', test_path: '/health' }, null)).states).toEqual({ ...OPEN, sign_in: 'yes', can_read: 'yes' })
    const wants = await at(() => answer(401), { sign_in: 'none' }, null)
    expect([wants.result.ok, wants.states]).toEqual([false, { ...OPEN, sign_in: 'no sign_in_needed', can_read: 'no sign_in_needed' }])
    expect(wordsOf(wants.result, 'sign_in')).toBe('The server wants a sign-in, and the settings say that it needs none.')
  })
  test('a sign-in that stands inside of a SOAP message is in no request of a test: the server is asked once, by a stranger, and the test says who will show it', async () => {
    const { result, states, seen } = await at(() => answer(200, '{}'), { sign_in: { soap_header: { user: 'clerk' } }, test_path: '/customers' })
    expect([result.ok, states, seen]).toEqual([true, { ...OPEN, sign_in: 'not_tested in_message', can_read: 'not_tested no_message' }, ['GET /api/customers']])
    expect(wordsOf(result, 'sign_in')).toBe('This sign-in stands inside of a SOAP message, and a test sends none. The first read of an agent shows whether the server takes it.')
  })
  test('a page to sign in in place of an answer, and an address that leads elsewhere', async () => {
    const page = answer(200, '<html>Sign in</html>', { 'content-type': 'text/html; charset=utf-8' })
    expect((await at(() => page, { test_path: '/me' })).states).toEqual({ ...OPEN, sign_in: 'not_tested not_proven', can_read: 'no bad_answer' })
    expect((await at(() => page)).states).toEqual({ ...OPEN, sign_in: 'not_tested not_proven', can_read: 'not_tested no_test_path' })
    const moved = await at(() => answer(302, '', { location: 'https://login.example.test/' }), { test_path: '/me' })
    expect([moved.states, moved.seen.length]).toEqual([{ ...OPEN, sign_in: 'not_tested not_proven', can_read: 'no redirected' }, 2])
  })
  test('a system that is away, that breaks, and that takes no more calls', async () => {
    const away = await at(() => answer(503), { test_path: '/me' })
    expect([away.result.ok, away.states]).toEqual([false, { ...OPEN, reached: 'no system_away', sign_in: 'not_tested not_proven', can_read: 'no system_away' }])
    expect((await at(strict(answer(500)))).states).toEqual({ ...OPEN, sign_in: 'yes', can_read: 'no server_error' })
    expect((await at(strict(answer(429, '', { 'retry-after': '60' })), { test_path: '/me' })).states).toEqual({ ...OPEN, sign_in: 'yes', can_read: 'no too_many_calls' })
  })
  test('nobody is there', async () => {
    const { connector } = connected({ url: `http://127.0.0.1:${await closedPort()}/api`, sign_in: 'bearer' }, 'right-MARKER')
    const result = await connector.test(ONE)
    expect([result.ok, states(result)]).toEqual([false, { reached: 'no not_reachable', certificate: 'not_tested', sign_in: 'not_tested', can_read: 'not_tested', no_write: 'not_tested' }])
    const broken = await openWire((_, socket) => void socket.destroy())
    const { connector: other } = connected({ url: broken.url, sign_in: 'bearer' }, 'right-MARKER')
    expect(states(await other.test(ONE))).toMatchObject({ reached: 'no connection_lost' })
    await broken.close()
  })
  test('a system that never answers is given up after ten seconds', async () => {
    const begin = performance.now()
    const { states } = await at(() => {}, { test_path: '/me' })
    expect(states).toMatchObject({ reached: 'no timeout', sign_in: 'not_tested' })
    expect(performance.now() - begin).toBeLessThan(12_000)
  })
  test('a certificate that nobody trusts, and one that the settings trust', async () => {
    const world = business.openWorld({ yardly: {} })
    const url = world.urls.yardly.replace(business.url, business.tlsUrl!)
    const result = await connected({ url, sign_in: 'bearer' }, 'right-MARKER').connector.test(ONE)
    expect([result.ok, states(result)]).toEqual([false, { reached: 'yes', certificate: 'no not_trusted', sign_in: 'not_tested', can_read: 'not_tested', no_write: 'not_tested' }])
    // Yardly wants a certificate of the Runtime, too, and breaks the line of a stranger
    expect(states(await connected({ url, ca, sign_in: 'bearer' }, 'right-MARKER').connector.test(ONE))).toMatchObject({ reached: 'no connection_lost' })
    world.close()
  })
  test('settings that are not right, and a connection that is not there: nothing is asked', async () => {
    const { connector, connection } = connected({ url: 'http://127.0.0.1:1', sign_in: 'bearer' }, 'x')
    connection.settings = { url: 'http://ledger.example.test', sign_in: 'bearer' }
    expect(await connector.test(ONE)).toMatchObject({ ok: false, steps: [], code: 'bad_connection', message: expect.stringContaining('This address is not encrypted') })
    expect(await connector.test({ ...ONE, connection: 'other' })).toMatchObject({ ok: false, steps: [], code: 'no_connection' })
  })
  test('each person has an account of their own: the one of whoever tests it is tried', async () => {
    const server = await openWire(({ headers }) => (headers.authorization === 'Bearer of-mia' ? answer(200, '{}') : answer(401)))
    const person = { authorize_url: `${server.url}/authorize`, token_url: `${server.url}/token`, client_id: 'agents' }
    const { connector, connection } = connected({ url: server.url, test_path: '/me', sign_in: { person } } as never, 'of-mia')
    expect(states(await connector.test(ONE))).toMatchObject({ sign_in: 'yes', can_read: 'yes' })
    expect(states(await connector.test({ ...ONE, forPerson: null }))).toMatchObject({ reached: 'yes', sign_in: 'not_tested no_person_access', can_read: 'not_tested' })
    connection.secret = 'of-nobody'
    expect(states(await connector.test(ONE))).toMatchObject({ sign_in: 'no sign_in_needed', can_read: 'not_tested' })
    await server.close()
  })
  test('a token that others got proves nothing: the test asks for one of its own', async () => {
    const { connector, connection } = (() => {
      const world = business.openWorld({ yardly: {} })
      const url = world.urls.yardly
      return connected({ url, sign_in: { oauth: { token_url: `${url}${YARDLY_SIGN_INS.oauth.tokenPath}`, client_id: 'nobody' } } }, 'not right')
    })()
    expect(states(await connector.test(ONE))).toMatchObject({ reached: 'yes', sign_in: expect.stringMatching(/^no /) })
    expect(connection.secret).toBe('not right')
  })
})

test('a path that leaves the address of the connection is no setting', () => {
  const problem = (test_path: string) => connected({ url: 'https://ledger.example.com/api', test_path }).connector.test(ONE).then(({ message }) => message)
  return Promise.all(['customers', '/../admin', '/%2e%2e/admin', '/a/../../b', '/a b', '/a#b'].map(async (path) => expect([path, await problem(path)]).toEqual([path, expect.stringContaining('"test_path"')])))
})
