/**
 * Connections to Linear without a database: how a team is read, which host is called, and the sign-in and the check against the
 * made-up one (`infra/dev/fake-apps/linear.ts`), which answers from Linear's own schema.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createFakeLinear, type FakeLinear } from '../../../test/fakes/fake-linear.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { isOwnAccount } from './access.ts'
import { checkConnection } from './check.ts'
import { type ConnectionConfig, type ConnectionCredential, ConnectionProblem, linearAddressOf, linearTeamOf, mayCall, placesOf } from './kinds.ts'
import { LINEAR_WRITER_SCOPES, openSession } from './session.ts'

let linear: FakeLinear
let server: SourceServer
let asked: Array<{ scope: string | null }>
const APP = () => ({ clientId: linear.app.clientId, credential: { secret: linear.app.clientSecret } })

beforeAll(async () => {
  server = await serveSources([{ answersFor: (h, p) => linear.answersFor(h, p), handle: (r) => linear.handle(r), failure: (s, r) => linear.failure(s, r) }])
})
afterAll(() => server.stop())
beforeEach(() => {
  linear = createFakeLinear()
  linear.key('reads', { person: 'gus', scopes: ['read'] })
  linear.key('writes', { person: 'gus', scopes: ['read', 'write'] })
  linear.key('ops', { person: 'gus', scopes: ['read'], teams: ['OPS'] })
  asked = []
  server.clearFaults()
  server.forget()
})

const sessionOf = (config: ConnectionConfig, credential: ConnectionCredential) =>
  openSession('linear', config, credential, {
    version: '1.2.3', now: Date.now,
    rules: {
      resolve: async () => ['93.184.215.14'],
      fetch: (input, init) => {
        if (String(input).endsWith('/oauth/token')) asked.push({ scope: new URLSearchParams(String(init?.body)).get('scope') })
        return server.ask(input, init)
      },
      timeoutMs: 2_000,
    },
  })
const configOf = (places: string[], more: Partial<ConnectionConfig> = {}): ConnectionConfig => ({ credential: 'token', places: placesOf('linear', places), ...more })
const check = (token: string, places: string[], config = configOf(places)) => checkConnection(sessionOf(config, { token }))
async function problem(run: () => unknown): Promise<string> {
  try {
    await run()
  } catch (err) {
    if (err instanceof ConnectionProblem) return err.code
    throw err
  }
  return 'none'
}

describe('what a person gives', () => {
  test('a team: its key in any case, or an address in it', () => {
    for (const given of ['ENG', ' eng ', 'https://linear.app/acme/team/ENG/active', 'https://linear.app/acme/issue/ENG-12/pay-by-card', 'https://linear.app/acme/issue/eng-12']) expect([given, linearTeamOf(given)]).toEqual([given, 'ENG'])
    for (const given of ['', 'E N', 'ENG-12', 'x'.repeat(21), 'https://linear.app/acme', 'https://linear.app/acme/projects', 'https://linear.example.test/acme/team/ENG', 'https://linear.app.evil.test/acme/team/ENG', '../ENG']) expect([given, linearTeamOf(given)]).toEqual([given, null])
    expect(placesOf('linear', ['eng', 'ENG', 'https://linear.app/acme/team/OPS/all']).map((p) => p.ref)).toEqual(['ENG', 'OPS'])
  })

  test('the address of a workspace, and the one host that may be called', () => {
    expect([linearAddressOf('Acme'), linearAddressOf('a/b'), linearAddressOf('../x'), linearAddressOf('')]).toEqual(['https://linear.app/acme', null, null, null])
    const config = { credential: 'token' as const, address: 'https://linear.app/acme', places: [] }
    expect(['api.linear.app', 'linear.app', 'mcp.linear.app', 'uploads.linear.app', 'api.linear.app.evil.test'].map((host) => mayCall('linear', config, host))).toEqual([true, false, false, false, false])
  })
})

describe('the check with the key of a person', () => {
  test('each team by its key, one that is closed to the account or not there; the workspace and its address are kept', async () => {
    const config = configOf(['eng', 'ops', 'PAY', 'NONE'])
    const found = await check('reads', [], config)
    expect(found).toMatchObject({ problem: null, missingRights: [], excessRights: [], accountAddress: expect.stringMatching(/\.test$/) })
    expect(found.places.map((p) => [p.ref, p.name, p.access, p.writable])).toEqual([['ENG', 'Engineering', 'read', false], ['OPS', 'Operations', 'read', false], ['PAY', null, 'none', false], ['NONE', null, 'none', false]])
    expect(config).toMatchObject({ address: 'https://linear.app/acme', workspaceId: expect.any(String) })
    expect(new Set(server.seen.map((r) => r.host))).toEqual(new Set(['api.linear.app']))
    expect((await check('reads', ['PAY'])).problem).toBe('places_closed')
    expect((await check('reads', [])).problem).toBeNull()
    expect((await check('ops', ['ENG', 'OPS'])).places.map((p) => p.access)).toEqual(['none', 'read'])
  })

  test('a team that got another key is known by its id', async () => {
    const { places } = await check('reads', ['OPS'])
    linear.rename('OPS', 'WORK', 'Work')
    expect((await check('reads', [], { ...configOf([]), places })).places).toMatchObject([{ ref: 'WORK', name: 'Work', access: 'read' }])
  })

  test('a key that may write says so, and nothing was made to find that out', async () => {
    expect((await check('writes', ['ENG'])).excessRights).toEqual(['write'])
    expect(linear.writes).toEqual([])
  })

  test('a key of another workspace is refused for a connection that is there', async () => {
    expect(await problem(() => check('reads', [], configOf(['ENG'], { address: 'https://linear.app/fabrikam', workspaceId: crypto.randomUUID() })))).toBe('other_workspace')
  })

  test('a key that is wrong, a wait, a server that is down, and an answer that is none', async () => {
    expect(await problem(() => check('wrong', ['ENG']))).toBe('credential_refused')
    server.fail({ path: '/graphql', times: 20 }, { kind: 'status', status: 502 })
    expect(await problem(() => check('reads', ['ENG']))).toBe('unreachable')
    server.clearFaults()
    server.fail({ path: '/graphql', times: 30 }, { kind: 'status', status: 429, retryAfter: 90 })
    expect(await problem(() => check('reads', ['ENG']))).toBe('too_many_requests')
  })

  test('whose account it is: an app is nobody\'s, and of a key only its address can tell', () => {
    expect([isOwnAccount('linear', { secret: 'x', clientId: 'y' }), isOwnAccount('linear', { token: 'x' })]).toEqual([false, null])
  })
})

describe('the check with an app', () => {
  test('it signs in for itself and asks for what it needs: to read; and for the same each time where it also writes', async () => {
    const { clientId, credential } = APP()
    const found = await checkConnection(sessionOf(configOf(['ENG'], { credential: 'secret', clientId }), credential))
    expect(found).toMatchObject({ problem: null, missingRights: [], excessRights: [], places: [{ ref: 'ENG', access: 'read' }] })
    expect(found.accountAddress).toBeUndefined()
    await checkConnection(sessionOf(configOf(['ENG'], { credential: 'secret', clientId, writerClientId: clientId }), credential))
    await checkConnection(sessionOf(configOf(['ENG'], { credential: 'secret', clientId, writerClientId: 'another' }), credential))
    expect(asked.map((a) => a.scope)).toEqual(['read', LINEAR_WRITER_SCOPES.join(','), 'read'])
    expect(new Set(server.seen.map((r) => r.signIn))).toEqual(new Set(['none', 'bearer']))
  })

  test('a wrong secret, an app that may not sign in for itself, and one that nobody may give an issue to', async () => {
    const { clientId, credential } = APP()
    const tries = (secret: string, more: Partial<ConnectionConfig> = {}) => problem(() => checkConnection(sessionOf(configOf(['ENG'], { credential: 'secret', clientId, ...more }), { secret })))
    expect(await tries('wrong')).toBe('credential_refused')
    linear.appSignsIn(false)
    expect(await tries(credential.secret)).toBe('client_credentials_off')
    linear.appSignsIn(true)
    asked = []
    server.fail({ path: '/oauth/token' }, { kind: 'status', status: 400, body: { error: 'invalid_scope', error_description: 'The scope is not allowed.' } })
    expect(await tries(credential.secret, { writerClientId: clientId })).toBe('none')
    expect(asked.map((a) => a.scope)).toEqual([LINEAR_WRITER_SCOPES.join(','), 'read,write'])
  })
})
