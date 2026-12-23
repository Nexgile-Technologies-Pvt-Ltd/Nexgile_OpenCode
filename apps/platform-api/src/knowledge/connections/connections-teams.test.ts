/**
 * SRC-13 (#916): a connection to Microsoft Teams without a database: the app of a bot, how it signs in, what is too much for it, and the
 * tenant that it leads to, against the made-up Teams (`test/fakes/fake-teams.ts`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { madeUpCertificate } from '../../../test/fakes/certificate.ts'
import { createFakeGraph, type FakeGraph } from '../../../test/fakes/fake-graph.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { createFakeTeams, TEAMS_CONNECTOR_HOST, type FakeTeam, type FakeTeams } from '../../../test/fakes/fake-teams.ts'
import { serveSources, type SourceFault, type SourceServer } from '../../../test/fakes/source-server.ts'
import { checkConnection } from './check.ts'
import { BusyProblem, ConnectionProblem, mayCall, type ConnectionConfig, type ConnectionCredential } from './kinds.ts'
import { openSession } from './session.ts'

const CLIENT = '7c1d5f0e-0000-4000-a000-0000000000aa'
const SECRET = { secret: 'made-up-secret' }
const own = madeUpCertificate()
let graph: FakeGraph
let teams: FakeTeams
let team: FakeTeam
let server: SourceServer
let net: FakeNetwork
let time = Date.parse('2026-12-23T12:00:00Z')

const config = (over: Partial<ConnectionConfig> = {}): ConnectionConfig => ({ tenant: 'fabrikam.onmicrosoft.test', clientId: CLIENT, credential: 'secret', places: [], ...over })
const session = (credential: ConnectionCredential = SECRET, over?: Partial<ConnectionConfig>) => openSession('teams', config(over), credential, { version: '1.2.3', now: () => time, rules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 2000 } })
async function refused(run: () => unknown): Promise<ConnectionProblem | null> {
  try {
    await run()
  } catch (err) {
    if (err instanceof ConnectionProblem) return err
    throw err
  }
  return null
}
const problem = async (run: () => unknown) => (await refused(run))?.code ?? 'none'
const checked = async (credential?: ConnectionCredential, over?: Partial<ConnectionConfig>) => {
  const s = session(credential, over)
  const found = await checkConnection(s)
  return { problem: found.problem, places: found.places.length, missing: found.missingRights, excess: found.excessRights, readers: found.missingReaderRights, tenant: s.config.workspaceId }
}

beforeAll(async () => {
  const now = () => time
  graph = createFakeGraph({ now })
  teams = createFakeTeams(graph, { now })
  graph.app({ clientId: CLIENT, secret: 'made-up-secret', certificate: own.certificate, permissions: [] })
  team = teams.team('Shop', [])
  team.addApp(CLIENT)
  server = await serveSources([teams, graph], { now })
  net = createFakeNetwork()
  for (const host of ['login.microsoftonline.com', 'graph.microsoft.com', TEAMS_CONNECTOR_HOST]) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
})
afterAll(() => server?.stop())
beforeEach(() => {
  time += 60_000
  server.clearFaults()
  server.forget()
  net.calls.length = 0
})

test("the hosts it may call: Microsoft's, and no site of the tenant", () => {
  for (const host of ['login.microsoftonline.com', 'graph.microsoft.com', 'smba.trafficmanager.net']) expect([host, mayCall('teams', config(), host)]).toEqual([host, true])
  for (const host of ['fabrikam.sharepoint.com', 'teams.microsoft.com', 'login.botframework.com', 'x.trafficmanager.net', 'smba.trafficmanager.net.evil.test', 'slack.com']) expect([host, mayCall('teams', config(), host)]).toEqual([host, false])
  // and SharePoint may not ask the Bot Connector
  expect(mayCall('sharepoint', config(), 'smba.trafficmanager.net')).toBe(false)
})

describe('the check', () => {
  test('signs in, finds the id of the tenant, and asks for nothing else', async () => {
    expect(await checked()).toEqual({ problem: null, places: 0, missing: [], excess: [], readers: undefined, tenant: graph.tenantId })
    expect(server.seen.map((r) => [r.method, r.host, r.userAgent])).toEqual([['POST', 'login.microsoftonline.com', 'ISV|Nexgile|Specs/1.2.3']])
  })
  test('with a certificate too', async () => {
    expect((await checked(own, { credential: 'certificate' })).tenant).toBe(graph.tenantId)
  })
  test('each right for the whole tenant is more than is needed', async () => {
    const wide = '7c1d5f0e-0000-4000-a000-0000000000bb'
    graph.app({ clientId: wide, secret: 'made-up-secret', permissions: ['ChannelMessage.Read.All', 'Group.Read.All'] })
    expect((await checked(SECRET, { clientId: wide })).excess).toEqual(['ChannelMessage.Read.All', 'Group.Read.All'])
  })
  test('each refused sign-in has its word', async () => {
    expect(await problem(() => checked({ secret: 'another-secret' }))).toBe('credential_refused')
    expect(await problem(() => checked(SECRET, { tenant: 'nobody.test' }))).toBe('tenant_unknown')
    expect(await problem(() => checked(SECRET, { clientId: crypto.randomUUID() }))).toBe('app_unknown')
    const expired = crypto.randomUUID()
    graph.app({ clientId: expired, secret: 'made-up-secret', secretExpiresAt: time - 1, permissions: [] })
    expect(await problem(() => checked(SECRET, { clientId: expired }))).toBe('credential_expired')
  })
  test('a token that names no tenant leads nowhere', async () => {
    const token = `x.${Buffer.from(JSON.stringify({ roles: [], tid: 'fabrikam' })).toString('base64url')}.x`
    server.fail({ host: 'login.microsoftonline.com' }, { kind: 'status', status: 200, body: { token_type: 'Bearer', expires_in: 3599, access_token: token } })
    expect(await problem(() => checked())).toBe('unreachable')
  })
  test('waits and failures end it', async () => {
    const after = async (fault: SourceFault) => {
      const undo = server.fail({ times: Number.POSITIVE_INFINITY }, fault)
      const found = await refused(() => checked())
      undo()
      return found instanceof BusyProblem ? [found.code, found.retryAfter] : found?.code
    }
    expect(await after({ kind: 'status', status: 503 })).toEqual(['unreachable', '10'])
    expect(await after({ kind: 'cut' })).toBe('unreachable')
  })
})

describe('a call', () => {
  const base = 'https://smba.trafficmanager.net/emea/v3/teams/'

  test('goes to Graph with the token of the app, and to the Bot Connector with one of its own', async () => {
    const s = session()
    expect((await s.request(`/teams/${team.id}/channels/${encodeURIComponent(team.threadId)}`)).status).toBe(200)
    expect((await s.request(`${base}${encodeURIComponent(team.threadId)}`, { signedFor: 'bot' })).status).toBe(200)
    // each token opens one of the two
    expect((await s.request(`${base}${encodeURIComponent(team.threadId)}`).catch((err: ConnectionProblem) => err)) as unknown).toMatchObject({ code: 'credential_refused' })
    expect(server.seen.filter((r) => r.host === 'login.microsoftonline.com').length).toBeGreaterThanOrEqual(2)
  })
  test('of the Bot Connector goes to its own host only', async () => {
    for (const address of ['https://graph.microsoft.com/v1.0/teams/x', 'https://evil.test/v3/teams/x', 'https://smba.trafficmanager.net.evil.test/v3/teams/x']) expect([address, await problem(() => session().request(address, { signedFor: 'bot' }))]).toEqual([address, 'address_invalid'])
    expect(server.seen).toEqual([])
    const sharepoint = openSession('sharepoint', config(), SECRET, { version: '1.2.3', now: () => time, rules: { resolve: net.resolve, fetch: net.fetch } })
    expect(await problem(() => sharepoint.request(`${base}x`, { signedFor: 'bot' }))).toBe('address_invalid')
  })
  test('an answer cannot send the token to another host', async () => {
    for (const address of ['https://evil.test/v1.0/teams', 'https://fabrikam.sharepoint.com/x']) expect(await problem(() => session().request(address))).toBe('address_invalid')
    expect(new Set(net.calls.map((c) => new URL(c).host))).toEqual(new Set(['login.microsoftonline.com']))
  })
  test('about a channel where the app is not, the answer is told and is no problem of the connection', async () => {
    const other = teams.team('Board', [])
    expect((await session().request(`/teams/${other.id}/channels/${encodeURIComponent(other.threadId)}`)).status).toBe(403)
  })
  test('a token that ends early is asked for again once', async () => {
    const s = session()
    const read = async () => (await s.request(`/teams/${team.id}/channels/${encodeURIComponent(team.threadId)}`)).status
    expect(await read()).toBe(200)
    graph.revokeTokens()
    expect(await read()).toBe(200)
    expect(server.seen.filter((r) => r.host === 'login.microsoftonline.com')).toHaveLength(2)
  })
})
