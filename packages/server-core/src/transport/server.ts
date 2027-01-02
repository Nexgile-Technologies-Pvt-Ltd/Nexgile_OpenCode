/**
 * WsRpcServer — WebSocket-based RPC server.
 *
 * Owns ALL transport concerns: connection lifecycle, handshake, heartbeat,
 * optional auth, request dispatching, and push routing.
 *
 * Same class used locally (127.0.0.1, no auth) and remotely (0.0.0.0, auth).
 */

import { WebSocketServer, type WebSocket } from 'ws'
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http'
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https'
import { randomUUID } from 'node:crypto'
import {
  CodedError,
  PROTOCOL_VERSION,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_MAX_MISSED,
  EVENT_BUFFER_MAX_SIZE,
  EVENT_BUFFER_TTL_MS,
  DISCONNECTED_CLIENT_TTL_MS,
  encodedBytes,
  runtimeMaxMessageBytes,
  formatAttachmentBytes,
  isErrorCode,
  requestTimeoutMs,
  USER_DIALOG_TIMEOUT_MS,
  type MessageEnvelope,
  type PushTarget,
  type ErrorCode,
} from '@nexgile/shared/protocol'
import type { RpcServer, HandlerFn, RequestContext, Principal, RequestInstrument } from './types'
import { parseTraceparent } from './traceparent'
import { serializeEnvelope, deserializeEnvelope } from './codec'
import { createLogger } from '@nexgile/shared/utils'
import { knownTimeZone } from '@nexgile/shared/utils/time-zone'
import { CLIENT_CONFIRM_DIALOG, CLIENT_OPEN_FILE_DIALOG } from './capabilities'

/** Client capabilities that show a native dialog and wait for the person's answer */
const CLIENT_DIALOG_CHANNELS: ReadonlySet<string> = new Set([CLIENT_CONFIRM_DIALOG, CLIENT_OPEN_FILE_DIALOG])

// ---------------------------------------------------------------------------
// Client connection state
// ---------------------------------------------------------------------------

interface BufferedEvent {
  seq: number
  /** Shared serialized envelope — one allocation referenced by all client buffers. */
  data: string
  timestamp: number
}

interface ClientConnection {
  id: string
  ws: WebSocket
  workspaceId: string | null
  webContentsId: number | null
  capabilities: Set<string>
  missedPongs: number
  alive: boolean
  /** Ring buffer of recent events for replay on reconnect. */
  eventBuffer: BufferedEvent[]
  /** Highest per-client seq the client has acknowledged. */
  lastAckedSeq: number
  /** Highest per-client seq assigned to this client. */
  lastSentSeq: number
  /** Who this connection belongs to, when `authenticateToken` is set (RUN-01). */
  principal?: Principal
  /** The upgrade request's valid `traceparent`, copied into every `RequestContext` (RUN-12). */
  traceparent?: string
}

interface PendingInvoke {
  clientId: string
  resolve: (value: any) => void
  reject: (error: Error) => void
  timeout: ReturnType<typeof setTimeout>
}

// ---------------------------------------------------------------------------
// Server options
// ---------------------------------------------------------------------------

export interface WsRpcTlsOptions {
  /** PEM-encoded certificate (or Buffer). */
  cert: string | Buffer
  /** PEM-encoded private key (or Buffer). */
  key: string | Buffer
  /** Optional PEM-encoded CA chain for client certificate verification. */
  ca?: string | Buffer
  /** Optional passphrase for encrypted private keys. */
  passphrase?: string
}

export interface WsRpcServerOptions {
  /** Host to bind to. Default: '127.0.0.1' */
  host?: string
  /** Port to bind to. 0 = random available port. Default: 0 */
  port?: number
  /** Whether to require a bearer token on handshake. Default: false */
  requireAuth?: boolean
  /** Token validator. Called when requireAuth is true. */
  validateToken?: (token: string) => Promise<boolean>
  /**
   * Token check that also says who the connection belongs to (the cloud runner, RUN-01). When set,
   * it replaces `validateToken`: null refuses the handshake (4005), and the principal it returns is
   * kept for the connection and copied into every `RequestContext`. A reconnect whose principal has
   * another `sub` than the one that disconnected is treated as a new client (no event replay).
   * The desktop app passes neither this nor `canReceivePush`.
   */
  authenticateToken?: (token: string) => Promise<Principal | null>
  /**
   * Whether a client with this principal may receive an event on `channel` (the cloud runner limits
   * platform callers to their service's pushes). Unset: every client receives every event it targets.
   */
  canReceivePush?: (principal: Principal | undefined, channel: string) => boolean
  /**
   * Called before every request is dispatched; throwing refuses it with the error's `code` (for
   * example `NOT_OFFERED_IN_CLOUD` for a platform caller outside its allow-list, RUN-01). Unset: every
   * request reaches its handler.
   */
  authorizeRequest?: (ctx: RequestContext, channel: string) => void
  /** What the handler gets in place of the arguments that came (the cloud runner on a company's own system, whose folders lie elsewhere, MCH-11). */
  argumentsFor?: (ctx: RequestContext, args: unknown[]) => unknown[]
  /**
   * Called when a request arrives, before `authorizeRequest` (the cloud runner's metrics and spans, RUN-12). The
   * check and the handler run inside the returned `run`, and `end` gets `OK` or the error code the client got
   * (a refusal, `CHANNEL_NOT_FOUND`, a handler error). Throwing or returning undefined leaves the request as it is.
   */
  instrumentRequest?: (ctx: RequestContext, channel: string) => RequestInstrument | undefined
  /**
   * Optional cookie-based session validator (for web UI auth).
   * Called with the Cookie header from the HTTP upgrade request.
   * If provided, a valid session cookie is accepted as an alternative to a bearer token.
   */
  validateSessionCookie?: (cookieHeader: string | null) => Promise<boolean>
  /** Server identity stamp on outgoing events. Default: 'local' */
  serverId?: string
  /** TLS configuration. When provided, the server listens on wss:// instead of ws://. */
  tls?: WsRpcTlsOptions
  /** App version string, included in handshake_ack for client compatibility checks. */
  serverVersion?: string
  /** Maximum concurrent clients. 0 = unlimited. Default: 50 */
  maxClients?: number
  /** Called when a client completes handshake. */
  onClientConnected?: (info: { clientId: string; webContentsId: number | null; workspaceId: string | null; capabilities: string[]; principal?: Principal }) => void
  /** Called when a client disconnects. */
  onClientDisconnected?: (clientId: string) => void
  /**
   * Optional HTTP request handler for non-WebSocket requests.
   * When provided, regular HTTP requests to the server's port are
   * routed here instead of being rejected. This enables serving the
   * WebUI from the same port as the WebSocket server.
   * Must use Node.js HTTP callback signature (IncomingMessage, ServerResponse).
   */
  httpHandler?: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void
  /**
   * Optional check of a WebSocket upgrade request before the connection is taken (its Origin and
   * fetch metadata, for a server a browser tab connects to). False refuses the upgrade (HTTP 403).
   */
  verifyUpgrade?: (req: import('node:http').IncomingMessage) => boolean
  /**
   * Takes an upgrade request that is not for this server's own WebSockets, before `verifyUpgrade` (SHW-1: a visitor's
   * WebSocket to an app of the workspace, whose bytes the cloud runner passes on). True: the callee has the socket and
   * answers or closes it. Unset or false: the request is one of this server's. Needs `httpHandler` or `tls`.
   */
  takeUpgrade?: (req: import('node:http').IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => boolean
}

/** Sees every event the server pushes (`WsRpcServer.onPush`). */
export type PushListener = (channel: string, target: PushTarget, args: any[]) => void

const transportLog = createLogger('ws-rpc-server')

// ---------------------------------------------------------------------------
// WsRpcServer
// ---------------------------------------------------------------------------

export class WsRpcServer implements RpcServer {
  private wss: WebSocketServer | null = null
  private httpServer: HttpServer | null = null
  private httpsServer: HttpsServer | null = null
  private clients = new Map<string, ClientConnection>()
  private handlers = new Map<string, HandlerFn>()
  private pendingInvokes = new Map<string, PendingInvoke>()
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private _port = 0
  private _protocol: 'ws' | 'wss' = 'ws'

  /** Recently disconnected clients retained for reconnect replay. */
  private disconnectedClients = new Map<string, { client: ClientConnection; timer: ReturnType<typeof setTimeout> }>()

  private readonly host: string
  private readonly requestedPort: number
  private readonly requireAuth: boolean
  private readonly validateToken: ((token: string) => Promise<boolean>) | null
  private readonly authenticateToken: ((token: string) => Promise<Principal | null>) | null
  private readonly canReceivePush: WsRpcServerOptions['canReceivePush']
  private readonly authorizeRequest: WsRpcServerOptions['authorizeRequest']
  private readonly argumentsFor: WsRpcServerOptions['argumentsFor']
  private readonly instrumentRequest: WsRpcServerOptions['instrumentRequest']
  private readonly validateSessionCookie: ((cookieHeader: string | null) => Promise<boolean>) | null
  private readonly serverId: string
  private readonly tlsOptions: WsRpcTlsOptions | null
  private readonly serverVersion: string
  /**
   * Largest message this server accepts (its `maxPayload`), advertised in handshake_ack: 100 MiB under Node, 16 MiB
   * under Bun, whose `ws` stopped there whatever `maxPayload` said before 1.4 and honours it since (1.4.4)
   */
  private readonly maxMessageBytes = runtimeMaxMessageBytes()
  private readonly maxClients: number
  private readonly onClientConnected: WsRpcServerOptions['onClientConnected']
  private readonly onClientDisconnected: WsRpcServerOptions['onClientDisconnected']
  private readonly httpHandler: WsRpcServerOptions['httpHandler']
  private readonly verifyUpgrade: WsRpcServerOptions['verifyUpgrade']
  private readonly takeUpgrade: WsRpcServerOptions['takeUpgrade']
  private readonly pushListeners = new Set<PushListener>()

  constructor(opts?: WsRpcServerOptions) {
    this.host = opts?.host ?? '127.0.0.1'
    this.requestedPort = opts?.port ?? 0
    this.requireAuth = opts?.requireAuth ?? false
    this.validateToken = opts?.validateToken ?? null
    this.authenticateToken = opts?.authenticateToken ?? null
    this.canReceivePush = opts?.canReceivePush
    this.authorizeRequest = opts?.authorizeRequest
    this.argumentsFor = opts?.argumentsFor
    this.instrumentRequest = opts?.instrumentRequest
    this.validateSessionCookie = opts?.validateSessionCookie ?? null
    this.serverId = opts?.serverId ?? 'local'
    this.serverVersion = opts?.serverVersion ?? ''
    this.tlsOptions = opts?.tls ?? null
    this.maxClients = opts?.maxClients ?? 50
    this.onClientConnected = opts?.onClientConnected
    this.onClientDisconnected = opts?.onClientDisconnected
    this.httpHandler = opts?.httpHandler
    this.verifyUpgrade = opts?.verifyUpgrade
    this.takeUpgrade = opts?.takeUpgrade
  }

  /** Connected clients (handshake done, not counting those kept for a reconnect). */
  get clientCount(): number {
    return this.clients.size
  }

  /** The actual port the server is listening on (available after listen()). */
  get port(): number {
    return this._port
  }

  /** The protocol the server is using: 'wss' when TLS is configured, 'ws' otherwise. */
  get protocol(): 'ws' | 'wss' {
    return this._protocol
  }

  /** Number of currently connected (handshake-completed) clients. */
  getConnectedClientCount(): number {
    return this.clients.size
  }

  // -------------------------------------------------------------------------
  // RpcServer interface
  // -------------------------------------------------------------------------

  handle(channel: string, handler: HandlerFn): void {
    if (this.handlers.has(channel)) {
      throw new Error(`Handler already registered for channel: ${channel}`)
    }
    this.handlers.set(channel, handler)
  }

  /** The handler registered for `channel`, if any: for a second server that serves some of this one's channels. */
  getHandler(channel: string): HandlerFn | undefined {
    return this.handlers.get(channel)
  }

  /** Sees every event this server pushes, after its own clients got it. Returns the way to stop. */
  onPush(listener: PushListener): () => void {
    this.pushListeners.add(listener)
    return () => { this.pushListeners.delete(listener) }
  }

  push(channel: string, target: PushTarget, ...args: any[]): void {
    this.pushToClients(channel, target, args)
    for (const listener of this.pushListeners) {
      try {
        listener(channel, target, args)
      } catch (err) {
        transportLog.warn('Push listener failed', { channel, error: err instanceof Error ? err.message : String(err) })
      }
    }
  }

  private pushToClients(channel: string, target: PushTarget, args: any[]): void {
    const timestamp = Date.now()

    for (const client of this.clients.values()) {
      if (!this.matchesTarget(client, target) || !this.receivesPush(client, channel)) continue
      this.bufferAndMaybeSendEvent(client, channel, args, timestamp, true)
    }

    for (const { client } of this.disconnectedClients.values()) {
      if (!this.matchesTarget(client, target) || !this.receivesPush(client, channel)) continue
      this.bufferAndMaybeSendEvent(client, channel, args, timestamp, false)
    }
  }

  hasClientCapability(clientId: string, capability: string): boolean {
    const client = this.clients.get(clientId)
    return !!client && client.capabilities.has(capability)
  }

  findClientsWithCapability(capability: string, opts?: { workspaceId?: string }): string[] {
    const results: string[] = []
    for (const [clientId, client] of this.clients) {
      if (!client.capabilities.has(capability)) continue
      if (opts?.workspaceId !== undefined && client.workspaceId !== opts.workspaceId) continue
      results.push(clientId)
    }
    return results
  }

  invokeClient(clientId: string, channel: string, ...args: any[]): Promise<any> {
    return new Promise((resolve, reject) => {
      const client = this.clients.get(clientId)

      // Check connection
      if (!client) {
        const err = new Error(`Client not connected: ${clientId}`)
        ;(err as any).code = 'CLIENT_DISCONNECTED'
        reject(err)
        return
      }

      // Check capability
      if (!client.capabilities.has(channel)) {
        const err = new Error(`Client lacks capability: ${channel}`)
        ;(err as any).code = 'CAPABILITY_UNAVAILABLE'
        reject(err)
        return
      }

      const id = randomUUID()
      // A native dialog on the client waits for the person, not for the machine
      const timeoutMs = CLIENT_DIALOG_CHANNELS.has(channel) ? USER_DIALOG_TIMEOUT_MS : 30_000
      const timeout = setTimeout(() => {
        this.pendingInvokes.delete(id)
        const err = new Error(`Client request timeout: ${channel} (${timeoutMs}ms)`)
        ;(err as any).code = 'CLIENT_REQUEST_TIMEOUT'
        reject(err)
      }, timeoutMs)

      this.pendingInvokes.set(id, { clientId, resolve, reject, timeout })

      const envelope: MessageEnvelope = {
        id,
        type: 'request',
        channel,
        args,
        serverId: this.serverId,
      }
      this.safeSend(client.ws, serializeEnvelope(envelope))
    })
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  async listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.tlsOptions) {
        // TLS mode: create HTTPS server, attach WebSocketServer to it.
        // When httpHandler is set, regular HTTP requests are served by it
        // (e.g. WebUI), while ws intercepts WebSocket upgrade requests.
        this._protocol = 'wss'
        this.httpsServer = createHttpsServer(
          {
            cert: this.tlsOptions.cert,
            key: this.tlsOptions.key,
            ca: this.tlsOptions.ca,
            passphrase: this.tlsOptions.passphrase,
          },
          this.httpHandler,
        )

        this.wss = this.webSocketsOf(this.httpsServer)

        this.httpsServer.on('error', (err) => reject(err))

        this.httpsServer.listen(this.requestedPort, this.host, () => {
          const addr = this.httpsServer!.address()
          if (typeof addr === 'object' && addr) {
            this._port = addr.port
          }
          this.startHeartbeat()
          resolve()
        })
      } else if (this.httpHandler) {
        // Plain WS + HTTP handler: create an HTTP server for both.
        this._protocol = 'ws'
        this.httpServer = createHttpServer(this.httpHandler)
        this.wss = this.webSocketsOf(this.httpServer)

        this.httpServer.on('error', (err) => reject(err))

        this.httpServer.listen(this.requestedPort, this.host, () => {
          const addr = this.httpServer!.address()
          if (typeof addr === 'object' && addr) {
            this._port = addr.port
          }
          this.startHeartbeat()
          resolve()
        })
      } else {
        // Plain WS mode, no HTTP handler
        this._protocol = 'ws'
        this.wss = new WebSocketServer({
          host: this.host,
          port: this.requestedPort,
          maxPayload: this.maxMessageBytes,
          ...this.upgradeCheck(),
        })

        this.wss.on('listening', () => {
          const addr = this.wss!.address()
          if (typeof addr === 'object' && addr) {
            this._port = addr.port
          }
          this.startHeartbeat()
          resolve()
        })

        this.wss.on('error', (err) => {
          reject(err)
        })
      }

      this.wss.on('connection', (ws, req) => {
        const traceparent = parseTraceparent(req.headers.traceparent)
        this.onConnection(ws, req.headers.cookie ?? null, traceparent ? `00-${traceparent.traceId}-${traceparent.parentSpanId}-${traceparent.flags}` : undefined)
      })
    })
  }

  /** The WebSocketServer beside an HTTP(S) server; with `takeUpgrade`, each upgrade is offered to it first. */
  private webSocketsOf(server: HttpServer | HttpsServer): WebSocketServer {
    const take = this.takeUpgrade
    const options = { maxPayload: this.maxMessageBytes, ...this.upgradeCheck() }
    if (!take) return new WebSocketServer({ server, ...options })
    const wss = new WebSocketServer({ noServer: true, ...options })
    server.on('upgrade', (req: import('node:http').IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
      let taken = false
      try {
        taken = take(req, socket, head)
      } catch (error) {
        transportLog.warn('An upgrade failed', { error: error instanceof Error ? error.message : String(error) })
        socket.destroy()
        return
      }
      if (!taken) wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req))
    })
    return wss
  }

  /**
   * `verifyClient` for the WebSocketServer when `verifyUpgrade` is set. The callback form, so a
   * refusal answers HTTP 403 as documented (the one-argument form makes `ws` answer 401).
   */
  private upgradeCheck(): {
    verifyClient?: (info: { req: import('node:http').IncomingMessage }, done: (ok: boolean, code?: number, message?: string) => void) => void
  } {
    const verify = this.verifyUpgrade
    if (!verify) return {}
    return {
      verifyClient: ({ req }, done) => {
        let ok = false
        try {
          ok = verify(req)
        } catch {
          ok = false
        }
        if (ok) done(true)
        else done(false, 403, 'Forbidden')
      },
    }
  }

  close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    // Reject all pending invokes before tearing down connections
    for (const [id, pending] of this.pendingInvokes) {
      clearTimeout(pending.timeout)
      const err = new Error('Server shutting down')
      ;(err as any).code = 'CLIENT_DISCONNECTED'
      pending.reject(err)
      this.pendingInvokes.delete(id)
    }
    for (const client of this.clients.values()) {
      client.ws.terminate()
    }
    this.clients.clear()
    // Clean up disconnected client timers
    for (const entry of this.disconnectedClients.values()) {
      clearTimeout(entry.timer)
    }
    this.disconnectedClients.clear()
    this.wss?.close()
    this.wss = null
    this.httpServer?.close()
    this.httpServer = null
    this.httpsServer?.close()
    this.httpsServer = null
  }

  // -------------------------------------------------------------------------
  // Connection handling
  // -------------------------------------------------------------------------

  private onConnection(ws: WebSocket, upgradeRequestCookie: string | null, traceparent?: string): void {
    // Reject if at capacity
    if (this.maxClients > 0 && this.clients.size >= this.maxClients) {
      transportLog.warn('Connection rejected: at capacity', {
        maxClients: this.maxClients,
        current: this.clients.size,
      })
      ws.close(4008, 'Server at capacity')
      return
    }

    let handshakeCompleted = false
    let handshakeTimeout: ReturnType<typeof setTimeout> | null = null

    // Give the client 5 seconds to send a handshake
    handshakeTimeout = setTimeout(() => {
      if (!handshakeCompleted) {
        ws.close(4001, 'Handshake timeout')
      }
    }, 5_000)

    ws.on('message', async (raw) => {
      let envelope: MessageEnvelope
      try {
        envelope = deserializeEnvelope(raw.toString())
      } catch {
        ws.close(4002, 'Invalid JSON')
        return
      }

      if (!handshakeCompleted) {
        if (envelope.type !== 'handshake') {
          ws.close(4003, 'Expected handshake')
          return
        }

        if (handshakeTimeout) {
          clearTimeout(handshakeTimeout)
          handshakeTimeout = null
        }

        // Protocol version check (required)
        if (!envelope.protocolVersion || typeof envelope.protocolVersion !== 'string') {
          this.sendError(ws, envelope.id, 'PROTOCOL_VERSION_UNSUPPORTED',
            `Missing protocolVersion. Server protocol ${PROTOCOL_VERSION}`)
          ws.close(4004, 'Protocol version unsupported')
          return
        }

        const clientMajor = parseInt(envelope.protocolVersion.split('.')[0] ?? '0', 10)
        const serverMajor = parseInt(PROTOCOL_VERSION.split('.')[0] ?? '0', 10)
        if (clientMajor !== serverMajor) {
          this.sendError(ws, envelope.id, 'PROTOCOL_VERSION_UNSUPPORTED',
            `Server protocol ${PROTOCOL_VERSION}, client ${envelope.protocolVersion}`)
          ws.close(4004, 'Protocol version unsupported')
          return
        }

        // Auth check — bearer token OR session cookie (web UI)
        let principal: Principal | undefined
        if (this.requireAuth) {
          let authenticated = false

          // 1. Try bearer token (standard path); authenticateToken also says who it is (RUN-01)
          if (envelope.token && this.authenticateToken) {
            principal = (await this.authenticateToken(envelope.token)) ?? undefined
            authenticated = principal !== undefined
            const timeZone = principal?.kind === 'person' ? knownTimeZone(envelope.timeZone) : null
            if (principal && timeZone) principal = { ...principal, timeZone }
          } else if (envelope.token && this.validateToken) {
            authenticated = await this.validateToken(envelope.token)
          }

          // 2. Fallback: try session cookie from HTTP upgrade request (web UI path)
          if (!authenticated && this.validateSessionCookie && upgradeRequestCookie) {
            authenticated = await this.validateSessionCookie(upgradeRequestCookie)
          }

          if (!authenticated) {
            const reason = envelope.token ? 'Invalid token' : 'Token required'
            this.sendError(ws, envelope.id, 'AUTH_FAILED', reason)
            ws.close(4005, 'Auth failed')
            return
          }
          // Who left meanwhile is not there: its `close` has passed, and nothing would ever take it away again
          if (ws.readyState !== ws.OPEN) return
        }

        // ── Reconnect attempt ──
        if (envelope.reconnectClientId && envelope.lastSeq != null) {
          const entry = this.disconnectedClients.get(envelope.reconnectClientId)
          if (entry) {
            const prevClient = entry.client

            // Identity must match (workspace + webContentsId, and the same person when the
            // server knows who connects: another person never gets this client's events)
            const identityMatch =
              prevClient.workspaceId === (envelope.workspaceId ?? null) &&
              prevClient.webContentsId === (envelope.webContentsId ?? null) &&
              prevClient.principal?.sub === principal?.sub

            if (identityMatch) {
              // Valid reconnect — prepare client state but do NOT add to
              // this.clients yet. The client stays in disconnectedClients
              // during replay so that push() can't interleave new events
              // between replayed ones. (Currently safe due to Node.js
              // single-threading, but this ordering makes the invariant
              // explicit and future-proof.)
              clearTimeout(entry.timer)

              prevClient.ws = ws
              prevClient.alive = true
              prevClient.missedPongs = 0
              // The new token's principal (new token id; the role may have changed since)
              prevClient.principal = principal
              handshakeCompleted = true

              // Determine replay vs stale using the per-client delivery sequence.
              // Retained buffers continue collecting events while the client is disconnected,
              // but TTL eviction still applies during the reconnect window.
              this.evictBuffer(prevClient)

              const lastSeq = envelope.lastSeq as number
              const hasMissedEvents = lastSeq < prevClient.lastSentSeq
              const firstBufferedSeq = prevClient.eventBuffer[0]?.seq
              const canReplay = !hasMissedEvents
                ? true
                : firstBufferedSeq != null && lastSeq >= firstBufferedSeq - 1

              if (canReplay) {
                const replayEvents = prevClient.eventBuffer.filter(e => e.seq > lastSeq)

                const ack: MessageEnvelope = {
                  id: envelope.id,
                  type: 'handshake_ack',
                  protocolVersion: PROTOCOL_VERSION,
                  serverVersion: this.serverVersion || undefined,
                  maxMessageBytes: this.maxMessageBytes,
                  clientId: prevClient.id,
                  registeredChannels: [...this.handlers.keys()],
                  reconnected: true,
                }
                this.safeSend(ws, serializeEnvelope(ack))

                // Replay missed events in order
                for (const event of replayEvents) {
                  this.safeSend(ws, event.data)
                }

                transportLog.info('Client reconnected with replay', {
                  clientId: prevClient.id,
                  replayedCount: replayEvents.length,
                  lastSeq,
                })
              } else {
                // Buffer evicted — client must full-refresh
                const ack: MessageEnvelope = {
                  id: envelope.id,
                  type: 'handshake_ack',
                  protocolVersion: PROTOCOL_VERSION,
                  serverVersion: this.serverVersion || undefined,
                  maxMessageBytes: this.maxMessageBytes,
                  clientId: prevClient.id,
                  registeredChannels: [...this.handlers.keys()],
                  reconnected: true,
                  stale: true,
                }
                this.safeSend(ws, serializeEnvelope(ack))

                transportLog.info('Client reconnected as stale', {
                  clientId: prevClient.id,
                  lastSeq,
                  firstBufferedSeq,
                  lastSentSeq: prevClient.lastSentSeq,
                })
              }

              // The new upgrade request's trace, if any, from now on
              if (traceparent) prevClient.traceparent = traceparent
              else delete prevClient.traceparent

              // Atomic state transition: move from disconnected → active
              // AFTER replay is complete so push() can't target this client mid-replay.
              this.disconnectedClients.delete(envelope.reconnectClientId)
              this.clients.set(prevClient.id, prevClient)

              this.setupClientHandlers(ws, prevClient)
              this.onClientConnected?.({
                clientId: prevClient.id,
                webContentsId: prevClient.webContentsId,
                workspaceId: prevClient.workspaceId,
                capabilities: [...prevClient.capabilities],
                ...(prevClient.principal ? { principal: prevClient.principal } : {}),
              })
              return
            }

            // Identity mismatch — fall through to fresh connect
            transportLog.warn('Reconnect identity mismatch', {
              reconnectClientId: envelope.reconnectClientId,
            })
          }
          // reconnectClientId not found — fall through to fresh connect
        }

        // ── Normal fresh connect ──
        const clientId = randomUUID()
        const client: ClientConnection = {
          id: clientId,
          ws,
          workspaceId: envelope.workspaceId ?? null,
          webContentsId: envelope.webContentsId ?? null,
          capabilities: new Set(envelope.clientCapabilities ?? []),
          missedPongs: 0,
          alive: true,
          eventBuffer: [],
          lastAckedSeq: 0,
          lastSentSeq: 0,
          principal,
          ...(traceparent ? { traceparent } : {}),
        }
        this.clients.set(clientId, client)
        handshakeCompleted = true

        // Send handshake_ack
        const ack: MessageEnvelope = {
          id: envelope.id,
          type: 'handshake_ack',
          protocolVersion: PROTOCOL_VERSION,
          serverVersion: this.serverVersion || undefined,
          maxMessageBytes: this.maxMessageBytes,
          clientId,
          registeredChannels: [...this.handlers.keys()],
        }
        this.safeSend(ws, serializeEnvelope(ack))

        // Notify lifecycle listener
        transportLog.info('Client connected', {
          clientId,
          webContentsId: client.webContentsId,
          workspaceId: client.workspaceId,
        })
        this.onClientConnected?.({
          clientId,
          webContentsId: client.webContentsId,
          workspaceId: client.workspaceId,
          capabilities: [...client.capabilities],
          ...(principal ? { principal } : {}),
        })

        this.setupClientHandlers(ws, client)
        return
      }

      // Post-handshake: find the client for this ws
      const client = this.findClientByWs(ws)
      if (!client) {
        ws.close(4006, 'Unknown client')
        return
      }

      if (envelope.type === 'request') {
        await this.onRequest(client, envelope)
      } else if (envelope.type === 'response') {
        this.onClientResponse(envelope)
      } else if (envelope.type === 'sequence_ack') {
        const ackSeq = envelope.lastSeq
        if (typeof ackSeq === 'number' && ackSeq > client.lastAckedSeq) {
          client.lastAckedSeq = ackSeq
          // Evict acknowledged events
          const buf = client.eventBuffer
          let removeCount = 0
          while (removeCount < buf.length && buf[removeCount]!.seq <= ackSeq) {
            removeCount++
          }
          if (removeCount > 0) {
            buf.splice(0, removeCount)
          }
        }
      }
    })

    ws.on('error', () => {
      // Connection errors are handled by the close event
    })
  }

  // -------------------------------------------------------------------------
  // Request dispatching
  // -------------------------------------------------------------------------

  /** Server-side timeout for RPC handler execution (ms). */
  private static readonly HANDLER_TIMEOUT_MS = 60_000

  private async onRequest(client: ClientConnection, envelope: MessageEnvelope): Promise<void> {
    const { channel, id, args } = envelope

    if (!channel) {
      this.sendResponseError(client.ws, id, undefined, 'CHANNEL_NOT_FOUND', 'Missing channel')
      return
    }

    const ctx: RequestContext = {
      clientId: client.id,
      workspaceId: client.workspaceId,
      webContentsId: client.webContentsId,
      ...(client.principal ? { principal: client.principal } : {}),
      ...(client.traceparent ? { traceparent: client.traceparent } : {}),
    }

    let instrument: RequestInstrument | undefined
    try {
      instrument = this.instrumentRequest?.(ctx, channel)
    } catch {
      instrument = undefined
    }
    const within = <T>(fn: () => T): T => (instrument ? instrument.run(fn) : fn())
    const finish = (code: string) => {
      try {
        instrument?.end(code)
      } catch {
        // instrumentation never changes the answer
      }
    }

    if (this.authorizeRequest) {
      try {
        within(() => this.authorizeRequest!(ctx, channel))
      } catch (err) {
        const rawCode = (err as { code?: unknown } | null)?.code
        const code: ErrorCode = isErrorCode(rawCode) ? rawCode : 'AUTH_FAILED'
        this.sendResponseError(client.ws, id, channel, code, err instanceof Error ? err.message : 'Not allowed')
        finish(code)
        return
      }
    }

    const handler = this.handlers.get(channel)
    if (!handler) {
      this.sendResponseError(client.ws, id, channel, 'CHANNEL_NOT_FOUND', `No handler for: ${channel}`)
      finish('CHANNEL_NOT_FOUND')
      return
    }

    // Slow channels (git network commands, native dialogs) get the same allowance as on the client
    const handlerTimeoutMs = requestTimeoutMs(channel, args, WsRpcServer.HANDLER_TIMEOUT_MS)
    let handlerTimer: ReturnType<typeof setTimeout> | undefined
    try {
      const result = await Promise.race([
        within(() => handler(ctx, ...(this.argumentsFor?.(ctx, args ?? []) ?? args ?? []))),
        new Promise<never>((_, reject) => {
          handlerTimer = setTimeout(() => reject(new Error(`Handler timeout: ${channel} (${handlerTimeoutMs}ms)`)),
            handlerTimeoutMs)
        }),
      ])
      const response: MessageEnvelope = {
        id,
        type: 'response',
        channel,
        result,
      }
      const data = serializeEnvelope(response)
      // An answer over the message limit would end the connection (Bun's WebSocket and the
      // platform's gateway close it), failing every other call in flight: say so instead (WEB-09).
      const bytes = encodedBytes(data, this.maxMessageBytes)
      if (bytes > this.maxMessageBytes) {
        this.sendResponseError(client.ws, id, channel, 'TRANSFER_TOO_LARGE',
          `The answer is ${formatAttachmentBytes(bytes)}, more than one message can carry (${formatAttachmentBytes(this.maxMessageBytes)}).`)
        finish('TRANSFER_TOO_LARGE')
        return
      }
      this.safeSend(client.ws, data)
      finish('OK')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const rawCode = (err as { code?: unknown } | null)?.code
      const code: ErrorCode = isErrorCode(rawCode) ? rawCode : 'HANDLER_ERROR'
      this.sendResponseError(client.ws, id, channel, code, message, codedErrorData(err))
      finish(code)
    } finally {
      clearTimeout(handlerTimer)
    }
  }

  // -------------------------------------------------------------------------
  // Heartbeat
  // -------------------------------------------------------------------------

  private startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => {
      for (const [, client] of this.clients) {
        // Skip sockets that are already closing/closed (e.g. terminated on a previous tick)
        if (client.ws.readyState !== client.ws.OPEN) continue

        if (!client.alive) {
          client.missedPongs++
          if (client.missedPongs >= HEARTBEAT_MAX_MISSED) {
            // Let the close handler (setupClientHandlers) handle all cleanup:
            // clients.delete, buffer retention for reconnect, onClientDisconnected.
            client.ws.terminate()
            continue
          }
        }
        client.alive = false
        client.ws.ping()
      }
    }, HEARTBEAT_INTERVAL_MS)
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /** Wire up close + pong handlers for a WebSocket ↔ ClientConnection pair. */
  private setupClientHandlers(ws: WebSocket, client: ClientConnection): void {
    ws.on('close', () => {
      transportLog.info('Client disconnected', { clientId: client.id })
      this.clients.delete(client.id)

      // Retain buffer for potential reconnect
      const timer = setTimeout(() => {
        this.disconnectedClients.delete(client.id)
      }, DISCONNECTED_CLIENT_TTL_MS)
      this.disconnectedClients.set(client.id, { client, timer })

      // Cap disconnectedClients to prevent unbounded growth
      if (this.disconnectedClients.size > 50) {
        const oldestKey = this.disconnectedClients.keys().next().value
        if (oldestKey) {
          const oldest = this.disconnectedClients.get(oldestKey)
          if (oldest) clearTimeout(oldest.timer)
          this.disconnectedClients.delete(oldestKey)
        }
      }

      this.rejectPendingInvokesForClient(client.id)
      this.onClientDisconnected?.(client.id)
    })

    ws.on('pong', () => {
      client.alive = true
      client.missedPongs = 0
    })
  }

  /** Assign a per-client seq, retain the event for replay, and optionally send it immediately. */
  private bufferAndMaybeSendEvent(
    client: ClientConnection,
    channel: string,
    args: any[],
    timestamp: number,
    shouldSend: boolean,
  ): void {
    client.lastSentSeq += 1
    const seq = client.lastSentSeq

    const envelope: MessageEnvelope = {
      id: randomUUID(),
      type: 'event',
      channel,
      args,
      serverId: this.serverId,
      seq,
    }

    const data = serializeEnvelope(envelope)
    client.eventBuffer.push({ seq, data, timestamp })
    this.evictBuffer(client)

    if (shouldSend) {
      this.safeSend(client.ws, data)
    }
  }

  /** Evict stale/oversized entries from a client's event buffer via batch splice. */
  private evictBuffer(client: ClientConnection): void {
    const buf = client.eventBuffer
    if (buf.length === 0) return

    const now = Date.now()
    let removeCount = 0

    // Evict by TTL
    while (removeCount < buf.length &&
           now - buf[removeCount]!.timestamp > EVENT_BUFFER_TTL_MS) {
      removeCount++
    }

    // Evict by size (keep at most EVENT_BUFFER_MAX_SIZE after TTL eviction)
    const remaining = buf.length - removeCount
    if (remaining > EVENT_BUFFER_MAX_SIZE) {
      removeCount += remaining - EVENT_BUFFER_MAX_SIZE
    }

    // Single splice instead of O(n) shift loop
    if (removeCount > 0) {
      buf.splice(0, removeCount)
    }
  }

  private receivesPush(client: ClientConnection, channel: string): boolean {
    if (!this.canReceivePush) return true
    try {
      return this.canReceivePush(client.principal, channel)
    } catch {
      return false
    }
  }

  private matchesTarget(client: ClientConnection, target: PushTarget): boolean {
    switch (target.to) {
      case 'all':
        return target.exclude ? client.id !== target.exclude : true
      case 'workspace':
        if (target.exclude && client.id === target.exclude) return false
        return client.workspaceId === target.workspaceId
      case 'client':
        return client.id === target.clientId
      default:
        return false
    }
  }

  /** Update a client's workspaceId (called after SWITCH_WORKSPACE so push routing stays correct). */
  updateClientWorkspace(clientId: string, workspaceId: string): void {
    const client = this.clients.get(clientId)
    if (client) {
      client.workspaceId = workspaceId
    }
  }

  private findClientByWs(ws: WebSocket): ClientConnection | undefined {
    for (const client of this.clients.values()) {
      if (client.ws === ws) return client
    }
    return undefined
  }

  /** Handler/request errors — sent as type:'response' with error field. */
  private sendResponseError(
    ws: WebSocket, id: string, channel: string | undefined,
    code: ErrorCode, message: string, data?: Record<string, string | number | boolean>,
  ): void {
    const envelope: MessageEnvelope = {
      id,
      type: 'response',
      channel,
      error: data ? { code, message, data } : { code, message },
    }
    this.safeSend(ws, serializeEnvelope(envelope))
  }

  /** Protocol-level errors only (handshake rejection, version mismatch). May close connection. */
  private sendError(ws: WebSocket, id: string, code: ErrorCode, message: string): void {
    const envelope: MessageEnvelope = {
      id,
      type: 'error',
      error: { code, message },
    }
    this.safeSend(ws, serializeEnvelope(envelope))
  }

  private onClientResponse(envelope: MessageEnvelope): void {
    const pending = this.pendingInvokes.get(envelope.id)
    if (!pending) return

    this.pendingInvokes.delete(envelope.id)
    clearTimeout(pending.timeout)

    if (envelope.error) {
      const err = new Error(envelope.error.message)
      ;(err as any).code = envelope.error.code
      ;(err as any).data = envelope.error.data
      pending.reject(err)
    } else {
      pending.resolve(envelope.result)
    }
  }

  private rejectPendingInvokesForClient(clientId: string): void {
    for (const [id, pending] of this.pendingInvokes) {
      if (pending.clientId !== clientId) continue
      clearTimeout(pending.timeout)
      const err = new Error(`Client disconnected: ${clientId}`)
      ;(err as any).code = 'CLIENT_DISCONNECTED'
      pending.reject(err)
      this.pendingInvokes.delete(id)
    }
  }

  private safeSend(ws: WebSocket, data: string): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(data)
    }
  }
}

/**
 * The UTF-8 size of a message, counted only when it could be over `limit`: a string of n UTF-16
 * units is at most 3n bytes, so for a short one its length (a lower bound, under the limit) is
 * answered and small answers cost nothing.
 */
/**
 * The facts a `CodedError` carries for its caller (WEB-09: a too-large answer's size and limit), or
 * undefined. Only a `CodedError`'s own `data`, and only flat strings, numbers and booleans: any
 * other error's fields stay on the server.
 */
export function codedErrorData(err: unknown): Record<string, string | number | boolean> | undefined {
  // By its name too: one made by another copy of the module is none of this class, and a kind of its own may have another name
  if (!(err instanceof CodedError) && !(err instanceof Error && err.name === 'CodedError')) return undefined
  const data = (err as { data?: unknown }).data
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined
  const facts: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) facts[key] = value
  }
  return Object.keys(facts).length > 0 ? facts : undefined
}
