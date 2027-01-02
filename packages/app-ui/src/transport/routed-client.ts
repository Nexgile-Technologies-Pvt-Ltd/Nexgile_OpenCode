/**
 * RoutedClient — client-side channel router.
 *
 * Wraps two WsRpcClient instances: localClient (always the embedded Electron
 * server) and workspaceClient (whichever server owns the active workspace).
 *
 * - LOCAL_ONLY channels always route to localClient
 * - Everything else routes to workspaceClient
 * - On workspace switch, workspaceClient is swapped and REMOTE_ELIGIBLE
 *   listeners are re-subscribed transparently (make-before-break)
 *
 * HND-05 (#470): restored from `b238e06a^:apps/electron/src/transport/routed-client.ts` (removed by issue #7) for the
 * cloud workspaces the desktop opens through the runner gateway. Differences from that file, each marked `HND-05`:
 *
 * 1. The workspace client is made by the factory for a `CloudWorkspaceTarget` (address, organisation, workspace), not
 *    a `RemoteServerConfig`; the switch result carries `cloud`, not `remoteServer`. The factory's client asks the
 *    main process for a fresh gateway token on every connect and reconnect, and reports when that token ends.
 * 2. Routing: `isLocalOnly` first (the local server), except the terminal's and folder trust's channels
 *    (`FOLLOWS_CLOUD_WORKSPACE`): a session's terminal runs, and its folder is trusted or not, where the session's
 *    folder is, so in a cloud workspace both are the runner's (RUN-07, RUN-05), as in the web app. While a cloud workspace is active, a channel that RUN-10's table marks available on the runner
 *    (`isAvailableOnRunner`) goes to it; any other answers here with the runner guard's code `NOT_OFFERED_IN_CLOUD`
 *    ("Not available in a cloud workspace"), and its listeners wait for a local workspace. `__transport:*` events are
 *    the workspace client's own and always go to it.
 * 3. Workspace ids: the runner serves its own engine workspace, whose id the client learns with `workspaces:get` once
 *    connected (calls wait for it), then tells the runner the tab's workspace (`window:switchWorkspace`). Every string
 *    equal to the local workspace id in a call's arguments becomes the engine id, and every string equal to the engine
 *    id in an answer or an event becomes the local id. Upstream mapped only top-level arguments and `workspaceId`
 *    fields of arguments, and nothing back, so the screens' `workspaceId === active workspace` checks failed.
 * 4. Token lifetime: 60 seconds before the connection's token ends, a new client is made and connected and swapped in
 *    like a workspace switch (make-before-break); the old one gets `CLOUD_DRAIN_MS` for its calls in flight, then is
 *    destroyed. When the new one cannot connect in time the old one's own reconnect (with a fresh token) takes over.
 * 5. `isChannelAvailable` follows rule 2; `getCloudTarget()`, `onCloudTargetChanged()` and `destroy()` are new.
 */

import type { WsRpcClient, TransportConnectionState } from './client'
import type { RpcClient } from '@nexgile/server-core/transport'
import type { CloudWorkspaceTarget } from '@nexgile/core/types'
import { CodedError, isLocalOnly, RPC_CHANNELS, type ConnectionMember } from '@nexgile/shared/protocol'
import { isAvailableOnRunner } from '@nexgile/shared/protocol/cloud-availability'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ListenerEntry {
  callback: (...args: any[]) => void
  unsub: () => void
}

/** Returned by the enhanced SWITCH_WORKSPACE handler. HND-05: `cloud` in place of `remoteServer`. */
export interface WorkspaceSwitchResult {
  workspaceId: string
  cloud?: CloudWorkspaceTarget | null
}

/**
 * Factory to create a new WsRpcClient for a cloud workspace (HND-05). `onToken` is told when each token the client
 * connects with ends (epoch milliseconds).
 */
export type WorkspaceClientFactory = (cloud: CloudWorkspaceTarget, onToken: (expiresAt: number) => void) => WsRpcClient

/** HND-05: a new connection replaces one whose token ends within this time. */
export const CLOUD_REFRESH_BEFORE_MS = 60_000
/** HND-05: how long a replaced connection keeps running for the calls it was answering. */
export const CLOUD_DRAIN_MS = 30_000
/** HND-05: the message of a channel a cloud workspace does not offer (the code is the runner guard's). */
export const NOT_OFFERED_IN_CLOUD_MESSAGE = 'Not available in a cloud workspace'

/**
 * HND-05: LOCAL_ONLY channels that follow the window's workspace (rule 2), because they are about the session's folder
 * and so are answered where it is: the terminal's (its PTY runs there) and folder trust's (whether the folder the
 * agent works in is trusted; in a cloud workspace that is the runner's checkout, which only an owner trusts, at a
 * commit). Everything else LOCAL_ONLY is about this computer and stays on the local server.
 */
export const FOLLOWS_CLOUD_WORKSPACE: ReadonlySet<string> = new Set([
  ...Object.values(RPC_CHANNELS.terminal),
  ...Object.values(RPC_CHANNELS.trust),
])

/** HND-05: whether a channel always goes to the local server, whichever workspace the window shows (rule 2). */
export function staysLocal(channel: string): boolean {
  return isLocalOnly(channel) && !FOLLOWS_CLOUD_WORKSPACE.has(channel)
}

/** HND-05: whether a channel goes to the cloud workspace's runner (rule 2). */
export function goesToRunner(channel: string): boolean {
  return channel.startsWith('__transport:') || isAvailableOnRunner(channel)
}

/** HND-05: `value` with every string equal to `from` replaced by `to` (a copy where something changed). */
export function replaceId(value: unknown, from: string, to: string, depth = 0): unknown {
  if (typeof value === 'string') return value === from ? to : value
  if (value === null || typeof value !== 'object' || depth > 64) return value
  if (Array.isArray(value)) {
    let changed = false
    const out = value.map(item => {
      const next = replaceId(item, from, to, depth + 1)
      if (next !== item) changed = true
      return next
    })
    return changed ? out : value
  }
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return value
  let changed = false
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    const next = replaceId(item, from, to, depth + 1)
    if (next !== item) changed = true
    out[key] = next
  }
  return changed ? out : value
}

// ---------------------------------------------------------------------------
// RoutedClient
// ---------------------------------------------------------------------------

export class RoutedClient implements RpcClient {
  private workspaceClient: WsRpcClient

  /** REMOTE_ELIGIBLE listener registry — survives workspace switches. */
  private remoteListeners = new Map<string, Set<ListenerEntry>>()

  /** Capability handlers — re-registered on workspace switch. */
  private capabilities = new Map<string, (...args: any[]) => Promise<any> | any>()

  /** Connection state listeners (delegates to workspaceClient). */
  private connectionStateListeners = new Set<(state: TransportConnectionState) => void>()
  private connectionStateUnsub: (() => void) | null = null

  /** Factory for creating cloud workspace clients on switch. */
  private clientFactory: WorkspaceClientFactory | null = null

  /**
   * Workspace ID mapping — translates local workspace IDs to the runner's engine workspace ID (HND-05 rule 3).
   * `remoteId` is null until the cloud client has said it; `ready` settles then.
   */
  private workspaceIdMapping: { localId: string; remoteId: string | null; ready: Promise<string> } | null = null

  /** HND-05: the active cloud workspace, or null for a local one. */
  private cloud: CloudWorkspaceTarget | null = null
  private cloudListeners = new Set<(cloud: CloudWorkspaceTarget | null) => void>()
  /** HND-05: the replacement connection's timer (rule 4) and the clients draining. */
  private refreshTimer: ReturnType<typeof setTimeout> | null = null
  private draining = new Set<{ client: WsRpcClient; timer: ReturnType<typeof setTimeout> }>()
  /** HND-05: counts swaps, so a replacement made for an earlier workspace is dropped. */
  private generation = 0
  /** HND-05: when the token each cloud client last connected with ends. */
  private tokenEnds = new WeakMap<WsRpcClient, number>()
  private destroyed = false

  constructor(
    private readonly localClient: WsRpcClient,
    initialWorkspaceClient: WsRpcClient,
  ) {
    this.workspaceClient = initialWorkspaceClient
    this.bindConnectionState()
  }

  /** Set factory for creating cloud workspace clients. */
  setClientFactory(factory: WorkspaceClientFactory): void {
    this.clientFactory = factory
  }

  /**
   * HND-05: opens the window's first workspace when it is a cloud one (the preload reads it from the main process).
   * Upstream built that client in the preload and passed it to the constructor.
   */
  openCloudWorkspace(localId: string, cloud: CloudWorkspaceTarget): void {
    this.handleWorkspaceSwitch({ workspaceId: localId, cloud })
  }

  /** HND-05: the active cloud workspace, or null. */
  getCloudTarget(): CloudWorkspaceTarget | null {
    return this.cloud
  }

  /** The active cloud workspace as this window knows it, or null. */
  getCloudWorkspaceId(): string | null {
    return this.cloud ? this.workspaceIdMapping?.localId ?? null : null
  }

  /** HND-05: the person of the cloud workspace's connection and their role; null for a local one and until it connected. */
  getCloudMember(): ConnectionMember | null {
    if (!this.cloud || this.workspaceClient === this.localClient) return null
    return this.workspaceClient.getConnectionState().member ?? null
  }

  /** HND-05: called with the cloud workspace (or null) after each switch. */
  onCloudTargetChanged(callback: (cloud: CloudWorkspaceTarget | null) => void): () => void {
    this.cloudListeners.add(callback)
    return () => { this.cloudListeners.delete(callback) }
  }

  /**
   * Set workspace ID mapping for a cloud workspace. RPC calls pass the local workspace ID as arguments, but the runner
   * only knows its engine workspace ID. HND-05: `remoteId` may come later (`learnRemoteId`).
   */
  setWorkspaceMapping(localId: string, remoteId: string | null): void {
    this.clearWorkspaceMapping()
    let resolve!: (id: string) => void
    let reject!: (error: Error) => void
    const ready = new Promise<string>((res, rej) => { resolve = res; reject = rej })
    ready.catch(() => {})
    this.workspaceIdMapping = { localId, remoteId, ready }
    if (remoteId) resolve(remoteId)
    else this.pendingMapping = { resolve, reject }
  }

  /** HND-05: settles the calls that wait for the engine workspace's id. */
  private pendingMapping: { resolve: (id: string) => void; reject: (error: Error) => void } | null = null

  /** Clear workspace ID mapping (when switching to a local workspace). */
  clearWorkspaceMapping(): void {
    this.workspaceIdMapping = null
    // HND-05: calls still waiting for the engine workspace's id were for the workspace left
    this.pendingMapping?.reject(new Error('The cloud workspace was closed'))
    this.pendingMapping = null
  }

  // -------------------------------------------------------------------------
  // RpcClient interface
  // -------------------------------------------------------------------------

  async invoke(channel: string, ...args: any[]): Promise<any> {
    const isLocal = staysLocal(channel)
    const target = this.targetFor(channel)
    if (!target) throw new CodedError('NOT_OFFERED_IN_CLOUD', NOT_OFFERED_IN_CLOUD_MESSAGE)

    // Translate local workspace IDs → the runner's engine workspace ID for cloud-routed calls (HND-05 rule 3: every
    // string equal to the local id, at any depth), and the engine id back in the answer.
    const mapping = !isLocal && target !== this.localClient ? this.workspaceIdMapping : null
    let translatedArgs = args
    let remoteId: string | null = null
    if (mapping) {
      remoteId = mapping.remoteId ?? await mapping.ready
      translatedArgs = args.map(arg => replaceId(arg, mapping.localId, remoteId!))
    }

    let result = await target.invoke(channel, ...translatedArgs)
    if (mapping && remoteId) result = replaceId(result, remoteId, mapping.localId)

    // Intercept SWITCH_WORKSPACE response to swap workspace client
    if (channel === RPC_CHANNELS.window.SWITCH_WORKSPACE) {
      this.handleWorkspaceSwitch(result as WorkspaceSwitchResult)
    }

    return result
  }

  on(channel: string, callback: (...args: any[]) => void): () => void {
    if (staysLocal(channel)) {
      return this.localClient.on(channel, callback)
    }

    // REMOTE_ELIGIBLE — subscribe on workspaceClient and track for re-subscription
    const entry: ListenerEntry = { callback, unsub: () => {} }
    entry.unsub = this.subscribe(this.workspaceClient, channel, entry)

    let set = this.remoteListeners.get(channel)
    if (!set) {
      set = new Set()
      this.remoteListeners.set(channel, set)
    }
    set.add(entry)

    return () => {
      entry.unsub()
      set!.delete(entry)
      if (set!.size === 0) this.remoteListeners.delete(channel)
    }
  }

  handleCapability(channel: string, handler: (...args: any[]) => Promise<any> | any): void {
    this.capabilities.set(channel, handler)
    // Register on both clients — either server can invoke capabilities
    this.localClient.handleCapability(channel, handler)
    if (this.workspaceClient !== this.localClient) {
      this.workspaceClient.handleCapability(channel, handler)
    }
  }

  // -------------------------------------------------------------------------
  // Extended interface (used by bootstrap / build-api)
  // -------------------------------------------------------------------------

  isChannelAvailable(channel: string): boolean {
    const target = this.targetFor(channel)
    return target ? target.isChannelAvailable(channel) : false
  }

  getConnectionState(): TransportConnectionState {
    return this.workspaceClient.getConnectionState()
  }

  onConnectionStateChanged(callback: (state: TransportConnectionState) => void): () => void {
    this.connectionStateListeners.add(callback)
    callback(this.getConnectionState())
    return () => { this.connectionStateListeners.delete(callback) }
  }

  reconnectNow(): void {
    this.workspaceClient.reconnectNow()
  }

  /** HND-05: ends the cloud connections (the window is closing). */
  destroy(): void {
    this.destroyed = true
    this.clearRefresh()
    for (const drain of this.draining) {
      clearTimeout(drain.timer)
      drain.client.destroy()
    }
    this.draining.clear()
    if (this.workspaceClient !== this.localClient) this.workspaceClient.destroy()
    this.localClient.destroy()
  }

  // -------------------------------------------------------------------------
  // Routing (HND-05 rule 2)
  // -------------------------------------------------------------------------

  /** The client a channel goes to, or null when the active cloud workspace does not offer it. */
  private targetFor(channel: string): WsRpcClient | null {
    if (staysLocal(channel)) return this.localClient
    if (this.workspaceClient === this.localClient) return this.localClient
    return goesToRunner(channel) ? this.workspaceClient : null
  }

  /** Subscribes one listener on `client` (none for a channel the cloud workspace does not offer). */
  private subscribe(client: WsRpcClient, channel: string, entry: ListenerEntry): () => void {
    if (client === this.localClient) return client.on(channel, entry.callback)
    if (!goesToRunner(channel)) return () => {}
    return client.on(channel, (...args: any[]) => {
      const mapping = this.workspaceIdMapping
      entry.callback(...(mapping?.remoteId ? args.map(arg => replaceId(arg, mapping.remoteId!, mapping.localId)) : args))
    })
  }

  // -------------------------------------------------------------------------
  // Workspace switch
  // -------------------------------------------------------------------------

  private handleWorkspaceSwitch(result: WorkspaceSwitchResult): void {
    if (!result || this.destroyed) return

    if (result.cloud && this.clientFactory) {
      // Cloud workspace — set up ID mapping (learned once connected) and create + connect new client
      const cloud = result.cloud
      this.setWorkspaceMapping(result.workspaceId, null)
      this.setCloud(cloud)
      const newClient = this.makeCloudClient(cloud)
      newClient.connect()
      this.swapWorkspaceClient(newClient)
      void this.learnRemoteId(newClient)
    } else if (!result.cloud && this.workspaceClient !== this.localClient) {
      // Switching to local workspace — clear mapping and revert to local client
      this.clearWorkspaceMapping()
      this.setCloud(null)
      this.swapWorkspaceClient(this.localClient)
    }
  }

  private setCloud(cloud: CloudWorkspaceTarget | null): void {
    this.cloud = cloud
    if (!cloud) this.clearRefresh()
    for (const cb of this.cloudListeners) {
      try { cb(cloud) } catch { /* listener errors must not break transport */ }
    }
  }

  /** HND-05: a client for `cloud` whose token reports schedule its replacement (rule 4). */
  private makeCloudClient(cloud: CloudWorkspaceTarget): WsRpcClient {
    let made: WsRpcClient | null = null
    const client = this.clientFactory!(cloud, (expiresAt) => {
      if (!made) return
      this.tokenEnds.set(made, expiresAt)
      if (made === this.workspaceClient) this.scheduleRefresh(expiresAt)
    })
    made = client
    // A runner that has forgotten this window (a computer that slept, a runner that restarted) takes it for a new one without a workspace, and tells it of nothing that happens there:
    // it hears the workspace again, before the page reads anew. In the browser `create-web-host.ts` does the same (WEB-05).
    client.on('__transport:reconnected', (isStale: boolean) => {
      const remoteId = this.workspaceIdMapping?.remoteId
      if (isStale && remoteId && client === this.workspaceClient) client.invoke(RPC_CHANNELS.window.SWITCH_WORKSPACE, remoteId).catch(() => {})
    })
    return client
  }

  /** HND-05 rule 3: the runner's engine workspace, then the tab's push routing on the runner. */
  private async learnRemoteId(client: WsRpcClient): Promise<void> {
    const mapping = this.workspaceIdMapping
    try {
      const workspaces = await client.invoke(RPC_CHANNELS.workspaces.GET) as Array<{ id: string }> | null
      const remoteId = workspaces?.[0]?.id
      if (!remoteId || this.workspaceIdMapping !== mapping || !mapping) return
      mapping.remoteId = remoteId
      this.pendingMapping?.resolve(remoteId)
      this.pendingMapping = null
      await client.invoke(RPC_CHANNELS.window.SWITCH_WORKSPACE, remoteId).catch(() => {})
    } catch {
      // Not connected yet or closed: asked again when the connection comes back
      if (this.workspaceClient === client && this.workspaceIdMapping === mapping) {
        let unsub: (() => void) | undefined
        unsub = client.onConnectionStateChanged((state) => {
          if (state.status !== 'connected') return
          unsub?.()
          void this.learnRemoteId(client)
        })
      }
    }
  }

  private swapWorkspaceClient(newClient: WsRpcClient, options: { drain?: boolean } = {}): void {
    const old = this.workspaceClient
    this.workspaceClient = newClient
    this.generation += 1

    // Re-register capabilities on new client
    for (const [channel, handler] of this.capabilities) {
      newClient.handleCapability(channel, handler)
    }

    // Re-subscribe REMOTE_ELIGIBLE listeners (make-before-break:
    // subscribe on new first, then unsubscribe from old)
    for (const [channel, entries] of this.remoteListeners) {
      for (const entry of entries) {
        const oldUnsub = entry.unsub
        entry.unsub = this.subscribe(newClient, channel, entry)
        oldUnsub()
      }
    }

    // Rebind connection state delegation
    this.bindConnectionState()

    // HND-05: the replacement of the new client's connection, when its token is known
    this.clearRefresh()
    const ends = this.tokenEnds.get(newClient)
    if (ends !== undefined) this.scheduleRefresh(ends)

    // Destroy old client (unless it's the local client or same as new). HND-05: a token replacement drains it first.
    if (old !== this.localClient && old !== newClient) {
      if (options.drain) {
        const drain = { client: old, timer: setTimeout(() => { this.draining.delete(drain); old.destroy() }, CLOUD_DRAIN_MS) }
        this.draining.add(drain)
      } else {
        old.destroy()
      }
    }

    // Emit synthetic stale reconnect once the new client connects.
    // Workspace switches create a brand-new client (not a reconnect), so
    // __transport:reconnected never fires naturally. This triggers the App's
    // stale recovery logic to refresh sessions that changed while no client
    // was watching this workspace.
    if (newClient !== this.localClient) {
      // `let` + optional-chaining: onConnectionStateChanged can fire its
      // callback synchronously when the new client is already connected, which
      // would put `unsub` in the TDZ if declared `const`.
      let unsub: (() => void) | undefined
      unsub = newClient.onConnectionStateChanged((state) => {
        if (state.status === 'connected') {
          unsub?.()
          newClient.emitReconnected(true)
        }
      })
    }
  }

  // -------------------------------------------------------------------------
  // Token lifetime (HND-05 rule 4)
  // -------------------------------------------------------------------------

  private clearRefresh(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    this.refreshTimer = null
  }

  private scheduleRefresh(expiresAt: number): void {
    this.clearRefresh()
    if (this.destroyed || !this.cloud) return
    const delay = Math.max(0, expiresAt - CLOUD_REFRESH_BEFORE_MS - Date.now())
    this.refreshTimer = setTimeout(() => { this.refreshTimer = null; this.replaceCloudClient() }, delay)
  }

  /** A new connection to the same cloud workspace, swapped in once it is connected and told the tab's workspace. */
  private replaceCloudClient(): void {
    const cloud = this.cloud
    const mapping = this.workspaceIdMapping
    if (!cloud || !mapping || this.destroyed || !this.clientFactory) return
    const generation = this.generation
    const next = this.makeCloudClient(cloud)
    let done = false
    const giveUp = setTimeout(() => {
      if (done) return
      done = true
      unsub?.()
      next.destroy()
    }, CLOUD_REFRESH_BEFORE_MS - 5_000)
    let unsub: (() => void) | undefined
    unsub = next.onConnectionStateChanged((state) => {
      if (done || state.status !== 'connected') return
      done = true
      unsub?.()
      clearTimeout(giveUp)
      if (generation !== this.generation || this.cloud !== cloud || this.destroyed) {
        next.destroy()
        return
      }
      const remoteId = mapping.remoteId
      const tell = remoteId ? next.invoke(RPC_CHANNELS.window.SWITCH_WORKSPACE, remoteId).catch(() => {}) : Promise.resolve()
      void tell.then(() => {
        if (generation !== this.generation || this.cloud !== cloud || this.destroyed) {
          next.destroy()
          return
        }
        this.swapWorkspaceClient(next, { drain: true })
      })
    })
    next.connect()
  }

  private bindConnectionState(): void {
    this.connectionStateUnsub?.()
    this.connectionStateUnsub = this.workspaceClient.onConnectionStateChanged((state) => {
      const snapshot = { ...state }
      for (const cb of this.connectionStateListeners) {
        try { cb(snapshot) } catch { /* listener errors must not break transport */ }
      }
    })
  }
}
