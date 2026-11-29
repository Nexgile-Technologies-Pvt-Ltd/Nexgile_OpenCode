/**
 * The two listeners on Bun.serve: the public one (Hono app plus WebSocket routes) and the internal one (metrics,
 * runner API, operator routes). Never put the internal listener on a public address.
 *
 * WebSocket routes: Bun.serve takes one `websocket` handler object per server, so every WebSocket endpoint of the
 * public listener registers here with `registerWebSocketRoute` (PLT-08's gateway, SPC-02's collaboration socket).
 * The public `fetch` calls the `upgrade` of the first route whose `match` accepts the URL, before Hono; a `Response`
 * from `upgrade` is sent (no upgrade) with X-Request-Id and the security headers added, `{ data }` upgrades with
 * `ws.data = { ...data, kind, requestId, clientIp }`. Hono's middleware
 * does not run for an upgrade, so `upgrade` runs its own checks (Origin, session, rate limit); it gets the request id
 * and client IP from the same helpers as the middleware.
 */
import type { Server, ServerWebSocket } from 'bun'
import type { PlatformConfig } from './config.ts'
import type { PlatformApp } from './http/app.ts'
import type { AppDeps } from './http/deps.ts'
import { ApiError, toErrorResponse } from './http/errors.ts'
import { resolveClientIp } from './http/middleware/client-ip.ts'
import { resolveRequestId } from './http/middleware/request-id.ts'
import { applySecurityHeaders } from './http/middleware/security-headers.ts'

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
}

export interface WebSocketRoute<D extends Record<string, unknown>> {
  /** Unique; a second route with the same kind throws at startup. */
  kind: string
  /** Checked in registration order, before Hono. */
  match(url: URL): boolean
  /** A Response answers without upgrading (401, 403, 404, 429); `{ data }` upgrades. */
  upgrade(req: Request, server: Server<WebSocketData>, meta: UpgradeMeta): Promise<Response | { data: D }>
  handlers: WebSocketHandlers<D>
}

type AnyWebSocketRoute = WebSocketRoute<any>

/**
 * Server-wide WebSocket options (PLT-08's values): the gateway's message limit, 120 s idle timeout, 4 MiB
 * backpressure limit without closing. A route that needs a smaller message limit enforces it in its own handler.
 */
export const WEBSOCKET_OPTIONS = {
  maxPayloadLength: 16 * 1024 * 1024,
  idleTimeout: 120,
  backpressureLimit: 4 * 1024 * 1024,
  closeOnBackpressureLimit: false,
} as const

export class WebSocketRouteRegistry {
  private readonly routes: AnyWebSocketRoute[] = []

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

/** Register a WebSocket endpoint of the public listener (PLT-08 `gateway`, SPC-02 `specs-collab`). */
export function registerWebSocketRoute<D extends Record<string, unknown>>(route: WebSocketRoute<D>): void {
  defaultWebSocketRoutes.register(route)
}

export interface StartServersOptions {
  deps: AppDeps
  publicApp: PlatformApp
  internalApp: PlatformApp | null
  webSockets?: WebSocketRouteRegistry
}

export interface RunningServers {
  public: Server<WebSocketData>
  internal: Server<undefined> | null
  /** Requests being answered now (both listeners). */
  inFlight(): number
  /** Open WebSocket connections. */
  openSockets(): number
  /** Stop accepting new connections; running requests and open keep-alive connections finish. */
  stopAccepting(): void
  /** Wait until no request is running, or the deadline passes. True when idle. */
  waitForIdle(deadlineMs: number): Promise<boolean>
  /** Close every connection, including WebSockets (close code 1001). */
  forceClose(): void
}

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

export function startServers({ deps, publicApp, internalApp, webSockets = defaultWebSocketRoutes }: StartServersOptions): RunningServers {
  const { config, logger, lifecycle } = deps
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

  const handleUpgrade = async (route: AnyWebSocketRoute, req: Request, server: Server<WebSocketData>): Promise<Response | undefined> => {
    const requestId = resolveRequestId(req.headers.get('x-request-id'))
    const clientIp = resolveClientIp(server.requestIP(req)?.address, req.headers.get('x-forwarded-for'), config.trustProxyHops)
    const log = logger.child({ request_id: requestId, route: route.kind })
    if (lifecycle.draining) {
      return finishUpgradeAnswer(toErrorResponse(new ApiError('unavailable', 'The server is shutting down.'), requestId), config, req, requestId)
    }
    let result: Response | { data: Record<string, unknown> }
    try {
      result = await route.upgrade(req, server, { requestId, clientIp })
    } catch (err) {
      log.error('WebSocket upgrade failed', { event: 'request_failed', kind: route.kind, err })
      return finishUpgradeAnswer(toErrorResponse(new ApiError('internal'), requestId), config, req, requestId)
    }
    if (result instanceof Response) {
      log.info('WebSocket upgrade refused', { event: 'websocket_refused', kind: route.kind, status: result.status, client_ip: clientIp })
      return finishUpgradeAnswer(result, config, req, requestId)
    }
    const upgraded = server.upgrade(req, { data: { ...result.data, kind: route.kind, requestId, clientIp } })
    if (!upgraded) {
      return finishUpgradeAnswer(toErrorResponse(new ApiError('bad_request', 'Expected a WebSocket upgrade request.'), requestId), config, req, requestId)
    }
    log.info('WebSocket connected', { event: 'websocket_upgraded', kind: route.kind, status: 101, client_ip: clientIp })
    return undefined
  }

  const dispatch = (ws: ServerWebSocket<WebSocketData>, event: 'open' | 'message' | 'close' | 'drain', ...args: unknown[]) => {
    const route = webSockets.byKind(ws.data?.kind)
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

  const publicServer = Bun.serve<WebSocketData>({
    hostname: config.host,
    port: config.port,
    development: false,
    idleTimeout: idleTimeoutSeconds(config),
    async fetch(req, server) {
      inFlight++
      try {
        const route = webSockets.match(new URL(req.url))
        if (route) return await handleUpgrade(route, req, server)
        return finish(await publicApp.app.fetch(req, { socketIp: server.requestIP(req)?.address }))
      } finally {
        inFlight--
      }
    },
    error(err) {
      logger.error('Unhandled server error', { event: 'request_failed', err })
      return toErrorResponse(new ApiError('internal'), Bun.randomUUIDv7())
    },
    websocket: {
      ...WEBSOCKET_OPTIONS,
      open(ws) {
        sockets.add(ws)
        dispatch(ws, 'open')
      },
      message(ws, message) {
        dispatch(ws, 'message', message)
      },
      close(ws, code, reason) {
        sockets.delete(ws)
        dispatch(ws, 'close', code, reason)
      },
      drain(ws) {
        dispatch(ws, 'drain')
      },
    },
  })
  logger.info('Public listener started', { event: 'listening', listener: 'public', host: config.host, port: publicServer.port })

  let internalServer: Server<undefined> | null = null
  if (internalApp) {
    internalServer = Bun.serve<undefined>({
      hostname: config.internalHost,
      port: config.internalPort,
      // PLT-15 step 9: HTTPS when PLATFORM_INTERNAL_TLS_CERT and _KEY are set (config.ts checks production's rules).
      ...(config.internalTls ? { tls: { cert: Bun.file(config.internalTls.certFile), key: Bun.file(config.internalTls.keyFile) } } : {}),
      development: false,
      idleTimeout: idleTimeoutSeconds(config),
      async fetch(req, server) {
        inFlight++
        try {
          return finish(await internalApp.app.fetch(req, { socketIp: server.requestIP(req)?.address }))
        } finally {
          inFlight--
        }
      },
      error(err) {
        logger.error('Unhandled server error', { event: 'request_failed', listener: 'internal', err })
        return toErrorResponse(new ApiError('internal'), Bun.randomUUIDv7())
      },
    })
    logger.info('Internal listener started', { event: 'listening', listener: 'internal', host: config.internalHost, port: internalServer.port, tls: config.internalTls !== null })
  }

  return {
    public: publicServer,
    internal: internalServer,
    inFlight: () => inFlight,
    openSockets: () => sockets.size,
    stopAccepting() {
      void publicServer.stop(false)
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
      void internalServer?.stop(true)
    },
  }
}
