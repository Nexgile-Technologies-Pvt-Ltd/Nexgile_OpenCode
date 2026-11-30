/**
 * The Run and Debug handlers (RUN-13 step 3), on a fake manager:
 * - `push: 'attached'` (cloud): a session's state and output go only to the client that started it and to clients
 *   that asked for its state; a restart adds the client that restarted it; a disconnect detaches the client while
 *   the session runs on (A8, A9e).
 * - `push: 'all'` (desktop): every window gets everything, as before.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import {
  RPC_CHANNELS,
  type DebugBreakpointResult,
  type DebugEvaluateResult,
  type DebugLaunchConfigsResult,
  type DebugScope,
  type DebugSessionState,
  type DebugSourceBreakpoint,
  type DebugStartRequest,
  type DebugStepCommand,
  type DebugVariable,
  type PushTarget,
} from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { DebugManagerEvents } from '../../../debug/debug-manager'
import { detachDebugClient, HANDLED_CHANNELS, registerDebugHandlers, type DebugHandlerManager, type DebugHandlers, type DebugPushMode } from '../debug'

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

const state = (key: string, status: DebugSessionState['status'] = 'running'): DebugSessionState => ({
  key,
  status,
  config: { name: 'app.js', type: 'node', program: '/w/app.js' },
  threadId: null,
  frames: [],
})

class FakeManager implements DebugHandlerManager {
  events: DebugManagerEvents = { onState: () => {}, onOutput: () => {} }
  sessions = new Map<string, DebugSessionState>()
  calls: string[] = []
  refuse: string | null = null
  setEvents(events: DebugManagerEvents) { this.events = events }
  async start(key: string, _request: DebugStartRequest) {
    this.calls.push(`start ${key}`)
    if (this.refuse) throw new Error(this.refuse)
    const s = state(key, 'starting')
    this.sessions.set(key, s)
    this.events.onState(s)
    return s
  }
  async stop(key: string) { this.calls.push(`stop ${key}`) }
  async restart(key: string) { this.calls.push(`restart ${key}`); return this.sessions.get(key) ?? null }
  getState(key: string) { return this.sessions.get(key) ?? null }
  async command(key: string, command: DebugStepCommand) { this.calls.push(`command ${key} ${command}`) }
  async setBreakpoints(key: string, path: string, breakpoints: DebugSourceBreakpoint[]): Promise<DebugBreakpointResult[]> {
    this.calls.push(`breakpoints ${key} ${path}`)
    return breakpoints.map(b => ({ line: b.line, verified: true }))
  }
  async scopes(key: string, frameId: number): Promise<DebugScope[]> { this.calls.push(`scopes ${key} ${frameId}`); return [] }
  async variables(key: string, ref: number): Promise<DebugVariable[]> { this.calls.push(`variables ${key} ${ref}`); return [] }
  async evaluate(key: string, expression: string, frameId?: number): Promise<DebugEvaluateResult> {
    this.calls.push(`evaluate ${key} ${expression} ${frameId}`)
    return { result: '42', variablesReference: 0 }
  }
  output(key: string, text: string) { this.events.onOutput(key, { category: 'stdout', text }) }
}

const registered: DebugHandlers[] = []
afterEach(() => {
  for (const handlers of registered.splice(0)) handlers.dispose()
})

function setup(push: DebugPushMode) {
  const { server, handlers, pushed, call } = fakeServer()
  const manager = new FakeManager()
  const roots: string[] = []
  const launchConfigs = async (root: string): Promise<DebugLaunchConfigsResult> => { roots.push(root); return { configs: [] } }
  const debug = registerDebugHandlers(server, { manager, launchConfigs, push })
  registered.push(debug)
  const to = (channel: string) => pushed.filter(p => p.channel === channel).map(p => (p.target.to === 'client' ? p.target.clientId : p.target.to))
  return { handlers, pushed, call, manager, debug, to, roots }
}

const request: DebugStartRequest = { config: { name: 'app.js', type: 'node', program: '/w/app.js' }, breakpoints: {} }

describe('the debug handlers', () => {
  it('handle the ten debug channels and pass each call to the manager', async () => {
    const { handlers, call, manager, roots } = setup('attached')
    expect([...handlers.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
    expect(HANDLED_CHANNELS).toHaveLength(10)
    await call('c1', RPC_CHANNELS.debug.START, 's1', request)
    await call('c1', RPC_CHANNELS.debug.SET_BREAKPOINTS, 's1', '/w/app.js', [{ line: 3 }])
    await call('c1', RPC_CHANNELS.debug.COMMAND, 's1', 'next')
    await call('c1', RPC_CHANNELS.debug.SCOPES, 's1', 7)
    await call('c1', RPC_CHANNELS.debug.VARIABLES, 's1', 9)
    expect(await call('c1', RPC_CHANNELS.debug.EVALUATE, 's1', 'a + b', 7)).toEqual({ result: '42', variablesReference: 0 })
    await call('c1', RPC_CHANNELS.debug.RESTART, 's1')
    await call('c1', RPC_CHANNELS.debug.STOP, 's1')
    await call('c1', RPC_CHANNELS.debug.LAUNCH_CONFIGS, '/w')
    expect(manager.calls).toEqual(['start s1', 'breakpoints s1 /w/app.js', 'command s1 next', 'scopes s1 7', 'variables s1 9', 'evaluate s1 a + b 7', 'restart s1', 'stop s1'])
    expect(roots).toEqual(['/w'])
  })

  it('refuse a step command it does not know', async () => {
    const { call } = setup('all')
    await expect(call('c1', RPC_CHANNELS.debug.COMMAND, 's1', 'rm -rf')).rejects.toThrow('Unknown debug command: rm -rf')
  })
})

describe('push: attached (cloud)', () => {
  it('sends a session\'s state and output only to the client that started it (A8)', async () => {
    const { call, manager, to } = setup('attached')
    await call('starter', RPC_CHANNELS.debug.START, 's1', request)
    await call('other', RPC_CHANNELS.debug.START, 's2', request)
    manager.output('s1', 'hello\n')
    manager.output('s2', 'there\n')
    expect(to(RPC_CHANNELS.debug.STATE)).toEqual(['starter', 'other'])
    expect(to(RPC_CHANNELS.debug.OUTPUT)).toEqual(['starter', 'other'])
  })

  it('a client that asks for a session\'s state gets its next pushes; asking for a key with no session attaches nothing', async () => {
    const { call, manager, to, debug } = setup('attached')
    await call('starter', RPC_CHANNELS.debug.START, 's1', request)
    expect(await call('watcher', RPC_CHANNELS.debug.GET_STATE, 's1')).toMatchObject({ key: 's1' })
    expect(await call('watcher', RPC_CHANNELS.debug.GET_STATE, 'nothing')).toBeNull()
    manager.output('s1', 'hello\n')
    expect(to(RPC_CHANNELS.debug.OUTPUT)).toEqual(['starter', 'watcher'])
    expect(debug.attachedClients('nothing')).toEqual([])
  })

  it('a new start for the key goes to its starter only; a restart adds the client that restarted it (C19)', async () => {
    const { call, manager, debug } = setup('attached')
    await call('a', RPC_CHANNELS.debug.START, 's1', request)
    await call('b', RPC_CHANNELS.debug.GET_STATE, 's1')
    await call('c', RPC_CHANNELS.debug.START, 's1', request)
    expect(debug.attachedClients('s1')).toEqual(['c'])
    await call('d', RPC_CHANNELS.debug.RESTART, 's1')
    expect(debug.attachedClients('s1').sort()).toEqual(['c', 'd'])
    manager.output('s1', 'x')
  })

  it('a refused start leaves the running session\'s clients as they were', async () => {
    const { call, manager, debug } = setup('attached')
    await call('a', RPC_CHANNELS.debug.START, 's1', request)
    manager.refuse = 'Two debug sessions are already running. Stop one first.'
    await expect(call('b', RPC_CHANNELS.debug.START, 's1', request)).rejects.toThrow('Two debug sessions are already running. Stop one first.')
    expect(debug.attachedClients('s1')).toEqual(['a'])
    await expect(call('b', RPC_CHANNELS.debug.START, 's9', request)).rejects.toThrow('Stop one first.')
    expect(debug.attachedClients('s9')).toEqual([])
  })

  it('a disconnect detaches the client; the session is not stopped and its output then goes nowhere (A9e)', async () => {
    const { call, manager, to } = setup('attached')
    await call('starter', RPC_CHANNELS.debug.START, 's1', request)
    detachDebugClient('starter')
    manager.output('s1', 'after\n')
    expect(to(RPC_CHANNELS.debug.OUTPUT)).toEqual([])
    expect(manager.calls).toEqual(['start s1'])
  })

  it('cleanupRpcClientResources (a cloud client goes) detaches it the same way', async () => {
    const { call, manager, debug } = setup('attached')
    await call('starter', RPC_CHANNELS.debug.START, 's1', request)
    const { cleanupRpcClientResources } = await import('../index')
    cleanupRpcClientResources('starter')
    expect(debug.attachedClients('s1')).toEqual([])
    expect(manager.calls).toEqual(['start s1'])
  })
})

describe('push: all (desktop)', () => {
  it('sends every session\'s state and output to everyone', async () => {
    const { call, manager, to } = setup('all')
    await call('c1', RPC_CHANNELS.debug.START, 's1', request)
    manager.output('s1', 'x')
    manager.output('s2', 'y')
    detachDebugClient('c1')
    manager.output('s1', 'z')
    expect(to(RPC_CHANNELS.debug.STATE)).toEqual(['all'])
    expect(to(RPC_CHANNELS.debug.OUTPUT)).toEqual(['all', 'all', 'all'])
  })
})
