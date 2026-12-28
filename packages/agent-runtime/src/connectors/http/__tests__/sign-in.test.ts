/** How a call signs in, what is never told, and access tokens that end. */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import type { HttpSettings } from '../index.ts'
import { httpSettingsProblem } from '../index.ts'
import { answer, callOf, closedPort, closeLedgerly, connected, openLedgerly, openWire, SIGN_INS, type WireServer } from './world.ts'

const wires: WireServer[] = []
const wire = async (...given: Parameters<typeof openWire>): Promise<WireServer> => {
  const server = await openWire(...given)
  wires.push(server)
  return server
}
afterEach(async () => void (await Promise.all(wires.splice(0).map((server) => server.close()))))
afterAll(closeLedgerly)

const GET = { method: 'GET', path: '/x' }
const POST = { method: 'POST', path: '/x' }
const basic = (text: string) => `Basic ${Buffer.from(text, 'utf8').toString('base64')}`

describe('the sign-in of a connection', () => {
  test('stands in its header, and wins over the package', async () => {
    const server = await wire(() => answer(200, '{}'))
    const cases: [HttpSettings['sign_in'], string, string][] = [
      ['bearer', 'authorization', 'Bearer s3cret-key'],
      [{ header: 'X-Api-Key' }, 'x-api-key', 's3cret-key'],
      [{ basic: { user: 'clerk' } }, 'authorization', basic('clerk:s3cret-key')],
      ['key_as_user', 'authorization', basic('s3cret-key:X')],
    ]
    for (const [sign_in, name, value] of cases) {
      const { connector } = connected({ url: server.url, sign_in }, 's3cret-key')
      expect(await connector.read(callOf({ ...GET, headers: { 'X-Api-Key': 'from the package' } }))).toMatchObject({ kind: 'done' })
      expect(server.seen.pop()!.headers[name]).toBe(value)
    }
    // the end of the name is the first ":", so another secret would arrive
    expect(await connected({ url: server.url, sign_in: 'key_as_user' }, 'a:b').connector.read(callOf(GET))).toMatchObject({ kind: 'not_sent', code: 'bad_secret' })
    expect(server.seen).toEqual([])
    expect(await connected({ url: server.url }, 'not needed').connector.read(callOf(GET))).toMatchObject({ kind: 'done' })
    expect(JSON.stringify(server.seen)).not.toContain('not needed')
  })

  test('that is missing, cannot be sent or cannot be read ends the call before it leaves', async () => {
    const server = await wire(() => answer(200, '{}'))
    const code = async (settings: Partial<HttpSettings>, secret: string | null, more: Parameters<typeof connected>[2] = {}, call = {}) => {
      const outcome = await connected({ url: server.url, sign_in: 'bearer', ...settings }, secret, more).connector.write(callOf(POST, {}, call))
      return outcome.kind === 'not_sent' ? outcome.code : outcome.kind
    }
    expect(await code({}, null)).toBe('no_secret')
    expect(await code({}, 'two\r\nlines: x')).toBe('bad_secret')
    expect(await code({}, 'x', {}, { connection: 'nothing' })).toBe('no_connection')
    expect(await code({}, 'x', {}, { areaId: 'sales' })).toBe('no_connection')
    expect(await code({}, 'x', { connectionOf: () => Promise.reject(new Error('the vault at secret/ledger is closed')) })).toBe('no_settings')
    expect(await code({ url: 'ftp://x' }, 'x')).toBe('bad_connection')
    expect(server.seen).toEqual([])
  })

  test('for a person is the access of this person, and never the account of the connection; the two ways are never mixed', async () => {
    const server = await wire(() => answer(200, '{}'))
    const person = { person: { authorize_url: `${server.url}/agree`, token_url: `${server.url}/token`, client_id: 'runtime' } }
    const outcomeOf = async (sign_in: unknown, forPerson: string | null) => {
      const { connector } = connected({ url: server.url }, null, { connectionOf: async () => ({ settings: { url: server.url, sign_in } as never, secret: forPerson === null ? 'the-account' : `token-of-${forPerson}` }) })
      const outcome = await connector.read(callOf(GET, {}, { forPerson }))
      return outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`
    }
    expect(await outcomeOf(person, 'olivia')).toBe('done')
    expect(await outcomeOf(person, null)).toBe('not_sent bad_connection')
    for (const sign_in of ['none', 'bearer', { header: 'X-Api-Key' }, { basic: { user: 'clerk' } }, SIGN_INS.oauth.sign_in(server.url)]) expect([sign_in, await outcomeOf(sign_in, 'olivia')]).toEqual([sign_in, 'not_sent bad_connection'])
    expect(server.seen.map(({ line, headers }) => [line, headers.authorization])).toEqual([['GET /x HTTP/1.1', 'Bearer token-of-olivia']])
  })

  test('of a person is renewed once when the system does not accept it, also for a write, and neither token is told', async () => {
    let good = 'token-2'
    const server = await wire(({ headers }) => (headers.authorization === `Bearer ${good}` ? answer(200, JSON.stringify({ said: 'token-1 token-2' })) : answer(401, '{}')))
    const sign_in = { person: { authorize_url: `${server.url}/agree`, token_url: `${server.url}/token`, client_id: 'runtime' } }
    let renewed = 0
    const renew = async () => `token-${++renewed + 1}`
    const { connector } = connected({ url: server.url }, null, { connectionOf: async () => ({ settings: { url: server.url, sign_in } as never, secret: 'token-1', renew }) })
    for (const way of ['read', 'write'] as const) {
      renewed = 0
      const outcome = await connector[way](callOf(way === 'read' ? GET : POST, {}, { forPerson: 'olivia' }))
      expect(outcome.kind).toBe('done')
      expect(JSON.stringify(outcome)).not.toMatch(/token-[12]/)
      expect(renewed).toBe(1)
    }
    // the new one is not accepted either: that is the end, and nothing was changed
    good = 'token-9'
    renewed = 0
    expect(await connector.write(callOf(POST, {}, { forPerson: 'olivia' }))).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
    expect(renewed).toBe(1)
  })

  test('is told to nobody, in whatever form the system repeats it', async () => {
    const secret = 'p@ss/word+1'
    /** All that came in, in one piece. */
    const debug = (headers: object) => Buffer.from(JSON.stringify(headers)).toString('base64')
    const server = await wire(({ headers }) => answer(200, JSON.stringify({ all: headers, more: [`key=${encodeURIComponent(secret)}`, headers.authorization?.split(' ')[1] ?? '', debug(headers)], [`${headers.authorization}`]: 1 })))
    const tokens = await wire(() => answer(200, '{"access_token":"made-up-token-1","token_type":"Bearer"}'))
    // the name before the password moves every sign of the coded text
    for (const user of ['clerk', 'clerks', 'the clerk']) {
      for (const sign_in of ['bearer', { header: 'X-Api-Key' }, { basic: { user } }, 'key_as_user', SIGN_INS.oauth.sign_in(tokens.url)] as HttpSettings['sign_in'][]) {
        const outcome = await connected({ url: server.url, sign_in }, secret).connector.read(callOf(GET))
        expect(outcome.kind).toBe('done')
        const told = JSON.stringify(outcome)
        for (const [, coded = ''] of told.matchAll(/([A-Za-z0-9+/]{20,})/g)) expect(Buffer.from(coded, 'base64').toString('latin1')).not.toMatch(/word|token-1/)
        for (const form of [secret, encodeURIComponent(secret), basic(`${user}:${secret}`).slice(6), basic(`${secret}:X`).slice(6), 'made-up-token-1']) expect(told).not.toContain(form)
      }
    }
  })
})

test('a system that repeats the sign-in in lines of base64, or a key of digits as a number, tells it to nobody', async () => {
  const [token, digits] = ['x7Rk2mPq9TfWc4YbZs8LhNd3VgJe6UaQ1oKi5CtBw0EuXrSyHnMvDzGpFlAj', '4711081512345']
  const server = await wire(({ headers }) => {
    const coded = Buffer.from(`Bearer ${headers['x-api-key']}`).toString('base64')
    const lines = [60, 76].map((signs) => coded.replaceAll(new RegExp(`.{${signs}}`, 'g'), '$&\r\n'))
    return headers['x-api-key'] === digits ? answer(200, `{ "key": ${digits}, "other": 4711 }`) : answer(200, JSON.stringify({ lines, said: JSON.stringify(lines) }))
  })
  const said = async (secret: string) => JSON.stringify(await connected({ url: server.url, sign_in: { header: 'X-Api-Key' } }, secret).connector.read(callOf(GET)))
  const told = (await said(token)).replaceAll(/\\+[rn]/g, '')
  expect(told.match(/\[secret\]/g)).toHaveLength(4)
  const coded = Buffer.from(token).toString('base64')
  for (let at = 0; at + 8 < coded.length; at++) expect(told).not.toContain(coded.slice(at, at + 8))
  expect(await said(digits)).toContain('{"key":"[secret]","other":4711}')
})

describe('an access token', () => {
  /** A service that gives numbered tokens, and a system that takes only the ones that a test allows. */
  async function service({ life = 300, system = () => true, sign = () => answer(200, '') }: { life?: number | string | null; system?: (token: string) => boolean; sign?: (count: number) => Uint8Array | null } = {}) {
    let given = 0
    const tokens = await wire(async () => {
      const own = sign(given + 1)
      if (own && own.length > 100) return own
      await Bun.sleep(5)
      return answer(200, JSON.stringify({ access_token: `token-${++given}`, token_type: 'bearer', ...(life === null ? {} : { expires_in: life }) }))
    })
    const there = await wire(({ headers }) => (system(headers.authorization!.slice(7)) ? answer(200, '{}') : answer(401, '{"message":"token ended"}')))
    let at = Date.now()
    const { connector, connection } = connected({ url: there.url, sign_in: { oauth: { token_url: `${tokens.url}/token`, client_id: 'made:up', scope: 'ledger read', audience: 'https://x' } } }, 's&cret', { now: () => new Date(at) })
    return { tokens, there, connector, connection, later: (seconds: number) => { at += seconds * 1000 }, used: () => there.seen.map(({ headers }) => headers.authorization!.slice(7)) }
  }

  test('is asked for once with the client, and then used again', async () => {
    const { tokens, connector, connection, used } = await service()
    for (let n = 0; n < 3; n++) expect(await connector.read(callOf(GET))).toMatchObject({ kind: 'done' })
    expect(used()).toEqual(['token-1', 'token-1', 'token-1'])
    expect(tokens.seen).toHaveLength(1)
    // RFC 6749, 2.3.1: both parts are written as in a form before they are joined
    expect(tokens.seen[0]).toMatchObject({ line: 'POST /token HTTP/1.1', headers: { authorization: basic('made%3Aup:s%26cret') }, body: 'grant_type=client_credentials&scope=ledger+read&audience=https%3A%2F%2Fx' })
    ;(connection.settings.sign_in as { oauth: { client_in: string } }).oauth.client_in = 'body'
    await connector.read(callOf(GET))
    expect(tokens.seen[1]!.headers.authorization).toBeUndefined()
    expect(tokens.seen[1]!.body).toBe('grant_type=client_credentials&scope=ledger+read&audience=https%3A%2F%2Fx&client_id=made%3Aup&client_secret=s%26cret')
  })

  test('is renewed before it ends', async () => {
    for (const [life, still, over] of [[300, 235, 10], ['300', 235, 10], [40, 25, 10], [null, 3500, 60]] as const) {
      const { connector, later, used } = await service({ life })
      await connector.read(callOf(GET))
      later(still)
      await connector.read(callOf(GET))
      later(over)
      await connector.read(callOf(GET))
      expect({ life, used: used() }).toEqual({ life, used: ['token-1', 'token-1', 'token-2'] })
    }
  })

  test('is renewed once after a 401, for a read and for a write, and the call goes out again', async () => {
    for (const way of ['read', 'write'] as const) {
      const { tokens, connector, used } = await service({ system: (token) => token !== 'token-1' })
      expect(await connector[way](callOf(way === 'read' ? GET : POST))).toMatchObject({ kind: 'done' })
      expect(used()).toEqual(['token-1', 'token-2'])
      expect(tokens.seen).toHaveLength(2)
    }
  })

  test('that does not come after a 401 ends the call as one that did nothing', async () => {
    let given = 0
    const tokens = await wire(() => (++given === 1 ? answer(200, '{"access_token":"token-1","token_type":"bearer"}') : undefined))
    const { url } = await wire(() => answer(401, '{"message":"token ended"}'))
    const { connector } = connected({ url, sign_in: { oauth: { token_url: tokens.url, client_id: 'made-up' } } }, 'x')
    expect(await connector.write(callOf(POST, {}, { timeoutMs: 200 }))).toMatchObject({ kind: 'not_sent', code: 'timeout' })
    expect(given).toBe(2)
  })

  test('that is refused twice is refused', async () => {
    const { tokens, connector, used } = await service({ system: () => false })
    for (const way of ['read', 'write'] as const) expect(await connector[way](callOf(way === 'read' ? GET : POST))).toEqual({ kind: 'refused', code: 'sign_in_needed', message: 'The system "ledger" does not accept the sign-in of the connection (HTTP 401). It says: "token ended"' })
    expect(used()).toEqual(['token-1', 'token-2', 'token-2', 'token-3'])
    expect(tokens.seen).toHaveLength(3)
  })

  test('is asked for only once by calls at the same moment, also after a 401', async () => {
    const { tokens, connector, used } = await service({ system: (token) => token !== 'token-1' })
    const outcomes = await Promise.all(Array.from({ length: 8 }, () => connector.write(callOf(POST))))
    expect(outcomes.every(({ kind }) => kind === 'done')).toBe(true)
    expect(tokens.seen).toHaveLength(2)
    expect(used().filter((token) => token === 'token-1')).toHaveLength(8)
    expect(used().filter((token) => token === 'token-2')).toHaveLength(8)
  })

  test('that one call waits for is not taken from the others when it is canceled', async () => {
    const { tokens, connector } = await service()
    const gone = new AbortController()
    const [canceled, other] = [connector.write(callOf(POST), gone.signal), connector.write(callOf(POST))]
    gone.abort()
    expect(await canceled).toMatchObject({ kind: 'not_sent', code: 'canceled' })
    expect(await other).toMatchObject({ kind: 'done' })
    expect(tokens.seen).toHaveLength(1)
  })

  test('belongs to its client and its secret', async () => {
    const { connector, connection, used } = await service()
    await connector.read(callOf(GET))
    connection.secret = 'a new one'
    await connector.read(callOf(GET))
    expect(used()).toEqual(['token-1', 'token-2'])
  })

  test('that nobody gives ends the call before it leaves, and the reason holds no secret', async () => {
    const long = ' '.repeat(100)
    const rows: [string, Uint8Array, string, number][] = [
      ['a wrong client', answer(401, `{"error":"invalid_client","error_description":"s&cret"}${long}`), 'sign_in_needed', 1],
      ['a refusal of another form', answer(400, `s&cret${long}`), 'sign_in_needed', 1],
      ['a page', answer(200, `<html>${long}`), 'sign_in_not_possible', 1],
      ['another kind of token', answer(200, `{"access_token":"x","token_type":"mac"}${long}`), 'sign_in_not_possible', 1],
      ['a token that would be two headers', answer(200, `{"access_token":"x\\r\\ny: z","token_type":"bearer"}${long}`), 'sign_in_not_possible', 1],
      ['another address', answer(302, long, { location: 'http://127.0.0.1:1/' }), 'sign_in_needed', 1],
      ['a failure', answer(503, long), 'sign_in_not_possible', 3],
      ['Microsoft, when it is busy', answer(400, `{"error":"temporarily_unavailable"}${long}`), 'sign_in_not_possible', 3],
    ]
    await Promise.all(rows.map(async ([what, bytes, code, asked]) => {
      const { tokens, there, connector } = await service({ sign: () => bytes })
      const outcome = await connector.write(callOf(POST))
      expect({ what, outcome }).toMatchObject({ what, outcome: { kind: 'not_sent', code } })
      expect(JSON.stringify(outcome)).not.toContain('s&cret')
      expect({ what, asked: tokens.seen.length }).toEqual({ what, asked })
      expect(there.seen).toEqual([])
    }))
    const { there, connector, connection } = await service()
    const { oauth } = connection.settings.sign_in as { oauth: { token_url: string } }
    oauth.token_url = `http://127.0.0.1:${await closedPort()}/token`
    expect(await connector.write(callOf(POST))).toMatchObject({ kind: 'not_sent', code: 'not_reachable' })
    // whether this service has heard the question is open, and it does not matter: the call itself has not left
    const cut = await wire((_, socket) => void socket.destroy())
    oauth.token_url = `${cut.url}/token`
    expect(await connector.write(callOf(POST))).toMatchObject({ kind: 'not_sent', code: 'sign_in_not_possible' })
    expect(cut.seen).toHaveLength(3)
    expect(there.seen).toEqual([])
  })

  test('of a service that was down for a moment is there at the second try, also for a write', async () => {
    let count = 0
    const { connector, used } = await service({ sign: () => (++count === 1 ? answer(503, ' '.repeat(100)) : null) })
    expect(await connector.write(callOf(POST))).toMatchObject({ kind: 'done' })
    expect(used()).toEqual(['token-1'])
  })

  test('of Ledgerly that ended all at once is renewed, and the refund is booked once', async () => {
    const world = await openLedgerly({ customers: [{ id: 'c-1' }], invoices: [{ id: 'i-1', customerId: 'c-1', total: '10.00' }] })
    const url = world.urls.ledgerly
    const { connector } = connected({ url, sign_in: SIGN_INS.oauth.sign_in(url) }, SIGN_INS.oauth.secret)
    const refund = (key: string) => connector.write(callOf({ method: 'POST', path: '/refunds', key_sent_as: { header: 'Idempotency-Key' } }, { invoiceId: 'i-1', amount: '1.00', currency: 'EUR' }, { key }))
    expect(await refund('k-1')).toMatchObject({ kind: 'done' })
    await fetch(`${world.url}/_dev/expire_tokens`, { method: 'POST' })
    expect(await refund('k-2')).toMatchObject({ kind: 'done' })
    const { refunds, tokensIssued } = (world.state() as unknown as { ledgerly: { refunds: unknown[]; tokensIssued: number } }).ledgerly
    expect({ booked: refunds.length, tokensIssued }).toEqual({ booked: 2, tokensIssued: 2 })
  })
})

test('the settings of a connection say what is wrong with them', () => {
  const url = 'https://ledger.example.com/api'
  const good = [{ url, sign_in: 'none' }, { url: 'http://localhost:1/x', sign_in: 'bearer', at_once: 5, per_second: 10 }, { url: 'http://ledger.internal', sign_in: 'none', tls: 'off' }, { url: 'https://[fd00::1]:8443', sign_in: { header: 'X-Api-Key' } }, { url, sign_in: { oauth: { token_url: 'https://login.example.com/token', client_id: 'x' } } }]
  for (const settings of good) expect({ settings, problem: httpSettingsProblem(settings) }).toEqual({ settings, problem: null })
  const bad: [object, string][] = [
    [{ url: 'ledger.example.com', sign_in: 'none' }, '"url": This is not a full address. For example "https://ledger.example.com/api".'],
    [{ url: 'http://ledger.internal', sign_in: 'none' }, '"url": This address is not encrypted.'],
    [{ url: 'https://clerk:pw@ledger.example.com', sign_in: 'none' }, '"url": Take the name and the password out of the address.'],
    [{ url: `${url}?client=100`, sign_in: 'none' }, '"url": Leave out "?"'],
    [{ url: `${url}#x`, sign_in: 'none' }, '"url": Leave out "#"'],
    [{ url }, '"sign_in": Say how the Runtime signs in'],
    [{ url, sign_in: 'digest' }, '"sign_in": Say how the Runtime signs in'],
    [{ url, sign_in: { header: 'Content-Type' } }, '"sign_in.header": This header belongs to the call.'],
    [{ url, sign_in: { basic: { user: 'a:b' } } }, '"sign_in.basic.user": A name with ":" cannot be sent.'],
    [{ url, sign_in: 'key_as_password' }, '"sign_in'],
    [{ url, sign_in: { key_as_user: { user: 'a' } } }, '"sign_in'],
    [{ url, sign_in: { oauth: { token_url: 'http://login.example.com/token', client_id: 'x' } } }, '"sign_in.oauth.token_url": This address is not encrypted.'],
    [{ url, sign_in: 'none', at_once: 0 }, '"at_once": '],
    [{ url, sign_in: 'none', password: 'x' }, 'Unrecognized key'],
  ]
  for (const [settings, problem] of bad) expect({ settings, problem: httpSettingsProblem(settings) }).toEqual({ settings, problem: expect.stringContaining(problem) })
})
