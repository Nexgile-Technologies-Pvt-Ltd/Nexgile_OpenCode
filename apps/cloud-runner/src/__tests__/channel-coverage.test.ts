/**
 * RUN-10 step 4: the runner's handlers against the cloud table. Core's handlers and the runner's are
 * registered exactly as the runner registers them (`handlers.ts`), on a fake server, then:
 *
 * - every `runner` + `available` invoke in the table has a handler on the runner;
 * - every channel of `RPC_CHANNELS`, and every channel the runner registers, has an entry in the table;
 * - every registered handler whose entry is not `runner` + `available` is refused, even for an owner;
 * - every override the runner installs replaces a handler core registers.
 *
 * Each failure names the channel and the file to change.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { CodeCompletion } from '@nexgile/server-core/services/code-completion'

const TABLE_FILE = 'packages/protocol/src/cloud-availability.ts'
const configDir = mkdtempSync(join(tmpdir(), 'nexgile-coverage-'))
const previousConfigDir = process.env.NEXGILE_CONFIG_DIR

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer & { getHandler(c: string): HandlerFn | undefined; channels(): string[] } = {
    handle(channel, fn) {
      if (handlers.has(channel)) throw new Error(`Handler already registered for channel: ${channel}`)
      handlers.set(channel, fn)
    },
    push() {},
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
    getHandler: c => handlers.get(c),
    channels: () => [...handlers.keys()],
  }
  return server
}

const owner: Principal = { sub: 'owner-1', orgId: 'o', workspaceId: 'w', role: 'owner', name: 'Owner', kind: 'person', tokenId: 't' }
const ctx: RequestContext = { clientId: 'coverage', workspaceId: null, webContentsId: null, principal: owner }

type Loaded = {
  table: Record<string, { host: string; status: string; kind: string }>
  server: ReturnType<typeof fakeServer>
  unused: string[]
}

async function load(testHandlers: boolean): Promise<Loaded> {
  const { registerRunnerHandlers, createRunnerGuard, runnerChannelTable } = await import('../handlers.ts')
  const { createHeadlessPlatform } = await import('@nexgile/server-core/runtime')
  const server = fakeServer()
  const guard = createRunnerGuard(testHandlers)
  // Only registration runs here: no handler body is called, so the session manager is never used.
  const sessionManager = new Proxy({}, { get: (_t, p) => (p === 'waitForInit' || p === 'waitForSessionsLoaded' ? () => new Promise(() => {}) : () => undefined) })
  const deps = { sessionManager, platform: createHeadlessPlatform(), oauthFlowStore: {} } as unknown as Parameters<typeof registerRunnerHandlers>[2]
  // The browser host (RUN-14): registration only subscribes to its pushes
  const browser = new Proxy({}, { get: () => () => undefined }) as Parameters<typeof registerRunnerHandlers>[4]['browser']
  registerRunnerHandlers(guard, server, deps, {} as Parameters<typeof registerRunnerHandlers>[3], { testHandlers, browser, codeCompletion: { forget() {} } as unknown as CodeCompletion })
  return { table: runnerChannelTable(testHandlers) as Loaded['table'], server, unused: guard.unusedOverrides() }
}

let plain: Loaded
let withTests: Loaded
let restoreLog = () => {}
beforeAll(async () => {
  process.env.NEXGILE_CONFIG_DIR = configDir
  const { setLogWriters } = await import('../log.ts')
  const quiet = () => {}
  restoreLog = setLogWriters({ info: quiet, warn: quiet, error: quiet })
  plain = await load(false)
  withTests = await load(true)
})
afterAll(() => {
  restoreLog()
  if (previousConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
  else process.env.NEXGILE_CONFIG_DIR = previousConfigDir
  rmSync(configDir, { recursive: true, force: true })
})

const offered = (e: { host: string; status: string; kind: string } | undefined) => !!e && e.host === 'runner' && e.status === 'available' && e.kind === 'invoke'

for (const [label, get] of [['the runner', () => plain], ['the runner with test handlers', () => withTests]] as const) {
  describe(`channel coverage: ${label}`, () => {
    it('has a handler for every channel the table offers on the runner', () => {
      const { table, server } = get()
      const missing = Object.entries(table).filter(([c, e]) => offered(e) && !server.getHandler(c)).map(([c]) => c)
      expect(missing, `These channels are runner + available in ${TABLE_FILE} but the runner registers no handler for them. Register one, or mark them planned with the issue that adds them: ${missing.join(', ')}`).toEqual([])
    })

    it('has a table entry for every channel of RPC_CHANNELS, so the guard knows each one', async () => {
      const { getAllChannelValues } = await import('@nexgile/shared/protocol')
      const { table } = get()
      const unlisted = getAllChannelValues().filter(c => !Object.prototype.hasOwnProperty.call(table, c))
      expect(unlisted, `These channels of RPC_CHANNELS have no cloud entry, so the runner refuses them unreviewed. Add it to CLOUD_CHANNELS in ${TABLE_FILE}: ${unlisted.join(', ')}`).toEqual([])
    })

    it('has a table entry for every channel it registers', () => {
      const { table, server } = get()
      const unlisted = server.channels().filter(c => !Object.prototype.hasOwnProperty.call(table, c))
      expect(unlisted, `The runner registers these channels but ${TABLE_FILE} has no entry for them. Add it to CLOUD_CHANNELS in ${TABLE_FILE}: ${unlisted.join(', ')}`).toEqual([])
    })

    it('refuses every registered handler the table does not offer, even to an owner', async () => {
      const { table, server } = get()
      const notRefused: string[] = []
      for (const channel of server.channels()) {
        if (offered(table[channel])) continue
        try {
          await server.getHandler(channel)!(ctx)
          notRefused.push(`${channel} (answered)`)
        } catch (error) {
          const code = (error as { code?: string }).code
          if (code !== 'NOT_OFFERED_IN_CLOUD') notRefused.push(`${channel} (${code ?? String(error)})`)
        }
      }
      expect(notRefused, `These handlers run on the runner although ${TABLE_FILE} does not offer them (they must answer NOT_OFFERED_IN_CLOUD; see apps/cloud-runner/src/channel-guard.ts): ${notRefused.join(', ')}`).toEqual([])
    })

    it('uses every override it installs', () => {
      expect(get().unused, 'These overrides in apps/cloud-runner/src/overrides.ts name a channel core no longer registers: remove them or follow the channel\'s new name').toEqual([])
    })
  })
}

describe('channel coverage: Settings > Browser roles (RUN-18 step 2)', () => {
  /** The roles RUN-18 sets: viewer reads, editor changes, the owner approves a project file (D11). */
  const ROLES: Record<string, 'viewer' | 'editor' | 'owner'> = {
    'browser-settings:get': 'viewer',
    'browser-settings:check-browser': 'viewer',
    'browser-settings:get-project-file': 'viewer',
    'browser-settings:get-saved-secrets': 'viewer',
    'browser-settings:list-sign-ins': 'viewer',
    'browser-settings:set': 'editor',
    'browser-settings:set-secret': 'editor',
    'browser-settings:delete-secret': 'editor',
    'browser-settings:forget-sign-in': 'editor',
    'browser-settings:forget-all-sign-ins': 'editor',
    'browser-settings:create-project-file': 'editor',
    'browser-settings:open-project-file': 'editor',
    'browser-settings:approve-project-file': 'owner',
    'browser-settings:revoke-project-file': 'owner',
    'settings:getBrowserSitePolicy': 'viewer',
    'settings:setBrowserSitePolicy': 'owner',
  }
  const as = (role: Principal['role']): RequestContext => ({ ...ctx, clientId: `coverage-${role}`, principal: { ...owner, sub: `${role}-1`, role } })
  const RANK = { viewer: 0, editor: 1, owner: 2 } as const

  it('serves every channel with the role the issue sets', () => {
    const { table, server } = plain
    for (const [channel, role] of Object.entries(ROLES)) {
      expect(table[channel], channel).toMatchObject({ host: 'runner', status: 'available', kind: 'invoke' })
      expect((table[channel] as { minRole?: string }).minRole, channel).toBe(role)
      expect(server.getHandler(channel), channel).toBeDefined()
    }
    expect(table['browser-settings:changed']).toMatchObject({ host: 'runner', status: 'available', kind: 'push' })
  })

  it('a viewer token gets FORBIDDEN_ROLE on SET_SECRET, an editor on APPROVE_PROJECT_FILE, before the handler runs', async () => {
    const { server } = plain
    const code = async (channel: string, role: 'viewer' | 'editor') => {
      try {
        await server.getHandler(channel)!(as(role), 'w', 'staging-admin', 'Stg-Value-42')
        return 'answered'
      } catch (error) {
        return (error as { code?: string }).code ?? String(error)
      }
    }
    expect(await code('browser-settings:set-secret', 'viewer')).toBe('FORBIDDEN_ROLE')
    expect(await code('browser-settings:approve-project-file', 'editor')).toBe('FORBIDDEN_ROLE')
    // Every channel above a role refuses it
    for (const [channel, role] of Object.entries(ROLES)) {
      for (const caller of ['viewer', 'editor'] as const) {
        if (RANK[caller] < RANK[role]) expect(`${channel} as ${caller}: ${await code(channel, caller)}`).toBe(`${channel} as ${caller}: FORBIDDEN_ROLE`)
      }
    }
  })
})

describe('channel coverage: counts', () => {
  it('registers core\'s handlers and the test handlers only when asked', () => {
    const plainChannels = new Set(plain.server.channels())
    const testChannels = withTests.server.channels().filter(c => !plainChannels.has(c))
    expect(testChannels.sort()).toEqual(['test:childEnvNames', 'test:crash', 'test:echo', 'test:logError', 'test:logFlood', 'test:metrics', 'test:pushBoth', 'test:reject', 'test:timeContext', 'test:whoami'])
    expect(plainChannels.size).toBeGreaterThan(500)
    const refused = [...plainChannels].filter(c => !offered(plain.table[c]))
    console.log(`coverage: ${plainChannels.size} handlers registered, ${plainChannels.size - refused.length} offered, ${refused.length} refused by the guard`)
  })
})
