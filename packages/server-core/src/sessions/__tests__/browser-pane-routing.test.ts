/**
 * Which browser pane manager a session's browser tools use (session-manager/browser-clients.ts),
 * including a session that is still being created: a branch builds its agent before it joins
 * `sessions`, and on a headless server that used to make branching fail.
 */
import { describe, expect, it } from 'bun:test'
import type { IBrowserPaneManager } from '../../handlers'
import type { RpcServer } from '../../transport/types'
import { RemoteBrowserPaneManager } from '../RemoteBrowserPaneManager'
import type { SessionManager } from '../SessionManager'
import { getBrowserPaneManagerForSession } from '../session-manager/browser-clients'

const rpcServer: RpcServer = {
  handle() {},
  push() {},
  async invokeClient() { return undefined },
  hasClientCapability: () => false,
  findClientsWithCapability: () => [],
}

function manager(opts: { local?: IBrowserPaneManager; rpc?: boolean; sessions?: Record<string, string> } = {}) {
  const sessions = new Map(Object.entries(opts.sessions ?? {}).map(([id, ws]) => [id, { workspace: { id: ws } }]))
  return {
    browserPaneManager: opts.local ?? null,
    rpcServer: opts.rpc === false ? null : rpcServer,
    remoteBpms: new Map<string, RemoteBrowserPaneManager>(),
    sessions,
    getBrowserHostClient: () => null,
  } as unknown as SessionManager & { remoteBpms: Map<string, RemoteBrowserPaneManager> }
}

const lookup = (m: SessionManager, sid: string, ws?: string) => getBrowserPaneManagerForSession.call(m, sid, ws)

describe('getBrowserPaneManagerForSession', () => {
  it('returns the local manager on the desktop, whatever the session', () => {
    const local = {} as IBrowserPaneManager
    expect(lookup(manager({ local }), 'unknown')).toBe(local)
    expect(lookup(manager({ local }), 'unknown', 'ws-1')).toBe(local)
  })

  it('builds one remote bridge per known session on a headless server and reuses it', () => {
    const m = manager({ sessions: { s1: 'ws-1' } })
    const first = lookup(m, 's1')
    expect(first).toBeInstanceOf(RemoteBrowserPaneManager)
    expect(lookup(m, 's1')).toBe(first)
    expect(m.remoteBpms.size).toBe(1)
  })

  it('builds a bridge for a session being created when its workspace is named', () => {
    const m = manager()
    expect(lookup(m, 'branch-1')).toBeNull()
    const bridge = lookup(m, 'branch-1', 'ws-1')
    expect(bridge).toBeInstanceOf(RemoteBrowserPaneManager)
    // Once registered, the same bridge comes back without the hint
    ;(m as unknown as { sessions: Map<string, unknown> }).sessions.set('branch-1', { workspace: { id: 'ws-1' } })
    expect(lookup(m, 'branch-1')).toBe(bridge)
  })

  it("prefers the registered session's workspace over the hint", () => {
    const m = manager({ sessions: { s1: 'ws-real' } })
    const bridge = lookup(m, 's1', 'ws-other') as unknown as { workspaceId: string }
    expect(bridge.workspaceId).toBe('ws-real')
  })

  it('returns null with neither a local manager nor an RPC server', () => {
    expect(lookup(manager({ rpc: false, sessions: { s1: 'ws-1' } }), 's1', 'ws-1')).toBeNull()
  })
})
