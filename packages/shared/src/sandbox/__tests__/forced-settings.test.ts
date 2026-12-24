/**
 * The cloud's forced sandbox mode (RUN-16 step 1): with NEXGILE_SANDBOX_REQUIRED=1 every reader sees the sandbox
 * on, required and applied to MCP servers, the network never wider than `limited`, and the allow-list within
 * NEXGILE_EGRESS_ALLOWED_DOMAINS. Without the variable (the desktop) nothing changes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { createServer, type Server } from 'http'
import net from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  applyForcedSandboxSettings,
  DEFAULT_ALLOWED_DOMAINS,
  DEFAULT_SANDBOX_SETTINGS,
  egressAllowListFromEnv,
  egressLimitEntriesFromEnv,
  egressPortAllowed,
  forcedSandboxSettings,
  intersectDomainPatterns,
  isSandboxForced,
  lockedSandboxFieldsIn,
  normalizeSandboxSettings,
  ownAllowListView,
  readSandboxSettings,
  resolveSandboxSettings,
  SandboxSettingsLockedError,
} from '../settings.ts'
import { SessionSandbox } from '../session-sandbox.ts'

const FORCED = { NEXGILE_SANDBOX_REQUIRED: '1' }

describe('isSandboxForced', () => {
  it('is on only for NEXGILE_SANDBOX_REQUIRED=1', () => {
    expect(isSandboxForced({})).toBe(false)
    for (const value of ['', '0', 'true', 'yes', ' 1', '1 ', 'on']) expect(isSandboxForced({ NEXGILE_SANDBOX_REQUIRED: value })).toBe(false)
    expect(isSandboxForced(FORCED)).toBe(true)
    expect(forcedSandboxSettings({})).toBeNull()
    expect(forcedSandboxSettings(FORCED)).toEqual({ enabled: true, requireSandbox: true, mcpServers: true })
  })
})

describe('applyForcedSandboxSettings', () => {
  it('leaves the settings exactly as they are without the variable (the desktop)', () => {
    for (const stored of [undefined, {}, { enabled: false, network: 'open' }, { enabled: true, network: 'blocked', mcpServers: false, requireSandbox: false, allowedDomains: [] }]) {
      const normal = normalizeSandboxSettings(stored)
      expect(applyForcedSandboxSettings(normal, {})).toBe(normal)
      expect(resolveSandboxSettings(stored, {})).toEqual(normal)
      // The egress list alone forces nothing
      expect(resolveSandboxSettings(stored, { NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com' })).toEqual(normal)
    }
  })

  it('forces each locked field on, whatever the person stored', () => {
    for (const field of ['enabled', 'requireSandbox', 'mcpServers'] as const) {
      const off = normalizeSandboxSettings({ ...DEFAULT_SANDBOX_SETTINGS, [field]: false })
      expect(applyForcedSandboxSettings(off, FORCED)[field]).toBe(true)
    }
    expect(resolveSandboxSettings({ enabled: false, requireSandbox: false, mcpServers: false }, FORCED)).toMatchObject({ enabled: true, requireSandbox: true, mcpServers: true })
  })

  it('maps the network: open becomes limited, limited and blocked stay', () => {
    expect(resolveSandboxSettings({ network: 'open' }, FORCED).network).toBe('limited')
    expect(resolveSandboxSettings(undefined, FORCED).network).toBe('limited')
    expect(resolveSandboxSettings({ network: 'limited' }, FORCED).network).toBe('limited')
    expect(resolveSandboxSettings({ network: 'blocked' }, FORCED).network).toBe('blocked')
    expect(resolveSandboxSettings({ network: 'wide-open' }, FORCED).network).toBe('limited')
  })

  it('keeps the allow-list within NEXGILE_EGRESS_ALLOWED_DOMAINS', () => {
    const env = { ...FORCED, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com, registry.npmjs.org,*.githubusercontent.com,api.example.com' }
    // The person set none: the workspace's list
    expect(resolveSandboxSettings(undefined, env).allowedDomains).toEqual(['github.com', 'registry.npmjs.org', '*.githubusercontent.com', 'api.example.com'])
    expect(resolveSandboxSettings({ network: 'open' }, env).allowedDomains).toEqual(['github.com', 'registry.npmjs.org', '*.githubusercontent.com', 'api.example.com'])
    // The person's own list: only what both allow
    expect(resolveSandboxSettings({ allowedDomains: ['github.com', 'evil.test', 'pypi.org'] }, env).allowedDomains).toEqual(['github.com'])
    // A wildcard of the person's keeps the narrower host of the workspace's list, and the other way round
    expect(resolveSandboxSettings({ allowedDomains: ['*.example.com', 'raw.githubusercontent.com'] }, env).allowedDomains.sort()).toEqual(['api.example.com', 'raw.githubusercontent.com'])
    // An empty list the person chose stays empty (nothing reachable)
    expect(resolveSandboxSettings({ allowedDomains: [] }, env).allowedDomains).toEqual([])
    // An empty workspace list allows nothing, whatever the person listed
    expect(resolveSandboxSettings({ allowedDomains: ['github.com'] }, { ...FORCED, NEXGILE_EGRESS_ALLOWED_DOMAINS: '' }).allowedDomains).toEqual([])
    // Without the variable the person's list (or the default) stands: the container's gateway still limits it (RUN-09)
    expect(resolveSandboxSettings(undefined, FORCED).allowedDomains).toEqual([...DEFAULT_ALLOWED_DOMAINS])
    expect(resolveSandboxSettings({ allowedDomains: ['pypi.org'] }, FORCED).allowedDomains).toEqual(['pypi.org'])
  })

  it('is idempotent, so a second reader that applies it again sees the same values', () => {
    const env = { ...FORCED, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com,*.githubusercontent.com' }
    const once = resolveSandboxSettings({ network: 'open', allowedDomains: ['*.github.com', 'github.com'] }, env)
    expect(applyForcedSandboxSettings(once, env)).toEqual(once)
    const none = resolveSandboxSettings(undefined, env)
    expect(applyForcedSandboxSettings(none, env)).toEqual(none)
  })
})

describe('ownAllowListView: what a list of the person\'s own left without effect (#1255)', () => {
  const env = { ...FORCED, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com,*.npmjs.org,api.example.com' }

  it('names the entries the workspace\'s list does not allow at all', () => {
    expect(ownAllowListView({ allowedDomains: ['github.com', 'evil.test', '*.evil.test', 'registry.npmjs.org'] }, env)).toEqual({ own: true, notInEffect: ['evil.test', '*.evil.test'] })
    // An entry that is wider or narrower than one of the workspace's is in effect, as far as both allow
    expect(ownAllowListView({ allowedDomains: ['*.example.com', 'registry.npmjs.org'] }, env)).toEqual({ own: true, notInEffect: [] })
    // What is not a host was dropped before, and is not named
    expect(ownAllowListView({ allowedDomains: ['bad host', 'evil.test'] }, env)).toEqual({ own: true, notInEffect: ['evil.test'] })
    expect(ownAllowListView({ allowedDomains: [] }, env)).toEqual({ own: true, notInEffect: [] })
  })

  it('has nothing to name without a list of the person\'s own, without forced mode, or without a workspace list', () => {
    for (const stored of [undefined, null, {}, { network: 'open' }, { allowedDomains: 'github.com' }]) expect(ownAllowListView(stored, env)).toEqual({ own: false, notInEffect: [] })
    expect(ownAllowListView({ allowedDomains: ['evil.test'] }, { NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com' })).toEqual({ own: true, notInEffect: [] })
    expect(ownAllowListView({ allowedDomains: ['evil.test'] }, FORCED)).toEqual({ own: true, notInEffect: [] })
  })
})

describe('egressAllowListFromEnv and intersectDomainPatterns', () => {
  it('normalizes the comma-separated list and drops what is not a host', () => {
    expect(egressAllowListFromEnv({})).toBeNull()
    expect(egressAllowListFromEnv({ NEXGILE_EGRESS_ALLOWED_DOMAINS: '' })).toEqual([])
    expect(egressAllowListFromEnv({ NEXGILE_EGRESS_ALLOWED_DOMAINS: 'HTTPS://GitHub.com/x, ,bad host,github.com,fake-github:8443' })).toEqual(['github.com', 'fake-github'])
  })

  it('keeps each pattern the other list covers', () => {
    expect(intersectDomainPatterns(['a.com', 'b.com'], ['b.com', 'c.com'])).toEqual(['b.com'])
    expect(intersectDomainPatterns(['*.a.com'], ['x.a.com', 'a.com', 'b.com'])).toEqual(['x.a.com', 'a.com'])
    expect(intersectDomainPatterns(['*.x.a.com'], ['*.a.com'])).toEqual(['*.x.a.com'])
    expect(intersectDomainPatterns(['*.a.com'], ['*.x.a.com'])).toEqual(['*.x.a.com'])
    expect(intersectDomainPatterns(['*.a.com'], ['*.b.com'])).toEqual([])
    // A suffix that is not a label boundary is not covered
    expect(intersectDomainPatterns(['*.a.com'], ['evila.com'])).toEqual([])
  })
})

describe('lockedSandboxFieldsIn', () => {
  it('names the locked fields a patch would change, only in forced mode', () => {
    expect(lockedSandboxFieldsIn({ enabled: false, requireSandbox: false, mcpServers: false }, {})).toEqual([])
    expect(lockedSandboxFieldsIn({ enabled: false }, FORCED)).toEqual(['enabled'])
    expect(lockedSandboxFieldsIn({ requireSandbox: false }, FORCED)).toEqual(['requireSandbox'])
    expect(lockedSandboxFieldsIn({ mcpServers: false }, FORCED)).toEqual(['mcpServers'])
    expect(lockedSandboxFieldsIn({ enabled: 'yes' }, FORCED)).toEqual(['enabled'])
    expect(lockedSandboxFieldsIn({ enabled: false, mcpServers: false, network: 'open' }, FORCED)).toEqual(['enabled', 'mcpServers'])
    // Repeating the forced values, or changing the network and the list, is fine
    expect(lockedSandboxFieldsIn({ enabled: true, requireSandbox: true, mcpServers: true }, FORCED)).toEqual([])
    expect(lockedSandboxFieldsIn({ network: 'open', allowedDomains: ['x.com'] }, FORCED)).toEqual([])
    const error = new SandboxSettingsLockedError(['enabled', 'mcpServers'])
    expect(error.message).toBe('The cloud always runs agent commands and local MCP servers in the sandbox: this cannot be changed here.')
    expect(error.fields).toEqual(['enabled', 'mcpServers'])
  })
})

describe('readers', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nx-forced-')) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  it('readSandboxSettings applies the forced mode to config.json, a missing file and a broken one', () => {
    const file = join(dir, 'config.json')
    const env = { ...FORCED, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com' }
    expect(readSandboxSettings(file, env)).toEqual({ enabled: true, network: 'limited', allowedDomains: ['github.com'], mcpServers: true, requireSandbox: true })
    writeFileSync(file, JSON.stringify({ sandbox: { enabled: false, network: 'open', requireSandbox: false, mcpServers: false } }))
    expect(readSandboxSettings(file, env)).toEqual({ enabled: true, network: 'limited', allowedDomains: ['github.com'], mcpServers: true, requireSandbox: true })
    expect(readSandboxSettings(file, {})).toEqual({ ...DEFAULT_SANDBOX_SETTINGS, enabled: false })
    writeFileSync(file, '{ not json')
    expect(readSandboxSettings(file, env)).toMatchObject({ enabled: true, requireSandbox: true })
    writeFileSync(file, 'null')
    expect(readSandboxSettings(file, env)).toMatchObject({ enabled: true, requireSandbox: true })
    expect(readSandboxSettings(file, {})).toEqual(DEFAULT_SANDBOX_SETTINGS)
  })

  it('a session sandbox applies it to settings from any source, so a caller cannot turn it off', async () => {
    const before = process.env.NEXGILE_SANDBOX_REQUIRED
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    try {
      const sandbox = new SessionSandbox({
        sessionId: 'forced',
        loadSettings: () => normalizeSandboxSettings({ enabled: false, requireSandbox: false }),
        detectBackend: async () => ({ kind: null, supportsLimitedNetwork: false, reason: 'no bubblewrap here' }),
      })
      expect(await sandbox.getStatus()).toMatchObject({ enabled: true, active: false, refusing: true })
      await expect(sandbox.wrapShellCommand('true', dir)).rejects.toThrow('the sandbox is required')
      await sandbox.dispose()
    } finally {
      if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = before
    }
    // And without the variable the same caller's settings stand
    const host = new SessionSandbox({
      sessionId: 'desktop',
      loadSettings: () => normalizeSandboxSettings({ enabled: false }),
      detectBackend: async () => ({ kind: null, supportsLimitedNetwork: false, reason: 'no bubblewrap here' }),
    })
    expect(await host.wrapShellCommand('true', dir)).toEqual({ command: 'true', env: {}, sandboxed: false })
  })
})

describe('getSandboxSettings and setSandboxSettings (the settings channels)', () => {
  const saved = { required: process.env.NEXGILE_SANDBOX_REQUIRED, list: process.env.NEXGILE_EGRESS_ALLOWED_DOMAINS }
  let storage: typeof import('../../config/storage.ts')
  let original: unknown

  beforeEach(async () => {
    storage = await import('../../config/storage.ts')
    if (!storage.loadStoredConfig()) storage.saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
    original = storage.loadStoredConfig()!.sandbox
    const config = storage.loadStoredConfig()!
    delete config.sandbox
    storage.saveConfig(config)
  })
  afterEach(() => {
    for (const [name, value] of [['NEXGILE_SANDBOX_REQUIRED', saved.required], ['NEXGILE_EGRESS_ALLOWED_DOMAINS', saved.list]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    const config = storage.loadStoredConfig()!
    if (original === undefined) delete config.sandbox
    else config.sandbox = original as never
    storage.saveConfig(config)
  })

  it('the desktop: reads and writes the person\'s settings as before', () => {
    delete process.env.NEXGILE_SANDBOX_REQUIRED
    expect(storage.getSandboxSettings()).toEqual(DEFAULT_SANDBOX_SETTINGS)
    expect(storage.setSandboxSettings({ enabled: true, network: 'open', mcpServers: false })).toEqual({ ...DEFAULT_SANDBOX_SETTINGS, enabled: true })
    expect(storage.loadStoredConfig()!.sandbox).toEqual({ ...DEFAULT_SANDBOX_SETTINGS, enabled: true })
    expect(storage.setSandboxSettings({ enabled: false, requireSandbox: true })).toEqual({ ...DEFAULT_SANDBOX_SETTINGS, requireSandbox: true })
  })

  it('the cloud: reports the forced values, refuses the locked fields and keeps network changes within the limits', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    process.env.NEXGILE_EGRESS_ALLOWED_DOMAINS = 'github.com,registry.npmjs.org'
    expect(storage.getSandboxSettings()).toEqual({ enabled: true, network: 'limited', allowedDomains: ['github.com', 'registry.npmjs.org'], mcpServers: true, requireSandbox: true })
    for (const patch of [{ enabled: false }, { requireSandbox: false }, { mcpServers: false }, { enabled: false, network: 'open' }]) {
      expect(() => storage.setSandboxSettings(patch)).toThrow(SandboxSettingsLockedError)
    }
    // Nothing was stored by the refused changes
    expect(storage.loadStoredConfig()!.sandbox).toBeUndefined()
    // The network may be set; open is stored as the person's choice but commands get limited
    expect(storage.setSandboxSettings({ network: 'open' })).toEqual({ enabled: true, network: 'limited', allowedDomains: ['github.com', 'registry.npmjs.org'], mcpServers: true, requireSandbox: true })
    // Only what the person set is stored, so the workspace's list still applies in full
    expect(storage.loadStoredConfig()!.sandbox).toEqual({ network: 'open' })
    expect(storage.setSandboxSettings({ network: 'blocked', enabled: true }).network).toBe('blocked')
    expect(storage.setSandboxSettings({ allowedDomains: ['github.com', 'evil.test'] }).allowedDomains).toEqual(['github.com'])
    expect(storage.loadStoredConfig()!.sandbox).toEqual({ network: 'blocked', enabled: true, allowedDomains: ['github.com', 'evil.test'] })
    // Back on the desktop (the variable gone) the stored choices read as the person's own
    delete process.env.NEXGILE_SANDBOX_REQUIRED
    expect(storage.getSandboxSettings()).toEqual({ ...DEFAULT_SANDBOX_SETTINGS, enabled: true, network: 'blocked', allowedDomains: ['github.com', 'evil.test'] })
  })
})

describe('ports in the forced allow-list (#474)', () => {
  it('egressLimitEntriesFromEnv keeps the port each entry names', () => {
    expect(egressLimitEntriesFromEnv({})).toBeNull()
    expect(egressLimitEntriesFromEnv({ NEXGILE_EGRESS_ALLOWED_DOMAINS: '' })).toEqual([])
    expect(egressLimitEntriesFromEnv({
      NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com, host.docker.internal:4112,HOST.docker.internal:4110,*.example.com:8443,https://x.test:9000/path,bad host,host.docker.internal:4112,y.test:0,z.test:70000',
    })).toEqual([
      { pattern: 'github.com', port: null },
      { pattern: 'host.docker.internal', port: 4112 },
      { pattern: 'host.docker.internal', port: 4110 },
      { pattern: '*.example.com', port: 8443 },
      { pattern: 'x.test', port: 9000 },
    ])
  })

  it('a host named only with ports is reached on those ports alone, and only in forced mode', () => {
    const env = { ...FORCED, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com,host.docker.internal:4112,host.docker.internal:4110,*.example.com:8443' }
    expect(egressPortAllowed('host.docker.internal', 4110, env)).toBe(true)
    expect(egressPortAllowed('host.docker.internal', 4112, env)).toBe(true)
    // The ports dev170 reached on #474: platform-api's listeners and the fake model's control routes
    for (const port of [4100, 4101, 4120, 9500, 80, 443]) expect(egressPortAllowed('HOST.docker.internal.', port, env)).toBe(false)
    expect(egressPortAllowed('api.example.com', 8443, env)).toBe(true)
    expect(egressPortAllowed('api.example.com', 443, env)).toBe(false)
    // A host named without a port is not limited here (the gateway keeps it to 80 and 443)
    expect(egressPortAllowed('github.com', 22, env)).toBe(true)
    // A host named both ways keeps every port, as before
    expect(egressPortAllowed('host.docker.internal', 4101, { ...env, NEXGILE_EGRESS_ALLOWED_DOMAINS: `${env.NEXGILE_EGRESS_ALLOWED_DOMAINS},host.docker.internal` })).toBe(true)
    // A host not on the list is the host check's to refuse, not this one's
    expect(egressPortAllowed('evil.test', 4101, env)).toBe(true)
    // The desktop and a runner without the list are untouched
    expect(egressPortAllowed('host.docker.internal', 4101, { NEXGILE_EGRESS_ALLOWED_DOMAINS: env.NEXGILE_EGRESS_ALLOWED_DOMAINS })).toBe(true)
    expect(egressPortAllowed('host.docker.internal', 4101, FORCED)).toBe(true)
  })

  describe('through a session sandbox\'s own proxy', () => {
    const saved = { required: process.env.NEXGILE_SANDBOX_REQUIRED, list: process.env.NEXGILE_EGRESS_ALLOWED_DOMAINS }
    const servers: Server[] = []
    let open: number
    let closed: number
    let sandbox: SessionSandbox | null = null

    const listen = (name: string) => new Promise<number>((done) => {
      const server = createServer((_req, res) => res.end(`hello from ${name}`))
      servers.push(server)
      server.listen(0, '127.0.0.1', () => done((server.address() as net.AddressInfo).port))
    })

    /** GET through the proxy on a raw socket (Bun's http.request would connect to the target itself). */
    const viaProxy = (proxyPort: number, port: number) => new Promise<{ status: number; blocked: boolean; body: string }>((done) => {
      const socket = net.connect(proxyPort, '127.0.0.1')
      const chunks: Buffer[] = []
      const finish = () => {
        clearTimeout(timer)
        socket.destroy()
        const text = Buffer.concat(chunks).toString('latin1')
        const [head = '', body = ''] = text.split('\r\n\r\n')
        done({ status: Number(/^HTTP\/1\.[01] (\d{3})/.exec(head)?.[1] ?? 0), blocked: /^x-nexgile-sandbox: blocked/im.test(head), body })
      }
      const timer = setTimeout(finish, 5000)
      socket.on('connect', () => socket.write(`GET http://127.0.0.1:${port}/ HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\nconnection: close\r\n\r\n`))
      socket.on('data', (chunk: Buffer) => chunks.push(chunk))
      socket.on('end', finish)
      socket.on('close', finish)
      socket.on('error', finish)
    })

    const proxyFor = async (list: string) => {
      process.env.NEXGILE_SANDBOX_REQUIRED = '1'
      process.env.NEXGILE_EGRESS_ALLOWED_DOMAINS = list
      await sandbox?.dispose()
      sandbox = new SessionSandbox({
        sessionId: 'ports',
        // The person's list names the host; forced mode keeps it within the workspace's list
        loadSettings: () => normalizeSandboxSettings({ allowedDomains: ['127.0.0.1'] }),
        detectBackend: async () => ({ kind: null, supportsLimitedNetwork: false, reason: 'not needed for the proxy' }),
      })
      return sandbox.getEgressProxyPort()
    }

    beforeEach(async () => {
      open = await listen('open')
      closed = await listen('closed')
    })
    afterEach(async () => {
      await sandbox?.dispose()
      sandbox = null
      for (const server of servers.splice(0)) server.close()
      for (const [name, value] of [['NEXGILE_SANDBOX_REQUIRED', saved.required], ['NEXGILE_EGRESS_ALLOWED_DOMAINS', saved.list]] as const) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    })

    it('refuses a port the list does not name for that host', async () => {
      const proxy = await proxyFor(`127.0.0.1:${open}`)
      expect(await viaProxy(proxy, open)).toEqual({ status: 200, blocked: false, body: 'hello from open' })
      const refused = await viaProxy(proxy, closed)
      expect(refused.status).toBe(403)
      expect(refused.blocked).toBe(true)
      expect(refused.body).not.toContain('hello from closed')
    })

    it('lets every port through for a host the list names without a port, as before', async () => {
      const proxy = await proxyFor('127.0.0.1')
      expect((await viaProxy(proxy, open)).body).toBe('hello from open')
      expect((await viaProxy(proxy, closed)).body).toBe('hello from closed')
    })
  })
})
