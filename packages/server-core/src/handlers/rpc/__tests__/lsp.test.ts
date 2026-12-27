/**
 * The language server handlers (RUN-13 step 3), on a fake manager:
 * - `push: 'attached'` (cloud): a folder's diagnostics and server states go only to the clients with a file of that
 *   folder open; closing the last one, or disconnecting, detaches the client, and a disconnect closes its files in
 *   the manager (A8, A9e).
 * - `push: 'all'` (desktop): every window gets everything, as before.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import {
  RPC_CHANNELS,
  type LspAnswer,
  type LspAskRequest,
  type LspContentChange,
  type LspFileDiagnostics,
  type LspOpenResult,
  type LspRootState,
  type LspServerStatus,
  type LspTextDocument,
  type PushTarget,
} from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { LspManagerEvents } from '../../../lsp/lsp-manager'
import { isNamedFile } from '../named-files'
import { detachLspClient, HANDLED_CHANNELS, registerLspHandlers, type LspHandlerManager, type LspHandlers, type LspPushMode } from '../lsp'

interface Pushed { channel: string; target: PushTarget; args: unknown[] }

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const pushed: Pushed[] = []
  const server: RpcServer = {
    handle: (channel, handler) => { handlers.set(channel, handler) },
    push: (channel, target, ...args) => { pushed.push({ channel, target, args }) },
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
  }
  const call = async (clientId: string, channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    const ctx: RequestContext = { clientId, workspaceId: 'w1', webContentsId: null }
    return await handler(ctx, ...args)
  }
  return { server, handlers, pushed, call }
}

class FakeManager implements LspHandlerManager {
  events: LspManagerEvents = { onDiagnostics: () => {}, onStatus: () => {} }
  calls: string[] = []
  released: string[] = []
  refuse: string | null = null
  setEvents(events: LspManagerEvents) { this.events = events }
  didOpen(clientId: string, document: LspTextDocument): LspOpenResult {
    this.calls.push(`open ${clientId} ${document.path}`)
    if (this.refuse) throw new Error(this.refuse)
    return { serverIds: ['typescript'] }
  }
  didChange(clientId: string, root: string, path: string, version: number, changes: LspContentChange[]) { this.calls.push(`change ${clientId} ${root} ${path} ${version} ${changes.length}`) }
  didClose(clientId: string, root: string, path: string) { this.calls.push(`close ${clientId} ${root} ${path}`) }
  getState(root: string): LspRootState { this.calls.push(`state ${root}`); return { servers: [], diagnostics: [] } }
  answer: LspAnswer = {}
  async ask(request: LspAskRequest): Promise<LspAnswer> { this.calls.push(`ask ${request.feature} ${request.path}`); return this.answer }
  didSave(root: string, paths: readonly string[]) { this.calls.push(`save ${root} ${paths.join(' ')}`) }
  releaseClient(clientId: string) { this.released.push(clientId) }
  diagnostics(root: string, path: string) {
    const d: LspFileDiagnostics = { root, serverId: 'typescript', path, diagnostics: [{ line: 1, column: 1, endLine: 1, endColumn: 2, severity: 'error', message: 'x' }] }
    this.events.onDiagnostics(d)
  }
  status(root: string) {
    const s: LspServerStatus = { root, serverId: 'typescript', name: 'TypeScript', state: 'running', languages: ['typescript'] }
    this.events.onStatus(s)
  }
}

const registered: LspHandlers[] = []
afterEach(() => {
  for (const handlers of registered.splice(0)) handlers.dispose()
})

function setup(push: LspPushMode, readNamedFiles?: boolean) {
  const { server, handlers, pushed, call } = fakeServer()
  const manager = new FakeManager()
  const lsp = registerLspHandlers(server, { manager, push, readNamedFiles })
  registered.push(lsp)
  const to = (channel: string) => pushed.filter(p => p.channel === channel).map(p => (p.target.to === 'client' ? p.target.clientId : p.target.to))
  return { handlers, pushed, call, manager, lsp, to }
}

const doc = (root: string, path: string): LspTextDocument => ({ root, path, languageId: 'typescript', version: 1, text: 'const a: number = "x"' })

describe('the lsp handlers', () => {
  it('handle the six lsp channels', () => {
    const { handlers } = setup('all')
    expect([...handlers.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
    expect(HANDLED_CHANNELS).toHaveLength(6)
  })

  it('pass each call to the manager with the calling client', async () => {
    const { call, manager } = setup('attached')
    expect(await call('c1', RPC_CHANNELS.lsp.DID_OPEN, doc('/w/repo', '/w/repo/a.ts'))).toEqual({ serverIds: ['typescript'] })
    await call('c1', RPC_CHANNELS.lsp.DID_CHANGE, '/w/repo', '/w/repo/a.ts', 2, [{ text: 'x' }])
    await call('c1', RPC_CHANNELS.lsp.GET_STATE, '/w/repo')
    await call('c1', RPC_CHANNELS.lsp.DID_CLOSE, '/w/repo', '/w/repo/a.ts')
    expect(manager.calls).toEqual(['open c1 /w/repo/a.ts', 'change c1 /w/repo /w/repo/a.ts 2 1', 'state /w/repo', 'close c1 /w/repo /w/repo/a.ts'])
    await call('c1', RPC_CHANNELS.lsp.ASK, { root: '/w/repo', path: '/w/repo/a.ts', feature: 'definition', line: 1, column: 1 })
    await call('c1', RPC_CHANNELS.lsp.DID_SAVE, '/w/repo', ['/w/repo/a.ts', '/w/repo/b.ts'])
    expect(manager.calls.slice(4)).toEqual(['ask definition /w/repo/a.ts', 'save /w/repo /w/repo/a.ts /w/repo/b.ts'])
  })

  it('let the editor read a file outside the folder once a server named it, on the desktop only', async () => {
    const ask = (feature: string) => ({ root: '/w/repo', path: '/w/repo/a.go', feature, line: 1, column: 1 })
    const place = (path: string) => ({ path, line: 1, column: 1, endLine: 1, endColumn: 2 })
    const cloud = setup('attached')
    cloud.manager.answer = { places: [place('/usr/lib/go/src/fmt/print.go')] }
    await cloud.call('c1', RPC_CHANNELS.lsp.ASK, ask('definition'))
    expect(isNamedFile('/usr/lib/go/src/fmt/print.go')).toBe(false)
    const desktop = setup('all', true)
    desktop.manager.answer = { places: [place('/usr/lib/go/src/fmt/print.go')], files: [{ path: '/etc/hosts', edits: [] }] }
    await desktop.call('c1', RPC_CHANNELS.lsp.ASK, ask('definition'))
    expect(isNamedFile('/usr/lib/go/src/fmt/print.go')).toBe(true)
    expect(isNamedFile('/etc/hosts')).toBe(false)
  })
})

describe('push: attached (cloud)', () => {
  it('sends a folder\'s diagnostics and states only to the clients with a file of that folder open', async () => {
    const { call, manager, to } = setup('attached')
    await call('c1', RPC_CHANNELS.lsp.DID_OPEN, doc('/w/one', '/w/one/a.ts'))
    await call('c2', RPC_CHANNELS.lsp.DID_OPEN, doc('/w/two', '/w/two/b.ts'))
    manager.diagnostics('/w/one', '/w/one/a.ts')
    manager.status('/w/one')
    // Pyright's workspace mode reports files nobody opened: the folder's clients get them too
    manager.diagnostics('/w/one', '/w/one/other.ts')
    manager.diagnostics('/w/two', '/w/two/b.ts')
    expect(to(RPC_CHANNELS.lsp.DIAGNOSTICS)).toEqual(['c1', 'c1', 'c2'])
    expect(to(RPC_CHANNELS.lsp.STATUS)).toEqual(['c1'])
  })

  it('a client that has not opened a file of the folder gets nothing, even after asking for its state', async () => {
    const { call, manager, to } = setup('attached')
    await call('viewer', RPC_CHANNELS.lsp.GET_STATE, '/w/one')
    manager.diagnostics('/w/one', '/w/one/a.ts')
    expect(to(RPC_CHANNELS.lsp.DIAGNOSTICS)).toEqual([])
  })

  it('detaches a client when it closes its last file of the folder, not before', async () => {
    const { call, manager, to, lsp } = setup('attached')
    await call('c1', RPC_CHANNELS.lsp.DID_OPEN, doc('/w/one', '/w/one/a.ts'))
    await call('c1', RPC_CHANNELS.lsp.DID_OPEN, doc('/w/one', '/w/one/b.ts'))
    await call('c1', RPC_CHANNELS.lsp.DID_CLOSE, '/w/one', '/w/one/a.ts')
    manager.diagnostics('/w/one', '/w/one/b.ts')
    expect(lsp.attachedClients('/w/one')).toEqual(['c1'])
    await call('c1', RPC_CHANNELS.lsp.DID_CLOSE, '/w/one', '/w/one/b.ts')
    manager.diagnostics('/w/one', '/w/one/b.ts')
    expect(to(RPC_CHANNELS.lsp.DIAGNOSTICS)).toEqual(['c1'])
    expect(lsp.attachedClients('/w/one')).toEqual([])
  })

  it('a disconnect detaches the client and closes its files in the manager; a second client keeps getting diagnostics (A9e)', async () => {
    const { call, manager, to } = setup('attached')
    await call('c1', RPC_CHANNELS.lsp.DID_OPEN, doc('/w/one', '/w/one/a.ts'))
    await call('c2', RPC_CHANNELS.lsp.DID_OPEN, doc('/w/one', '/w/one/a.ts'))
    detachLspClient('c1')
    expect(manager.released).toEqual(['c1'])
    manager.diagnostics('/w/one', '/w/one/a.ts')
    expect(to(RPC_CHANNELS.lsp.DIAGNOSTICS)).toEqual(['c2'])
  })

  it('a refused open leaves the client detached and gives the manager\'s error', async () => {
    const { call, manager, lsp } = setup('attached')
    manager.refuse = 'This path is outside the workspace.'
    await expect(call('c1', RPC_CHANNELS.lsp.DID_OPEN, doc('/', '/etc/passwd'))).rejects.toThrow('This path is outside the workspace.')
    expect(lsp.attachedClients('/')).toEqual([])
  })

  it('after dispose a disconnect does nothing and nothing is pushed', async () => {
    const { call, manager, pushed, lsp } = setup('attached')
    await call('c1', RPC_CHANNELS.lsp.DID_OPEN, doc('/w/one', '/w/one/a.ts'))
    lsp.dispose()
    registered.splice(registered.indexOf(lsp), 1)
    detachLspClient('c1')
    manager.diagnostics('/w/one', '/w/one/a.ts')
    expect(manager.released).toEqual([])
    expect(pushed).toEqual([])
  })
})

describe('cleanupRpcClientResources (RUN-13: a cloud client goes)', () => {
  it('detaches the client from its folders and closes its files', async () => {
    const { call, manager, lsp } = setup('attached')
    await call('c1', RPC_CHANNELS.lsp.DID_OPEN, doc('/w/one', '/w/one/a.ts'))
    const { cleanupRpcClientResources } = await import('../index')
    cleanupRpcClientResources('c1')
    expect(lsp.attachedClients('/w/one')).toEqual([])
    expect(manager.released).toEqual(['c1'])
  })
})

describe('push: all (desktop)', () => {
  it('sends every folder\'s diagnostics and states to everyone, and a disconnect is not seen here', async () => {
    const { call, manager, to } = setup('all')
    await call('c1', RPC_CHANNELS.lsp.DID_OPEN, doc('/w/one', '/w/one/a.ts'))
    manager.diagnostics('/w/one', '/w/one/a.ts')
    manager.diagnostics('/w/two', '/w/two/b.ts')
    manager.status('/w/two')
    detachLspClient('c1')
    expect(to(RPC_CHANNELS.lsp.DIAGNOSTICS)).toEqual(['all', 'all'])
    expect(to(RPC_CHANNELS.lsp.STATUS)).toEqual(['all'])
    // The desktop releases a window's files itself (releaseLanguageClient)
    expect(manager.released).toEqual([])
  })
})
