/**
 * Client routing: per-session browser pane managers and the client that last messaged a session.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { CLIENT_BROWSER_INVOKE } from '@nexgile/server-core/transport'
import type { IBrowserPaneManager } from '@nexgile/server-core/handlers'
import { RemoteBrowserPaneManager } from '../RemoteBrowserPaneManager'
import type { SessionManager } from '../SessionManager'

/**
 * Resolve the {@link IBrowserPaneManager} that owns the user's local browser
 * for a given session. Returns:
 *
 * 1. The locally-injected `browserPaneManager` when present (Electron client co-located
 *    with the agent), regardless of session.
 * 2. A session-bound {@link RemoteBrowserPaneManager} when `rpcServer` is set.
 *    Cached in `remoteBpms` so repeat lookups don't allocate.
 * 3. `null` when there's neither a local BPM nor an RPC server, or the session is unknown.
 *
 * `workspaceId` is for a session that is being created and is not in `sessions` yet (a branch
 * builds its agent before it is registered); without it such a session gets `null`.
 */
export function getBrowserPaneManagerForSession(this: SessionManager, sid: string, workspaceId?: string): IBrowserPaneManager | null {
  if (this.browserPaneManager) return this.browserPaneManager
  if (!this.rpcServer) return null

  const cached = this.remoteBpms.get(sid)
  if (cached) return cached

  const owningWorkspaceId = this.sessions.get(sid)?.workspace.id ?? workspaceId
  if (!owningWorkspaceId) return null

  const bridge = new RemoteBrowserPaneManager({
    sessionId: sid,
    workspaceId: owningWorkspaceId,
    rpcServer: this.rpcServer,
    getHostClient: () => this.getBrowserHostClient(sid),
  })
  this.remoteBpms.set(sid, bridge)
  return bridge
}

/**
 * Record which desktop client should host this session's browser. Called
 * with `ctx.clientId` from the `sessions.sendMessage` RPC handler so the
 * agent's browser_* tools route back to the client that posted the message.
 *
 * No-op when `callerClientId` is undefined — preserves the existing pin
 * (lets reconnected clients continue holding the host role).
 */
export function setLastMessageClientId(this: SessionManager, sid: string, callerClientId: string | undefined): void {
  if (!callerClientId) return
  this.browserHostByCanvas.set(sid, callerClientId)
}

/**
 * Called by the transport bootstrap on `onClientDisconnected`. Drops any
 * pins held by `clientId` so the next browser tool call re-resolves via
 * {@link findClientsWithCapability} instead of trying to ship to a dead client.
 */
export function onClientDisconnected(this: SessionManager, clientId: string): void {
  for (const [sid, pinned] of this.browserHostByCanvas) {
    if (pinned === clientId) this.browserHostByCanvas.delete(sid)
  }
}

/**
 * Pinned client first, with fallback to any connected client for the workspace
 * that advertises `client:browser:invoke`. The fallback handles reconnect-with-
 * new-clientId so the agent isn't stuck waiting for another user message.
 */
export function getBrowserHostClient(this: SessionManager, sid: string): string | null {
  if (!this.rpcServer) return null
  const pinned = this.browserHostByCanvas.get(sid)
  if (pinned && this.rpcServer.hasClientCapability(pinned, CLIENT_BROWSER_INVOKE)) {
    return pinned
  }
  const session = this.sessions.get(sid)
  if (!session) return null
  const candidates = this.rpcServer.findClientsWithCapability(
    CLIENT_BROWSER_INVOKE,
    { workspaceId: session.workspace.id },
  )
  const fallback = candidates[0]
  if (!fallback) return null
  this.browserHostByCanvas.set(sid, fallback)
  return fallback
}
