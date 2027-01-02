/**
 * WsRpcClient — WebSocket-based RPC client.
 *
 * Used in both renderer (browser WebSocket) and Node.js contexts.
 * Handles handshake, request/response correlation, event subscriptions,
 * and automatic reconnection with exponential backoff.
 *
 * Extracted to server-core so any package (subprocesses, services, bridges)
 * can act as an RPC client without depending on the Electron app layer.
 */

import {
  CodedError,
  encodedBytes,
  formatAttachmentBytes,
  PROTOCOL_VERSION,
  REQUEST_TIMEOUT_MS,
  SEQUENCE_ACK_INTERVAL_MS,
  requestTimeoutMs,
  isErrorCode,
  type ConnectionMember,
  type ErrorCode,
  type MessageEnvelope,
} from '@nexgile/shared/protocol'
import { localTimeZone } from '@nexgile/shared/utils/time-zone'
import type { RpcClient } from './types'
import { serializeEnvelope, deserializeEnvelope } from './codec'

// ---------------------------------------------------------------------------
// Pending request state
// ---------------------------------------------------------------------------

interface PendingRequest {
  resolve: (value: any) => void
  reject: (error: Error) => void
  timeout: ReturnType<typeof setTimeout>
}

// ---------------------------------------------------------------------------
// Connection state model
// ---------------------------------------------------------------------------

export type TransportMode = 'local' | 'remote'

export type TransportConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'failed'

export type TransportConnectionErrorKind =
  | 'auth'
  | 'protocol'
  | 'timeout'
  | 'network'
  | 'server'
  | 'unknown'

export interface TransportConnectionError {
  kind: TransportConnectionErrorKind
  message: string
  code?: string
}

export interface TransportCloseInfo {
  code?: number
  reason?: string
  wasClean?: boolean
}

export interface TransportConnectionState {
  mode: TransportMode
  status: TransportConnectionStatus
  url: string
  attempt: number
  nextRetryInMs?: number
  lastError?: TransportConnectionError
  lastClose?: TransportCloseInfo
  /** Largest message the connected server accepts (from handshake_ack); absent for older servers */
  maxMessageBytes?: number
  /** The person of this connection, from handshake_ack; absent where the server names none (a local workspace) */
  member?: ConnectionMember
  updatedAt: number
}

// ---------------------------------------------------------------------------
// Client options
// ---------------------------------------------------------------------------

export interface RequestPace {
  perSecond: number
  burst: number
}

/** Gives each call its turn: 0 while the burst lasts, then one every 1/`perSecond` seconds, in the order asked. With a `cost` it counts that, such as bytes. */
export class RequestPacer {
  private tokens: number
  private at: number

  constructor(private readonly pace: RequestPace, private readonly now: () => number = Date.now) {
    this.tokens = pace.burst
    this.at = now()
  }

  /** How long (ms) the next call waits. Its place is taken: the one after it comes later. */
  turn(cost = 1): number {
    const at = this.now()
    this.tokens = Math.min(this.pace.burst, this.tokens + (Math.max(0, at - this.at) / 1000) * this.pace.perSecond)
    this.at = at
    this.tokens -= cost
    return this.tokens >= 0 ? 0 : Math.ceil((-this.tokens / this.pace.perSecond) * 1000)
  }
}

/** Below what the server allows: what was sent apart may arrive closer together. */
const PART_OF_THE_PACE = 0.9
/** The slowest line that a call waits for: a file of 11 MB over a weak mobile line takes minutes, and it is on its way. */
const SLOWEST_LINE_BYTES_PER_SECOND = 64 * 1024

export interface WsRpcClientOptions {
  /** Workspace ID sent on handshake. */
  workspaceId?: string
  /** Electron webContents.id, sent on handshake for local clients. */
  webContentsId?: number
  /** Bearer token for remote auth. */
  token?: string
  /**
   * Asked for the handshake's token on every connect and reconnect, before the socket opens; its answer takes the place
   * of `token` (HND-05: a cloud workspace opened from the desktop gets a fresh gateway token each time, and nothing
   * keeps it). A failure fails that attempt with an `auth` error, code `TOKEN_UNAVAILABLE` and the provider's message,
   * and the client's backoff tries again, asking again. One whose `data.isAway` is true says that nobody answered who
   * could give a token: the attempt fails as one that found no connection, and nobody has to sign in.
   */
  tokenProvider?: () => Promise<string>
  /**
   * The address of each connect and reconnect, from the one the client was made with (OPS-04: the web app adds a fresh
   * W3C `traceparent` query parameter, because a browser cannot set headers on a WebSocket upgrade). Default: unchanged.
   */
  urlForAttempt?: (url: string) => string
  /** Request timeout in ms. Default: 30_000 */
  requestTimeout?: number
  /**
   * At most `burst` calls at once and `perSecond` over time; the calls beyond wait their turn, in order. For a server that
   * closes a connection which sends more (Nexgile Cloud's gateway). Default: no limit.
   */
  requestPace?: RequestPace
  /** Max reconnection backoff in ms. Default: 30_000 */
  maxReconnectDelay?: number
  /** Whether to auto-reconnect on disconnect. Default: true */
  autoReconnect?: boolean
  /** Handshake/connect timeout in ms. Default: 10_000 */
  connectTimeout?: number
  /**
   * How long, in ms, a call waits for a connection that is not there and comes back by itself. For a server on the same
   * computer: its first connection can fail once (seen on Windows), and whoever presses a button in the second until the
   * next attempt got "WebSocket error during connection setup". Nothing was sent by then, so waiting does nothing twice.
   * Default: 0, the call fails at once and its caller decides.
   */
  waitForConnection?: number
  /** Capabilities to advertise on handshake. Handlers must be registered via handleCapability(). */
  clientCapabilities?: string[]
  /** Runtime mode — local embedded or remote thin-client connection. */
  mode?: TransportMode
  /** Accept self-signed TLS certificates for wss:// connections. Default: false. Only works in Node.js (main process). */
  tlsRejectUnauthorized?: boolean
  /**
   * PEM text of the certificate authorities a wss:// server's certificate must chain to, in place of the system's
   * (PLT-15's `callRunner` passes RUNNER_TLS_CA_FILE). Bun and Node.js (main process) only; a browser ignores it and
   * checks against its own store, so it never loosens a check.
   */
  tlsCa?: string
  /**
   * An HTTP proxy (`http://host:port`) the connection is opened through, with CONNECT; TLS and its check stay between
   * this client and the server. Bun only (Nexgile Cloud's platform-api on a developer's machine, RUNNER_DIAL_PROXY);
   * ignored everywhere else.
   */
  proxy?: string
}

// ---------------------------------------------------------------------------
// WsRpcClient
// ---------------------------------------------------------------------------

export class WsRpcClient implements RpcClient {
  private ws: WebSocket | null = null
  private pending = new Map<string, PendingRequest>()
  private listeners = new Map<string, Set<(...args: any[]) => void>>()
  private capabilityHandlers = new Map<string, (...args: any[]) => Promise<any> | any>()
  private connectionStateListeners = new Set<(state: TransportConnectionState) => void>()
  private anyEventListeners = new Set<(channel: string, ...args: any[]) => void>()
  private clientId: string | null = null
  private _serverVersion: string | null = null
  private connected = false
  private reconnectAttempt = 0
  private lastSeenSeq = 0
  private ackTimer: ReturnType<typeof setInterval> | null = null
  private pendingReconnect: { clientId: string; lastSeq: number } | null = null
  private currentHandshakeWasReconnect = false
  private manualReconnectRequested = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private connectTimer: ReturnType<typeof setTimeout> | null = null
  private backoffResetTimer: ReturnType<typeof setTimeout> | null = null
  private destroyed = false
  /** Set when server sends shuttingDown — prevents reconnection attempts. */
  private permanentlyClosed = false
  private connectStarted = false
  private connectError: Error | null = null
  private readyPromise: Promise<void> | null = null
  private resolveReady: (() => void) | null = null
  private rejectReady: ((error: Error) => void) | null = null
  private connectionState: TransportConnectionState
  private serverChannels: Set<string> | null = null

  private readonly url: string
  private readonly workspaceId: string | undefined
  private readonly webContentsId: number | undefined
  private token: string | undefined
  private readonly tokenProvider: (() => Promise<string>) | undefined
  private readonly urlForAttempt: ((url: string) => string) | undefined
  /** Counts connect attempts that ask `tokenProvider`, so only the latest one's answer opens a socket. */
  private tokenAttempt = 0
  private readonly clientCapabilities: string[]
  private readonly requestTimeout: number
  private readonly pacer: RequestPacer | null
  /** In bytes, for a server that closes a connection which sends more a second than it says in its handshake. */
  private bytePacer: RequestPacer | null = null
  private readonly maxReconnectDelay: number
  private readonly autoReconnect: boolean
  private readonly connectTimeout: number
  private readonly waitForConnection: number
  private readonly mode: TransportMode
  private readonly tlsRejectUnauthorized: boolean
  private readonly tlsCa: string | undefined
  private readonly proxy: string | undefined

  constructor(url: string, opts?: WsRpcClientOptions) {
    this.url = url
    this.workspaceId = opts?.workspaceId
    this.webContentsId = opts?.webContentsId
    this.token = opts?.token
    this.tokenProvider = opts?.tokenProvider
    this.urlForAttempt = opts?.urlForAttempt
    this.clientCapabilities = opts?.clientCapabilities ?? []
    this.requestTimeout = opts?.requestTimeout ?? REQUEST_TIMEOUT_MS
    this.pacer = opts?.requestPace ? new RequestPacer(opts.requestPace) : null
    this.maxReconnectDelay = opts?.maxReconnectDelay ?? 30_000
    this.autoReconnect = opts?.autoReconnect ?? true
    this.connectTimeout = opts?.connectTimeout ?? 10_000
    this.waitForConnection = opts?.waitForConnection ?? 0
    this.mode = opts?.mode ?? this.inferMode(url)
    this.tlsRejectUnauthorized = opts?.tlsRejectUnauthorized ?? true
    this.tlsCa = opts?.tlsCa
    this.proxy = opts?.proxy

    this.connectionState = {
      mode: this.mode,
      status: 'idle',
      url: this.url,
      attempt: 0,
      updatedAt: Date.now(),
    }
  }

  // -------------------------------------------------------------------------
  // RpcClient interface
  // -------------------------------------------------------------------------

  async invoke(channel: string, ...args: any[]): Promise<any> {
    await this.ensureConnected(channel)
    const wait = this.pacer?.turn() ?? 0
    if (wait > 0) {
      await new Promise(resolve => setTimeout(resolve, wait))
      await this.ensureConnected(channel)
    }

    const id = crypto.randomUUID()
    const data = serializeEnvelope({ id, type: 'request', channel, args })
    // The server ends the connection on a message over its limit, which fails every call in flight with "connection
    // lost": say what is wrong with this one instead. A server that names no limit is not second-guessed.
    const limit = this.connectionState.maxMessageBytes
    const bytes = limit === undefined ? data.length : encodedBytes(data, limit)
    if (limit !== undefined && bytes > limit) {
      throw new CodedError('TRANSFER_TOO_LARGE',
        `This is too large to send: one message can carry ${formatAttachmentBytes(limit)}.`, { size: bytes, limit })
    }
    const hold = this.bytePacer?.turn(bytes) ?? 0
    if (hold > 0) {
      await new Promise(resolve => setTimeout(resolve, hold))
      await this.ensureConnected(channel)
    }

    return await new Promise((resolve, reject) => {
      if (!this.connected || !this.ws) {
        reject(new Error(`Not connected (channel: ${channel})`))
        return
      }

      // What is on its way before it takes its time too
      const onTheLine = Math.floor((bytes + (this.ws.bufferedAmount || 0)) / SLOWEST_LINE_BYTES_PER_SECOND)
      const timeoutMs = requestTimeoutMs(channel, args, this.requestTimeout) + onTheLine * 1000
      const timeout = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Request timeout: ${channel} (${timeoutMs}ms)`))
      }, timeoutMs)

      this.pending.set(id, { resolve, reject, timeout })

      if (!this.trySend(this.ws, data)) {
        this.pending.delete(id)
        clearTimeout(timeout)
        reject(new Error(`Not connected (channel: ${channel})`))
      }
    })
  }

  on(channel: string, callback: (...args: any[]) => void): () => void {
    let set = this.listeners.get(channel)
    if (!set) {
      set = new Set()
      this.listeners.set(channel, set)
    }
    set.add(callback)

    return () => {
      set!.delete(callback)
      if (set!.size === 0) {
        this.listeners.delete(channel)
      }
    }
  }

  handleCapability(channel: string, handler: (...args: any[]) => Promise<any> | any): void {
    this.capabilityHandlers.set(channel, handler)
  }

  /**
   * Check whether the server registered a handler for a given channel.
   * Returns true if the server advertised the channel in handshake_ack,
   * or if the server didn't advertise channels at all (backwards compat).
   */
  isChannelAvailable(channel: string): boolean {
    if (!this.serverChannels) return true // server didn't advertise — assume available
    return this.serverChannels.has(channel)
  }

  /** Server version from handshake_ack (null if server didn't send one / not yet connected). */
  getServerVersion(): string | null {
    return this._serverVersion
  }

  getConnectionState(): TransportConnectionState {
    return {
      ...this.connectionState,
      lastError: this.connectionState.lastError ? { ...this.connectionState.lastError } : undefined,
      lastClose: this.connectionState.lastClose ? { ...this.connectionState.lastClose } : undefined,
    }
  }

  onConnectionStateChanged(callback: (state: TransportConnectionState) => void): () => void {
    this.connectionStateListeners.add(callback)
    callback(this.getConnectionState())
    return () => {
      this.connectionStateListeners.delete(callback)
    }
  }

  /** Subscribe to all push events regardless of channel. Used by RemoteClientBridge for event forwarding. */
  onAnyEvent(callback: (channel: string, ...args: any[]) => void): () => void {
    this.anyEventListeners.add(callback)
    return () => {
      this.anyEventListeners.delete(callback)
    }
  }

  /** Emit a synthetic __transport:reconnected event. Used by RoutedClient after workspace swap to trigger stale recovery. */
  emitReconnected(isStale: boolean): void {
    const set = this.listeners.get('__transport:reconnected')
    if (set) {
      for (const cb of set) {
        try { cb(isStale) } catch { /* listener errors must not break transport */ }
      }
    }
  }

  reconnectNow(): void {
    if (this.destroyed) return

    if (this.clientId) {
      this.pendingReconnect = {
        clientId: this.clientId,
        lastSeq: this.lastSeenSeq,
      }
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }

    this.connectStarted = false
    this.connectError = null

    if (!this.ws) {
      this.setConnectionState({
        status: 'reconnecting',
        attempt: this.reconnectAttempt,
        nextRetryInMs: undefined,
      })
      this.connect()
      return
    }

    this.manualReconnectRequested = true

    try {
      this.ws.close()
    } catch {
      this.manualReconnectRequested = false
      this.setConnectionState({
        status: 'reconnecting',
        attempt: this.reconnectAttempt,
        nextRetryInMs: undefined,
      })
      this.connect()
    }
  }

  // -------------------------------------------------------------------------
  // Connection lifecycle
  // -------------------------------------------------------------------------

  /**
   * Create a WebSocket instance. In Node.js (main process), uses the `ws` library
   * to support TLS options (e.g. rejectUnauthorized for self-signed certs).
   * In the renderer (browser), falls back to the global WebSocket.
   */
  private createWebSocket(url: string): WebSocket {
    const secure = url.startsWith('wss://')
    const needsTlsOptions = secure && (!this.tlsRejectUnauthorized || this.tlsCa !== undefined)

    if (((secure && (this.tlsRejectUnauthorized || this.tlsCa !== undefined)) || this.proxy !== undefined) && typeof process !== 'undefined' && process.versions?.bun) {
      // Bun's own WebSocket takes TLS options as its second argument (Bun 1.3.10: a server signed by a private CA is
      // accepted with `ca` and refused without it or with another one). The check is asked for explicitly: Bun keeps
      // NODE_TLS_REJECT_UNAUTHORIZED=0 for the rest of the process once any code has used it, even after it is unset.
      // (Bun 1.4.4: `proxy` opens the connection with CONNECT through an HTTP proxy, also for a name this machine cannot resolve.)
      const init = {
        ...(secure ? { tls: { ...(this.tlsCa !== undefined ? { ca: this.tlsCa } : {}), rejectUnauthorized: this.tlsRejectUnauthorized } } : {}),
        ...(this.proxy !== undefined ? { proxy: this.proxy } : {}),
      }
      return new WebSocket(url, init as unknown as string[])
    }

    if (needsTlsOptions && typeof process !== 'undefined' && process.versions?.node) {
      // Node.js / Electron main process — use `ws` library for TLS options
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { WebSocket: WsWebSocket } = require('ws') as typeof import('ws')
        return new WsWebSocket(url, { rejectUnauthorized: this.tlsRejectUnauthorized, ...(this.tlsCa !== undefined ? { ca: this.tlsCa } : {}) }) as unknown as WebSocket
      } catch {
        // Fallback if ws not available
        return new WebSocket(url)
      }
    }

    return new WebSocket(url)
  }

  connect(): void {
    if (this.destroyed) return

    this.connectStarted = true
    this.connectError = null
    this.createReadyPromise()

    const isReconnectAttempt = this.reconnectAttempt > 0 || this.pendingReconnect !== null
    const status: TransportConnectionStatus = isReconnectAttempt ? 'reconnecting' : 'connecting'
    this.setConnectionState({
      status,
      attempt: this.reconnectAttempt,
      nextRetryInMs: undefined,
      lastError: undefined,
    })

    if (this.connectTimer) {
      clearTimeout(this.connectTimer)
      this.connectTimer = null
    }

    // Close and detach any existing socket before creating a new one.
    // Prevents orphaned connections and stale event handler interference.
    if (this.ws) {
      const oldWs = this.ws
      this.ws = null
      oldWs.onopen = null
      oldWs.onmessage = null
      oldWs.onclose = null
      oldWs.onerror = null
      try { oldWs.close() } catch { /* best effort */ }
    }

    if (this.tokenProvider) {
      const attempt = ++this.tokenAttempt
      this.tokenProvider().then(
        (token) => {
          if (this.destroyed || attempt !== this.tokenAttempt) return
          this.token = token
          this.openSocket()
        },
        (error: unknown) => {
          if (this.destroyed || attempt !== this.tokenAttempt) return
          this.tokenUnavailable(error)
        },
      )
      return
    }
    this.openSocket()
  }

  /** The attempt's token could not be had (`tokenProvider` failed): the attempt fails, and the backoff tries again. */
  private tokenUnavailable(error: unknown): void {
    const message = error instanceof Error && error.message ? error.message : 'No token for this connection'
    const isAway = (error as { data?: { isAway?: unknown } } | null)?.data?.isAway === true
    // The words as of a socket that did not open: of an error that crosses the desktop's bridge only the message is left, and the app knows it by that
    const err = isAway ? this.createConnectionError('network', `WebSocket error during connection setup: ${message}`, 'WS_ERROR') : this.createConnectionError('auth', message, 'TOKEN_UNAVAILABLE')
    this.connectError = err
    this.failReady(err)
    this.setConnectionState({
      status: 'failed',
      lastError: this.toErrorState(err),
      attempt: this.reconnectAttempt,
    })
    if (!this.permanentlyClosed && this.autoReconnect) this.scheduleReconnect()
  }

  private openSocket(): void {
    this.connectTimer = setTimeout(() => {
      if (!this.connected) {
        const err = this.createConnectionError('timeout', `Connection timeout after ${this.connectTimeout}ms`, 'HANDSHAKE_TIMEOUT')
        this.connectError = err
        this.setConnectionState({
          status: 'failed',
          lastError: this.toErrorState(err),
          attempt: this.reconnectAttempt,
        })
        this.failReady(err)
        this.ws?.close()
      }
    }, this.connectTimeout)

    const ws = this.createWebSocket(this.urlForAttempt ? this.urlForAttempt(this.url) : this.url)
    this.ws = ws

    ws.onopen = () => {
      if (this.ws !== ws) return // stale socket — ignore
      const reconnectSnapshot = this.pendingReconnect
      this.currentHandshakeWasReconnect = reconnectSnapshot !== null

      // Send handshake (includes reconnection info if available)
      const handshake: MessageEnvelope = {
        id: crypto.randomUUID(),
        type: 'handshake',
        protocolVersion: PROTOCOL_VERSION,
        workspaceId: this.workspaceId,
        webContentsId: this.webContentsId,
        token: this.token,
        clientCapabilities: this.clientCapabilities.length > 0 ? this.clientCapabilities : undefined,
        timeZone: localTimeZone() ?? undefined,
        reconnectClientId: reconnectSnapshot?.clientId,
        lastSeq: reconnectSnapshot?.lastSeq,
      }
      this.trySendEnvelope(ws, handshake)
    }

    ws.onmessage = (event) => {
      if (this.ws !== ws) return // stale socket — ignore
      try {
        this.onMessage(typeof event.data === 'string' ? event.data : event.data.toString())
      } catch (error) {
        // Nobody catches what a listener of a socket throws: in a service that calls the servers of many it would end all of them
        console.warn(`[WsRpc] A message could not be handled: ${error instanceof Error ? error.message : 'unknown'}`)
        if (!this.connected) ws.close()
      }
    }

    ws.onclose = (event) => {
      if (this.ws !== ws) return // stale socket — ignore
      this.onDisconnect(event)
    }

    ws.onerror = (event: Event | { message?: string; error?: Error }) => {
      if (this.ws !== ws) return // stale socket — ignore
      // Error is typically followed by close event, handled there.
      // Capture this early for more actionable state while connecting.
      if (!this.connected && !this.connectError) {
        // Extract actual error message when available (Node.js ws library provides it)
        const detail = ('message' in event && event.message)
          || ('error' in event && event.error?.message)
          || undefined
        const message = detail
          ? `WebSocket error: ${detail}`
          : 'WebSocket error during connection setup'
        const err = this.createConnectionError('network', message, 'WS_ERROR')
        this.connectError = err
        this.setConnectionState({
          status: 'failed',
          lastError: this.toErrorState(err),
          attempt: this.reconnectAttempt,
        })
      }
    }
  }

  destroy(): void {
    this.destroyed = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.connectTimer) {
      clearTimeout(this.connectTimer)
      this.connectTimer = null
    }
    if (this.ackTimer) {
      clearInterval(this.ackTimer)
      this.ackTimer = null
    }
    if (this.backoffResetTimer) {
      clearTimeout(this.backoffResetTimer)
      this.backoffResetTimer = null
    }

    this.manualReconnectRequested = false
    this.currentHandshakeWasReconnect = false
    this.pendingReconnect = null
    this.failReady(new Error('Client destroyed'))

    // Reject all pending requests
    for (const [id, req] of this.pending) {
      clearTimeout(req.timeout)
      req.reject(new Error('Client destroyed'))
    }
    this.pending.clear()
    this.anyEventListeners.clear()

    this.ws?.close()
    this.ws = null
    this.connected = false

    this.setConnectionState({
      status: 'disconnected',
      lastError: {
        kind: 'unknown',
        code: 'CLIENT_DESTROYED',
        message: 'Client destroyed',
      },
      nextRetryInMs: undefined,
    })
  }

  get isConnected(): boolean {
    return this.connected
  }

  /** A request was sent and has no answer yet: it would be lost with the connection. */
  get waitsForAnswer(): boolean {
    return this.pending.size > 0
  }

  // -------------------------------------------------------------------------
  // Message handling
  // -------------------------------------------------------------------------

  private onMessage(raw: string): void {
    let envelope: MessageEnvelope
    try {
      envelope = deserializeEnvelope(raw)
    } catch {
      return
    }

    switch (envelope.type) {
      case 'handshake_ack': {
        const wasReconnectAttempt = this.currentHandshakeWasReconnect
        const serverRecognizedReconnect = envelope.reconnected === true

        this.currentHandshakeWasReconnect = false
        this.pendingReconnect = null
        this.clientId = envelope.clientId ?? null
        this._serverVersion = envelope.serverVersion ?? null
        this.serverChannels = envelope.registeredChannels
          ? new Set(envelope.registeredChannels)
          : null
        this.connected = true
        this.connectError = null
        // Delay backoff reset — only reset after 10s of stable connection.
        // Immediate reset causes rapid reconnect loops when the server
        // accepts the handshake but drops the connection right after.
        this.scheduleBackoffReset()

        if (!serverRecognizedReconnect) {
          this.lastSeenSeq = 0
        }

        if (this.connectTimer) {
          clearTimeout(this.connectTimer)
          this.connectTimer = null
        }
        // The server counts each connection anew
        this.bytePacer = envelope.maxBytesPerSecond === undefined ? null : new RequestPacer({
          perSecond: envelope.maxBytesPerSecond * PART_OF_THE_PACE,
          burst: Math.max(envelope.maxBytesPerSecond, envelope.maxMessageBytes ?? 0) * PART_OF_THE_PACE,
        })
        this.setConnectionState({
          status: 'connected',
          attempt: 0,
          nextRetryInMs: undefined,
          lastError: undefined,
          lastClose: undefined,
          // Replaced on every handshake, so a server switch never keeps the previous limit
          maxMessageBytes: envelope.maxMessageBytes,
          member: envelope.member,
        })
        this.startAckTimer()
        this.resolveReady?.()
        this.resolveReady = null
        this.rejectReady = null
        this.readyPromise = null

        // Notify listeners about reconnection AFTER resolveReady
        if (wasReconnectAttempt) {
          // envelope.reconnected === true means server recognized the previous client.
          // If absent, the reconnect fell back to a fresh connection — treat as stale.
          const isStale = !serverRecognizedReconnect || !!envelope.stale

          const set = this.listeners.get('__transport:reconnected')
          if (set) {
            for (const cb of set) {
              try { cb(isStale) } catch { /* listener errors must not break transport */ }
            }
          }
        }
        break
      }

      case 'response': {
        const req = this.pending.get(envelope.id)
        if (req) {
          this.pending.delete(envelope.id)
          clearTimeout(req.timeout)
          if (envelope.error) {
            const err = new Error(envelope.error.message)
            ;(err as any).code = envelope.error.code
            ;(err as any).data = envelope.error.data
            req.reject(err)
          } else {
            req.resolve(envelope.result)
          }
        }
        break
      }

      case 'error': {
        // Protocol-level error (handshake rejection, version mismatch).
        // No pending request — connection is about to close.
        if (envelope.error?.message) {
          const kind = this.classifyErrorKindFromCode(envelope.error.code)
          const err = this.createConnectionError(kind, envelope.error.message, envelope.error.code)
          this.connectError = err
          this.setConnectionState({
            status: 'failed',
            lastError: this.toErrorState(err),
            attempt: this.reconnectAttempt,
          })
          this.failReady(err)
        }
        break
      }

      case 'request': {
        // Server→client capability invocation
        if (envelope.channel) {
          this.onServerRequest(envelope)
        }
        break
      }

      case 'event': {
        // Track sequence numbers for reliable delivery
        if (typeof envelope.seq === 'number') {
          if (this.lastSeenSeq > 0 && envelope.seq > this.lastSeenSeq + 1) {
            console.warn(`[WsRpc] Sequence gap: expected ${this.lastSeenSeq + 1}, got ${envelope.seq}`)
          }
          this.lastSeenSeq = envelope.seq
        }

        if (envelope.channel) {
          // Server is shutting down — stop reconnection before dispatching
          if (envelope.channel === 'server:shuttingDown') {
            this.permanentlyClosed = true
            this.setConnectionState({
              status: 'disconnected',
              lastError: { kind: 'server', message: 'Server is shutting down', code: 'SERVER_SHUTDOWN' },
            })
          }

          const set = this.listeners.get(envelope.channel)
          if (set) {
            for (const cb of set) {
              try {
                cb(...(envelope.args ?? []))
              } catch {
                // Listener errors shouldn't break the client
              }
            }
          }
          // Wildcard listeners (used by RemoteClientBridge for event forwarding)
          for (const cb of this.anyEventListeners) {
            try {
              cb(envelope.channel, ...(envelope.args ?? []))
            } catch {
              // Listener errors shouldn't break the client
            }
          }
        }
        break
      }
    }
  }

  private async onServerRequest(envelope: MessageEnvelope): Promise<void> {
    // The answer belongs to the connection that asked. After a drop (a dialog was open, an upload ran on) the server has
    // given the request up, and Nexgile Cloud's gateway closes a connection that answers what it never asked.
    const asked = this.ws
    const answer = (response: MessageEnvelope) => {
      if (this.ws === asked) this.trySendEnvelope(asked, response)
    }
    const handler = this.capabilityHandlers.get(envelope.channel!)
    if (!handler) {
      const response: MessageEnvelope = {
        id: envelope.id,
        type: 'response',
        channel: envelope.channel,
        error: { code: 'CHANNEL_NOT_FOUND', message: `No handler for: ${envelope.channel}` },
      }
      answer(response)
      return
    }

    try {
      const result = await handler(...(envelope.args ?? []))
      const response: MessageEnvelope = {
        id: envelope.id,
        type: 'response',
        channel: envelope.channel,
        result,
      }
      answer(response)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const rawCode = (err as { code?: unknown } | null)?.code
      const code: ErrorCode = isErrorCode(rawCode) ? rawCode : 'HANDLER_ERROR'
      const response: MessageEnvelope = {
        id: envelope.id,
        type: 'response',
        channel: envelope.channel,
        error: { code, message },
      }
      answer(response)
    }
  }

  // -------------------------------------------------------------------------
  // Reconnection
  // -------------------------------------------------------------------------

  /**
   * Treats the open connection as closed now (code 1006). For a caller that knows the network is gone: the socket's own
   * `close` needs a closing handshake over that network, so it comes minutes later or only once the network is back, and
   * until then calls wait for answers and no screen says why nothing happens. An attempt in progress is left to its timeout.
   */
  protected loseConnection(reason: string): void {
    const ws = this.ws
    if (!ws || !this.connected) return
    // Whatever this socket still says is a stale socket's
    this.ws = null
    ws.close()
    this.onDisconnect({ code: 1006, reason, wasClean: false })
  }

  private onDisconnect(closeEvent?: { code?: number; reason?: string; wasClean?: boolean }): void {
    if (this.clientId) {
      this.pendingReconnect = {
        clientId: this.clientId,
        lastSeq: this.lastSeenSeq,
      }
    }

    const manualReconnect = this.manualReconnectRequested
    this.manualReconnectRequested = false

    const wasConnected = this.connected
    this.connected = false
    this.clientId = null
    this.ws = null

    // Stop ack timer
    if (this.ackTimer) {
      clearInterval(this.ackTimer)
      this.ackTimer = null
    }

    if (this.connectTimer) {
      clearTimeout(this.connectTimer)
      this.connectTimer = null
    }

    // Cancel backoff reset — counter carries over across short-lived connections
    if (this.backoffResetTimer) {
      clearTimeout(this.backoffResetTimer)
      this.backoffResetTimer = null
    }

    const closeInfo: TransportCloseInfo | undefined = closeEvent
      ? {
          code: Number.isFinite(closeEvent.code) ? closeEvent.code : undefined,
          reason: closeEvent.reason || undefined,
          wasClean: closeEvent.wasClean,
        }
      : undefined

    if (!this.connectError && closeInfo?.code) {
      const closeKind = this.classifyErrorKindFromCloseCode(closeInfo.code)
      if (closeKind !== 'unknown') {
        this.connectError = this.createConnectionError(
          closeKind,
          closeInfo.reason || `Connection closed (${closeInfo.code})`,
          `WS_CLOSE_${closeInfo.code}`,
        )
      }
    }

    // Reject all pending requests
    if (wasConnected) {
      for (const [id, req] of this.pending) {
        clearTimeout(req.timeout)
        req.reject(new Error('Connection lost'))
      }
      this.pending.clear()

      this.setConnectionState({
        status: 'disconnected',
        lastClose: closeInfo,
        attempt: this.reconnectAttempt,
      })
    } else {
      const err = this.connectError ?? new Error('Connection lost before handshake')
      this.failReady(err)

      this.setConnectionState({
        status: 'failed',
        lastError: this.toErrorState(err),
        lastClose: closeInfo,
        attempt: this.reconnectAttempt,
      })
    }

    if (manualReconnect && !this.destroyed) {
      this.connect()
      return
    }

    // A listener told of this close may have started the next attempt itself (`reconnectNow`, as the web app's
    // workspace page does on the gateway's `runner_disconnected`). A backoff attempt on top of it would replace that
    // socket once it fires, connected or not, and the calls sent on it would wait for answers until they time out.
    if (this.ws) return

    if (!this.destroyed && !this.permanentlyClosed && this.autoReconnect) {
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect(): void {
    if (this.permanentlyClosed) return

    const delay = Math.min(
      1000 * Math.pow(2, this.reconnectAttempt),
      this.maxReconnectDelay,
    )

    this.reconnectAttempt++

    this.setConnectionState({
      status: 'reconnecting',
      attempt: this.reconnectAttempt,
      nextRetryInMs: delay,
    })

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, delay)
  }

  private scheduleBackoffReset(): void {
    if (this.backoffResetTimer) clearTimeout(this.backoffResetTimer)
    this.backoffResetTimer = setTimeout(() => {
      this.backoffResetTimer = null
      this.reconnectAttempt = 0
    }, 10_000)
  }

  /** Best-effort send that skips closing/closed sockets and swallows send races. */
  private trySendEnvelope(ws: WebSocket | null, envelope: MessageEnvelope): boolean {
    return this.trySend(ws, serializeEnvelope(envelope))
  }

  private trySend(ws: WebSocket | null, data: string): boolean {
    if (!ws || ws.readyState !== ws.OPEN) return false

    try {
      ws.send(data)
      return true
    } catch {
      return false
    }
  }

  /** Periodically send sequence_ack so server can evict acknowledged events. */
  private startAckTimer(): void {
    if (this.ackTimer) clearInterval(this.ackTimer)
    this.ackTimer = setInterval(() => {
      if (this.connected && this.lastSeenSeq > 0) {
        const ack: MessageEnvelope = {
          id: crypto.randomUUID(),
          type: 'sequence_ack',
          lastSeq: this.lastSeenSeq,
        }
        this.trySendEnvelope(this.ws, ack)
      }
    }, SEQUENCE_ACK_INTERVAL_MS)
  }

  private createReadyPromise(): void {
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve
      this.rejectReady = reject
    })

    // Handshake failures may happen before any invoke() awaits readiness.
    // Attach a noop catch to avoid noisy unhandled rejection warnings.
    this.readyPromise.catch(() => {})
  }

  private failReady(error: Error): void {
    if (!this.rejectReady) return
    this.rejectReady(error)
    this.resolveReady = null
    this.rejectReady = null
    this.readyPromise = null
  }

  private async ensureConnected(channel: string): Promise<void> {
    const until = Date.now() + this.waitForConnection
    for (;;) {
      try {
        return await this.connectedNow(channel)
      } catch (error) {
        const left = until - Date.now()
        if (left <= 0 || !this.comesBackByItself(error)) throw error
        await this.nextConnection(left)
      }
    }
  }

  /** Whether the next attempt can end differently: not for a refused token, and not once nobody tries any more. */
  private comesBackByItself(error: unknown): boolean {
    const kind = (error as { kind?: TransportConnectionErrorKind }).kind
    return this.autoReconnect && !this.destroyed && !this.permanentlyClosed && (!kind || kind === 'network' || kind === 'timeout')
  }

  /** Until the connection stands or nobody tries any more, at most `ms`. */
  private async nextConnection(ms: number): Promise<void> {
    let stop = (): void => {}
    let timer: ReturnType<typeof setTimeout> | undefined
    await new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms)
      stop = this.onConnectionStateChanged(() => {
        if (this.connected || this.destroyed || this.permanentlyClosed) resolve()
      })
    })
    clearTimeout(timer)
    stop()
  }

  private async connectedNow(channel: string): Promise<void> {
    if (this.destroyed) {
      throw new Error(`Client destroyed (channel: ${channel})`)
    }

    if (this.connected && this.ws) return

    // If a reconnect is already scheduled or in progress, await it instead of
    // canceling the backoff timer and forcing a new attempt. This prevents
    // concurrent RPC calls from resetting the exponential backoff.
    if (this.readyPromise || this.reconnectTimer) {
      const ready = this.readyPromise
      if (!ready) {
        // Reconnect timer is pending but no readyPromise yet — wait for the
        // timer to fire and produce one. Throw so caller can retry.
        throw this.connectError ?? new Error(`Not connected (channel: ${channel})`)
      }
      try {
        await ready
      } catch (error) {
        throw error instanceof Error ? error : new Error(`Not connected (channel: ${channel})`)
      }
      if (!this.connected || !this.ws) {
        throw new Error(`Not connected (channel: ${channel})`)
      }
      return
    }

    // No connection in progress and no reconnect scheduled — start one
    this.connect()

    const ready = this.readyPromise
    if (!ready) {
      throw this.connectError ?? new Error(`Not connected (channel: ${channel})`)
    }

    try {
      await ready
    } catch (error) {
      throw error instanceof Error ? error : new Error(`Not connected (channel: ${channel})`)
    }

    if (!this.connected || !this.ws) {
      throw new Error(`Not connected (channel: ${channel})`)
    }
  }

  // -------------------------------------------------------------------------
  // Internal helpers
  // -------------------------------------------------------------------------

  private inferMode(url: string): TransportMode {
    if (url.startsWith('ws://127.0.0.1') || url.startsWith('ws://localhost')) {
      return 'local'
    }
    return 'remote'
  }

  private setConnectionState(
    partial: Omit<Partial<TransportConnectionState>, 'mode' | 'url' | 'updatedAt'>,
  ): void {
    this.connectionState = {
      ...this.connectionState,
      ...partial,
      mode: this.mode,
      url: this.url,
      updatedAt: Date.now(),
    }

    const snapshot = this.getConnectionState()
    for (const cb of this.connectionStateListeners) {
      try {
        cb(snapshot)
      } catch {
        // Listener failures must not break transport.
      }
    }
  }

  private createConnectionError(kind: TransportConnectionErrorKind, message: string, code?: string): Error {
    const err = new Error(message)
    ;(err as any).kind = kind
    if (code) (err as any).code = code
    return err
  }

  private toErrorState(err: Error): TransportConnectionError {
    const code = (err as any).code ? String((err as any).code) : undefined
    const kind = (err as any).kind as TransportConnectionErrorKind | undefined
      ?? this.classifyErrorKindFromCode(code)

    return {
      kind,
      message: err.message,
      code,
    }
  }

  private classifyErrorKindFromCode(code?: unknown): TransportConnectionErrorKind {
    const normalized = typeof code === 'string' ? code.toUpperCase() : ''

    if (normalized === 'AUTH_FAILED') return 'auth'
    if (normalized === 'PROTOCOL_VERSION_UNSUPPORTED') return 'protocol'
    if (normalized === 'HANDSHAKE_TIMEOUT' || normalized === 'REQUEST_TIMEOUT' || normalized === 'CLIENT_REQUEST_TIMEOUT') {
      return 'timeout'
    }
    if (normalized.startsWith('WS_CLOSE_')) {
      const closeCode = parseInt(normalized.slice('WS_CLOSE_'.length), 10)
      return this.classifyErrorKindFromCloseCode(closeCode)
    }
    if (normalized === 'WS_ERROR') return 'network'
    if (normalized === 'CHANNEL_NOT_FOUND' || normalized === 'HANDLER_ERROR') return 'server'

    return 'unknown'
  }

  private classifyErrorKindFromCloseCode(code?: number): TransportConnectionErrorKind {
    if (!code) return 'unknown'

    if (code === 4005) return 'auth'
    if (code === 4004) return 'protocol'
    if (code === 4001) return 'timeout'

    // 1006 = abnormal close / network interruption in browsers.
    if (code === 1006 || code === 1001) return 'network'

    return 'unknown'
  }
}
