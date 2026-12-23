/**
 * SRC-13 (#916): whether a message is from Microsoft Teams: each check that Microsoft asks for
 * (https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication), with the keys of the
 * made-up Teams (`test/fakes/fake-teams.ts`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { createFakeGraph } from '../../../../test/fakes/fake-graph.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { createFakeTeams, TEAMS_LOGIN_HOST, type FakeTeams, type TokenOptions } from '../../../../test/fakes/fake-teams.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { appOfToken, BotKeys, KeysUnread } from '../teams/token.ts'

const APP = '7c1d5f0e-0000-4000-a000-0000000000aa'
const NOW = Date.parse('2026-12-23T12:00:00Z')
const HOUR = 60 * 60_000
let time = NOW
let teams: FakeTeams
let server: SourceServer
let net: FakeNetwork
let keys: BotKeys

const tokenWith = (token: TokenOptions = {}, clientId = APP) => teams.signed({ serviceUrl: teams.serviceUrl }, clientId, token).headers.authorization!
const said = async (authorization: string | null, serviceUrl: string | null = teams.serviceUrl) => {
  const found = await appOfToken(authorization, serviceUrl, keys, time)
  return 'problem' in found ? found.problem : found.clientId
}
const read = () => server.seen.filter((r) => r.path.endsWith('/keys')).length

beforeAll(async () => {
  server = await serveSources([{ answersFor: () => true, handle: (r) => teams.handle(r), failure: (s, r) => teams.failure(s, r) }])
  net = createFakeNetwork()
  for (const host of [TEAMS_LOGIN_HOST, 'evil.test']) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
})
afterAll(() => server?.stop())
beforeEach(() => {
  time = NOW
  teams = createFakeTeams(createFakeGraph(), { now: () => time })
  server.clearFaults()
  server.forget()
  keys = new BotKeys(() => time, { resolve: net.resolve, fetch: net.fetch })
})

test("Microsoft's own token is good, and says for which app it is", async () => {
  expect(await said(tokenWith())).toBe(APP)
  expect(await said(tokenWith({ aud: APP.toUpperCase() }))).toBe(APP)
  // whatever the last sign of the address is
  expect(await said(tokenWith({ serviceurl: teams.serviceUrl.slice(0, -1) }))).toBe(APP)
  // the keys are read once
  expect(server.seen.map((r) => [r.host, r.path, r.signIn])).toEqual([[TEAMS_LOGIN_HOST, '/v1/.well-known/openidconfiguration', 'none'], [TEAMS_LOGIN_HOST, '/v1/.well-known/keys', 'none']])
})

describe('is refused', () => {
  test('none, and what is no token', async () => {
    expect(await said(null)).toBe('missing')
    for (const bad of ['', 'Bearer', 'Basic YTpi', 'Bearer a.b', 'Bearer a.b.c.d', 'Bearer a b.c.d']) expect([bad, await said(bad)]).toEqual([bad, bad === '' ? 'missing' : 'malformed'])
    expect(await said('Bearer eyJh.eyJh.x')).toBe('invalid')
    expect(server.seen).toEqual([])
  })
  test("one signed by nobody that Microsoft names, also under the name of Microsoft's key", async () => {
    expect(await said(tokenWith({ key: 'nobody' }))).toBe('invalid')
    const real = JSON.parse(Buffer.from(tokenWith().slice(7).split('.')[0]!, 'base64url').toString()) as { kid: string }
    expect(await said(tokenWith({ key: 'nobody', kid: real.kid }))).toBe('invalid')
  })
  test('one without the name of its key', async () => {
    expect(await said(tokenWith({ kid: null }))).toBe('malformed')
  })
  test('one signed by a key that is for another chat', async () => {
    expect(await said(tokenWith({ key: 'other_channel' }))).toBe('invalid')
  })
  test('one of another issuer, for the address of another message, and one that names no address', async () => {
    expect(await said(tokenWith({ iss: 'https://sts.windows.net/x/' }))).toBe('invalid')
    expect(await said(tokenWith({ serviceurl: 'https://evil.test/' }))).toBe('invalid')
    expect(await said(tokenWith({ serviceurl: null }))).toBe('invalid')
    expect(await said(tokenWith(), 'https://evil.test/')).toBe('invalid')
    expect(await said(tokenWith(), null)).toBe('invalid')
  })
  test('one for something that is no app', async () => {
    for (const aud of ['', 'https://graph.microsoft.com', `${APP} or another`]) expect([aud, await said(tokenWith({ aud }))]).toEqual([aud, 'invalid'])
  })
  test('one that ended, with five minutes to spare, and one of tomorrow', async () => {
    const old = tokenWith()
    time = NOW + HOUR + 4 * 60_000
    expect(await said(old)).toBe(APP)
    time = NOW + HOUR + 6 * 60_000
    expect(await said(old)).toBe('too_old')
    expect(await said(tokenWith({ at: time + 4 * 60_000 }))).toBe(APP)
    expect(await said(tokenWith({ at: time + 24 * HOUR }))).toBe('invalid')
  })
  test('one whose words were changed, one signed with a secret, and one that is not signed', async () => {
    const [head, , signature] = tokenWith().slice(7).split('.') as [string, string, string]
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const claims = part({ serviceurl: teams.serviceUrl, iss: 'https://api.botframework.com', aud: APP, exp: NOW / 1000 + 600 })
    expect(await said(`Bearer ${head}.${claims}.${signature}`)).toBe('invalid')
    const { kid } = JSON.parse(Buffer.from(head, 'base64url').toString()) as { kid: string }
    const secret = `${part({ alg: 'HS256', kid })}.${claims}`
    expect(await said(`Bearer ${secret}.${createHmac('sha256', kid).update(secret).digest('base64url')}`)).toBe('invalid')
    expect(await said(`Bearer ${part({ alg: 'none', kid })}.${claims}.${signature}`)).toBe('invalid')
  })
})

describe('the keys', () => {
  test('are read again after a day, and once when many ask at the same time', async () => {
    await Promise.all([said(tokenWith()), said(tokenWith()), said(tokenWith())])
    expect(read()).toBe(1)
    time += 23 * HOUR
    expect(await said(tokenWith())).toBe(APP)
    expect(read()).toBe(1)
    time += 2 * HOUR
    expect(await said(tokenWith())).toBe(APP)
    expect(read()).toBe(2)
  })
  test('a new one is looked for, but a name that nobody has not more often than every five minutes', async () => {
    expect(await said(tokenWith())).toBe(APP)
    teams.changeKeys()
    // just read: whoever sends names of keys cannot make us ask each time
    expect(await said(tokenWith())).toBe('invalid')
    expect(read()).toBe(1)
    time += 6 * 60_000
    expect(await said(tokenWith())).toBe(APP)
    expect(read()).toBe(2)
    for (let i = 0; i < 5; i++) expect(await said(tokenWith({ key: 'nobody' }))).toBe('invalid')
    expect(read()).toBe(2)
  })
  test('when Microsoft does not answer, those of yesterday do; without any nobody can say', async () => {
    const down = () => server.fail({ host: TEAMS_LOGIN_HOST, times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 503 })
    const undo = down()
    expect(await said(tokenWith()).catch((err: unknown) => err instanceof KeysUnread)).toBe(true)
    undo()
    expect(await said(tokenWith())).toBe(APP)
    down()
    time += 25 * HOUR
    expect(await said(tokenWith())).toBe(APP)
    time += 24 * HOUR
    expect(await said(tokenWith()).catch((err: unknown) => err instanceof KeysUnread)).toBe(true)
  })
  test('are read at no other host than the one that is known', async () => {
    server.fail({ path: 'openidconfiguration' }, { kind: 'status', status: 200, body: { jwks_uri: 'https://evil.test/keys' } })
    expect(await said(tokenWith()).catch((err: unknown) => err instanceof KeysUnread)).toBe(true)
    expect(server.seen.map((r) => r.host)).toEqual([TEAMS_LOGIN_HOST])
    for (const body of [{ keys: [] }, { keys: 'x' }, {}, 'no JSON']) {
      server.fail({ path: '/keys' }, { kind: 'status', status: 200, body })
      expect(await said(tokenWith()).catch((err: unknown) => err instanceof KeysUnread)).toBe(true)
    }
  })
})
