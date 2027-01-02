/**
 * The terminal handlers (RUN-07 step 3), with a real TerminalManager on fake PTYs:
 * - `push: 'attached'` (cloud): output and exits go only to the clients that opened or restarted
 *   the terminal (A10); a client that disconnects is detached (C3); list changes go to everyone.
 * - `push: 'all'` (desktop): every window gets everything, as before (C6).
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { RPC_CHANNELS, type PushTarget } from '@nexgile/shared/protocol'
import type { DevServerHost } from '@nexgile/shared/dev-servers'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { CLOUD_TERMINAL_LIMITS, TerminalManager, terminalLimitMessage, type PtyProcess, type PtySpawnOptions, type TerminalLimits } from '../../../terminal'
import { detachTerminalClient, HANDLED_CHANNELS, registerTerminalHandlers, type TerminalHandlers, type TerminalPushMode } from '../terminal'

class FakePty implements PtyProcess {
  static nextPid = 9000
  readonly pid = FakePty.nextPid++
  written: string[] = []
  killed = false
  private dataListeners: Array<(data: string) => void> = []
  private exitListeners: Array<(e: { exitCode: number }) => void> = []
  constructor(readonly file: string, readonly args: string[], readonly options: PtySpawnOptions) {}
  onData(listener: (data: string) => void) {
    this.dataListeners.push(listener)
    return { dispose: () => { this.dataListeners = this.dataListeners.filter(l => l !== listener) } }
  }
  onExit(listener: (e: { exitCode: number }) => void) {
    this.exitListeners.push(listener)
    return { dispose: () => { this.exitListeners = this.exitListeners.filter(l => l !== listener) } }
  }
  write(data: string) { this.written.push(data) }
  resize() {}
  kill() {
    this.killed = true
    queueMicrotask(() => this.exit(143))
  }
  emit(data: string) { for (const l of this.dataListeners) l(data) }
  exit(code: number) { for (const l of this.exitListeners) l({ exitCode: code }) }
}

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
  const call = (clientId: string, channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    const ctx: RequestContext = { clientId, workspaceId: 'w1', webContentsId: null }
    return Promise.resolve(handler(ctx, ...args))
  }
  return { server, handlers, pushed, call }
}

const registered: TerminalHandlers[] = []
afterEach(() => {
  for (const handlers of registered.splice(0)) handlers.dispose()
})

function setup(push: TerminalPushMode, options: { refuseShell?: () => boolean; shellGate?: Promise<void>; limits?: TerminalLimits } = {}) {
  const spawned: FakePty[] = []
  const terminals = new TerminalManager({
    spawn: (file, args, opts) => {
      const pty = new FakePty(file, args, opts)
      spawned.push(pty)
      return pty
    },
    resolveCwd: () => '/data/workspace',
    resolveShell: async () => {
      await options.shellGate
      if (options.refuseShell?.()) throw new Error('launcher refused')
      return { file: '/bin/bash', args: ['-l'] }
    },
    env: () => ({}),
    flushIntervalMs: 1,
    ...(options.limits ? { limits: options.limits } : {}),
  })
  const { server, handlers, pushed, call } = fakeServer()
  const devServerHosts: Array<DevServerHost | null> = []
  const devServers = { start: async () => { throw new Error('unused') }, list: async () => [], output: async () => null, stop: async () => null } as DevServerHost
  const handle = registerTerminalHandlers(server, {
    terminals,
    devServers,
    sessions: { setDevServerHost: (host) => { devServerHosts.push(host) } },
    push,
  })
  registered.push(handle)
  /** Data pushes, per receiver ('all' or the client id) */
  const dataTo = (terminalId: string) => pushed
    .filter(p => p.channel === RPC_CHANNELS.terminal.DATA && p.args[0] === terminalId)
    .map(p => ({ to: p.target.to === 'client' ? p.target.clientId : p.target.to, data: p.args[1] }))
  const exitsTo = (terminalId: string) => pushed
    .filter(p => p.channel === RPC_CHANNELS.terminal.EXIT && p.args[0] === terminalId)
    .map(p => (p.target.to === 'client' ? p.target.clientId : p.target.to))
  const clear = () => { pushed.length = 0 }
  const shellOf = (terminalId: string) => {
    const pid = terminals.list(terminalId.split(':task:')[0]!).find(t => t.terminalId === terminalId)?.pid
    return spawned.find(p => p.pid === pid)!
  }
  return { terminals, handlers, pushed, call, handle, spawned, dataTo, exitsTo, clear, shellOf, devServers, devServerHosts }
}

/** Lets the manager's output batch go out */
const flush = () => Bun.sleep(5)

describe('registerTerminalHandlers', () => {
  it('handles the 8 terminal channels and installs the dev-server host', () => {
    const { handlers, devServers, devServerHosts } = setup('attached')
    expect([...handlers.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
    expect(HANDLED_CHANNELS).toHaveLength(8)
    expect(devServerHosts).toEqual([devServers])
  })

  it('installs no dev-server host when none is given', () => {
    const { server } = fakeServer()
    const hosts: Array<DevServerHost | null> = []
    const terminals = new TerminalManager({ spawn: () => { throw new Error('unused') }, resolveCwd: () => '/' })
    registered.push(registerTerminalHandlers(server, { terminals, devServers: null, sessions: { setDevServerHost: (h) => { hosts.push(h) } }, push: 'all' }))
    expect(hosts).toEqual([])
  })
})

describe("push: 'attached'", () => {
  it('A10: output and the exit go only to the client that opened the terminal', async () => {
    const t = setup('attached')
    const info = await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1', { cols: 80, rows: 24 }) as { terminalId: string }
    expect(info.terminalId).toBe('s1')
    t.shellOf('s1').emit('hi\r\n')
    await flush()
    expect(t.dataTo('s1')).toEqual([{ to: 'A', data: 'hi\r\n' }])
    t.shellOf('s1').exit(0)
    await flush()
    expect(t.exitsTo('s1')).toEqual(['A'])
    expect(t.handle.attachedClients('s1')).toEqual(['A'])
  })

  it('list changes still go to every client', async () => {
    const t = setup('attached')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    const lists = t.pushed.filter(p => p.channel === RPC_CHANNELS.terminal.LIST_CHANGED)
    expect(lists.length).toBeGreaterThan(0)
    for (const list of lists) expect(list.target).toEqual({ to: 'all' })
  })

  it('a second client that opens the same terminal gets the output too', async () => {
    const t = setup('attached')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    await t.call('B', RPC_CHANNELS.terminal.OPEN, 's1')
    expect(t.spawned).toHaveLength(1)
    t.shellOf('s1').emit('x')
    await flush()
    expect(t.dataTo('s1').map(d => d.to).sort()).toEqual(['A', 'B'])
  })

  it('C3: a client that disconnects is detached; the others still get the output', async () => {
    const t = setup('attached')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    await t.call('B', RPC_CHANNELS.terminal.OPEN, 's1')
    // What cleanupRpcClientResources calls when a client goes
    detachTerminalClient('A')
    t.shellOf('s1').emit('after A left')
    await flush()
    expect(t.dataTo('s1')).toEqual([{ to: 'B', data: 'after A left' }])
    expect(t.handle.attachedClients('s1')).toEqual(['B'])
    t.handle.detachClient('B')
    t.clear()
    t.shellOf('s1').emit('nobody')
    await flush()
    expect(t.dataTo('s1')).toEqual([])
  })

  it('C4: a client on two terminals still gets the other one after one closes', async () => {
    const t = setup('attached')
    const task = t.terminals.startTask('s1', 'bun --version && sleep 600', '/data/workspace', { file: 'bash', args: ['-c', 'x'], env: {}, sandboxed: true })
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, task.terminalId)
    await t.call('A', RPC_CHANNELS.terminal.CLOSE, 's1')
    expect(t.handle.attachedClients('s1')).toEqual([])
    t.shellOf(task.terminalId).emit('task output')
    await flush()
    expect(t.dataTo(task.terminalId)).toEqual([{ to: 'A', data: 'task output' }])
  })

  it('C5: restart by a second client attaches it too, and keeps the first', async () => {
    const t = setup('attached')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    const first = t.shellOf('s1')
    await t.call('B', RPC_CHANNELS.terminal.RESTART, 's1')
    expect(first.killed).toBe(true)
    const second = t.shellOf('s1')
    expect(second).not.toBe(first)
    t.clear()
    second.emit('fresh shell')
    await flush()
    expect(t.dataTo('s1').map(d => d.to).sort()).toEqual(['A', 'B'])
  })

  it("a task's output reaches no one until a client opens its terminal", async () => {
    const t = setup('attached')
    const task = t.terminals.startTask('s1', 'npm run dev', '/data/workspace', { file: 'bash', args: ['-c', 'npm run dev'], env: {}, sandboxed: true })
    t.shellOf(task.terminalId).emit('ready on :3000')
    await flush()
    expect(t.dataTo(task.terminalId)).toEqual([])
    const info = await t.call('B', RPC_CHANNELS.terminal.OPEN, task.terminalId) as { buffer: string }
    // What it printed before comes with the screen
    expect(info.buffer).toContain('ready on :3000')
    t.shellOf(task.terminalId).emit('GET /')
    await flush()
    expect(t.dataTo(task.terminalId)).toEqual([{ to: 'B', data: 'GET /' }])
  })

  it('a failed first open leaves the client unattached', async () => {
    let refuse = true
    const t = setup('attached', { refuseShell: () => refuse })
    await expect(t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')).rejects.toThrow('launcher refused')
    expect(t.handle.attachedClients('s1')).toEqual([])
    refuse = false
    await t.call('B', RPC_CHANNELS.terminal.OPEN, 's1')
    t.shellOf('s1').emit('x')
    await flush()
    expect(t.dataTo('s1').map(d => d.to)).toEqual(['B'])
  })

  it("a restart whose shell is refused drops the terminal's clients with it", async () => {
    let refuse = false
    const t = setup('attached', { refuseShell: () => refuse })
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    refuse = true
    await expect(t.call('A', RPC_CHANNELS.terminal.RESTART, 's1')).rejects.toThrow('launcher refused')
    // The old shell is gone and no new one started
    expect(t.handle.attachedClients('s1')).toEqual([])
    refuse = false
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    expect(t.handle.attachedClients('s1')).toEqual(['A'])
  })

  it("one client's refused open does not detach another client whose open is waiting", async () => {
    let letShellStart!: () => void
    let calls = 0
    const t = setup('attached', { shellGate: new Promise<void>(resolve => { letShellStart = resolve }), refuseShell: () => ++calls === 1 })
    const a = t.call('A', RPC_CHANNELS.terminal.OPEN, 's1').catch((error: Error) => error)
    const b = t.call('B', RPC_CHANNELS.terminal.OPEN, 's1')
    letShellStart()
    expect((await a as Error).message).toBe('launcher refused')
    await b
    expect(t.handle.attachedClients('s1')).toEqual(['B'])
    t.shellOf('s1').emit('x')
    await flush()
    expect(t.dataTo('s1').map(d => d.to)).toEqual(['B'])
  })

  it('a closed terminal forgets its clients; a new shell goes only to whoever opens it', async () => {
    const t = setup('attached')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    await t.call('A', RPC_CHANNELS.terminal.CLOSE, 's1')
    expect(t.handle.attachedClients('s1')).toEqual([])
    await t.call('B', RPC_CHANNELS.terminal.OPEN, 's1')
    t.shellOf('s1').emit('x')
    await flush()
    expect(t.dataTo('s1').map(d => d.to)).toEqual(['B'])
  })

  it("a deleted session's terminals forget their clients", async () => {
    const t = setup('attached')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's2')
    t.terminals.closeSession('s1')
    expect(t.handle.attachedClients('s1')).toEqual([])
    expect(t.handle.attachedClients('s2')).toEqual(['A'])
  })

  it("another terminal's list change while a shell starts keeps that shell's clients", async () => {
    let letShellStart!: () => void
    const t = setup('attached', { shellGate: new Promise<void>(resolve => { letShellStart = resolve }) })
    const task = t.terminals.startTask('s1', 'sleep 600', '/data/workspace', { file: 'bash', args: ['-c', 'sleep 600'], env: {}, sandboxed: true })
    const opening = t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    // A list change of the same session before the shell exists
    await t.call('B', RPC_CHANNELS.terminal.STOP, task.terminalId)
    expect(t.terminals.has('s1')).toBe(false)
    expect(t.handle.attachedClients('s1')).toEqual(['A'])
    letShellStart()
    await opening
    expect(t.handle.attachedClients('s1')).toEqual(['A'])
  })

  it('a view that says who it is hears which part of its typing came last, and none is typed twice (#2305)', async () => {
    const t = setup('attached')
    const open = async (by?: unknown) => (await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1', undefined, by) as { typed?: number }).typed
    const write = (data: string, part?: unknown) => t.call('A', RPC_CHANNELS.terminal.WRITE, 's1', data, part)
    expect([await open(), await open('tab-1')]).toEqual([undefined, 0])
    await write('ec', { by: 'tab-1', n: 1 })
    await write('ho', { by: 'tab-1', n: 2 })
    // sent again after a break, and one that comes late
    await write('ho', { by: 'tab-1', n: 2 })
    await write('ec', { by: 'tab-1', n: 1 })
    await write(' hi', { by: 'tab-1', n: 3 })
    expect([await open('tab-1'), await open('tab-2')]).toEqual([3, 0])
    // another view counts for itself; a page of before counts nothing, and nothing that is no part stops a write
    await write('\r', { by: 'tab-2', n: 1 })
    for (const part of [undefined, null, 'x', {}, { by: 1, n: 1 }, { by: 'tab-1' }, { by: 'tab-1', n: '1' }, { by: 'x'.repeat(65), n: 1 }]) await write('.', part)
    expect(t.shellOf('s1').written.join('')).toBe('echo hi\r........')
    // what 50 others typed since makes it forget the oldest; a new process has got nothing
    for (let i = 0; i < 50; i++) await write('-', { by: `other-${i}`, n: 7 })
    expect([await open('tab-1'), await open('other-0'), await open('other-49')]).toEqual([0, 7, 7])
    const startedAt = async () => (await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1') as { startedAt?: number }).startedAt
    const first = await startedAt()
    expect(await startedAt()).toBe(first!)
    await t.call('A', RPC_CHANNELS.terminal.RESTART, 's1')
    expect(await open('other-49')).toBe(0)
    expect(await startedAt()).toBeGreaterThan(first!)
  })

  it('write, resize, getOutput, list and stop reach the manager', async () => {
    const t = setup('attached')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    await t.call('A', RPC_CHANNELS.terminal.WRITE, 's1', 'echo hi\r')
    expect(t.shellOf('s1').written).toEqual(['echo hi\r'])
    await t.call('A', RPC_CHANNELS.terminal.RESIZE, 's1', 100, 40)
    t.shellOf('s1').emit('hi\r\n')
    await flush()
    const output = await t.call('B', RPC_CHANNELS.terminal.GET_OUTPUT, 's1') as { text: string }
    expect(output.text).toContain('hi')
    const list = await t.call('B', RPC_CHANNELS.terminal.LIST, 's1') as Array<{ terminalId: string }>
    expect(list.map(l => l.terminalId)).toEqual(['s1'])
    const stopped = await t.call('A', RPC_CHANNELS.terminal.STOP, 's1') as { running: boolean }
    expect(stopped.running).toBe(false)
  })

  it('dispose stops the pushes and the disconnect cleanup', async () => {
    const t = setup('attached')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    t.handle.dispose()
    t.clear()
    t.shellOf('s1').emit('x')
    await flush()
    expect(t.pushed).toEqual([])
  })
})

describe("push: 'all' (desktop)", () => {
  it('C6: every window gets output, exits and list changes, opened or not', async () => {
    const t = setup('all')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    t.shellOf('s1').emit('hi')
    await flush()
    expect(t.dataTo('s1')).toEqual([{ to: 'all', data: 'hi' }])
    const task = t.terminals.startTask('s1', 'sleep 600', '/data/workspace', { file: 'bash', args: ['-c', 'sleep 600'], env: {}, sandboxed: false })
    t.shellOf(task.terminalId).emit('task')
    await flush()
    expect(t.dataTo(task.terminalId)).toEqual([{ to: 'all', data: 'task' }])
    t.shellOf('s1').exit(0)
    await flush()
    expect(t.exitsTo('s1')).toEqual(['all'])
    expect(t.handle.attachedClients('s1')).toEqual([])
    // A disconnect changes nothing
    detachTerminalClient('A')
    t.shellOf(task.terminalId).emit('more')
    await flush()
    expect(t.dataTo(task.terminalId).at(-1)).toEqual({ to: 'all', data: 'more' })
  })
})

describe('cleanupRpcClientResources', () => {
  it("detaches the client's terminals", async () => {
    const t = setup('attached')
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    const { cleanupRpcClientResources } = await import('../index')
    cleanupRpcClientResources('A')
    expect(t.handle.attachedClients('s1')).toEqual([])
  })
})

describe('the cloud limits through the handlers (RUN-07 step 6)', () => {
  /** A handler's refusal as the transport sees it: thrown, or a rejected promise */
  const refusal = async (run: () => Promise<unknown>) => {
    try {
      await run()
      return null
    } catch (error) {
      return error as Error & { code?: string }
    }
  }

  it("N1: a 1 MiB terminal:write is refused in words, the shell gets nothing, and a viewer's getOutput and list still work", async () => {
    const t = setup('attached', { limits: CLOUD_TERMINAL_LIMITS })
    await t.call('A', RPC_CHANNELS.terminal.OPEN, 's1')
    const error = await refusal(() => t.call('A', RPC_CHANNELS.terminal.WRITE, 's1', 'x'.repeat(1024 * 1024)))
    expect(error?.message).toBe('Input too large for one write.')
    // The transport passes on only its own codes: a client gets HANDLER_ERROR with these words
    expect(error?.code).toBe('input_too_large')
    expect(t.shellOf('s1').written).toEqual([])
    const listed = await t.call('B', RPC_CHANNELS.terminal.LIST, 's1') as Array<{ terminalId: string }>
    expect(listed.map(l => l.terminalId)).toEqual(['s1'])
    expect(await t.call('B', RPC_CHANNELS.terminal.GET_OUTPUT, 's1')).not.toBeNull()
    // 64 KiB still goes through
    await t.call('A', RPC_CHANNELS.terminal.WRITE, 's1', 'y'.repeat(65536))
    expect(t.shellOf('s1').written.map(w => w.length)).toEqual([65536])
  })

  it('N2: the 17th terminal:open is refused with the limit message and attaches no one', async () => {
    const t = setup('attached', { limits: CLOUD_TERMINAL_LIMITS })
    for (let i = 1; i <= 16; i++) await t.call('A', RPC_CHANNELS.terminal.OPEN, `s${i}`)
    const error = await refusal(() => t.call('B', RPC_CHANNELS.terminal.OPEN, 's17'))
    expect(error?.message).toBe(terminalLimitMessage(16))
    expect(t.handle.attachedClients('s17')).toEqual([])
    expect(t.spawned).toHaveLength(16)
    // A second open of a session that has its shell is that shell, not a 17th
    await t.call('B', RPC_CHANNELS.terminal.OPEN, 's1')
    expect(t.spawned).toHaveLength(16)
    expect(t.handle.attachedClients('s1').sort()).toEqual(['A', 'B'])
  })
})
