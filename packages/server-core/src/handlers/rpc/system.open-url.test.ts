import { describe, expect, it } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'fs'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getDocsDir, getDocPath, getDocUrl, getDocsIndexUrl } from '@nexgile/shared/docs'
import { CLIENT_OPEN_EXTERNAL } from '@nexgile/server-core/transport'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerSystemCoreHandlers } from './system'

function createTestHarness(overrides?: { workspaceId?: string | null }) {
  const logged: string[] = []
  const handlers = new Map<string, HandlerFn>()
  const invokeClientCalls: Array<{ clientId: string; channel: string; args: any[] }> = []
  const pushCalls: Array<{ channel: string; target: any; args: any[] }> = []

  const server: RpcServer = {
    handle(channel, handler) {
      handlers.set(channel, handler)
    },
    push(channel, target, ...args) {
      pushCalls.push({ channel, target, args })
    },
    async invokeClient(clientId, channel, ...args) {
      invokeClientCalls.push({ clientId, channel, args })
      return undefined
    },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }

  const deps: HandlerDeps = {
    sessionManager: {} as HandlerDeps['sessionManager'],
    oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
    platform: {
      appRootPath: '/',
      resourcesPath: '/',
      isPackaged: false,
      appVersion: '0.0.0-test',
      isDebugMode: true,
      logger: {
        info: (...args: unknown[]) => { logged.push(args.map(String).join(' ')) },
        warn: () => {},
        error: () => {},
        debug: () => {},
      },
      imageProcessor: {
        getMetadata: async () => null,
        process: async () => Buffer.from(''),
      },
    },
  }

  registerSystemCoreHandlers(server, deps)

  const openUrl = handlers.get(RPC_CHANNELS.shell.OPEN_URL)
  if (!openUrl) {
    throw new Error('OPEN_URL handler not registered')
  }

  const ctx: RequestContext = {
    clientId: 'client-1',
    workspaceId: overrides?.workspaceId ?? 'ws-1',
    webContentsId: 101,
  }

  return { openUrl, ctx, invokeClientCalls, pushCalls, logged }
}

describe('registerSystemCoreHandlers OPEN_URL', () => {
  it('logs where an address goes, never the message, the code or the password it carries', async () => {
    const { openUrl, ctx, logged } = createTestHarness()
    await openUrl(ctx, 'nexgilecode://action/new-session?input=Our%20secret%20plan&send=true')
    await openUrl(ctx, 'https://kim:hunter2@login.example.com/authorize?state=abc#code=xyz').catch(() => {})
    const lines = logged.join('\n')
    expect(lines).toContain('nexgilecode://action/new-session?…')
    expect(lines).toContain('https://login.example.com/authorize?…')
    for (const secret of ['secret', 'hunter2', 'abc', 'xyz']) expect(lines).not.toContain(secret)
  })

  it('routes nexgilecode action links internally via deeplink:navigate', async () => {
    const { openUrl, ctx, invokeClientCalls, pushCalls } = createTestHarness()

    await openUrl(ctx, 'nexgilecode://action/new-session?input=sg&send=true')

    expect(invokeClientCalls).toHaveLength(0)
    expect(pushCalls).toHaveLength(1)
    expect(pushCalls[0]).toEqual({
      channel: RPC_CHANNELS.deeplink.NAVIGATE,
      target: { to: 'client', clientId: 'client-1' },
      args: [{ action: 'new-session', actionParams: { input: 'sg', send: 'true' } }],
    })
  })

  it('routes workspace deep links to workspace target when URL workspace differs', async () => {
    const { openUrl, ctx, invokeClientCalls, pushCalls } = createTestHarness({ workspaceId: 'ws-1' })

    await openUrl(ctx, 'nexgilecode://workspace/ws-2/action/new-session?input=hello')

    expect(invokeClientCalls).toHaveLength(0)
    expect(pushCalls).toHaveLength(1)
    expect(pushCalls[0]).toEqual({
      channel: RPC_CHANNELS.deeplink.NAVIGATE,
      target: { to: 'workspace', workspaceId: 'ws-2' },
      args: [{ action: 'new-session', actionParams: { input: 'hello' } }],
    })
  })

  it('falls back to client openExternal for nexgilecode window-mode links', async () => {
    const { openUrl, ctx, invokeClientCalls, pushCalls } = createTestHarness()

    await openUrl(ctx, 'nexgilecode://action/new-session?window=focused')

    expect(pushCalls).toHaveLength(0)
    expect(invokeClientCalls).toHaveLength(1)
    expect(invokeClientCalls[0]).toEqual({
      clientId: 'client-1',
      channel: CLIENT_OPEN_EXTERNAL,
      args: ['nexgilecode://action/new-session?window=focused'],
    })
  })

  it('keeps forwarding normal http URLs via client openExternal', async () => {
    const { openUrl, ctx, invokeClientCalls } = createTestHarness()

    await openUrl(ctx, 'https://example.com')

    expect(invokeClientCalls).toHaveLength(1)
    expect(invokeClientCalls[0]).toEqual({
      clientId: 'client-1',
      channel: CLIENT_OPEN_EXTERNAL,
      args: ['https://example.com'],
    })
  })

  it('rejects unsupported protocols with a per-scheme reason', async () => {
    const { openUrl, ctx } = createTestHarness()

    // OPEN_URL uses a blocklist (url-safety.ts) and rejects known-dangerous
    // schemes by name. file: is one of them — and the most important on
    // Windows where it's an RCE vector. The thrown error includes the
    // scheme in parens and a human-readable reason so the renderer can
    // show a useful toast instead of a generic "Invalid URL".
    await expect(openUrl(ctx, 'file:///tmp/test.txt')).rejects.toThrow(
      /^Failed to open URL: URL blocked \(file:\)\. file: URLs are blocked /,
    )
  })

  it('rejects javascript: URLs with the JavaScript-specific reason', async () => {
    const { openUrl, ctx } = createTestHarness()

    await expect(openUrl(ctx, 'javascript:alert(1)')).rejects.toThrow(
      /^Failed to open URL: URL blocked \(javascript:\)\. JavaScript URLs /,
    )
  })

  it('rejects malformed URLs through the shared classifier instead of raw URL parsing', async () => {
    const { openUrl, ctx } = createTestHarness()

    await expect(openUrl(ctx, 'not a url')).rejects.toThrow(
      /^Failed to open URL: URL blocked\. URL is malformed and cannot be parsed\./,
    )
  })

  it('opens Nexgile docs links in-app as the bundled page, with the anchor', async () => {
    mkdirSync(getDocsDir(), { recursive: true })
    writeFileSync(getDocPath('sources.md'), '# Sources\n\n### MCP Sources\n')
    writeFileSync(getDocPath('index.md'), '# Nexgile Code Documentation\n')
    try {
      const { openUrl, ctx, invokeClientCalls, pushCalls } = createTestHarness()

      await openUrl(ctx, getDocUrl('sources-mcp'))
      await openUrl(ctx, getDocsIndexUrl())

      expect(invokeClientCalls).toHaveLength(0)
      expect(pushCalls).toEqual([
        {
          channel: RPC_CHANNELS.docs.OPEN,
          target: { to: 'client', clientId: 'client-1' },
          args: [{ filePath: getDocPath('sources.md'), anchor: 'mcp-sources' }],
        },
        {
          channel: RPC_CHANNELS.docs.OPEN,
          target: { to: 'client', clientId: 'client-1' },
          args: [{ filePath: getDocPath('index.md') }],
        },
      ])
    } finally {
      rmSync(getDocPath('sources.md'), { force: true })
      rmSync(getDocPath('index.md'), { force: true })
    }
  })

  it('opens docs pages that are not bundled in the browser', async () => {
    const { openUrl, ctx, invokeClientCalls, pushCalls } = createTestHarness()

    await openUrl(ctx, 'https://code.nexgile.com/docs/not-a-bundled-page')

    expect(pushCalls).toHaveLength(0)
    expect(invokeClientCalls).toEqual([
      { clientId: 'client-1', channel: CLIENT_OPEN_EXTERNAL, args: ['https://code.nexgile.com/docs/not-a-bundled-page'] },
    ])
  })
})
