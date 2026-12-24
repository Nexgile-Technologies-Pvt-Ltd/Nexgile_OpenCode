/**
 * A source's page lists the tools of its server (`sources:getMcpTools`). When the server refuses the sign-in, or it
 * ran out and cannot be renewed, the source needs a new one: the page offers it, instead of "Connected" above
 * "Failed to load tools". The MCP server is a small one on 127.0.0.1.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getSourceCredentialManager, loadSource, saveSourceConfig, type FolderSourceConfig } from '@nexgile/shared/sources'
import { registerSourcesHandlers } from '../sources'

type ToolsAnswer = { success: boolean; error?: string; tools?: Array<{ name: string }> }

const WORKSPACE = 'ws-source-tools'
const NEEDS_SIGN_IN = 'Source requires authentication'
let root = ''
let mcp: ReturnType<typeof Bun.serve>
let getTools: (ctx: unknown, workspaceId: string, slug: string) => Promise<ToolsAnswer>
/** The tokens the server takes, and what it answers instead of 401 when it is out of order. */
const accepted = new Set<string>()
let broken = false

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'source-tools-'))
  const config = loadStoredConfig() ?? { workspaces: [], activeWorkspaceId: null, activeSessionId: null }
  saveConfig({ ...config, workspaces: [...config.workspaces, { id: WORKSPACE, name: 'Source tools', slug: WORKSPACE, rootPath: root, createdAt: Date.now() }] } as never)
  mcp = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (broken) return new Response('out of order', { status: 500 })
      if (!accepted.has((request.headers.get('authorization') ?? '').replace('Bearer ', ''))) {
        return Response.json({ error: 'invalid_token', error_description: 'The access token is unknown' }, { status: 401 })
      }
      if (request.method !== 'POST') return new Response(null, { status: 405 })
      const message = (await request.json()) as { id?: number; method: string; params?: { protocolVersion?: string } }
      if (message.id === undefined) return new Response(null, { status: 202 })
      const result = message.method === 'initialize'
        ? { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'handbook', version: '1' } }
        : { tools: [{ name: 'read_page', description: 'Reads a page', inputSchema: { type: 'object' } }] }
      return Response.json({ jsonrpc: '2.0', id: message.id, result })
    },
  })
  const logger = { info() {}, warn() {}, error() {}, debug() {} }
  registerSourcesHandlers(
    { handle: (channel: string, handler: never) => { if (channel === RPC_CHANNELS.sources.GET_MCP_TOOLS) getTools = handler } } as never,
    { platform: { logger } } as never,
  )
})

beforeEach(() => {
  accepted.clear()
  broken = false
})

afterAll(() => {
  void mcp?.stop(true)
  rmSync(root, { recursive: true, force: true })
})

async function signedIn(slug: string, token: { value: string; expiresAt?: number }): Promise<void> {
  const config: FolderSourceConfig = {
    id: slug, name: slug, slug, enabled: true, provider: 'custom', type: 'mcp', isAuthenticated: true, connectionStatus: 'connected',
    mcp: { transport: 'http', url: `http://127.0.0.1:${mcp.port}/mcp`, authType: 'oauth' },
  } as FolderSourceConfig
  saveSourceConfig(root, config)
  await getSourceCredentialManager().save(loadSource(root, slug)!, token)
}

const stateOf = (slug: string) => {
  const { isAuthenticated, connectionStatus } = loadSource(root, slug)!.config
  return { isAuthenticated, connectionStatus }
}

describe('the tools of a source one signed in to', () => {
  it('are listed while the server takes the sign-in', async () => {
    accepted.add('good')
    await signedIn('handbook-good', { value: 'good' })
    const answer = await getTools({}, WORKSPACE, 'handbook-good')
    expect(answer.tools?.map((tool) => tool.name)).toEqual(['read_page'])
    expect(stateOf('handbook-good')).toEqual({ isAuthenticated: true, connectionStatus: 'connected' })
  })

  it('need a new sign-in once the server refuses this one, although it did not run out', async () => {
    await signedIn('handbook-refused', { value: 'forgotten', expiresAt: Date.now() + 3_600_000 })
    expect(await getTools({}, WORKSPACE, 'handbook-refused')).toEqual({ success: false, error: NEEDS_SIGN_IN })
    expect(stateOf('handbook-refused')).toEqual({ isAuthenticated: false, connectionStatus: 'needs_auth' })
  })

  it('keep the sign-in when the server is only out of order', async () => {
    broken = true
    await signedIn('handbook-broken', { value: 'good' })
    const answer = await getTools({}, WORKSPACE, 'handbook-broken')
    expect(answer.success).toBe(false)
    expect(answer.error).not.toBe(NEEDS_SIGN_IN)
    expect(stateOf('handbook-broken')).toEqual({ isAuthenticated: true, connectionStatus: 'connected' })
  })
})
