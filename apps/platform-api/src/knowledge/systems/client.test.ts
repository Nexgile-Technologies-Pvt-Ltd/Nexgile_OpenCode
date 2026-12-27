/**
 * Asking a system with an MCP server, against a made-up one that speaks the protocol with the SDK's own server
 * (`test/fakes/fake-mcp.ts`): what it can do, what an answer becomes, and what each failure is called.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createFakeMcp, type FakeMcp } from '../../../test/fakes/fake-mcp.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { checkConnection } from '../connections/check.ts'
import { type ConnectionConfig, type ConnectionCredential, ConnectionProblem, mcpAddressOf } from '../connections/kinds.ts'
import { openSession } from '../connections/session.ts'
import { doesOf, toolsOf, useTool } from './client.ts'

const HOST = 'policies.fabrikam.test'
const TOKEN = 'made-up-policy-token'
let library: FakeMcp
let server: SourceServer
let net: FakeNetwork

const session = (credential: ConnectionCredential = { token: TOKEN }, address = library.url) => {
  const config: ConnectionConfig = { credential: 'open' in credential ? 'open' : 'token', address, places: [] }
  return openSession('mcp', config, credential, { version: '1.2.3', now: Date.now, rules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 2000 } })
}
const soon = () => AbortSignal.timeout(5000)
async function problem(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
  } catch (err) {
    if (err instanceof ConnectionProblem) return `${err.code}: ${err.message}`
    throw err
  }
  return 'none'
}

beforeAll(async () => {
  server = await serveSources([{ answersFor: (h) => library.answersFor(h), handle: (r) => library.handle(r), failure: (s, r) => library.failure(s, r) }])
  net = createFakeNetwork()
  net.route(HOST, { addresses: ['93.184.215.14'], port: server.port })
})
afterAll(() => server?.stop())
beforeEach(() => {
  library = createFakeMcp({ host: HOST, tokens: [TOKEN] })
  server.clearFaults()
  server.forget()
  net.calls.length = 0
})

describe('what a system can do', () => {
  test('its tools in its own order, each with what it says of itself', async () => {
    const tools = await toolsOf(session(), soon())
    expect(tools.map((t) => [t.name, t.title, t.does])).toEqual([
      ['search', 'Search policies', 'reads'],
      ['read_document', 'Read a policy', 'reads'],
      ['change_document', 'Change a policy', 'writes'],
      ['latest_changes', null, 'unsaid'],
    ])
    expect(tools[0]!.inputSchema).toMatchObject({ type: 'object', properties: { query: { type: 'string' } }, required: ['query'] })
  })

  test('the same from a server that answers with JSON', async () => {
    library.json = true
    expect((await toolsOf(session(), soon())).map((t) => t.name)).toEqual(['search', 'read_document', 'change_document', 'latest_changes'])
  })

  test('a tool that says that it destroys writes, whatever else is missing; one that says nothing is not taken for reading', () => {
    expect(doesOf({ annotations: { destructiveHint: true } })).toBe('writes')
    expect(doesOf({ annotations: { readOnlyHint: false, destructiveHint: false } })).toBe('writes')
    expect(doesOf({ annotations: { idempotentHint: true } })).toBe('unsaid')
    expect(doesOf({})).toBe('unsaid')
  })

  test('the check of a connection answers them', async () => {
    const found = await checkConnection(session())
    expect({ problem: found.problem, places: found.places, tools: found.tools?.length }).toEqual({ problem: null, places: [], tools: 4 })
  })

  test('a server without a tool has none', async () => {
    library.tools.clear()
    expect(await toolsOf(session(), soon())).toEqual([])
  })
})

describe('using a tool', () => {
  test('goes out with the token of the connection, and its text comes back', async () => {
    const answer = await useTool(session(), soon(), 'search', { query: 'payment' })
    expect(answer).toEqual({ text: `POL-20 Payment approvals\nhttps://${HOST}/policies/POL-20`, refused: false, leftOut: 0 })
    expect(library.calls).toEqual([{ tool: 'search', arguments: { query: 'payment' }, token: TOKEN }])
    expect([...new Set(net.calls)]).toEqual([library.url])
  })

  test('with the token in a header of its own, or with none', async () => {
    library.header = 'x-api-key'
    expect((await useTool(session({ token: TOKEN, header: 'X-Api-Key' }), soon(), 'latest_changes', {})).text).toBe('POL-12 changed last.')
    library.tokens = null
    library.header = 'authorization'
    expect((await useTool(session({ open: true }), soon(), 'latest_changes', {})).text).toBe('POL-12 changed last.')
    expect(library.calls.map((c) => c.token)).toEqual([TOKEN, null])
  })

  test('what is no text is left out and counted; a file that is text is read', async () => {
    library.next = {
      blocks: [
        { type: 'text', text: 'First' },
        { type: 'image', data: 'AAAA', mimeType: 'image/png' },
        { type: 'resource', resource: { uri: 'policy://12', text: 'The policy' } },
        { type: 'resource_link', uri: 'https://policies.fabrikam.test/policies/POL-12', name: 'POL-12' },
      ],
    }
    expect(await useTool(session(), soon(), 'search', { query: 'x' })).toEqual({ text: 'First\n\npolicy://12\nThe policy\n\nPOL-12\nhttps://policies.fabrikam.test/policies/POL-12', refused: false, leftOut: 1 })
  })

  test('its own refusal is an answer: a tool that failed, arguments that are wrong, a tool that is gone', async () => {
    library.next = { text: 'The index is being built.', isError: true }
    expect(await useTool(session(), soon(), 'search', { query: 'x' })).toEqual({ text: 'The index is being built.', refused: true, leftOut: 0 })
    const wrong = await useTool(session(), soon(), 'search', { words: 'x' })
    expect(wrong.refused).toBe(true)
    expect(wrong.text).toContain('query')
    library.tools.delete('search')
    const gone = await useTool(session(), soon(), 'search', { query: 'x' })
    expect(gone.refused).toBe(true)
    expect(gone.text).toContain('search')
  })
})

describe('what goes wrong', () => {
  test('the token is refused, or one is wanted', async () => {
    expect(await problem(() => toolsOf(session({ token: 'another' }), soon()))).toBe('credential_refused: The system refused the token.')
    expect(await problem(() => toolsOf(session({ open: true }), soon()))).toBe('credential_refused: The system wants a sign-in. Give it the token of an account that only reads.')
  })

  test('no MCP server is there: another path, a page', async () => {
    expect(await problem(() => toolsOf(session(undefined, `https://${HOST}/wiki`), soon()))).toStartWith('not_mcp: ')
    server.fail({ path: '/mcp', times: Infinity }, { kind: 'status', status: 200, headers: { 'content-type': 'text/html' }, body: '<html><body>Welcome</body></html>' })
    expect(await problem(() => toolsOf(session(), soon()))).toStartWith('not_mcp: ')
  })

  test('it does not answer in time', async () => {
    server.fail({ path: '/mcp', times: Infinity }, { kind: 'slow', ms: 1500 })
    expect(await problem(() => useTool(session(), AbortSignal.timeout(300), 'search', { query: 'x' }))).toStartWith('unreachable: ')
  })

  test('its address leads into a private network', async () => {
    net.route('inside.fabrikam.test', { addresses: ['10.0.0.7'], port: server.port })
    expect(await problem(() => toolsOf(session(undefined, 'https://inside.fabrikam.test/mcp'), soon()))).toStartWith('address_private: ')
    expect(await problem(() => toolsOf(session(undefined, 'https://127.0.0.1/mcp'), soon()))).toStartWith('address_private: ')
    expect(library.calls).toEqual([])
  })
})

describe('the address', () => {
  const read = (text: string) => {
    try {
      return mcpAddressOf(text)
    } catch (err) {
      return (err as ConnectionProblem).code
    }
  }
  test('is kept with its path; a secret in it is refused', () => {
    expect(read('policies.fabrikam.test/mcp')).toBe('https://policies.fabrikam.test/mcp')
    expect(read('https://policies.fabrikam.test/')).toBe('https://policies.fabrikam.test')
    expect(read('https://policies.fabrikam.test/v1/mcp/?space=legal')).toBe('https://policies.fabrikam.test/v1/mcp/?space=legal')
    for (const wrong of ['http://policies.fabrikam.test/mcp', 'https://anna:secret@policies.fabrikam.test/mcp', 'https://policies.fabrikam.test/mcp?api_key=123', 'https://policies.fabrikam.test/mcp?token=123', 'no address']) expect([wrong, read(wrong)]).toEqual([wrong, 'address_invalid'])
  })
})
