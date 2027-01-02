/** LST: the key of an MCP server is replaced, or its sign-in renewed, while an agent has a connection with the one before (`newest-key.ts`). */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StoredCredential } from '@nexgile/shared/credentials'
import { McpClientPool } from '@nexgile/shared/mcp'
import { getSourceCredentialManager, loadSource, saveSourceConfig, type FolderSourceConfig, type LoadedSource } from '@nexgile/shared/sources'
import { buildServersFromSources } from './build-servers'
import { fetchWithNewestKey } from './newest-key'

describe('a key that is replaced while an agent works', () => {
  const credentials = getSourceCredentialManager()
  const { load, save, refresh } = credentials
  let root: string
  let pool: McpClientPool
  let server: ReturnType<typeof Bun.serve>
  let takes: string
  let status: number
  /** Each call of a tool, by the key it came with. */
  let calls: string[]
  let connections: number
  let kept: StoredCredential | null
  let renewals: number

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'newest-key-'))
    takes = 'old'
    status = 401
    calls = []
    connections = 0
    renewals = 0
    kept = { value: 'old' }
    server = Bun.serve({
      port: 0,
      async fetch(request) {
        if (request.method !== 'POST') return new Response(null, { status: 405 })
        const { id, method, params } = await request.json() as { id?: number; method: string; params?: { protocolVersion?: string } }
        const key = request.headers.get('x-key') ?? request.headers.get('authorization')?.slice('Bearer '.length) ?? 'none'
        if (method === 'tools/call') calls.push(key)
        if (key !== takes) return new Response('That key is not known here', { status })
        if (id === undefined) return new Response(null, { status: 202 })
        if (method === 'initialize') connections++
        return Response.json({ jsonrpc: '2.0', id, result: method === 'initialize' ? { protocolVersion: params!.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'tickets', version: '1' } }
          : method === 'tools/list' ? { tools: [{ name: 'read', inputSchema: { type: 'object' } }] } : { content: [{ type: 'text', text: `read with ${key}` }] } })
      },
    })
    pool = new McpClientPool()
    credentials.load = async () => kept
    credentials.save = async (_source, credential) => { kept = credential }
    credentials.refresh = async () => { renewals++; kept = { value: takes, refreshToken: 'again', expiresAt: Date.now() + 3_600_000 }; return takes }
  })
  afterEach(async () => {
    await pool.disconnectAll()
    Object.assign(credentials, { load, save, refresh })
    server.stop(true)
    rmSync(root, { recursive: true, force: true })
  })

  const sourceWith = (mcp: Record<string, unknown>): LoadedSource => {
    saveSourceConfig(root, { id: 'id-tickets', slug: 'tickets', name: 'Tickets', enabled: true, provider: 'x', type: 'mcp', createdAt: 1, updatedAt: 1, isAuthenticated: true, mcp: { transport: 'http', url: `${server.url.origin}/mcp`, ...mcp } } as unknown as FolderSourceConfig)
    return loadSource(root, 'tickets')!
  }
  /** The turn begins. */
  const begin = async (source: LoadedSource) => pool.sync((await buildServersFromSources([source])).mcpServers)
  const read = async () => {
    const { content, isError } = await pool.callTool('mcp__tickets__read', {})
    return `${isError ? 'no: ' : ''}${typeof content === 'string' ? content : JSON.stringify(content)}`
  }

  it('the next call has it, over the same connection, and the one after asks with it at once', async () => {
    await begin(sourceWith({ authType: 'bearer' }))
    expect(await read()).toBe('read with old')
    takes = 'new'
    kept = { value: 'new' }
    expect([await read(), await read()]).toEqual(['read with new', 'read with new'])
    expect(calls).toEqual(['old', 'old', 'new', 'new'])
    expect(connections).toBe(1)
  })

  it('also where the key has a header of its own, and the server answers 403', async () => {
    status = 403
    kept = { value: JSON.stringify({ 'X-Key': 'old' }) }
    await begin(sourceWith({ authType: 'none', headerNames: ['X-Key'] }))
    takes = 'new'
    kept = { value: JSON.stringify({ 'X-Key': 'new' }) }
    expect(await read()).toBe('read with new')
  })

  it('without another key the agent hears what the server said, asked once', async () => {
    await begin(sourceWith({ authType: 'bearer' }))
    takes = 'new'
    expect(await read()).toStartWith('no: ')
    expect(calls).toEqual(['old'])
    kept = null
    expect(await read()).toStartWith('no: ')
    expect(calls).toEqual(['old', 'old'])
  })

  it('no key goes to an address that the source has only since then, and none of a source that is gone', async () => {
    const source = sourceWith({ authType: 'bearer' })
    await begin(source)
    takes = 'new'
    kept = { value: 'new' }
    saveSourceConfig(root, { ...source.config, mcp: { ...source.config.mcp, url: `${server.url.origin}/another` } } as FolderSourceConfig)
    expect(await read()).toStartWith('no: ')
    rmSync(join(root, 'sources'), { recursive: true, force: true })
    expect(await read()).toStartWith('no: ')
    expect(calls).toEqual(['old', 'old'])
  })

  it('a sign-in that ran out in the middle of a long answer is renewed once, for all calls that wait for it', async () => {
    kept = { value: 'old', refreshToken: 'again', expiresAt: Date.now() + 3_600_000 }
    await begin(sourceWith({ authType: 'oauth' }))
    takes = 'renewed'
    kept = { ...kept, expiresAt: Date.now() - 1 }
    expect(await Promise.all([read(), read(), read()])).toEqual(['read with renewed', 'read with renewed', 'read with renewed'])
    expect(renewals).toBe(1)
  })

  it('a sign-in that the server took back before its time is renewed; not again and again where it refuses each of them', async () => {
    kept = { value: 'old', refreshToken: 'again', expiresAt: Date.now() + 3_600_000 }
    await begin(sourceWith({ authType: 'oauth' }))
    takes = 'renewed'
    expect(await read()).toBe('read with renewed')
    takes = 'nobody has this one'
    for (let i = 0; i < 3; i++) expect(await read()).toStartWith('no: ')
    expect(renewals).toBe(1)
  })
})

describe('fetchWithNewestKey', () => {
  it('sends the same request again: its method, its body and its other headers', async () => {
    const sent: unknown[] = []
    const send = (async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers)
      sent.push([url, init.method, init.body, headers.get('mcp-session-id'), headers.get('authorization')])
      return new Response('x', { status: headers.get('authorization') === 'new' ? 200 : 401 })
    }) as unknown as typeof fetch
    const ask = fetchWithNewestKey({ used: { Authorization: 'old' }, now: async () => ({ Authorization: 'new' }), send })
    expect((await ask('https://mcp.example.test/mcp', { method: 'POST', body: '{"id":1}', headers: { Authorization: 'old', 'mcp-session-id': 's' } })).status).toBe(200)
    expect(sent).toEqual(['old', 'new'].map(key => ['https://mcp.example.test/mcp', 'POST', '{"id":1}', 's', key]))
  })

  it('a look that fails leaves the answer of the server as it is', async () => {
    const ask = fetchWithNewestKey({ used: {}, now: async () => { throw new Error('the store is locked') }, send: (async () => new Response('who are you', { status: 401 })) as unknown as typeof fetch })
    const answer = await ask('https://mcp.example.test/mcp')
    expect([answer.status, await answer.text()]).toEqual([401, 'who are you'])
  })
})
