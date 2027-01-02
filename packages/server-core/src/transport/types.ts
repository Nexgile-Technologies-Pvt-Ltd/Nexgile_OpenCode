/**
 * Transport-layer interfaces for the WS-based RPC.
 */

import type { PushTarget } from '@nexgile/shared/protocol'

/**
 * Who sent a request, when the server authenticates each connection with `authenticateToken`
 * (the cloud runner, RUN-01). A person connects through the gateway with a platform-signed token;
 * a platform service (`kind: 'platform'`) calls with its own token on behalf of `actingFor`.
 * The desktop app sets no `authenticateToken`, so its requests carry no principal.
 */
export interface Principal {
  /** The person's user id, or `platform:<service>` for a platform caller. */
  sub: string
  orgId: string
  workspaceId: string
  /** The person's workspace role (decision D11), or `platform` for a platform caller. */
  role: 'owner' | 'editor' | 'viewer' | 'platform'
  /** CTL-3: what they may do in the workspace by their roles in the organisation; absent: everything that `role` allows. */
  rights?: readonly string[]
  /** Display name (shown to other members), or the service name for a platform caller. */
  name: string
  kind: 'person' | 'platform'
  /** The time zone of the device that this person sits at, as it says itself: for what they call nine o'clock, and for nothing that needs a right. */
  timeZone?: string
  /** The token's `jti`. */
  tokenId: string
  /** The person or automation a platform caller acts for (the token's `act` claim). */
  /** `chat`: the person has this one chat of the workspace and nothing else (SHW-4). */
  actingFor?: { sub: string; chat?: string }
}

export interface RequestContext {
  clientId: string
  workspaceId: string | null
  webContentsId: number | null
  /** Set when the server authenticates connections with `authenticateToken`; undefined on desktop. */
  principal?: Principal
  /**
   * The W3C `traceparent` of the upgrade request this connection came with, when it was valid (the cloud
   * runner behind the gateway, RUN-12). Undefined on desktop and for connections without one.
   */
  traceparent?: string
}

/**
 * What `WsRpcServerOptions.instrumentRequest` returns for one request: `run` wraps the authorization check and the
 * handler (so code inside runs in the request's trace context), `end` is called once with `OK` or the error code
 * the client got.
 */
export interface RequestInstrument {
  run<T>(fn: () => T): T
  end(code: string): void
}

export type HandlerFn = (ctx: RequestContext, ...args: any[]) => Promise<any> | any

export interface RpcServer {
  handle(channel: string, handler: HandlerFn): void
  push(channel: string, target: PushTarget, ...args: any[]): void
  invokeClient(clientId: string, channel: string, ...args: any[]): Promise<any>
  updateClientWorkspace?(clientId: string, workspaceId: string): void

  /** Whether a connected client advertised the given capability on handshake. */
  hasClientCapability(clientId: string, capability: string): boolean

  /** Connected clients (optionally narrowed by workspaceId) that advertised the capability. */
  findClientsWithCapability(capability: string, opts?: { workspaceId?: string }): string[]
}

export interface RpcClient {
  invoke(channel: string, ...args: any[]): Promise<any>
  on(channel: string, callback: (...args: any[]) => void): () => void
  handleCapability(channel: string, handler: (...args: any[]) => Promise<any> | any): void
}

export type EventSink = (channel: string, target: PushTarget, ...args: any[]) => void
