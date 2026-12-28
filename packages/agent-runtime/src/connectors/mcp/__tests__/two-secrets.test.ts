/** The secret of before that goes on beside a new one (CNX-1, #2009), at an MCP server that takes only what it knows. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { BY_HAND, type MadeUpServers, startFakeOAuthMcp } from '../../../../../../infra/dev/fake-oauth-mcp.ts'
import { readTool } from '@nexgile/agent-spec/mcp'
import type { ToolOutcome } from '../../../contracts/index.ts'
import type { OldSecret } from '../../../secrets/index.ts'
import { OLD_FIRST_MS } from '../../which-first.ts'
import { createMcpConnector, type McpConnection } from '../index.ts'
import { ADD, BOTH, GET, openWorld, TOKEN } from './world.ts'

const oldOf = (value: string): OldSecret & { uses: number } => ({ value, uses: 0, used() { this.uses++ } })
const nameOf = (outcome: ToolOutcome): string => (outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`)

describe.each([...BOTH])('a token of the program, protocol %s', (protocol) => {
  let ahead = 0
  const open = async (secret: string, old: OldSecret | null) => {
    ahead = 0
    const it = await openWorld({ protocol, connector: { now: () => new Date(Date.now() + ahead) } })
    Object.assign(it.connection, { secret, old })
    return it
  }
  const refusalsOf = (it: Awaited<ReturnType<typeof open>>) => it.server.asked.filter(({ headers }) => headers.authorization !== `Bearer ${TOKEN}`).length

  test('the server knows the new one: the old one is never shown', async () => {
    const old = oldOf('of last year')
    const it = await open(TOKEN, old)
    expect([nameOf(await it.connector.read(await it.call(GET, { id: 'r-1' }))), nameOf(await it.connector.write(await it.call(ADD, { id: 'r-2' }))), old.uses, refusalsOf(it)]).toEqual(['done', 'done', 0, 0])
    await it.close()
  })

  test('the server does not know the new one yet: a read, a write and the watch work with the old one, which then goes first for a while', async () => {
    const old = oldOf(TOKEN)
    const it = await open('of tomorrow', old)
    expect(nameOf(await it.connector.write(await it.call(ADD, { id: 'r-2' })))).toBe('done')
    expect([it.records.size, old.uses]).toEqual([2, 1])
    const refusals = refusalsOf(it)
    expect(nameOf(await it.connector.read(await it.call(GET, { id: 'r-2' })))).toBe('done')
    expect([refusalsOf(it), old.uses]).toEqual([refusals, 1])
    ahead = OLD_FIRST_MS + 1000
    expect(await it.connector.look('finance', 'tools')).toMatchObject({ ok: true })
    expect([refusalsOf(it) > refusals, old.uses]).toEqual([true, 2])
    // the server learns the new one and forgets the old one, while the old one goes first
    it.server.signIn = 'Bearer of tomorrow'
    expect([nameOf(await it.connector.read(await it.call(GET, { id: 'r-1' }))), old.uses]).toEqual(['done', 2])
    await it.close()
  })

  test('it knows none of the two: nothing happens, and nobody reads one of them', async () => {
    const it = await open('first-MARKER', oldOf('second-MARKER'))
    const outcomes = [await it.connector.write(await it.call(ADD, { id: 'r-2' })), await it.connector.read(await it.call(GET, { id: 'r-1' }))]
    expect([outcomes.map((outcome) => outcome.kind !== 'done' && outcome.code), it.records.size]).toEqual([['sign_in_needed', 'sign_in_needed'], 1])
    const look = await it.connector.look('finance', 'tools')
    expect(look).toMatchObject({ ok: false, code: 'sign_in_needed' })
    expect(JSON.stringify([outcomes, look])).not.toContain('MARKER')
    await it.close()
  })
})

describe('the secret of a client at a service for tokens', () => {
  let servers: MadeUpServers
  let close: () => Promise<void>
  beforeAll(async () => {
    ;({ servers, close } = await startFakeOAuthMcp({ port: 0 }))
  })
  afterAll(() => close())
  beforeEach(() => servers.reset())

  test('the service refuses the new one and gives a token for the old one', async () => {
    const { url, signIn, server } = servers.of('warehouse')
    const old = oldOf(BY_HAND.clientSecret)
    const connection: McpConnection = { settings: { url, sign_in: { oauth: { token_url: `${signIn!.issuer}/token`, client_id: BY_HAND.clientId, scope: 'stock', resource: url } } }, secret: 'of tomorrow', old }
    const connector = createMcpConnector({ connectionOf: async () => ({ ...connection }) })
    const tool = server.tools.find(({ name }) => name === 'part_stock')!
    const { digest } = (await readTool(tool))!
    const read = () => connector.read({ areaId: 'finance', connection: 'warehouse', operation: { tool: tool.name, digest }, input: { part: 'P-240' }, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000 })
    expect([nameOf(await read()), nameOf(await read()), old.uses, signIn!.counts.tokens]).toEqual(['done', 'done', 1, 1])
    // the token that it gave has ended at the server: a new one, still with the old secret
    signIn!.endTokens()
    expect([nameOf(await read()), signIn!.counts.tokens]).toEqual(['done', 2])
    connection.old = null
    expect(nameOf(await read())).toBe('not_sent sign_in_needed')
    await connector.close()
  })
})
