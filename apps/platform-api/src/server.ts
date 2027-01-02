/**
 * The two listeners on Bun.serve: the public one (Hono app plus WebSocket routes) and the internal one (metrics,
 * runner API, operator routes). Never put the internal listener on a public address.
 *
 * WebSocket routes: Bun.serve takes one `websocket` handler object per server, so every WebSocket endpoint of the
 * public listener registers here with `registerWebSocketRoute` (PLT-08's gateway, SPC-02's collaboration socket). The internal
 * listener has a registry of its own, for the connections of runners to systems (MCH-12); the same holds for them.
 * The public `fetch` calls the `upgrade` of the first route whose `match` accepts the URL, before Hono; a `Response`
 * from `upgrade` is sent (no upgrade) with X-Request-Id and the security headers added, `{ data }` upgrades with
 * `ws.data = { ...data, kind, requestId, clientIp }`. Hono's middleware
 * does not run for an upgrade, so `upgrade` runs its own checks (Origin, session, rate limit); it gets the request id
 * and client IP from the same helpers as the middleware.
 *
 * The internal listener has one WebSocket of its own: another copy of platform-api that reaches a customer's machine through the
 * connection that this copy holds (modules/own-machines/peers.ts, MCH-9).
 */
import type { Server, ServerWebSocket } from 'bun'
import { RELAY_LIMITS } from '@nexgile/platform-client'
import { BUN_WS_MAX_MESSAGE_BYTES } from '@nexgile/shared/protocol'
import type { PlatformConfig } from './config.ts'
import type { PlatformApp } from './http/app.ts'
import type { AppDeps } from './http/deps.ts'
import { ApiError, toErrorResponse } from './http/errors.ts'
import { resolveClientIp } from './http/middleware/client-ip.ts'
import { edgeAllows, showsEdgeSecret } from './http/middleware/edge-secret.ts'
import { resolveRequestId } from './http/middleware/request-id.ts'
import { applySecurityHeaders } from './http/middleware/security-headers.ts'
import { PERSON_PUSH_MAX_BYTES } from './modules/git/person/proxy.ts'
import { CODE_COPIES_PATH } from './code-index/hosted/search/index.ts'
import { COMPUTER_PEER_PATH } from './modules/computers/index.ts'
import { PEER_PATH, type PeerSocket } from './modules/own-machines/peers.ts'
import { PREVIEW_SOCKET_KIND, previewsDoor } from './modules/previews/index.ts'
import { trialFront } from './studio/hosted/index.ts'
import { hostedFront } from './studio/hosted/real/index.ts'

export interface UpgradeMeta {
  requestId: string
  clientIp: string
}

export type WebSocketData<D extends Record<string, unknown> = Record<string, unknown>> = D & {
  kind: string
  requestId: string
  clientIp: string
}

export interface WebSocketHandlers<D extends Record<string, unknown>> {
  open(ws: ServerWebSocket<WebSocketData<D>>): void
  message(ws: ServerWebSocket<WebSocketData<D>>, message: string | Buffer): void
  close(ws: ServerWebSocket<WebSocketData<D>>, code: number, reason: string): void
  drain?(ws: ServerWebSocket<WebSocketData<D>>): void
  /** A pong to a `ws.ping()` (PLT-08's heartbeat). */
  pong?(ws: ServerWebSocket<WebSocketData<D>>, data: Buffer): void
}

export interface WebSocketRoute<D extends Record<string, unknown>> {
  /** Unique; a second route with the same kind throws at startup. */
  kind: string
  /** Checked in registration order, before Hono. */
  match(url: URL): boolean
  /** A Response answers without upgrading (401, 403, 404, 429); `{ data }` upgrades, with these headers in the handshake's answer. */
  upgrade(req: Request, server: Server<WebSocketData>, meta: UpgradeMeta): Promise<Response | { data: D; headers?: Record<string, string> }>
  handlers: WebSocketHandlers<D>
}

type AnyWebSocketRoute = WebSocketRoute<any>

/**
 * Server-wide WebSocket options (PLT-08's values): the gateway's message limit, 120 s idle timeout, 4 MiB
 * backpressure limit without closing. A route that needs a smaller message limit enforces it in its own handler.
 * `websocketOptions(config)` is what the public listener uses: GATEWAY_MAX_MESSAGE_BYTES and
 * GATEWAY_MAX_OUTBOUND_QUEUE_BYTES replace the first and the last.
 */
export const WEBSOCKET_OPTIONS = {
  maxPayloadLength: 16 * 1024 * 1024,
  idleTimeout: 120,
  backpressureLimit: 4 * 1024 * 1024,
  closeOnBackpressureLimit: false,
} as const

/** Room above the gateway's outbound queue for one more message (the largest a Bun peer sends) and the close frame. */
export const BACKPRESSURE_HEADROOM_BYTES = BUN_WS_MAX_MESSAGE_BYTES + 64 * 1024

/**
 * The listener's options with the gateway's limits. A message over `maxPayloadLength` ends the connection and is never
 * delivered (Bun 1.4: close 1009, message too big; Bun 1.3.10 dropped the connection, 1006). On Bun 1.3.10 `ws.send` returns -1 (queued) until
 * `backpressureLimit` bytes wait and 0 (dropped, not queued) beyond it, and a close frame past the limit is dropped
 * too (the browser then sees 1006, not the code). So the limit is GATEWAY_MAX_OUTBOUND_QUEUE_BYTES plus room for one
 * more message and the close frame: the gateway closes 4107 as soon as a send leaves more than its queue waiting
 * (docs/cloud/runner-gateway.md), and that close still reaches a browser that reads again.
 */
export function websocketOptions(config: Pick<PlatformConfig, 'gateway'>): { maxPayloadLength: number; idleTimeout: number; backpressureLimit: number; closeOnBackpressureLimit: false } {
  return { ...WEBSOCKET_OPTIONS, maxPayloadLength: config.gateway.maxMessageBytes, backpressureLimit: config.gateway.maxOutboundQueueBytes + BACKPRESSURE_HEADROOM_BYTES }
}

/** The internal listener's: what another copy of platform-api sends for a machine (MCH-9) is the largest. `relay/systems/sockets.ts` holds its own to less. */
const INTERNAL_WEBSOCKET_OPTIONS = { ...WEBSOCKET_OPTIONS, maxPayloadLength: 1024 * 1024, backpressureLimit: 64 * 1024 * 1024 } as const

export class WebSocketRouteRegistry {
  private readonly routes: AnyWebSocketRoute[] = []

  /** A registry that starts with the routes of `from` (main() adds the gateway to the process-wide ones). */
  constructor(from?: WebSocketRouteRegistry) {
    if (from) this.routes.push(...from.routes)
  }

  register<D extends Record<string, unknown>>(route: WebSocketRoute<D>): void {
    if (!route.kind || typeof route.kind !== 'string') throw new Error('A WebSocket route needs a kind')
    if (this.routes.some((r) => r.kind === route.kind)) throw new Error(`WebSocket route kind registered twice: "${route.kind}"`)
    this.routes.push(route as AnyWebSocketRoute)
  }

  match(url: URL): AnyWebSocketRoute | undefined {
    return this.routes.find((r) => r.match(url))
  }

  byKind(kind: string): AnyWebSocketRoute | undefined {
    return this.routes.find((r) => r.kind === kind)
  }

  get kinds(): string[] {
    return this.routes.map((r) => r.kind)
  }
}

/** The process-wide registry that `main()` serves. */
export const defaultWebSocketRoutes = new WebSocketRouteRegistry()

/** A listener that cannot open, in words for whoever has set its port or its host. */
export class ListenerError extends Error {
  override readonly name = 'ListenerError'
  constructor(readonly setting: string, problem: string, cause: unknown) {
    super(`${setting}: ${problem}`, { cause })
  }
}

function opened<T>(names: { host: string; port: string }, at: { host: string; port: number }, serve: () => T): T {
  try {
    return serve()
  } catch (error) {
    const said = `${(error as { code?: unknown }).code ?? ''} ${error instanceof Error ? error.message : String(error)}`
    if (/EADDRINUSE|\bin use\b/.test(said)) throw new ListenerError(names.port, `another program has port ${at.port} of ${at.host}`, error)
    if (/EADDRNOTAVAIL/.test(said)) throw new ListenerError(names.host, `this machine has no address ${at.host}`, error)
    if (/EACCES|permission denied/i.test(said)) throw new ListenerError(names.port, `this program may not open port ${at.port}; take one above 1023`, error)
    throw error
  }
}

/** Register a WebSocket endpoint of the public listener (PLT-08 `gateway`, SPC-02 `specs-collab`). */
export function registerWebSocketRoute<D extends Record<string, unknown>>(route: WebSocketRoute<D>): void {
  defaultWebSocketRoutes.register(route)
}

export interface StartServersOptions {
  deps: AppDeps
  publicApp: PlatformApp
  internalApp: PlatformApp | null
  webSockets?: WebSocketRouteRegistry
  /** Those of the internal listener. */
  internalWebSockets?: WebSocketRouteRegistry
}

/** What a WebSocket of the internal listener carries: that of another copy (own-machines/peers.ts), or of a registered route. */
type InternalSocket = PeerSocket['data'] | WebSocketData

export interface RunningServers {
  public: Server<WebSocketData>
  internal: Server<InternalSocket> | null
  /** Requests being answered now (both listeners). */
  inFlight(): number
  /** Open WebSocket connections. */
  openSockets(): number
  /** Stop accepting new connections and close idle keep-alive ones (Bun 1.4, as Node); running requests finish. */
  stopAccepting(): void
  /** Wait until no request is running, or the deadline passes. True when idle. */
  waitForIdle(deadlineMs: number): Promise<boolean>
  /** Close every connection, including WebSockets (close code 1001). */
  forceClose(): void
}

/**
 * What the public listener takes in one request at most. Each route has a limit of its own, most of them far below; the
 * longest are a push in a person's name (PRQ-6), and an original and a push that come through a relay (`RELAY_LIMITS`). Without
 * this, Bun answers 413 above 128 MB.
 */
export const MAX_REQUEST_BYTES = Math.max(PERSON_PUSH_MAX_BYTES, RELAY_LIMITS.fileBytes, RELAY_LIMITS.gitBodyBytes) + 1024 * 1024

function idleTimeoutSeconds(config: PlatformConfig): number {
  // Bun closes a connection after `idleTimeout` seconds without data; keep it above the request time limit.
  return Math.min(255, Math.max(30, Math.ceil(config.requestTimeoutMs / 1000) + 10))
}

/** The headers every answer of the public listener carries, on the upgrade path too (Hono's middleware is skipped). */
function finishUpgradeAnswer(res: Response, config: PlatformConfig, req: Request, requestId: string): Response {
  let out = res
  try {
    out.headers.set('X-Request-Id', requestId)
  } catch {
    // immutable headers (a fetched Response): copy it
    out = new Response(res.body, res)
    out.headers.set('X-Request-Id', requestId)
  }
  applySecurityHeaders(out.headers, {
    config,
    origin: req.headers.get('origin'),
    credentialed: req.headers.has('cookie') || req.headers.has('authorization'),
  })
  return out
}

export function startServers({ deps, publicApp, internalApp, webSockets = defaultWebSocketRoutes, internalWebSockets = new WebSocketRouteRegistry() }: StartServersOptions): RunningServers {
  const { config, logger, lifecycle } = deps
  const forTrials = trialFront(deps)
  const forHosted = hostedFront(deps)
  // SHW-1: the addresses of the apps that run in workspaces
  const forPreviews = deps.config.roles.has('api') ? previewsDoor(deps) : null
  const previewSockets = webSockets.byKind(PREVIEW_SOCKET_KIND)
  let inFlight = 0
  const sockets = new Set<ServerWebSocket<WebSocketData>>()

  const finish = (res: Response): Response => {
    if (lifecycle.draining) {
      try {
        res.headers.set('Connection', 'close')
      } catch {
        // immutable headers: leave the connection as it is
      }
    }
    return res
  }

  /**
   * A request that did not come through the edge (PLATFORM_EDGE_SECRET). Its `X-Forwarded-For` is whatever the caller
   * wrote, so the access line names the socket's address, and no route sees the request.
   */
  const refuseOutsideEdge = (req: Request, server: Server<WebSocketData>): Response => {
    const requestId = resolveRequestId(req.headers.get('x-request-id'))
    logger.info('Request refused: not from the edge', {
      event: 'edge_refused',
      request_id: requestId,
      method: req.method,
      status: 403,
      client_ip: resolveClientIp(server.requestIP(req)?.address, null, 0),
    })
    return finish(finishUpgradeAnswer(toErrorResponse(new ApiError('forbidden', 'This address does not serve requests directly.'), requestId), config, req, requestId))
  }

  const handleUpgrade = async (route: AnyWebSocketRoute, req: Request, server: Server<WebSocketData>): Promise<Response | undefined> => {
    const requestId = resolveRequestId(req.headers.get('x-request-id'))
    const clientIp = resolveClientIp(server.requestIP(req)?.address, req.headers.get('x-forwarded-for'), config.trustProxyHops)
    const log = logger.child({ request_id: requestId, route: route.kind })
    if (lifecycle.draining) {
      return finishUpgradeAnswer(toErrorResponse(new ApiError('unavailable', 'The server is shutting down.'), requestId), config, req, requestId)
    }
    let result: Response | { data: Record<string, unknown>; headers?: Record<string, string> }
    try {
      result = await route.upgrade(req, server, { requestId, clientIp })
    } catch (err) {
      log.error('WebSocket upgrade failed', { event: 'request_failed', kind: route.kind, err })
      deps.errorReporter.capture(err, { request: { method: req.method, url: req.url, headers: req.headers }, route: route.kind, requestId })
      return finishUpgradeAnswer(toErrorResponse(new ApiError('internal'), requestId), config, req, requestId)
    }
    if (result instanceof Response) {
      log.info('WebSocket upgrade refused', { event: 'websocket_refused', kind: route.kind, status: result.status, client_ip: clientIp })
      return finishUpgradeAnswer(result, config, req, requestId)
    }
    const upgraded = server.upgrade(req, { data: { ...result.data, kind: route.kind, requestId, clientIp }, ...(result.headers && { headers: result.headers }) })
    if (!upgraded) {
      return finishUpgradeAnswer(toErrorResponse(new ApiError('bad_request', 'Expected a WebSocket upgrade request.'), requestId), config, req, requestId)
    }
    log.info('WebSocket connected', { event: 'websocket_upgraded', kind: route.kind, status: 101, client_ip: clientIp })
    return undefined
  }

  const dispatch = (routes: WebSocketRouteRegistry, ws: ServerWebSocket<WebSocketData>, event: 'open' | 'message' | 'close' | 'drain' | 'pong', ...args: unknown[]) => {
    const route = routes.byKind(ws.data?.kind)
    if (!route) {
      if (event !== 'close') ws.close(1011, 'unknown route')
      return
    }
    try {
      const fn = route.handlers[event] as ((...a: unknown[]) => void) | undefined
      fn?.call(route.handlers, ws, ...args)
    } catch (err) {
      logger.error('WebSocket handler failed', { event: 'websocket_handler_failed', kind: route.kind, request_id: ws.data.requestId, reason: event, err })
      if (event === 'open' || event === 'message') ws.close(1011, 'internal error')
    }
  }

  /** What a listener does with the sockets of its routes. */
  const handlersOf = (routes: WebSocketRouteRegistry) => ({
    open(ws: ServerWebSocket<WebSocketData>) {
      sockets.add(ws)
      dispatch(routes, ws, 'open')
    },
    message(ws: ServerWebSocket<WebSocketData>, message: string | Buffer) {
      dispatch(routes, ws, 'message', message)
    },
    close(ws: ServerWebSocket<WebSocketData>, code: number, reason: string) {
      sockets.delete(ws)
      dispatch(routes, ws, 'close', code, reason)
    },
    drain(ws: ServerWebSocket<WebSocketData>) {
      dispatch(routes, ws, 'drain')
    },
    pong(ws: ServerWebSocket<WebSocketData>, data: Buffer) {
      dispatch(routes, ws, 'pong', data)
    },
  })

  /** The internal listener's two kinds of WebSockets: one of a registered route says which it is. */
  const eitherOf = (peers: AppDeps['ownMachines']['peers']['handlers'], routes: ReturnType<typeof handlersOf>) => {
    const isRoute = (ws: ServerWebSocket<InternalSocket>): ws is ServerWebSocket<WebSocketData> => 'kind' in ws.data
    return {
      open: (ws: ServerWebSocket<InternalSocket>) => (isRoute(ws) ? routes.open(ws) : peers.open(ws as PeerSocket)),
      message: (ws: ServerWebSocket<InternalSocket>, message: string | Buffer) => (isRoute(ws) ? routes.message(ws, message) : peers.message(ws as PeerSocket, message)),
      drain: (ws: ServerWebSocket<InternalSocket>) => (isRoute(ws) ? routes.drain(ws) : peers.drain(ws as PeerSocket)),
      close: (ws: ServerWebSocket<InternalSocket>, code: number, reason: string) => (isRoute(ws) ? routes.close(ws, code, reason) : peers.close(ws as PeerSocket)),
    }
  }

  // RDY-6: the own names of customers, each with its certificate
  forHosted?.ownNames?.start()
  const publicServer = opened({ host: 'PLATFORM_HOST', port: 'PLATFORM_PORT' }, { host: config.host, port: config.port }, () => Bun.serve<WebSocketData>({
    hostname: config.host,
    port: config.port,
    development: false,
    idleTimeout: idleTimeoutSeconds(config),
    maxRequestBodySize: MAX_REQUEST_BYTES,
    async fetch(req, server) {
      inFlight++
      try {
        // ADR 0015: before anything reads the request, so a WebSocket upgrade is held to it too
        if (!edgeAllows(req, config.edgeSecrets)) return refuseOutsideEdge(req, server)
        const allowSilence = (seconds: number) => server.timeout(req, seconds)
        // What comes around the edge and may is a health check of the host (EDGE_EXEMPT_PATHS): the platform's own, whatever name it asks for
        if (config.edgeSecrets.length > 0 && !showsEdgeSecret(req, config.edgeSecrets)) return finish(await publicApp.app.fetch(req, { socketIp: server.requestIP(req)?.address, allowSilence }))
        // SHW-1: nor have those of the previews. An answer of an app gets none of our headers.
        const preview = forPreviews?.nameOf(req) ?? null
        if (forPreviews && preview !== null) {
          if (previewSockets && req.headers.get('upgrade')?.toLowerCase() === 'websocket') return await handleUpgrade(previewSockets, req, server)
          const meta = { requestId: resolveRequestId(req.headers.get('x-request-id')), clientIp: resolveClientIp(server.requestIP(req)?.address, req.headers.get('x-forwarded-for'), config.trustProxyHops), allowSilence }
          return finish(await forPreviews.answer(req, preview, meta))
        }
        // HST-1: the addresses of the trials have nothing of the platform below them
        if (forTrials || forHosted) {
          const meta = { requestId: resolveRequestId(req.headers.get('x-request-id')), clientIp: resolveClientIp(server.requestIP(req)?.address, req.headers.get('x-forwarded-for'), config.trustProxyHops), allowSilence }
          // RDY-6: and those of the Runtimes for real work, with the lists for their gateways
          const forOther = forTrials?.(req, meta) ?? forHosted?.answer(req, meta)
          if (forOther) return finish(await forOther)
        }
        const route = webSockets.match(new URL(req.url))
        if (route) return await handleUpgrade(route, req, server)
        return finish(await publicApp.app.fetch(req, { socketIp: server.requestIP(req)?.address, allowSilence }))
      } finally {
        inFlight--
      }
    },
    error(err) {
      logger.error('Unhandled server error', { event: 'request_failed', err })
      deps.errorReporter.capture(err, { route: 'unmatched' })
      return toErrorResponse(new ApiError('internal'), Bun.randomUUIDv7())
    },
    websocket: { ...websocketOptions(config), ...handlersOf(webSockets) },
  }))
  logger.info('Public listener started', { event: 'listening', listener: 'public', host: config.host, port: publicServer.port })

  let internalServer: Server<InternalSocket> | null = null
  if (internalApp) {
    // MCH-9: another copy of platform-api, for a machine whose connection is here
    const { peers } = deps.ownMachines
    internalServer = opened({ host: 'PLATFORM_INTERNAL_HOST', port: 'PLATFORM_INTERNAL_PORT' }, { host: config.internalHost, port: config.internalPort }, () => Bun.serve<InternalSocket>({
      hostname: config.internalHost,
      port: config.internalPort,
      // PLT-15 step 9: HTTPS when PLATFORM_INTERNAL_TLS_CERT and _KEY are set (config.ts checks production's rules).
      ...(config.internalTls ? { tls: { cert: Bun.file(config.internalTls.certFile), key: Bun.file(config.internalTls.keyFile) } } : {}),
      development: false,
      idleTimeout: idleTimeoutSeconds(config),
      async fetch(req, server) {
        inFlight++
        try {
          if (new URL(req.url).pathname === PEER_PATH) {
            if (!(await peers.mayEnter(req))) return finish(toErrorResponse(new ApiError('unauthenticated'), resolveRequestId(null)))
            return server.upgrade(req, { data: {} }) ? undefined : finish(toErrorResponse(new ApiError('bad_request', 'Expected a WebSocket upgrade request.'), resolveRequestId(null)))
          }
          if (new URL(req.url).pathname === CODE_COPIES_PATH) return finish(await deps.hostedCode.copies.answer(req))
          if (new URL(req.url).pathname === COMPUTER_PEER_PATH) return finish(await deps.computers.hub.answer(req))
          const route = internalWebSockets.match(new URL(req.url))
          if (route) return await handleUpgrade(route, req, server as Server<WebSocketData>)
          return finish(await internalApp.app.fetch(req, { socketIp: server.requestIP(req)?.address, allowSilence: (seconds: number) => server.timeout(req, seconds) }))
        } finally {
          inFlight--
        }
      },
      error(err) {
        logger.error('Unhandled server error', { event: 'request_failed', listener: 'internal', err })
        deps.errorReporter.capture(err, { route: 'unmatched' })
        return toErrorResponse(new ApiError('internal'), Bun.randomUUIDv7())
      },
      websocket: { ...INTERNAL_WEBSOCKET_OPTIONS, ...eitherOf(peers.handlers, handlersOf(internalWebSockets)) },
    }))
    logger.info('Internal listener started', { event: 'listening', listener: 'internal', host: config.internalHost, port: internalServer.port, tls: config.internalTls !== null })
    deps.ownMachines.serve({ internal: internalApp, public: publicApp }, internalServer.port ?? config.internalPort)
    deps.hostedCode.copies.serve(internalServer.port ?? config.internalPort)
    deps.computers.hub.serve(internalServer.port ?? config.internalPort)
  }

  return {
    public: publicServer,
    internal: internalServer,
    inFlight: () => inFlight,
    openSockets: () => sockets.size,
    stopAccepting() {
      void publicServer.stop(false)
      void forHosted?.ownNames?.stop(false)
      void internalServer?.stop(false)
    },
    async waitForIdle(deadlineMs) {
      while (inFlight > 0 && Date.now() < deadlineMs) await Bun.sleep(Math.min(25, Math.max(1, deadlineMs - Date.now())))
      return inFlight === 0
    },
    forceClose() {
      for (const ws of sockets) {
        try {
          ws.close(1001, 'server shutting down')
        } catch {
          // already closed
        }
      }
      void publicServer.stop(true)
      void forHosted?.ownNames?.stop(true)
      void internalServer?.stop(true)
    },
  }
}
