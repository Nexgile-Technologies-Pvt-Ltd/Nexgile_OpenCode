/** The test of a connection to an MCP server (CNX-1, #2009). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { BY_HAND, type MadeUpServers, startFakeOAuthMcp } from '../../../../../../infra/dev/fake-oauth-mcp.ts'
import type { ConnectionTest } from '../../../contracts/index.ts'
import { createMcpConnector } from '../index.ts'
import { BOTH, openWorld, TOKEN, type WorldOptions } from './world.ts'

const ONE = { areaId: 'finance', connection: 'tools', forPerson: null }
const states = ({ ok, steps }: ConnectionTest) => [ok, ...steps.map(({ state, code }) => (code === undefined ? state : `${state} ${code}`))]

describe.each([...BOTH])('protocol %s', (protocol) => {
  const open = ({ server }: Awaited<ReturnType<typeof openWorld>>) => void (server.signIn = null)
  const at = async (options: WorldOptions, change: (it: Awaited<ReturnType<typeof openWorld>>) => void = () => {}) => {
    const it = await openWorld({ protocol, ...options })
    change(it)
    const result = await it.connector.test(ONE)
    await it.close()
    return result
  }

  test('what it offers, and that the secret is right', async () => {
    const result = await at({})
    expect([states(result), result.steps[3]]).toEqual([[true, 'yes', 'not_tested', 'yes', 'yes', 'not_tested'], { question: 'can_read', state: 'yes', message: 'It offers 2 tools, no texts and no prompts.', count: 2 }])
  })
  test('another secret, and the one before', async () => {
    const result = await at({}, ({ connection }) => Object.assign(connection, { secret: 'wrong-MARKER', old: { value: TOKEN, used() { throw new Error('A test uses up nothing') } } }))
    expect([states(result), result.old, JSON.stringify(result).includes('MARKER')]).toEqual([[false, 'yes', 'not_tested', 'no sign_in_needed', 'not_tested', 'not_tested'], { works: true, until: null }, false])
  })
  test('a server that lets everybody in says nothing about the secret', async () => {
    expect(states(await at({}, open))).toEqual([true, 'yes', 'not_tested', 'not_tested not_proven', 'yes', 'not_tested'])
    expect(states(await at({ settings: { sign_in: 'none' } }, (it) => { open(it); it.connection.secret = null }))).toEqual([true, 'yes', 'not_tested', 'yes', 'yes', 'not_tested'])
  })
  test('a server that wants a sign-in, and settings that say it needs none', async () => {
    const result = await at({ settings: { sign_in: 'none' } }, ({ connection }) => { connection.secret = null })
    expect([states(result), result.steps[2]!.message]).toEqual([[false, 'yes', 'not_tested', 'no sign_in_needed', 'not_tested', 'not_tested'], 'The server wants a sign-in, and the settings say that it needs none.'])
  })
  test('a server without any tool, and settings that allow one that is not there', async () => {
    expect(states(await at({ tools: [] }))).toEqual([false, 'yes', 'not_tested', 'yes', 'no nothing_offered', 'not_tested'])
    expect((await at({ settings: { allow: { tools: ['get_record', 'drop_record'], texts: [], prompts: ['tone'] } } })).warnings).toEqual(['The settings allow the tool "drop_record", and the server does not offer it.', 'The settings allow the prompt "tone", and the server does not offer it.'])
  })
})

describe('at a server whose program gets a token first', () => {
  let servers: MadeUpServers
  let close: () => Promise<void>
  beforeAll(async () => {
    ;({ servers, close } = await startFakeOAuthMcp({ port: 0 }))
  })
  afterAll(() => close())

  test('the service that gives the tokens takes the secret, or not. A token that others have got proves nothing', async () => {
    const { url, signIn } = servers.of('warehouse')
    const connection = { settings: { url, sign_in: { oauth: { token_url: `${signIn!.issuer}/token`, client_id: BY_HAND.clientId, scope: 'stock', resource: url } } }, secret: BY_HAND.clientSecret as string }
    const connector = createMcpConnector({ connectionOf: async () => ({ ...connection }) })
    expect(states(await connector.test(ONE))).toEqual([true, 'yes', 'not_tested', 'yes', 'yes', 'not_tested'])
    expect(states(await connector.test(ONE))[0]).toBe(true)
    expect(signIn!.counts.tokens).toBe(2)
    connection.secret = 'not right'
    expect(states(await connector.test(ONE))).toEqual([false, 'yes', 'not_tested', 'no sign_in_needed', 'not_tested', 'not_tested'])
    await connector.close()
  })
})
