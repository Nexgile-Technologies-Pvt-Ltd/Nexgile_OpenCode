/**
 * A source's page lists the tools of its server (`sources:getMcpTools`). When the server refuses the sign-in, or it
 * ran out and cannot be renewed, the source needs a new one: the page offers it, instead of "Connected" above
 * "Failed to load tools". The MCP server is a small one on 127.0.0.1.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'
import { ensureDefaultPermissions, permissionsConfigCache, shouldAllowToolInMode } from '@nexgile/shared/agent'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { NO_SIGN_IN_FOUND, summariseServerError } from '@nexgile/shared/mcp-config/server-error'
import { RPC_CHANNELS, type SourceTestOutcome } from '@nexgile/shared/protocol'
import { setBundledAssetsRoot } from '@nexgile/shared/utils'
import { getSourceCredentialManager, loadSource, saveSourceConfig, type FolderSourceConfig } from '@nexgile/shared/sources'
import { OwnSignInRefusal, setOwnSignIns } from '@nexgile/shared/sources/own-sign-ins'
import { clearSourceFailure } from '../../../sources/test-source'
import { registerSourcesHandlers } from '../sources'

type ToolsAnswer = { success: boolean; error?: string; tools?: Array<{ name: string; allowed?: boolean }> }

const WORKSPACE = 'ws-source-tools'
const NEEDS_SIGN_IN = 'Source requires authentication'
let root = ''
let mcp: ReturnType<typeof Bun.serve>
let getTools: (ctx: unknown, workspaceId: string, slug: string) => Promise<ToolsAnswer>
let testSource: (ctx: unknown, workspaceId: string, slug: string) => Promise<SourceTestOutcome>
/** The tokens the server takes, and what it answers instead of 401 when it is out of order. */
const accepted = new Set<string>()
let broken = false
/** The network rules refuse the address: a proxy answers in the server's place. */
let refusedByRules = false
/** Whether the server publishes where one signs in to it, and the headers of the last request to its MCP address. */
let offersSignIn = false
let lastHeaders = new Headers()
let toolNames = ['read_page']

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'source-tools-'))
  const config = loadStoredConfig() ?? { workspaces: [], activeWorkspaceId: null, activeSessionId: null }
  saveConfig({ ...config, workspaces: [...config.workspaces, { id: WORKSPACE, name: 'Source tools', slug: WORKSPACE, rootPath: root, createdAt: Date.now() }] } as never)
  mcp = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, origin } = new URL(request.url)
      if (pathname.startsWith('/.well-known/')) {
        return offersSignIn && pathname === '/.well-known/oauth-authorization-server'
          ? Response.json({ authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token` })
          : new Response(null, { status: 404 })
      }
      lastHeaders = request.headers
      if (broken) return new Response('out of order', { status: 500 })
      if (refusedByRules) return new Response('Blocked by the Nexgile sandbox network policy: this host is not on the allow-list.\n', { status: 403 })
      if (!accepted.has((request.headers.get('authorization') ?? '').replace('Bearer ', ''))) {
        return Response.json({ error: 'invalid_token', error_description: 'The access token is unknown' }, { status: 401 })
      }
      if (request.method !== 'POST') return new Response(null, { status: 405 })
      const message = (await request.json()) as { id?: number; method: string; params?: { protocolVersion?: string } }
      if (message.id === undefined) return new Response(null, { status: 202 })
      const result = message.method === 'initialize'
        ? { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'handbook', version: '1' } }
        : { tools: [...toolNames].map(name => ({ name, description: name, inputSchema: { type: 'object' } })) }
      return Response.json({ jsonrpc: '2.0', id: message.id, result })
    },
  })
  const logger = { info() {}, warn() {}, error() {}, debug() {} }
  registerSourcesHandlers(
    {
      handle: (channel: string, handler: never) => {
        if (channel === RPC_CHANNELS.sources.GET_MCP_TOOLS) getTools = handler
        if (channel === RPC_CHANNELS.sources.TEST) testSource = handler
      },
    } as never,
    { platform: { logger } } as never,
  )
})

beforeEach(() => {
  accepted.clear()
  broken = false
  refusedByRules = false
  offersSignIn = false
  toolNames = ['read_page']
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

  it('say of each one whether a chat asks before it runs, by the rule the chats go by (#1115)', async () => {
    // The app's default rules, which it installs when it starts
    setBundledAssetsRoot(AGENT_RESOURCES_ROOT)
    ensureDefaultPermissions()
    setBundledAssetsRoot('')
    permissionsConfigCache.clear()
    accepted.add('good')
    toolNames = ['search', 'list_runbooks', 'delete_runbook', 'research_and_publish']
    await signedIn('handbook-access', { value: 'good' })
    const { tools = [] } = await getTools({}, WORKSPACE, 'handbook-access')
    const permissionsContext = { workspaceRootPath: root, activeSourceSlugs: ['handbook-access'] }
    // What Plan mode lets run is what no other mode asks about
    const runs = (name: string) => shouldAllowToolInMode(`mcp__handbook-access__${name}`, {}, 'safe', { permissionsContext }).allowed
    expect(tools.map(tool => [tool.name, tool.allowed])).toEqual(toolNames.map(name => [name, runs(name)]))
    expect(tools.filter(tool => tool.allowed).map(tool => tool.name)).toEqual(['search', 'list_runbooks'])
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

describe('the tools of a server that an mcp.json declares', () => {
  const declared = (slug: string, own: Partial<NonNullable<FolderSourceConfig['mcp']>> = {}) => saveSourceConfig(root, {
    id: slug, name: slug, slug, enabled: true, provider: 'mcp.json', type: 'mcp', mcpJson: { scope: 'workspace', name: slug },
    mcp: { transport: 'http', url: `http://127.0.0.1:${mcp.port}/mcp`, ...own },
  } as FolderSourceConfig)

  it('are not said to need a new sign-in when the network rules refuse the address (#1116)', async () => {
    refusedByRules = true
    declared('handbook-blocked')
    const answer = await getTools({}, WORKSPACE, 'handbook-blocked')
    expect(answer.success).toBe(false)
    expect(summariseServerError(answer.error)?.key).toBe('blockedByPolicy')
  })

  it('need a sign-in when the server refuses and offers one: the page shows Sign in, not “Connected”', async () => {
    offersSignIn = true
    declared('declared-oauth')
    expect(await getTools({}, WORKSPACE, 'declared-oauth')).toEqual({ success: false, error: NEEDS_SIGN_IN })
    expect(stateOf('declared-oauth')).toEqual({ isAuthenticated: false, connectionStatus: 'needs_auth' })
    expect(loadSource(root, 'declared-oauth')!.config.mcp?.authType).toBe('oauth')
  })

  it('are said to want a key when it offers none, and come with the key its file gives', async () => {
    declared('declared-key')
    const answer = await getTools({}, WORKSPACE, 'declared-key')
    expect(answer.error).toContain('HTTP 401')
    expect(answer.error).toContain(NO_SIGN_IN_FOUND)

    accepted.add('from-the-file')
    declared('declared-key', { headers: { Authorization: 'Bearer from-the-file', 'X-Shop': 'jade' } })
    expect((await getTools({}, WORKSPACE, 'declared-key')).tools?.map((tool) => tool.name)).toEqual(['read_page'])
    expect(lastHeaders.get('x-shop')).toBe('jade')
  })

  it('never get a token that was kept for another server of the same name', async () => {
    accepted.add('of-another-server')
    await signedIn('declared-again', { value: 'of-another-server' })
    declared('declared-again', { authType: 'oauth' })
    expect(await getTools({}, WORKSPACE, 'declared-again')).toEqual({ success: false, error: NEEDS_SIGN_IN })
    declared('declared-again')
    expect((await getTools({}, WORKSPACE, 'declared-again')).success).toBe(false)
    expect(lastHeaders.get('authorization')).toBeNull()
  })
})

describe('"Test now" of a source that could not connect once (#1235)', () => {
  const failed = (slug: string, more: Partial<FolderSourceConfig>): void => saveSourceConfig(root, {
    id: slug, name: slug, slug, enabled: true, provider: 'custom', connectionStatus: 'failed', lastTestedAt: 1,
    connectionError: 'The organisation\'s network does not allow handbook.test', ...more,
  } as FolderSourceConfig)
  const configOf = (slug: string) => loadSource(root, slug)!.config

  it('asks the server again, and the old error goes away once it answers', async () => {
    accepted.add('good')
    failed('handbook-again', { type: 'mcp', isAuthenticated: true, mcp: { transport: 'http', url: `http://127.0.0.1:${mcp.port}/mcp`, authType: 'bearer' } })
    await getSourceCredentialManager().save(loadSource(root, 'handbook-again')!, { value: 'good' })
    // What the page showed for ever: the stored failure, without asking
    expect((await getTools({}, WORKSPACE, 'handbook-again')).error).toContain('does not allow handbook.test')

    expect(await testSource({}, WORKSPACE, 'handbook-again')).toEqual({ status: 'connected' })
    expect(configOf('handbook-again').connectionStatus).toBe('connected')
    expect(configOf('handbook-again').connectionError).toBeUndefined()
    expect(configOf('handbook-again').lastTestedAt).toBeGreaterThan(1)
    expect((await getTools({}, WORKSPACE, 'handbook-again')).tools?.map(tool => tool.name)).toEqual(['read_page'])
  })

  it('stores the new reason of a folder that is still not there, and never switches a source on', async () => {
    const path = join(root, 'handbook-folder')
    failed('notes', { type: 'local', enabled: false, local: { path } })
    const before = await testSource({}, WORKSPACE, 'notes')
    expect(before.status).toBe('failed')
    expect(before.error).toBeTruthy()
    expect(configOf('notes').connectionError).toBe(before.error!)

    mkdirSync(path)
    expect(await testSource({}, WORKSPACE, 'notes')).toEqual({ status: 'connected' })
    expect(configOf('notes')).toMatchObject({ connectionStatus: 'connected', enabled: false })
  })

  it('names the address where nobody answers, not the words of the proxy before it', async () => {
    failed('plant', { type: 'api', isAuthenticated: true, api: { baseUrl: 'https://plant.alpine.test/api/', authType: 'bearer' } })
    await getSourceCredentialManager().save(loadSource(root, 'plant')!, { value: 'good' })
    const real = globalThis.fetch
    globalThis.fetch = (async () => { throw new Error('Proxy refused to open a tunnel: 502 Bad Gateway') }) as unknown as typeof fetch
    try {
      const error = 'Nexgile could not reach plant.alpine.test. Check the address, or try again later.'
      expect(await testSource({}, WORKSPACE, 'plant')).toEqual({ status: 'failed', error })
      expect(configOf('plant').connectionError).toBe(error)
    } finally {
      globalThis.fetch = real
    }
  })

  it('says so when the source was deleted meanwhile', async () => {
    expect(await testSource({}, WORKSPACE, 'gone')).toEqual({ status: 'failed', error: 'This source no longer exists.' })
  })

  it('a server that a chat reached is no longer failed; one that asks for a sign-in keeps asking', async () => {
    failed('reached', { type: 'mcp', mcp: { transport: 'http', url: 'http://127.0.0.1:1/mcp', authType: 'none' } })
    clearSourceFailure(root, 'reached')
    expect(configOf('reached')).toMatchObject({ connectionStatus: 'connected' })
    expect(configOf('reached').connectionError).toBeUndefined()

    failed('asks', { type: 'mcp', connectionStatus: 'needs_auth', mcp: { transport: 'http', url: 'http://127.0.0.1:1/mcp', authType: 'oauth' } })
    clearSourceFailure(root, 'asks')
    expect(configOf('asks').connectionStatus).toBe('needs_auth')
  })
})

describe('a source that each person signs in to themselves (CTL-7)', () => {
  const by = (sub: string) => ({ principal: { kind: 'person', sub, name: sub, role: 'viewer' } })
  const signedInThere = new Set<string>()
  beforeEach(() => {
    signedInThere.clear()
    setOwnSignIns({
      ruleOf: ({ config }) => (config.slug === 'desk' ? { id: 'desk-id', slug: 'desk', name: 'Desk', mode: 'own', isKey: false, address: config.mcp!.url! } : null),
      signInsOf: async (who, rules) => new Map(rules.map(rule => [rule.id, who.kind === 'person' ? (signedInThere.has(who.id) ? { state: 'signed_in', person: who.id, signIn: '1' } : { state: 'needed', person: who.id }) : { state: 'nobody' }])),
      call: async (who, rule, call) => {
        if (who.kind !== 'person') throw new OwnSignInRefusal('nobody', 'nobody')
        return fetch(rule.address, { method: call.method, headers: { ...call.headers, authorization: `Bearer ${who.id}` }, ...(call.body === undefined ? {} : { body: call.body }) })
      },
    })
    accepted.add('mia')
    saveSourceConfig(root, { id: 'desk', name: 'Desk', slug: 'desk', enabled: true, provider: 'custom', type: 'mcp', isAuthenticated: false, connectionStatus: 'failed', connectionError: 'Refused', mcp: { transport: 'http', url: `http://127.0.0.1:${mcp.port}/mcp`, authType: 'oauth' } } as FolderSourceConfig)
  })
  afterAll(() => setOwnSignIns(null))

  it('lists the tools and is tested with the account of whoever looks, and asks everybody else to sign in', async () => {
    signedInThere.add('mia')
    expect((await getTools(by('mia'), WORKSPACE, 'desk')).tools?.map(tool => tool.name)).toEqual(['read_page'])
    expect(await getTools(by('eddie'), WORKSPACE, 'desk')).toEqual({ success: false, error: NEEDS_SIGN_IN })
    expect(await testSource(by('eddie'), WORKSPACE, 'desk')).toEqual({ status: 'needs_auth' })
    expect(await testSource(by('mia'), WORKSPACE, 'desk')).toEqual({ status: 'connected' })
    // a call of the platform is nobody's
    expect((await getTools({}, WORKSPACE, 'desk')).success).toBe(false)
  })
})
