/**
 * SRC-13 (#916): a connection to Slack without a database: the bot token of an app, what it may do, what Slack refuses, and the
 * workspace that it leads to, against the made-up Slack (`test/fakes/fake-slack.ts`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { createFakeSlack, SLACK_HOST, SLACK_SCOPES, type FakeSlack, type FakeSlackApp } from '../../../test/fakes/fake-slack.ts'
import { serveSources, type SourceFault, type SourceServer } from '../../../test/fakes/source-server.ts'
import { checkConnection } from './check.ts'
import { BusyProblem, ConnectionProblem, mayCall, type ConnectionConfig } from './kinds.ts'
import { openSession } from './session.ts'

let slack: FakeSlack
let app: FakeSlackApp
let server: SourceServer
let net: FakeNetwork
let time = Date.parse('2026-12-23T12:00:00Z')

const session = (token = app.token, config: ConnectionConfig = { credential: 'token', places: [] }) =>
  openSession('slack', config, { token, signingSecret: app.signingSecret }, { version: '1.2.3', now: () => time, rules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 2000 } })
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
const checked = async (token?: string, config?: ConnectionConfig) => {
  const s = session(token, config)
  const found = await checkConnection(s)
  return { problem: found.problem, places: found.places.length, missing: found.missingRights, excess: found.excessRights, readers: found.missingReaderRights, workspace: s.config.workspaceId, address: s.config.address }
}

beforeAll(async () => {
  server = await serveSources([{ answersFor: (h) => slack.answersFor(h), handle: (r) => slack.handle(r), failure: (s, r) => slack.failure(s, r) }], { now: () => time })
  net = createFakeNetwork()
  net.route(SLACK_HOST, { addresses: ['93.184.215.14'], port: server.port })
})
afterAll(() => server?.stop())
beforeEach(() => {
  time += 60_000
  slack = createFakeSlack({ now: () => time })
  app = slack.app('Specs')
  server.clearFaults()
  server.forget()
  net.calls.length = 0
})

test('the one host it may call', () => {
  const config: ConnectionConfig = { credential: 'token', places: [], address: 'https://fabrikam.slack.com' }
  expect(mayCall('slack', config, 'slack.com')).toBe(true)
  for (const host of ['fabrikam.slack.com', 'files.slack.com', 'hooks.slack.com', 'slack.com.evil.test', 'www.googleapis.com']) expect(mayCall('slack', config, host)).toBe(false)
})

describe('a call', () => {
  test('says who we are and the token, and goes below /api', async () => {
    expect((await session().request('/auth.test', { method: 'POST' })).status).toBe(200)
    expect(server.seen.map((r) => [r.method, r.host, r.path, r.signIn, r.userAgent])).toEqual([['POST', SLACK_HOST, '/api/auth.test', 'bearer', 'ISV|Nexgile|Specs/1.2.3']])
  })

  test('an answer cannot send the token to another host', async () => {
    for (const address of ['https://evil.test/api/auth.test', 'https://files.slack.com/files-pri/T1-F1/a.pdf']) expect(await problem(() => session().request(address))).toBe('address_invalid')
    expect(net.calls).toEqual([])
  })

  test('Slack answers 200 to what it refuses: its word decides', async () => {
    const answered = async (error: string, more: object = {}) => {
      server.fail({}, { kind: 'status', status: 200, body: { ok: false, error, ...more } })
      const found = await refused(() => session().request('/conversations.info?channel=C1'))
      return found?.code ?? 'none'
    }
    for (const word of ['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'token_expired']) expect([word, await answered(word)]).toEqual([word, 'credential_refused'])
    for (const word of ['team_access_not_granted', 'accesslimited', 'org_login_required']) expect([word, await answered(word)]).toEqual([word, 'policy_blocked'])
    for (const word of ['internal_error', 'service_unavailable', 'fatal_error']) expect([word, await answered(word)]).toEqual([word, 'unreachable'])
    expect(await answered('ratelimited')).toBe('too_many_requests')
    // about what was asked for, and not about the connection
    for (const word of ['channel_not_found', 'not_in_channel', 'thread_not_found', 'invalid_arguments', 'constructor']) expect([word, await answered(word)]).toEqual([word, 'none'])
    const scopes = app.scopes
    app.scopes = ['users:read']
    const lacks = await refused(() => session().request(`/conversations.info?channel=${slack.channel('open').id}`))
    app.scopes = scopes
    expect([lacks?.code, lacks?.rights]).toEqual(['rights_missing', ['channels:read']])
  })

  test('waits and failures, with the time that was asked for', async () => {
    const after = async (fault: SourceFault) => {
      const undo = server.fail({ times: Number.POSITIVE_INFINITY }, fault)
      const found = await refused(() => checked())
      undo()
      return found instanceof BusyProblem ? [found.code, found.retryAfter] : found?.code
    }
    expect(await after({ kind: 'status', status: 429, retryAfter: 60 })).toEqual(['too_many_requests', '60'])
    expect(await after({ kind: 'status', status: 503 })).toEqual(['unreachable', null])
    expect(await after({ kind: 'cut' })).toBe('unreachable')
    expect(await after({ kind: 'status', status: 200, body: 'no JSON' })).toBe('unreachable')
  })
})

describe('the check', () => {
  test('finds the workspace, and needs no more than one call', async () => {
    expect(await checked()).toEqual({ problem: null, places: 0, missing: [], excess: [], readers: [], workspace: slack.workspaceId, address: 'https://fabrikam.slack.com' })
    expect(server.seen.map((r) => r.path)).toEqual(['/api/auth.test'])
  })

  test('each scope that is missing or too much is named', async () => {
    app.scopes = SLACK_SCOPES.filter((s) => s !== 'users:read.email' && s !== 'groups:read')
    app.scopes.push('chat:write', 'im:history')
    expect(await checked()).toMatchObject({ missing: ['users:read.email'], readers: ['groups:read'], excess: ['chat:write', 'im:history'] })
  })

  test("a person's token, one that Slack does not know, and one of another workspace", async () => {
    expect(await problem(() => checked(slack.personalToken(slack.person('Mia Miller', 'mia@fabrikam.test'))))).toBe('personal_token')
    expect(await problem(() => checked('xoxb-made-up'))).toBe('credential_refused')
    slack.revoke(app.token)
    expect(await problem(() => checked())).toBe('credential_refused')
  })

  test('a connection stays with its workspace', async () => {
    const config: ConnectionConfig = { credential: 'token', places: [], workspaceId: 'T0SOMEBODY' }
    expect(await problem(() => checked(app.token, config))).toBe('other_workspace')
    expect(config.workspaceId).toBe('T0SOMEBODY')
    expect(await checked(app.token, { ...config, workspaceId: slack.workspaceId })).toMatchObject({ problem: null, workspace: slack.workspaceId })
  })

  test('an address that is not one of Slack is not kept', async () => {
    server.fail({}, { kind: 'status', status: 200, body: { ok: true, team_id: 'T1', bot_id: 'B1', user_id: 'U1', url: 'https://evil.test/' } })
    expect(await checked()).toMatchObject({ workspace: 'T1', address: undefined })
    server.fail({}, { kind: 'status', status: 200, body: { ok: true, team_id: 'T1', bot_id: 'B1', user_id: 'U1', url: 'https://Fabrikam-EU.enterprise.slack.com/' } })
    expect(await checked()).toMatchObject({ workspace: 'T1', address: 'https://fabrikam-eu.enterprise.slack.com' })
  })
})
