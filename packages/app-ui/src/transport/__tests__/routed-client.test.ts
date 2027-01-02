/**
 * RoutedClient tests — channel routing, workspace switch, listener re-subscription.
 *
 * HND-05 (#470): restored from `b238e06a^:apps/electron/src/transport/__tests__/routed-client.test.ts` with the
 * switch result's `cloud` target in place of `remoteServer`, plus the cloud workspace cases: every LOCAL_ONLY channel
 * stays local, a channel RUN-10's table does not offer on the runner answers NOT_OFFERED_IN_CLOUD, workspace ids are
 * translated both ways, and a connection is replaced before its token ends.
 */

import { afterEach, describe, it, expect, mock } from 'bun:test'
import { CLOUD_REFRESH_BEFORE_MS, FOLLOWS_CLOUD_WORKSPACE, NOT_OFFERED_IN_CLOUD_MESSAGE, RoutedClient, goesToRunner, replaceId, staysLocal } from '../routed-client'
import type { WsRpcClient, TransportConnectionState } from '../client'
import type { CloudWorkspaceTarget } from '@nexgile/core/types'

// ---------------------------------------------------------------------------
// Minimal WsRpcClient stub
// ---------------------------------------------------------------------------

function stubClient(overrides?: Partial<WsRpcClient>): WsRpcClient {
  const listeners = new Map<string, Set<(...args: any[]) => void>>()
  const capabilities = new Map<string, (...args: any[]) => any>()
  const stateListeners = new Set<(state: TransportConnectionState) => void>()
  let state: TransportConnectionState = { mode: 'local', status: 'connected', url: 'ws://127.0.0.1:9000', attempt: 0, updatedAt: Date.now() }

  return {
    connect: mock(() => {}),
    destroy: mock(() => {}),
    invoke: mock(async () => undefined),
    on: mock((channel: string, cb: (...args: any[]) => void) => {
      let set = listeners.get(channel)
      if (!set) { set = new Set(); listeners.set(channel, set) }
      set.add(cb)
      return () => { set!.delete(cb) }
    }),
    handleCapability: mock((channel: string, handler: (...args: any[]) => any) => {
      capabilities.set(channel, handler)
    }),
    isChannelAvailable: mock(() => true),
    getConnectionState: mock((): TransportConnectionState => state),
    onConnectionStateChanged: mock((cb: (state: TransportConnectionState) => void) => {
      stateListeners.add(cb)
      cb(state)
      return () => { stateListeners.delete(cb) }
    }),
    reconnectNow: mock(() => {}),
    emitReconnected: mock((isStale: boolean) => {
      const set = listeners.get('__transport:reconnected')
      if (!set) return
      for (const cb of set) {
        try { cb(isStale) } catch { /* listener errors must not break transport */ }
      }
    }),
    // expose internals for assertions
    _listeners: listeners,
    _capabilities: capabilities,
    /** Sets the stub's state and tells its listeners. */
    _setState: (next: Partial<TransportConnectionState>) => {
      state = { ...state, ...next, updatedAt: Date.now() }
      for (const cb of [...stateListeners]) cb(state)
    },
    /** Pushes an event to the stub's listeners. */
    _emit: (channel: string, ...args: any[]) => {
      for (const cb of listeners.get(channel) ?? []) cb(...args)
    },
    ...overrides,
  } as any
}

// Use real channel constants — RoutedClient routes based on isLocalOnly()
import { isLocalOnly, LOCAL_ONLY_CHANNELS, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { isAvailableOnRunner } from '@nexgile/shared/protocol/cloud-availability'

const LOCAL_CHANNEL = RPC_CHANNELS.window.GET_WORKSPACE   // LOCAL_ONLY
const REMOTE_CHANNEL = RPC_CHANNELS.sessions.GET           // REMOTE_ELIGIBLE
const SWITCH_CHANNEL = RPC_CHANNELS.window.SWITCH_WORKSPACE

const CLOUD: CloudWorkspaceTarget = {
  apiUrl: 'https://cloud.example',
  orgId: '01936f3c-7a2b-7c4d-8e5f-60718293a4b1',
  orgName: 'Acme Dev',
  workspaceId: '01936f3c-7a2b-7c4d-8e5f-60718293a4c1',
}
const LOCAL_ID = 'ws-local-cloud'
const ENGINE_ID = 'engine-ws-1'

/** A stub of a cloud client that answers the runner's engine workspace. */
function cloudStub(overrides?: Partial<WsRpcClient>): WsRpcClient {
  return stubClient({
    invoke: mock(async (channel: string, ...args: any[]) => {
      if (channel === RPC_CHANNELS.workspaces.GET) return [{ id: ENGINE_ID, name: 'Workspace' }]
      if (channel === RPC_CHANNELS.window.SWITCH_WORKSPACE) return { workspaceId: args[0] }
      return { channel, args }
    }),
    ...overrides,
  })
}

/** A routed client whose local server answers the switch with `cloud` (or none for `local`). */
function routedWithCloud(next: WsRpcClient | (() => WsRpcClient), onToken?: { report?: (expiresAt: number) => void }) {
  const local = stubClient({
    invoke: mock(async (channel: string, id?: string) => channel === SWITCH_CHANNEL ? { workspaceId: id, cloud: id === LOCAL_ID ? CLOUD : null } : 'local-result'),
  })
  const routed = new RoutedClient(local, local)
  const factory = mock((_cloud: CloudWorkspaceTarget, report: (expiresAt: number) => void) => {
    if (onToken) onToken.report = report
    return typeof next === 'function' ? next() : next
  })
  routed.setClientFactory(factory)
  return { local, routed, factory }
}

const made: RoutedClient[] = []
afterEach(() => {
  for (const r of made.splice(0)) r.destroy()
})

describe('RoutedClient', () => {
  describe('routing', () => {
    it('routes LOCAL_ONLY invokes to localClient', async () => {
      const local = stubClient({ invoke: mock(async () => 'local-result') })
      const workspace = stubClient()
      const routed = new RoutedClient(local, workspace)

      const result = await routed.invoke(LOCAL_CHANNEL)
      expect(result).toBe('local-result')
      expect(local.invoke).toHaveBeenCalledWith(LOCAL_CHANNEL)
      expect(workspace.invoke).not.toHaveBeenCalled()
    })

    it('routes REMOTE_ELIGIBLE invokes to workspaceClient', async () => {
      const local = stubClient()
      const workspace = stubClient({ invoke: mock(async () => 'ws-result') })
      const routed = new RoutedClient(local, workspace)

      const result = await routed.invoke(REMOTE_CHANNEL)
      expect(result).toBe('ws-result')
      expect(workspace.invoke).toHaveBeenCalledWith(REMOTE_CHANNEL)
      expect(local.invoke).not.toHaveBeenCalled()
    })

    it('routes LOCAL_ONLY listeners to localClient', () => {
      const local = stubClient()
      const workspace = stubClient()
      const routed = new RoutedClient(local, workspace)

      const cb = mock(() => {})
      routed.on(LOCAL_CHANNEL, cb)

      expect(local.on).toHaveBeenCalledWith(LOCAL_CHANNEL, cb)
      expect(workspace.on).not.toHaveBeenCalledWith(LOCAL_CHANNEL, expect.any(Function))
    })

    it('routes REMOTE_ELIGIBLE listeners to workspaceClient', () => {
      const local = stubClient()
      const workspace = stubClient()
      const routed = new RoutedClient(local, workspace)

      const cb = mock(() => {})
      routed.on(REMOTE_CHANNEL, cb)

      // HND-05: a cloud client's listener is wrapped (it maps the engine workspace id back)
      expect(workspace.on).toHaveBeenCalledWith(REMOTE_CHANNEL, expect.any(Function))
      ;(workspace as any)._emit(REMOTE_CHANNEL, 'event')
      expect(cb).toHaveBeenCalledWith('event')
    })
  })

  describe('workspace switch', () => {
    // SWITCH_WORKSPACE is LOCAL_ONLY — the switch result mock goes on localClient
    it('swaps workspaceClient when SWITCH_WORKSPACE returns a cloud target', async () => {
      const local = stubClient({
        invoke: mock(async () => ({ workspaceId: 'ws-2', cloud: CLOUD })),
      })
      const workspace = stubClient()

      const newRemote = cloudStub()
      const routed = new RoutedClient(local, workspace)
      routed.setClientFactory(() => newRemote)

      await routed.invoke(SWITCH_CHANNEL)

      // New client should have been connected
      expect(newRemote.connect).toHaveBeenCalled()
      // Old workspace client should have been destroyed (it's not the local client)
      expect(workspace.destroy).toHaveBeenCalled()
      expect(routed.getCloudTarget()).toEqual(CLOUD)
    })

    it('reverts to localClient when switching to local workspace', async () => {
      const local = stubClient({
        invoke: mock(async () => ({
          workspaceId: 'ws-local',
          cloud: null,
        })),
      })
      const remoteWs = stubClient()

      const routed = new RoutedClient(local, remoteWs)
      await routed.invoke(SWITCH_CHANNEL)

      // Remote client should be destroyed
      expect(remoteWs.destroy).toHaveBeenCalled()
      // Subsequent REMOTE_ELIGIBLE calls should go to localClient
      await routed.invoke(REMOTE_CHANNEL)
      expect(local.invoke).toHaveBeenCalledWith(REMOTE_CHANNEL)
    })

    it('re-subscribes REMOTE_ELIGIBLE listeners on swap (make-before-break)', async () => {
      const local = stubClient({
        invoke: mock(async () => ({ workspaceId: 'ws-2', cloud: CLOUD })),
      })
      const workspace = stubClient()

      const newRemote = cloudStub()
      const routed = new RoutedClient(local, workspace)
      routed.setClientFactory(() => newRemote)

      // Subscribe a listener before switch
      const cb = mock(() => {})
      routed.on(REMOTE_CHANNEL, cb)
      expect(workspace.on).toHaveBeenCalledWith(REMOTE_CHANNEL, expect.any(Function))

      // Trigger switch
      await routed.invoke(SWITCH_CHANNEL)

      // Listener should be re-subscribed on the new client
      expect(newRemote.on).toHaveBeenCalledWith(REMOTE_CHANNEL, expect.any(Function))
      ;(newRemote as any)._emit(REMOTE_CHANNEL, 'pushed')
      expect(cb).toHaveBeenCalledWith('pushed')
    })

    it('re-registers capabilities on swap', async () => {
      const local = stubClient({
        invoke: mock(async () => ({ workspaceId: 'ws-2', cloud: CLOUD })),
      })
      const workspace = stubClient()

      const newRemote = cloudStub()
      const routed = new RoutedClient(local, workspace)
      routed.setClientFactory(() => newRemote)

      const handler = mock(async () => 'capability-result')
      routed.handleCapability('test:capability', handler)

      await routed.invoke(SWITCH_CHANNEL)

      expect(newRemote.handleCapability).toHaveBeenCalledWith('test:capability', handler)
    })
  })

  describe('connection state', () => {
    it('delegates getConnectionState to workspaceClient', () => {
      const expectedState: TransportConnectionState = {
        mode: 'remote', status: 'reconnecting', url: 'wss://remote:9001',
        attempt: 2, updatedAt: Date.now(),
      }
      const local = stubClient()
      const workspace = stubClient({ getConnectionState: mock(() => expectedState) })
      const routed = new RoutedClient(local, workspace)

      expect(routed.getConnectionState()).toEqual(expectedState)
    })

    it('notifies connection state listeners on change', () => {
      let capturedCb: ((state: TransportConnectionState) => void) | null = null
      const workspace = stubClient({
        onConnectionStateChanged: mock((cb: (state: TransportConnectionState) => void) => {
          capturedCb = cb
          // Initial callback
          cb({ mode: 'remote', status: 'connected', url: 'wss://remote', attempt: 0, updatedAt: Date.now() })
          return () => {}
        }),
      })
      const local = stubClient()
      const routed = new RoutedClient(local, workspace)

      const listener = mock(() => {})
      routed.onConnectionStateChanged(listener)

      // Should have received initial state
      expect(listener).toHaveBeenCalled()

      // Simulate a state change via the captured workspace client callback
      capturedCb!({ mode: 'remote', status: 'reconnecting', url: 'wss://remote', attempt: 1, updatedAt: Date.now() })

      // 1: initial from onConnectionStateChanged → callback(getConnectionState())
      // 2: the simulated change forwarded through connectionStateListeners
      expect(listener).toHaveBeenCalledTimes(2)
    })

    it('delegates reconnectNow to workspaceClient', () => {
      const local = stubClient()
      const workspace = stubClient()
      const routed = new RoutedClient(local, workspace)

      routed.reconnectNow()
      expect(workspace.reconnectNow).toHaveBeenCalled()
    })
  })

  describe('cleanup', () => {
    it('unsubscribes listeners when cleanup function is called', () => {
      const local = stubClient()
      const workspace = stubClient()
      const routed = new RoutedClient(local, workspace)

      const cb = mock(() => {})
      const unsub = routed.on(REMOTE_CHANNEL, cb)

      // Should be tracked
      unsub()

      // After cleanup, switching workspace should not attempt to re-subscribe this listener
      // (no error thrown = success)
      ;(workspace as any)._emit(REMOTE_CHANNEL, 'late')
      expect(cb).not.toHaveBeenCalled()
    })
  })
})

describe('isLocalOnly consistency', () => {
  it('correctly classifies window channels as LOCAL_ONLY', () => {
    expect(isLocalOnly(LOCAL_CHANNEL)).toBe(true)
  })

  it('correctly classifies session channels as REMOTE_ELIGIBLE', () => {
    expect(isLocalOnly(REMOTE_CHANNEL)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// HND-05: a cloud workspace opened from the desktop
// ---------------------------------------------------------------------------

/** Every channel name of RPC_CHANNELS. */
const ALL_CHANNELS = Object.values(RPC_CHANNELS as unknown as Record<string, Record<string, string>>).flatMap(group => Object.values(group))

describe('RoutedClient with a cloud workspace (HND-05)', () => {
  it('sends every LOCAL_ONLY channel but the terminal\'s to the local server while the cloud workspace is active', async () => {
    const cloud = cloudStub()
    const { local, routed } = routedWithCloud(cloud)
    made.push(routed)
    await routed.invoke(SWITCH_CHANNEL, LOCAL_ID)
    ;(local.invoke as any).mockClear()
    ;(cloud.invoke as any).mockClear()
    const stayLocal = [...LOCAL_ONLY_CHANNELS].filter(staysLocal)
    expect(stayLocal.length).toBeGreaterThan(100)
    for (const channel of stayLocal) {
      if (channel === SWITCH_CHANNEL) continue
      await routed.invoke(channel, 'x')
      expect(local.invoke).toHaveBeenLastCalledWith(channel, 'x')
    }
    expect((cloud.invoke as any).mock.calls.filter((c: any[]) => stayLocal.includes(c[0]))).toEqual([])
  })

  it('sends the terminal and folder trust to the cloud workspace (they are about the session\'s folder), and to the local server after', async () => {
    // Only the terminal's and folder trust's LOCAL_ONLY channels follow the workspace, and the runner offers each (RUN-07, RUN-05)
    expect([...FOLLOWS_CLOUD_WORKSPACE].sort()).toEqual([...Object.values(RPC_CHANNELS.terminal), ...Object.values(RPC_CHANNELS.trust)].sort())
    for (const channel of FOLLOWS_CLOUD_WORKSPACE) {
      expect([channel, isLocalOnly(channel), isAvailableOnRunner(channel)]).toEqual([channel, true, true])
    }
    const cloud = cloudStub()
    const { local, routed } = routedWithCloud(cloud)
    made.push(routed)
    await routed.invoke(SWITCH_CHANNEL, LOCAL_ID)
    ;(local.invoke as any).mockClear()

    await routed.invoke(RPC_CHANNELS.terminal.OPEN, 's1', { cols: 80, rows: 24 })
    expect(cloud.invoke).toHaveBeenCalledWith(RPC_CHANNELS.terminal.OPEN, 's1', { cols: 80, rows: 24 })
    expect(local.invoke).not.toHaveBeenCalledWith(RPC_CHANNELS.terminal.OPEN, expect.anything(), expect.anything())
    const cb = mock((..._args: unknown[]) => {})
    routed.on(RPC_CHANNELS.terminal.DATA, cb)
    ;(cloud as any)._emit(RPC_CHANNELS.terminal.DATA, 's1', 'hello')
    expect(cb).toHaveBeenCalledWith('s1', 'hello')
    // The runner's checkout is trusted or not on the runner, not in this computer's trusted folders
    await routed.invoke(RPC_CHANNELS.trust.CHECK, '/workspace/repos/hello-world')
    expect(cloud.invoke).toHaveBeenCalledWith(RPC_CHANNELS.trust.CHECK, '/workspace/repos/hello-world')
    expect(local.invoke).not.toHaveBeenCalledWith(RPC_CHANNELS.trust.CHECK, expect.anything())

    // Back on a workspace of this computer, the terminal is the local server's again, listeners included
    await routed.invoke(SWITCH_CHANNEL, 'ws-plain')
    await routed.invoke(RPC_CHANNELS.terminal.OPEN, 's2', { cols: 80, rows: 24 })
    expect(local.invoke).toHaveBeenLastCalledWith(RPC_CHANNELS.terminal.OPEN, 's2', { cols: 80, rows: 24 })
    await routed.invoke(RPC_CHANNELS.trust.CHECK, '/home/me/project')
    expect(local.invoke).toHaveBeenLastCalledWith(RPC_CHANNELS.trust.CHECK, '/home/me/project')
    expect(local.on).toHaveBeenCalledWith(RPC_CHANNELS.terminal.DATA, cb)
  })

  it('names the person of the cloud workspace once it connected, and nobody for a workspace on this computer', async () => {
    const cloud = cloudStub()
    const { routed } = routedWithCloud(cloud)
    made.push(routed)
    expect(routed.getCloudMember()).toBeNull()
    const seen: unknown[] = []
    routed.onConnectionStateChanged(() => { seen.push(routed.getCloudMember()) })
    await routed.invoke(SWITCH_CHANNEL, LOCAL_ID)
    expect(routed.getCloudMember()).toBeNull()

    ;(cloud as any)._setState({ status: 'connected', member: { id: 'mira', role: 'viewer' } })
    expect(routed.getCloudMember()).toEqual({ id: 'mira', role: 'viewer' })
    expect(seen.at(-1)).toEqual({ id: 'mira', role: 'viewer' })

    await routed.invoke(SWITCH_CHANNEL, 'ws-plain')
    expect(routed.getCloudMember()).toBeNull()
    expect(seen.at(-1)).toBeNull()
  })

  it('answers NOT_OFFERED_IN_CLOUD for a channel RUN-10 does not offer on the runner, and its listeners wait', async () => {
    const notOffered = ALL_CHANNELS.filter(ch => !staysLocal(ch) && !isAvailableOnRunner(ch))
    expect(notOffered.length).toBeGreaterThan(0)
    const cloud = cloudStub()
    const { local, routed } = routedWithCloud(cloud)
    made.push(routed)
    await routed.invoke(SWITCH_CHANNEL, LOCAL_ID)
    for (const channel of notOffered) {
      const error = await routed.invoke(channel).then(() => null, (e: Error & { code?: string }) => e)
      expect([channel, error?.code, error?.message]).toEqual([channel, 'NOT_OFFERED_IN_CLOUD', NOT_OFFERED_IN_CLOUD_MESSAGE])
      expect(routed.isChannelAvailable(channel)).toBe(false)
    }
    expect((cloud.invoke as any).mock.calls.filter((c: any[]) => notOffered.includes(c[0]))).toEqual([])

    // A listener of such a channel is on neither server while the cloud workspace is active, and on the local one after
    const cb = mock(() => {})
    routed.on(notOffered[0]!, cb)
    expect(cloud.on).not.toHaveBeenCalledWith(notOffered[0], expect.any(Function))
    await routed.invoke(SWITCH_CHANNEL, 'ws-plain')
    expect(routed.getCloudTarget()).toBeNull()
    expect(local.on).toHaveBeenCalledWith(notOffered[0], cb)
  })

  it('sends a channel offered on the runner there, with the workspace id mapped to the engine one and back', async () => {
    expect(isAvailableOnRunner(REMOTE_CHANNEL)).toBe(true)
    const cloud = cloudStub()
    const { local, routed } = routedWithCloud(cloud)
    made.push(routed)
    await routed.invoke(SWITCH_CHANNEL, LOCAL_ID)
    expect(cloud.invoke).toHaveBeenCalledWith(RPC_CHANNELS.workspaces.GET)

    const answer = await routed.invoke(REMOTE_CHANNEL, LOCAL_ID, { workspaceId: LOCAL_ID, nested: [LOCAL_ID, 'other'] })
    expect(cloud.invoke).toHaveBeenCalledWith(REMOTE_CHANNEL, ENGINE_ID, { workspaceId: ENGINE_ID, nested: [ENGINE_ID, 'other'] })
    // The stub echoes the arguments: the answer has the local id again
    expect(answer).toEqual({ channel: REMOTE_CHANNEL, args: [LOCAL_ID, { workspaceId: LOCAL_ID, nested: [LOCAL_ID, 'other'] }] })
    expect(local.invoke).not.toHaveBeenCalledWith(REMOTE_CHANNEL, expect.anything(), expect.anything())
    // The runner was told the tab's workspace
    expect(cloud.invoke).toHaveBeenCalledWith(SWITCH_CHANNEL, ENGINE_ID)

    // Events carry the engine id; the listener gets the local one
    const cb = mock(() => {})
    routed.on(RPC_CHANNELS.sessions.EVENT, cb)
    ;(cloud as any)._emit(RPC_CHANNELS.sessions.EVENT, { type: 'x', workspaceId: ENGINE_ID, sessionId: 's1' })
    expect(cb).toHaveBeenCalledWith({ type: 'x', workspaceId: LOCAL_ID, sessionId: 's1' })
  })

  it('a call made before the runner named its workspace waits for it; leaving the workspace fails it', async () => {
    let answerWorkspaces!: (value: unknown) => void
    const cloud = cloudStub({
      invoke: mock(async (channel: string, ...args: any[]) => {
        if (channel === RPC_CHANNELS.workspaces.GET) return new Promise(resolve => { answerWorkspaces = resolve })
        return { channel, args }
      }),
    })
    const { routed } = routedWithCloud(cloud)
    made.push(routed)
    await routed.invoke(SWITCH_CHANNEL, LOCAL_ID)
    const call = routed.invoke(REMOTE_CHANNEL, LOCAL_ID)
    await Bun.sleep(5)
    expect(cloud.invoke).not.toHaveBeenCalledWith(REMOTE_CHANNEL, expect.anything())
    answerWorkspaces([{ id: ENGINE_ID }])
    expect(await call).toEqual({ channel: REMOTE_CHANNEL, args: [LOCAL_ID] })
    expect(cloud.invoke).toHaveBeenCalledWith(REMOTE_CHANNEL, ENGINE_ID)

    const other = cloudStub({ invoke: mock(() => new Promise(() => {})) })
    const second = routedWithCloud(other)
    made.push(second.routed)
    await second.routed.invoke(SWITCH_CHANNEL, LOCAL_ID)
    const waiting = second.routed.invoke(REMOTE_CHANNEL, LOCAL_ID).then(() => 'answered', (e: Error) => e.message)
    await second.routed.invoke(SWITCH_CHANNEL, 'ws-plain')
    expect(await waiting).toBe('The cloud workspace was closed')
  })

  it('keeps __transport:reconnected on the cloud client (the app reloads its sessions after a switch)', async () => {
    const cloud = cloudStub()
    const { routed } = routedWithCloud(cloud)
    made.push(routed)
    const cb = mock(() => {})
    routed.on('__transport:reconnected', cb)
    await routed.invoke(SWITCH_CHANNEL, LOCAL_ID)
    expect(goesToRunner('__transport:reconnected')).toBe(true)
    expect(cb).toHaveBeenCalledWith(true)
  })

  it('tells a runner that has forgotten the window its workspace again, before the page reads anew; one that still knows it, or one that was left, hears nothing', async () => {
    const cloud = cloudStub()
    const { routed } = routedWithCloud(cloud)
    made.push(routed)
    const order: string[] = []
    routed.on('__transport:reconnected', () => order.push('the page reads anew'))
    await routed.invoke(SWITCH_CHANNEL, LOCAL_ID)
    await Bun.sleep(5)
    const ask = cloud.invoke
    const told = () => (ask as ReturnType<typeof mock>).mock.calls.filter(([channel]) => channel === SWITCH_CHANNEL)
    expect(told()).toEqual([[SWITCH_CHANNEL, ENGINE_ID]])

    cloud.invoke = mock(async (channel: string, ...args: any[]) => { if (channel === SWITCH_CHANNEL) order.push('told'); return ask(channel, ...args) }) as never
    order.length = 0
    ;(cloud as any)._emit('__transport:reconnected', true)
    expect(order).toEqual(['told', 'the page reads anew'])
    expect(told()).toHaveLength(2)
    ;(cloud as any)._emit('__transport:reconnected', false)
    expect(told()).toHaveLength(2)

    await routed.invoke(SWITCH_CHANNEL, 'ws-on-this-computer')
    ;(cloud as any)._emit('__transport:reconnected', true)
    expect(told()).toHaveLength(2)
  })

  it('replaces the connection 60 s before its token ends: the new one is swapped in once connected, the old one drains', async () => {
    const first = cloudStub()
    const second = cloudStub()
    ;(second as any)._setState({ status: 'connecting', mode: 'remote' })
    const clients = [first, second]
    const token: { report?: (expiresAt: number) => void } = {}
    const { routed, factory } = routedWithCloud(() => clients.shift()!, token)
    made.push(routed)
    const cb = mock((_value: unknown) => {})
    routed.on(REMOTE_CHANNEL, cb)
    await routed.invoke(SWITCH_CHANNEL, LOCAL_ID)
    expect(factory).toHaveBeenCalledTimes(1)

    // The first client's token ends in 60 s: the replacement starts now
    token.report!(Date.now() + CLOUD_REFRESH_BEFORE_MS)
    await Bun.sleep(5)
    expect(factory).toHaveBeenCalledTimes(2)
    expect(second.connect).toHaveBeenCalled()
    // Not connected yet: calls and events still use the first
    await routed.invoke(REMOTE_CHANNEL)
    expect(first.invoke).toHaveBeenCalledWith(REMOTE_CHANNEL)

    ;(second as any)._setState({ status: 'connected' })
    await Bun.sleep(5)
    expect(second.invoke).toHaveBeenCalledWith(SWITCH_CHANNEL, ENGINE_ID)
    await routed.invoke(REMOTE_CHANNEL, 'after')
    expect(second.invoke).toHaveBeenCalledWith(REMOTE_CHANNEL, 'after')
    ;(second as any)._emit(REMOTE_CHANNEL, 'from-second')
    ;(first as any)._emit(REMOTE_CHANNEL, 'from-first')
    expect(cb.mock.calls).toEqual([['from-second']])
    // The first one drains (its calls in flight finish) instead of closing at once
    expect(first.destroy).not.toHaveBeenCalled()
  })
})

describe('replaceId', () => {
  it('replaces equal strings at any depth and keeps everything else (same object when nothing changed)', () => {
    const untouched = { a: ['x', { b: 'y' }] }
    expect(replaceId(untouched, 'z', 'w')).toBe(untouched)
    expect(replaceId({ a: ['x', { b: 'x-1', c: 'x' }], d: 1, e: null }, 'x', 'y')).toEqual({ a: ['y', { b: 'x-1', c: 'y' }], d: 1, e: null })
    const date = new Date(0)
    expect(replaceId(date, 'x', 'y')).toBe(date)
  })
})
