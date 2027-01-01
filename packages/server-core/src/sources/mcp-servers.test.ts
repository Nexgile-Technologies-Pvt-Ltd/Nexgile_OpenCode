/**
 * The MCP Servers page's service (MCP-04): row status and counts, Start / Retry, the cached
 * tool list ("Tools cached; starts on first use"), the row switch, Delete and Enable MCP Servers.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { getCredentialManager, type StoredCredential } from '@nexgile/shared/credentials'
import { setMcpServersEnabled } from '@nexgile/shared/config/storage'
import { syncMcpJsonSources, getWorkspaceMcpConfigPath } from '@nexgile/shared/mcp-config'
import { resetMcpServersEnabledCache, MCP_SERVERS_DISABLED_MESSAGE } from '@nexgile/shared/mcp-config/servers-enabled'
import { McpClientPool } from '@nexgile/shared/mcp'
import { loadSource, loadSourceConfig, saveSourceConfig } from '@nexgile/shared/sources'
import { loadRawSourcePermissions } from '@nexgile/shared/agent'
import { summariseServerError, isSignInError } from '@nexgile/shared/mcp-config/server-error'
import { McpServersService, signInOf } from './mcp-servers'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '../../../shared/src/mcp/__tests__/fixtures')
const CONFIG_FILE = join(CONFIG_DIR, 'config.json')

let tmp: string
let workspace: string
let service: McpServersService
let reloads: Array<string | null>
let savedConfig: string | null = null

beforeAll(() => {
  savedConfig = existsSync(CONFIG_FILE) ? readFileSync(CONFIG_FILE, 'utf-8') : null
})

afterAll(() => {
  if (savedConfig === null) rmSync(CONFIG_FILE, { force: true })
  else writeFileSync(CONFIG_FILE, savedConfig)
  resetMcpServersEnabledCache()
})

beforeEach(() => {
  // by its real path, as the service names a file: the temporary folder of a Mac is behind a link
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mcp-servers-svc-')))
  workspace = join(tmp, 'workspace')
  mkdirSync(workspace, { recursive: true })
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(CONFIG_FILE, JSON.stringify({ workspaces: [], activeWorkspaceId: null }))
  resetMcpServersEnabledCache()
  reloads = []
  service = new McpServersService({ reloadSessions: async (root) => { reloads.push(root) } })
  service.install()
})

afterEach(async () => {
  await service.dispose()
  rmSync(tmp, { recursive: true, force: true })
})

function writeWorkspaceMcp(servers: Record<string, unknown>): void {
  writeFileSync(getWorkspaceMcpConfigPath(workspace), JSON.stringify({ mcpServers: servers }, null, 2))
  syncMcpJsonSources(workspace, { userConfigPath: join(tmp, 'no-user-mcp.json') })
}

const docsServer = { command: 'node', args: [join(FIXTURES, 'mcp-server-resources.mjs')] }
const rowOf = (slug: string) => service.list(workspace, tmp).servers.find(s => s.slug === slug)!

describe('McpServersService', () => {
  it('lists a never-run server as not started, then Start lists its tools and prompts', async () => {
    writeWorkspaceMcp({ docs: docsServer })
    const before = rowOf('docs')
    expect(before).toMatchObject({ name: 'docs', origin: 'workspace', status: 'not-started', toolCount: 0, promptCount: 0, transport: 'stdio', enabled: true, deletable: true, readOnly: false })
    expect(before.originDetail).toBe(getWorkspaceMcpConfigPath(workspace))

    expect(await service.start(workspace, 'docs')).toEqual({ ok: true })
    expect(rowOf('docs')).toMatchObject({ status: 'connected', toolCount: 1, enabledToolCount: 1, promptCount: 1, sessionCount: 0 })
  }, 30_000)

  it('says which mcp.json cannot be read, so that a missing comma does not look like no servers at all', () => {
    expect(service.list(workspace, tmp).fileErrors).toEqual([])
    const folderFile = join(tmp, '.nexgile', 'mcp.json')
    mkdirSync(join(tmp, '.nexgile'), { recursive: true })
    writeFileSync(folderFile, '{ "mcpServers": {} } }')
    writeFileSync(getWorkspaceMcpConfigPath(workspace), '{ "mcpServers": { "empty": {} } }')
    const errors = service.list(workspace, tmp).fileErrors ?? []
    expect(errors).toHaveLength(2)
    expect(errors[0]).toStartWith(`${getWorkspaceMcpConfigPath(workspace)}: `)
    expect(errors[1]).toStartWith(`${folderFile}: Not valid JSON: `)
  })

  it('shows a server that ran before as cached ("starts on first use") with its counts', async () => {
    writeWorkspaceMcp({ docs: docsServer })
    // A session's pool runs it once: the observer caches what it listed.
    const sessionPool = new McpClientPool({ workspaceRootPath: workspace })
    await sessionPool.connect('docs', { type: 'stdio', ...docsServer })
    await sessionPool.whenFeaturesProbed('docs')
    expect(rowOf('docs')).toMatchObject({ status: 'connected', sessionCount: 1, toolCount: 1 })
    await sessionPool.disconnectAll()

    const row = rowOf('docs')
    expect(row).toMatchObject({ status: 'cached', toolCount: 1, promptCount: 1, sessionCount: 0 })
    expect(row.cachedAt).toBeGreaterThan(0)
    expect(existsSync(join(workspace, 'sources', 'docs', 'mcp-cache.json'))).toBe(true)
  }, 30_000)

  it('keeps a failed start as disconnected with the transport error, and Retry clears it', async () => {
    writeWorkspaceMcp({ broken: { command: 'definitely-not-a-command-xyzzy' } })
    const result = await service.start(workspace, 'broken')
    expect(result.ok).toBe(false)
    const row = rowOf('broken')
    expect(row.status).toBe('disconnected')
    expect(row.error).toMatch(/ENOENT|not found|spawn/i)
    // MCP-06: read as a command that could not be run, with no sign-in offered
    expect(summariseServerError(row.error)?.key).toBe('commandMissing')
    expect(row.signIn).toBeUndefined()

    writeWorkspaceMcp({ broken: docsServer })
    expect(await service.start(workspace, 'broken')).toEqual({ ok: true })
    expect(rowOf('broken').status).toBe('connected')
    expect(rowOf('broken').error).toBeUndefined()
  }, 30_000)

  it('names the host of a remote server with the port that its address has, since the network rules may refuse only the port', () => {
    writeWorkspaceMcp({ remote: { url: 'https://mcp.example.test:8443/mcp' }, plain: { url: 'https://mcp.example.test:443/mcp' }, local: { command: 'node', args: ['server.mjs'] } })
    expect([rowOf('remote').host, rowOf('plain').host, rowOf('local').host]).toEqual(['mcp.example.test:8443', 'mcp.example.test', undefined])
  })

  it('reports an OAuth server without a sign-in as disconnected with a 401', async () => {
    writeWorkspaceMcp({ remote: { url: 'https://mcp.example.test/mcp' } })
    const source = loadSource(workspace, 'remote')!
    saveSourceConfig(workspace, { ...source.config, mcp: { ...source.config.mcp!, authType: 'oauth' }, isAuthenticated: false })
    const row = rowOf('remote')
    expect(row.status).toBe('disconnected')
    expect(row.error).toContain('401')
    expect(row.transport).toBe('http')
    expect(row.host).toBe('mcp.example.test')
    // MCP-06: the sign-in sentence, and Authenticate runs the OAuth sign-in
    expect(summariseServerError(row.error)?.key).toBe('unauthorized')
    expect(isSignInError(row.error)).toBe(true)
    expect(row.signIn).toBe('oauth')

    // A bearer server asks for its token
    saveSourceConfig(workspace, { ...source.config, mcp: { ...source.config.mcp!, authType: 'bearer' }, isAuthenticated: false })
    expect(rowOf('remote').signIn).toBe('token')
    expect(summariseServerError(rowOf('remote').error)?.key).toBe('unauthorized')
  })

  it('a server somebody signed out is no longer connected here, and Retry does not say so either', async () => {
    writeWorkspaceMcp({ docs: docsServer })
    const signOut = () => saveSourceConfig(workspace, { ...loadSource(workspace, 'docs')!.config, isAuthenticated: false, connectionStatus: 'needs_auth' })
    const signIn = () => saveSourceConfig(workspace, { ...loadSource(workspace, 'docs')!.config, isAuthenticated: true, connectionStatus: 'connected' })
    await service.start(workspace, 'docs')
    signOut()
    await service.signedOut(workspace, 'docs')
    expect(rowOf('docs')).toMatchObject({ status: 'disconnected', error: expect.stringContaining('401') })

    // The sign-in went another way (the server refused the token while its connection was open)
    signIn()
    expect(await service.start(workspace, 'docs')).toEqual({ ok: true })
    signOut()
    expect((await service.start(workspace, 'docs')).ok).toBe(false)
    expect(rowOf('docs').status).toBe('disconnected')
  }, 30_000)

  it('a remote server of an mcp.json that refuses gets the sign-in it offers, or the hint to give it a key', async () => {
    let offersSignIn = true
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        const { pathname, origin } = new URL(request.url)
        if (pathname === '/.well-known/oauth-authorization-server' && offersSignIn) return Response.json({ authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token` })
        return new Response(null, { status: pathname.startsWith('/.well-known/') ? 404 : 401 })
      },
    })
    try {
      writeWorkspaceMcp({ remote: { url: `http://127.0.0.1:${server.port}/mcp` }, keyed: { url: `http://127.0.0.1:${server.port}/keyed` } })
      expect((await service.start(workspace, 'remote')).ok).toBe(false)
      expect(rowOf('remote')).toMatchObject({ status: 'disconnected', signIn: 'oauth' })
      expect(isSignInError(rowOf('remote').error)).toBe(true)
      expect(loadSource(workspace, 'remote')!.config).toMatchObject({ mcp: { authType: 'oauth' }, connectionStatus: 'needs_auth' })

      // No sign-in to offer: Authenticate would open nothing
      offersSignIn = false
      await service.start(workspace, 'keyed')
      expect(summariseServerError(rowOf('keyed').error)?.key).toBe('keyNeeded')
      expect(isSignInError(rowOf('keyed').error)).toBe(false)
    } finally {
      void server.stop(true)
    }
  })

  it('a sign-in that ran out and cannot be renewed is a sign-in to do again, not a server that cannot be reached', async () => {
    writeWorkspaceMcp({ remote: { url: 'http://127.0.0.1:9/mcp' } })
    const config = loadSourceConfig(workspace, 'remote')!
    saveSourceConfig(workspace, { ...config, mcp: { ...config.mcp!, authType: 'bearer' }, isAuthenticated: true, connectionStatus: 'connected' })
    const get = spyOn(getCredentialManager(), 'get').mockResolvedValue({ value: 'old', expiresAt: 1, refreshToken: 'old-too' })
    try {
      expect((await service.start(workspace, 'remote')).ok).toBe(false)
      expect(isSignInError(rowOf('remote').error)).toBe(true)
      expect(rowOf('remote').signIn).toBe('token')
    } finally {
      get.mockRestore()
    }
  })

  it('renews the access token of an OAuth sign-in before it connects, and asks for a sign-in when that is refused', async () => {
    let renewals = 0
    const sent: Array<string | null> = []
    let refuse = false
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(request) {
        const { pathname, origin } = new URL(request.url)
        if (pathname.startsWith('/.well-known/')) {
          return Response.json({ issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token` })
        }
        if (pathname === '/token') {
          renewals++
          if (refuse) return Response.json({ error: 'invalid_grant' }, { status: 400 })
          return Response.json({ access_token: 'renewed', refresh_token: 'next', expires_in: 3600, token_type: 'bearer' })
        }
        sent.push(request.headers.get('authorization'))
        return new Response(null, { status: 500 })
      },
    })
    writeWorkspaceMcp({ remote: { url: `http://127.0.0.1:${server.port}/mcp` } })
    const config = loadSourceConfig(workspace, 'remote')!
    const signedIn = { ...config, mcp: { ...config.mcp!, authType: 'oauth' as const, clientId: 'app' }, isAuthenticated: true, connectionStatus: 'connected' as const }
    saveSourceConfig(workspace, signedIn)
    let kept: StoredCredential = { value: 'ran-out', expiresAt: 1, refreshToken: 'renew-me', clientId: 'app' }
    const get = spyOn(getCredentialManager(), 'get').mockImplementation(async id => id.type === 'source_oauth' ? kept : null)
    const set = spyOn(getCredentialManager(), 'set').mockImplementation(async (_id, credential) => { kept = credential })
    try {
      await service.start(workspace, 'remote')
      expect(renewals).toBe(1)
      expect(sent.filter(Boolean)).toContain('Bearer renewed')
      expect(sent).not.toContain('Bearer ran-out')

      kept = { value: 'ran-out', expiresAt: 1, refreshToken: 'renew-me', clientId: 'app' }
      refuse = true
      saveSourceConfig(workspace, signedIn)
      expect((await service.start(workspace, 'remote')).ok).toBe(false)
      expect(isSignInError(rowOf('remote').error)).toBe(true)
      expect(rowOf('remote').signIn).toBe('oauth')
    } finally {
      get.mockRestore()
      set.mockRestore()
      void server.stop(true)
    }
  })

  it('offers sign-in only where it can help (MCP-06)', () => {
    expect(signInOf('http', 'oauth')).toBe('oauth')
    expect(signInOf('sse', undefined)).toBe('oauth')
    expect(signInOf('http', 'bearer')).toBe('token')
    expect(signInOf('http', 'none')).toBeUndefined()
    expect(signInOf('stdio', 'oauth')).toBeUndefined()
  })

  it('the switch writes "disabled" to the file, stops the server and reloads sessions; on clears it', async () => {
    writeWorkspaceMcp({ docs: docsServer })
    await service.start(workspace, 'docs')
    expect(await service.setServerEnabled(workspace, 'docs', false)).toEqual({ ok: true })
    expect(JSON.parse(readFileSync(getWorkspaceMcpConfigPath(workspace), 'utf-8')).mcpServers.docs.disabled).toBe(true)
    expect(rowOf('docs')).toMatchObject({ status: 'disabled', enabled: false })
    expect(service.livePool(workspace, 'docs')).toBeNull()
    expect(reloads).toEqual([workspace])
    expect((await service.start(workspace, 'docs')).ok).toBe(false)

    expect(await service.setServerEnabled(workspace, 'docs', true)).toEqual({ ok: true })
    expect(JSON.parse(readFileSync(getWorkspaceMcpConfigPath(workspace), 'utf-8')).mcpServers.docs.disabled).toBeUndefined()
    expect(rowOf('docs').enabled).toBe(true)
  }, 30_000)

  it('Delete removes the server from its mcp.json and its source', async () => {
    writeWorkspaceMcp({ docs: docsServer, other: { command: 'node' } })
    expect(await service.deleteServer(workspace, 'docs')).toEqual({ ok: true })
    const file = JSON.parse(readFileSync(getWorkspaceMcpConfigPath(workspace), 'utf-8'))
    expect(Object.keys(file.mcpServers)).toEqual(['other'])
    expect(loadSource(workspace, 'docs')).toBeNull()
    expect(service.list(workspace, tmp).servers.map(s => s.slug)).toEqual(['other'])
  })

  it('refuses to delete a plugin\'s server and marks it read-only', async () => {
    saveSourceConfig(workspace, {
      id: 'plugin-srv', name: 'Plugin Server', slug: 'plugin-srv', enabled: true, provider: 'plugin', type: 'mcp',
      mcp: { transport: 'stdio', command: 'node', authType: 'none' }, plugin: 'acme-tools',
    })
    const row = rowOf('plugin-srv')
    expect(row).toMatchObject({ origin: 'plugin', originDetail: 'acme-tools', readOnly: true, deletable: false })
    const result = await service.deleteServer(workspace, 'plugin-srv')
    expect(result.ok).toBe(false)
    expect(loadSource(workspace, 'plugin-srv')).not.toBeNull()
  })

  it('Enable MCP Servers off marks every row off, refuses Start and reloads every session', async () => {
    writeWorkspaceMcp({ docs: docsServer })
    await service.start(workspace, 'docs')
    await service.setMcpEnabled(false)
    const view = service.list(workspace, tmp)
    expect(view.enabled).toBe(false)
    expect(view.servers[0]!.status).toBe('mcp-off')
    expect(service.livePool(workspace, 'docs')).toBeNull()
    expect(reloads).toEqual([null])
    expect(await service.start(workspace, 'docs')).toEqual({ ok: false, error: MCP_SERVERS_DISABLED_MESSAGE })

    await service.setMcpEnabled(true)
    expect(service.list(workspace, tmp).enabled).toBe(true)
    setMcpServersEnabled(true)
  }, 30_000)

  it('Refresh restarts running servers and leaves cached ones idle', async () => {
    writeWorkspaceMcp({ docs: docsServer, idle: docsServer })
    await service.start(workspace, 'docs')
    await service.start(workspace, 'idle')
    await service.stop(workspace, 'idle')
    expect(rowOf('idle').status).toBe('cached')
    await service.refresh(workspace, tmp)
    expect(rowOf('docs').status).toBe('connected')
    expect(rowOf('idle').status).toBe('cached')
  }, 30_000)

  it('Refresh and Start answer while a slow server still starts; its row says how that ended (#1113)', async () => {
    const quick = new McpServersService({ answerWithinMs: 50 })
    quick.install()
    try {
      // Says nothing for a moment, then ends: as a server that never answers, in less time
      writeWorkspaceMcp({ slow: { command: 'node', args: ['-e', 'setTimeout(() => process.exit(1), 700)'] } })
      const row = () => quick.list(workspace, tmp).servers.find(s => s.slug === 'slow')!
      const settled = async () => { while (row().status === 'connecting') await Bun.sleep(20) }

      expect(await quick.startForRow(workspace, 'slow')).toEqual({ ok: true })
      expect(row().status).toBe('connecting')
      await settled()
      expect(row()).toMatchObject({ status: 'disconnected', error: expect.any(String) })

      await quick.refresh(workspace, tmp)
      expect(row().status).toBe('connecting')
      await settled()
      expect(row().status).toBe('disconnected')
    } finally {
      await quick.dispose()
    }
  }, 30_000)
})

describe('McpServersService server detail (MCP-05)', () => {
  const toolsServer = { command: 'node', args: [join(FIXTURES, 'mcp-server-tools.mjs')] }

  it('lists tools with their prompt switch and always allow, resources and the server\'s stderr', async () => {
    writeWorkspaceMcp({ docs: docsServer, tools: toolsServer })
    await service.start(workspace, 'docs')
    await service.start(workspace, 'tools')

    const docs = await service.detail(workspace, 'docs')
    expect(docs.tools).toEqual([expect.objectContaining({ name: 'echo', enabledForPrompt: true, alwaysAllow: false })])
    expect(docs.resources!.map(r => r.uri ?? r.uriTemplate)).toEqual(['docs://guides/{name}', 'docs://guides/start', 'docs://guides/style'])
    expect(docs.timeoutSeconds).toBe(60)
    expect(docs.settingsReadOnly).toBe(false)

    const tools = await service.detail(workspace, 'tools')
    expect(tools.tools.map(t => t.name)).toEqual(['fast', 'sleep'])
    expect(tools.tools[0]!.inputSchema).toMatchObject({ required: ['q'] })
    expect(tools.logs.some(l => l.message.includes('tools server ready'))).toBe(true)

    // Not running: the cached tools and resources stay readable
    await service.stop(workspace, 'docs')
    const cached = await service.detail(workspace, 'docs')
    expect(cached.tools.map(t => t.name)).toEqual(['echo'])
    expect(cached.resources).toHaveLength(3)
  }, 30_000)

  it('the prompt switch and Network Timeout go to the declaring mcp.json; Always allow is a rule', async () => {
    writeWorkspaceMcp({ tools: toolsServer })
    expect(await service.setToolEnabled(workspace, 'tools', 'sleep', false)).toEqual({ ok: true })
    expect(await service.setTimeoutSeconds(workspace, 'tools', 15)).toEqual({ ok: true })
    const file = () => JSON.parse(readFileSync(getWorkspaceMcpConfigPath(workspace), 'utf-8')).mcpServers.tools
    expect(file()).toMatchObject({ disabledTools: ['sleep'], timeout: 15 })
    expect(loadSourceConfig(workspace, 'tools')!.mcpSettings).toEqual({ disabledTools: ['sleep'], timeoutSeconds: 15 })
    expect((await service.setTimeoutSeconds(workspace, 'tools', 7)).ok).toBe(false)

    expect(await service.setToolAlwaysAllow(workspace, 'tools', 'fast', true)).toEqual({ ok: true })
    expect(loadRawSourcePermissions(workspace, 'tools')!.rules).toContainEqual(expect.objectContaining({ capability: 'mcp', match: 'fast', effect: 'allow' }))
    await service.start(workspace, 'tools')
    const detail = await service.detail(workspace, 'tools')
    expect(detail.tools.map(t => [t.name, t.enabledForPrompt, t.alwaysAllow])).toEqual([['fast', true, true], ['sleep', false, false]])
    expect(detail.timeoutSeconds).toBe(15)
    // The pool offers only the included tool
    expect(service.livePool(workspace, 'tools')!.getProxyToolDefs().map(d => d.name)).toEqual(['mcp__tools__fast'])

    expect(await service.setToolEnabled(workspace, 'tools', 'sleep', true)).toEqual({ ok: true })
    expect(file().disabledTools).toBeUndefined()
    expect(await service.setToolAlwaysAllow(workspace, 'tools', 'fast', false)).toEqual({ ok: true })
    expect((loadRawSourcePermissions(workspace, 'tools')?.rules ?? []).filter(r => r.match === 'fast')).toEqual([])
  }, 30_000)

  it('keeps the settings of a server no file declares in its source, and refuses a plugin\'s', async () => {
    saveSourceConfig(workspace, {
      id: 'own', name: 'Own', slug: 'own', enabled: true, provider: 'custom', type: 'mcp',
      mcp: { transport: 'stdio', command: 'node', args: [join(FIXTURES, 'mcp-server-tools.mjs')], authType: 'none' },
    })
    expect(await service.setToolEnabled(workspace, 'own', 'fast', false)).toEqual({ ok: true })
    expect(await service.setTimeoutSeconds(workspace, 'own', 3600)).toEqual({ ok: true })
    expect(loadSourceConfig(workspace, 'own')!.mcpSettings).toEqual({ disabledTools: ['fast'], timeoutSeconds: 3600 })

    saveSourceConfig(workspace, {
      id: 'plugin-srv', name: 'Plugin Server', slug: 'plugin-srv', enabled: true, provider: 'plugin', type: 'mcp',
      mcp: { transport: 'stdio', command: 'node', authType: 'none' }, plugin: 'acme-tools',
    })
    expect((await service.detail(workspace, 'plugin-srv')).settingsReadOnly).toBe(true)
    expect((await service.setToolEnabled(workspace, 'plugin-srv', 'x', false)).ok).toBe(false)
  })
})
