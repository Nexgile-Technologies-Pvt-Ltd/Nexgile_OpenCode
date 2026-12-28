/**
 * Build the platform-api apps with fake dependencies, for tests that run in plain `bun test` (no database, no
 * network). The `Db` is the fake of fake-db.ts unless a test passes its own. Requests go straight to the Hono apps
 * (`request`), or through a real listener with `startTestServer`.
 */
import { ROUTES, type RouteTable } from '@nexgile/platform-client'
import { testConfig, type PlatformConfig } from '../../src/config.ts'
import { createHandlers } from '../../src/handlers.ts'
import { createInternalApp, createPublicApp, type PlatformApp } from '../../src/http/app.ts'
import { splitByListener } from '../../src/http/bind-routes.ts'
import { createDeps, type AppDeps } from '../../src/http/deps.ts'
import { ALLOW_ALL_LEGAL_GATE } from '../../src/legal/acceptance.ts'
import { MemoryRateLimitStore } from '../../src/http/middleware/rate-limit.ts'
import { createSessionAuth } from '../../src/modules/identity/wiring.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../src/server.ts'
import { fakeDb } from './fake-db.ts'

export interface TestAppOptions {
  config?: Partial<PlatformConfig>
  /** Route table; ROUTES by default. */
  routes?: RouteTable
  /** Handlers by route id; the real handlers of ROUTES by default. */
  handlers?: Record<string, unknown>
  /** Handlers added to the real ones (or to `handlers`), built on the app's own dependencies. */
  extraHandlers?(deps: AppDeps): Record<string, unknown>
  deps?: Partial<AppDeps>
  /** Authenticate requests with the session cookie (PLT-03), over `deps.db` and `deps.now`, as main.ts does. */
  sessions?: boolean
  /**
   * OPS-14: refuse people who have not accepted the legal documents, as main.ts does (the gate over `deps.db`). Off
   * by default, so tests of other routes need no acceptance; `deps.legal` wins over both.
   */
  legalAcceptance?: boolean
}

export interface TestRequestOptions extends RequestInit {
  /** The socket address the request comes from (default 127.0.0.1). */
  socketIp?: string
  listener?: 'public' | 'internal'
}

export interface TestApp {
  config: PlatformConfig
  deps: AppDeps
  publicApp: PlatformApp
  internalApp: PlatformApp
  /**
   * Captured log lines, parsed, without the table of routes that every start writes (`route_bound`): it is made of the
   * product's own words, which a test that looks for a customer's words in the logs would meet (`old-systems/`, `agent_limits`).
   */
  logs(): Record<string, unknown>[]
  /** Raw captured log lines. */
  lines: string[]
  request(path: string, init?: TestRequestOptions): Promise<Response>
}

export function buildTestApp(options: TestAppOptions = {}): TestApp {
  const config = testConfig(options.config)
  const { logger, lines, entries } = createCapturingLogger({ env: config.env, version: config.version })
  const db = options.deps?.db ?? fakeDb()
  const sessionAuth = options.sessions ? createSessionAuth({ config, db, now: options.deps?.now ?? Date.now, logger }) : null
  const deps = createDeps(config, logger, {
    rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0 }),
    db,
    ...(sessionAuth ? { authenticator: sessionAuth.authenticator, csrfVerifier: sessionAuth.csrfVerifier } : {}),
    ...(options.legalAcceptance ? {} : { legal: ALLOW_ALL_LEGAL_GATE }),
    ...options.deps,
  })
  const routes = options.routes ?? ROUTES
  // With a route table of its own, a test gets the real handlers of those routes only (plus its extra handlers).
  const real = createHandlers(deps) as Record<string, unknown>
  const handlers = {
    ...(options.handlers ?? (options.routes ? Object.fromEntries(Object.entries(real).filter(([id]) => id in routes)) : real)),
    ...options.extraHandlers?.(deps),
  } as Record<string, unknown>
  const split = splitByListener(routes)
  const pick = (table: RouteTable) => Object.fromEntries(Object.keys(table).filter((id) => id in handlers).map((id) => [id, handlers[id]]))
  const extra = Object.keys(handlers).filter((id) => !(id in routes))
  // Handlers for routes that are not in the table still reach the binder, which refuses them.
  const publicHandlers = { ...pick(split.public), ...Object.fromEntries(extra.map((id) => [id, handlers[id]])) }
  const publicApp = createPublicApp(deps, split.public, publicHandlers)
  const internalApp = createInternalApp(deps, split.internal, pick(split.internal))
  return {
    config,
    deps,
    publicApp,
    internalApp,
    logs: () => entries().filter((line) => line.event !== 'route_bound'),
    lines,
    request(path, init = {}) {
      const { socketIp = '127.0.0.1', listener = 'public', ...rest } = init
      const base = listener === 'public' ? 'http://localhost:8080' : 'http://localhost:8081'
      const app = listener === 'public' ? publicApp.app : internalApp.app
      return Promise.resolve(app.fetch(new Request(`${base}${path}`, rest), { socketIp }))
    },
  }
}

export interface TestServer extends TestApp {
  servers: RunningServers
  publicUrl: string
  internalUrl: string
  webSockets: WebSocketRouteRegistry
  stop(): void
}

/** Build the apps and serve them on real listeners on port 0. */
export function startTestServer(options: TestAppOptions & { webSockets?: WebSocketRouteRegistry } = {}): TestServer {
  const app = buildTestApp({ ...options, config: { port: 0, internalPort: 0, ...options.config } })
  const webSockets = options.webSockets ?? new WebSocketRouteRegistry()
  const servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  return {
    ...app,
    servers,
    webSockets,
    publicUrl: `http://127.0.0.1:${servers.public.port}`,
    internalUrl: `http://127.0.0.1:${servers.internal?.port}`,
    stop: () => servers.forceClose(),
  }
}
