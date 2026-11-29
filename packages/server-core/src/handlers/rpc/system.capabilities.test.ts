/**
 * RUN-10 step 5: the shell handlers that ask the client to open a link or a file, or to show one in
 * its folder, when the client cannot (a web tab without the capability, a client gone, no answer in
 * time). The caller gets a typed error with the transport's code, not `HANDLER_ERROR`, and the same
 * words as before; a refusal that is not the transport's stays a plain error.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLIENT_OPEN_EXTERNAL, CLIENT_OPEN_PATH, CLIENT_SHOW_IN_FOLDER, requestClientOpenExternal, requestClientOpenPath } from '@nexgile/server-core/transport'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerSystemCoreHandlers } from './system'

const folder = mkdtempSync(join(tmpdir(), 'shell-capabilities-'))
const file = join(folder, 'report.txt')
writeFileSync(file, 'hello')
afterAll(() => rmSync(folder, { recursive: true, force: true }))

type Failure = { code: string; message: string } | null

/** The handlers, on a server whose client answers each capability with `answer` (or throws its error). */
function harness(answer: (channel: string, args: unknown[]) => unknown) {
  const handlers = new Map<string, HandlerFn>()
  const calls: Array<{ channel: string; args: unknown[] }> = []
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push() {},
    async invokeClient(_clientId, channel, ...args) {
      calls.push({ channel, args })
      return answer(channel, args)
    },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const quiet = () => {}
  const deps = {
    sessionManager: {},
    oauthFlowStore: {},
    platform: {
      appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
      logger: { info: quiet, warn: quiet, error: quiet, debug: quiet },
      imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
    },
  } as unknown as HandlerDeps
  registerSystemCoreHandlers(server, deps)
  const ctx: RequestContext = { clientId: 'tab-1', workspaceId: null, webContentsId: null }
  const call = async (channel: string, ...args: unknown[]): Promise<Failure> => {
    try {
      await handlers.get(channel)!(ctx, ...args)
      return null
    } catch (error) {
      return { code: (error as { code?: string }).code ?? 'none', message: (error as Error).message }
    }
  }
  return { call, calls }
}

/** What WsRpcServer.invokeClient rejects with. */
const transportError = (code: string, message: string) => Object.assign(new Error(message), { code })

const CASES: Array<[string, string, unknown]> = [
  [RPC_CHANNELS.shell.OPEN_URL, CLIENT_OPEN_EXTERNAL, 'https://example.com/docs'],
  [RPC_CHANNELS.shell.OPEN_FILE, CLIENT_OPEN_PATH, file],
  [RPC_CHANNELS.shell.SHOW_IN_FOLDER, CLIENT_SHOW_IN_FOLDER, file],
]

describe('shell handlers when the client cannot do it', () => {
  for (const [channel, capability, arg] of CASES) {
    for (const code of ['CAPABILITY_UNAVAILABLE', 'CLIENT_DISCONNECTED', 'CLIENT_REQUEST_TIMEOUT']) {
      it(`${channel}: ${code} reaches the caller typed`, async () => {
        const { call, calls } = harness(() => { throw transportError(code, `Client lacks capability: ${capability}`) })
        const failure = await call(channel, arg)
        expect(calls.map(c => c.channel)).toEqual([capability])
        expect(failure?.code).toBe(code)
        expect(failure?.message).toMatch(/^Failed to (open URL|open file|show in folder): /)
        expect(failure?.message).toContain(`Client lacks capability: ${capability}`)
      })
    }

    it(`${channel}: answers when the client can`, async () => {
      const { call, calls } = harness(() => undefined)
      expect(await call(channel, arg)).toBeNull()
      expect(calls).toHaveLength(1)
    })

    it(`${channel}: a failure without a transport code stays a plain error`, async () => {
      const { call } = harness(() => { throw new Error('the tab said no') })
      const failure = await call(channel, arg)
      expect(failure?.code).toBe('none')
      expect(failure?.message).toContain('the tab said no')
    })

    it(`${channel}: an unknown code is not passed on as a code`, async () => {
      const { call } = harness(() => { throw transportError('SOMETHING_ELSE', 'odd') })
      expect((await call(channel, arg))?.code).toBe('none')
    })
  }

  it('shell:openFile: a client that answers { error } is a plain error', async () => {
    const { call } = harness(() => ({ error: 'No application is set to open it' }))
    const failure = await call(RPC_CHANNELS.shell.OPEN_FILE, file)
    expect(failure).toEqual({ code: 'none', message: 'Failed to open file: No application is set to open it' })
  })

  it('shell:openUrl: a blocked link is refused before the client is asked, with no code', async () => {
    const { call, calls } = harness(() => undefined)
    const failure = await call(RPC_CHANNELS.shell.OPEN_URL, 'javascript:alert(1)')
    expect(calls).toHaveLength(0)
    expect(failure?.code).toBe('none')
  })

  it('shell:openFile: a path outside the allowed folders is refused before the client is asked', async () => {
    const { call, calls } = harness(() => undefined)
    const failure = await call(RPC_CHANNELS.shell.OPEN_FILE, '/etc/shadow')
    expect(calls).toHaveLength(0)
    expect(failure?.code).toBe('none')
  })
})

describe('capability helpers keep the transport code', () => {
  const server = (error: Error): RpcServer => ({
    handle() {}, push() {}, hasClientCapability: () => false, findClientsWithCapability: () => [],
    invokeClient: async () => { throw error },
  })

  it('requestClientOpenExternal', async () => {
    expect(await requestClientOpenExternal(server(transportError('CAPABILITY_UNAVAILABLE', 'no')), 'c', 'https://x.example'))
      .toEqual({ opened: false, error: 'CAPABILITY_UNAVAILABLE: no', authUrl: 'https://x.example', code: 'CAPABILITY_UNAVAILABLE' })
    expect(await requestClientOpenExternal(server(new Error('plain')), 'c', 'https://x.example'))
      .toEqual({ opened: false, error: 'UNKNOWN: plain', authUrl: 'https://x.example' })
  })

  it('requestClientOpenPath', async () => {
    expect(await requestClientOpenPath(server(transportError('CLIENT_DISCONNECTED', 'gone')), 'c', '/x')).toEqual({ error: 'gone', code: 'CLIENT_DISCONNECTED' })
    expect(await requestClientOpenPath(server(new Error('plain')), 'c', '/x')).toEqual({ error: 'plain' })
  })
})
