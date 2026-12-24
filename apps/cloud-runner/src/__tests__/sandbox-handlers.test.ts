/**
 * RUN-16 step 6: the sandbox settings channels on the runner, behind RUN-10's guard. Reading is a viewer's, a change
 * the workspace owner's; every answer says `locked: true` and names the locked fields; turning the sandbox off,
 * making it optional or leaving MCP servers out is refused with the locked error, and the store is unchanged; the
 * network and the allow-list change within the forced limits (never wider than `limited`, never past the
 * workspace's list). Without the forced mode (desktop) the same storage functions behave as before.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { DEFAULT_SANDBOX_SETTINGS, EGRESS_ALLOWED_DOMAINS_ENV, LOCKED_SANDBOX_FIELDS, SANDBOX_REQUIRED_ENV, SandboxSettingsLockedError } from '@nexgile/shared/sandbox'
import { createChannelGuard } from '../channel-guard.ts'
import { registerSandboxHandlers } from '../handlers/sandbox.ts'

const ch = RPC_CHANNELS.sandbox
const person = (role: Principal['role']): Principal => ({ sub: `usr_${role}`, orgId: 'o', workspaceId: 'w', role, name: 'P', kind: 'person', tokenId: 't' })
const ctx = (role: Principal['role']): RequestContext => ({ clientId: 'c1', workspaceId: null, webContentsId: null, principal: person(role) })

function guardedServer() {
  const handlers = new Map<string, HandlerFn>()
  const raw: RpcServer & { call(c: string, x: RequestContext, ...a: unknown[]): Promise<unknown> } = {
    handle(channel, fn) {
      if (handlers.has(channel)) throw new Error(`Handler already registered for channel: ${channel}`)
      handlers.set(channel, fn)
    },
    push() {},
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
    async call(channel, x, ...args) {
      const fn = handlers.get(channel)
      if (!fn) throw new CodedError('CHANNEL_NOT_FOUND', `No handler for: ${channel}`)
      return await fn(x, ...args)
    },
  }
  registerSandboxHandlers(createChannelGuard(CLOUD_CHANNELS).wrap(raw, {}))
  return raw
}

async function outcome(p: Promise<unknown>): Promise<{ value?: Record<string, unknown>; code?: string; message?: string; error?: unknown }> {
  try {
    return { value: (await p) as Record<string, unknown> }
  } catch (error) {
    return { code: (error as { code?: string }).code ?? 'not-coded', message: (error as Error).message, error }
  }
}

const saved: Record<string, string | undefined> = {}
let originalSandbox: unknown

function setStoredSandbox(value: unknown) {
  const config = loadStoredConfig()!
  if (value === undefined) delete (config as { sandbox?: unknown }).sandbox
  else (config as { sandbox?: unknown }).sandbox = value
  saveConfig(config)
}

beforeAll(() => {
  for (const name of [SANDBOX_REQUIRED_ENV, EGRESS_ALLOWED_DOMAINS_ENV]) saved[name] = process.env[name]
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  originalSandbox = loadStoredConfig()!.sandbox
})

afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  setStoredSandbox(originalSandbox)
})

describe('the sandbox channels in the cloud (forced mode)', () => {
  const server = guardedServer()

  beforeEach(() => {
    process.env[SANDBOX_REQUIRED_ENV] = '1'
    process.env[EGRESS_ALLOWED_DOMAINS_ENV] = 'github.com,*.npmjs.org,pypi.org'
    setStoredSandbox(undefined)
  })

  it('reads the settings as forced, locked, for a viewer', async () => {
    const settings = await server.call(ch.GET_SETTINGS, ctx('viewer')) as Record<string, unknown>
    expect(settings).toEqual({
      enabled: true,
      requireSandbox: true,
      mcpServers: true,
      network: 'limited',
      allowedDomains: ['github.com', '*.npmjs.org', 'pypi.org'],
      locked: true,
      lockedFields: [...LOCKED_SANDBOX_FIELDS],
    })
    expect(LOCKED_SANDBOX_FIELDS).toEqual(['enabled', 'requireSandbox', 'mcpServers'])
  })

  it('turns a stored "off, open network" into on and limited', async () => {
    setStoredSandbox({ enabled: false, requireSandbox: false, mcpServers: false, network: 'open', allowedDomains: ['github.com', 'evil.test', 'registry.npmjs.org'] })
    const settings = await server.call(ch.GET_SETTINGS, ctx('viewer')) as Record<string, unknown>
    expect(settings).toMatchObject({ enabled: true, requireSandbox: true, mcpServers: true, network: 'limited', locked: true })
    // The person's list within the workspace's: evil.test is not on it, registry.npmjs.org is under *.npmjs.org
    expect(settings.allowedDomains).toEqual(['github.com', 'registry.npmjs.org'])
  })

  it('refuses turning the sandbox off, making it optional or leaving MCP servers out, and stores nothing', async () => {
    for (const patch of [{ enabled: false }, { requireSandbox: false }, { mcpServers: false }, { enabled: false, network: 'blocked' }]) {
      const result = await outcome(server.call(ch.SET_SETTINGS, ctx('owner'), patch))
      expect(result.error).toBeInstanceOf(SandboxSettingsLockedError)
      expect(result.message).toContain('The cloud always runs agent commands and local MCP servers in the sandbox')
      expect(loadStoredConfig()!.sandbox).toBeUndefined()
    }
    // Sending a locked field at its forced value is no change
    const same = await outcome(server.call(ch.SET_SETTINGS, ctx('owner'), { enabled: true, requireSandbox: true, mcpServers: true }))
    expect(same.value).toMatchObject({ enabled: true, locked: true })
  })

  it('takes a network and an allow-list within the forced limits', async () => {
    const open = await server.call(ch.SET_SETTINGS, ctx('owner'), { network: 'open' }) as Record<string, unknown>
    expect(open).toMatchObject({ network: 'limited', locked: true, lockedFields: [...LOCKED_SANDBOX_FIELDS] })
    const blocked = await server.call(ch.SET_SETTINGS, ctx('owner'), { network: 'blocked' }) as Record<string, unknown>
    expect(blocked.network).toBe('blocked')
    const list = await server.call(ch.SET_SETTINGS, ctx('owner'), { network: 'limited', allowedDomains: ['github.com', 'attacker.example'] }) as Record<string, unknown>
    expect(list.allowedDomains).toEqual(['github.com'])
    // What the person chose is kept as chosen; only the reading is held within the limits
    expect(loadStoredConfig()!.sandbox).toEqual({ network: 'limited', allowedDomains: ['github.com', 'attacker.example'] })
    expect((await server.call(ch.GET_SETTINGS, ctx('viewer')) as Record<string, unknown>).allowedDomains).toEqual(['github.com'])
  })

  it('says what a list of the person\'s own left without effect, and gives the workspace\'s list back (#1255)', async () => {
    // Nothing of their own stored: the workspace's list, and nothing to say
    const none = await server.call(ch.GET_SETTINGS, ctx('viewer')) as Record<string, unknown>
    expect(none.ownList).toBeUndefined()
    expect(none.notInEffect).toBeUndefined()

    // Hosts the workspace does not allow: the answer names each of them, and that the list is the person's
    const partly = await server.call(ch.SET_SETTINGS, ctx('owner'), { allowedDomains: ['github.com', 'example.org', '*.example.org', 'registry.npmjs.org'] }) as Record<string, unknown>
    expect(partly.allowedDomains).toEqual(['github.com', 'registry.npmjs.org'])
    expect(partly).toMatchObject({ ownList: true, notInEffect: ['example.org', '*.example.org'], locked: true })

    // None of them allowed: commands have no network, and the page is told why
    const nothing = await server.call(ch.SET_SETTINGS, ctx('owner'), { allowedDomains: ['example.org', '*.example.org'] }) as Record<string, unknown>
    expect(nothing).toMatchObject({ network: 'limited', allowedDomains: [], ownList: true, notInEffect: ['example.org', '*.example.org'] })
    expect(await server.call(ch.GET_SETTINGS, ctx('viewer'))).toMatchObject({ allowedDomains: [], ownList: true, notInEffect: ['example.org', '*.example.org'] })

    // The way back: null drops the person's list, the workspace's whole list returns and nothing else is lost
    await server.call(ch.SET_SETTINGS, ctx('owner'), { network: 'blocked' })
    const back = await server.call(ch.SET_SETTINGS, ctx('owner'), { network: 'limited', allowedDomains: null }) as Record<string, unknown>
    expect(back.allowedDomains).toEqual(['github.com', '*.npmjs.org', 'pypi.org'])
    expect(back.ownList).toBeUndefined()
    expect(back.notInEffect).toBeUndefined()
    expect(loadStoredConfig()!.sandbox).toEqual({ network: 'limited' })
    // Only the owner
    expect((await outcome(server.call(ch.SET_SETTINGS, ctx('editor'), { allowedDomains: null }))).code).toBe('FORBIDDEN_ROLE')
  })

  it('refuses a patch that is not an object', async () => {
    for (const patch of [null, 'off', ['enabled'], 3]) {
      expect((await outcome(server.call(ch.SET_SETTINGS, ctx('owner'), patch))).message).toBe('Invalid sandbox settings')
    }
  })

  it('reports the status with the forced settings and locked', async () => {
    const status = await server.call(ch.GET_STATUS, ctx('viewer'), { recheck: true }) as Record<string, unknown>
    expect(status).toMatchObject({ locked: true, lockedFields: [...LOCKED_SANDBOX_FIELDS] })
    expect(JSON.stringify(status)).not.toContain('"enabled":false')
  })

  it('follows RUN-10\'s roles: a viewer reads, only the owner changes', async () => {
    expect((await outcome(server.call(ch.GET_SETTINGS, ctx('viewer')))).value).toBeDefined()
    expect((await outcome(server.call(ch.GET_STATUS, ctx('viewer')))).value).toBeDefined()
    for (const role of ['viewer', 'editor'] as const) {
      expect((await outcome(server.call(ch.SET_SETTINGS, ctx(role), { network: 'blocked' }))).code).toBe('FORBIDDEN_ROLE')
    }
    expect(loadStoredConfig()!.sandbox).toBeUndefined()
  })
})

describe('without the forced mode (the desktop, a development runner started without it)', () => {
  it('the storage is unchanged: off by default, every field the person\'s', async () => {
    delete process.env[SANDBOX_REQUIRED_ENV]
    setStoredSandbox(undefined)
    const storage = await import('@nexgile/shared/config/storage')
    expect(storage.getSandboxSettings()).toEqual(DEFAULT_SANDBOX_SETTINGS)
    expect(storage.setSandboxSettings({ enabled: true, network: 'open' })).toEqual({ ...DEFAULT_SANDBOX_SETTINGS, enabled: true, network: 'open' })
    expect(storage.setSandboxSettings({ enabled: false })).toEqual({ ...DEFAULT_SANDBOX_SETTINGS, network: 'open' })
  })

  it('the runner\'s channels answer as the desktop does, not locked', async () => {
    delete process.env[SANDBOX_REQUIRED_ENV]
    setStoredSandbox(undefined)
    const server = guardedServer()
    expect(await server.call(ch.GET_SETTINGS, ctx('viewer'))).toEqual({ ...DEFAULT_SANDBOX_SETTINGS, locked: false, lockedFields: [] })
    expect(await server.call(ch.SET_SETTINGS, ctx('owner'), { enabled: true })).toEqual({ ...DEFAULT_SANDBOX_SETTINGS, enabled: true, locked: false, lockedFields: [] })
    expect(await server.call(ch.GET_STATUS, ctx('viewer'))).toMatchObject({ locked: false, lockedFields: [] })
  })

  it('null as the allow-list is the default list again, and no answer speaks of a list within a workspace\'s', async () => {
    delete process.env[SANDBOX_REQUIRED_ENV]
    setStoredSandbox(undefined)
    const server = guardedServer()
    const own = await server.call(ch.SET_SETTINGS, ctx('owner'), { allowedDomains: ['example.org'] }) as Record<string, unknown>
    expect(own).toEqual({ ...DEFAULT_SANDBOX_SETTINGS, allowedDomains: ['example.org'], locked: false, lockedFields: [] })
    const back = await server.call(ch.SET_SETTINGS, ctx('owner'), { allowedDomains: null }) as Record<string, unknown>
    expect(back).toEqual({ ...DEFAULT_SANDBOX_SETTINGS, locked: false, lockedFields: [] })
  })
})
