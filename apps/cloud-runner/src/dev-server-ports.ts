/**
 * How the runner's browser reaches the workspace's dev servers (RUN-17 step 4; README, "Dev servers and the
 * browser").
 *
 * A dev server runs in its own sandbox, with a network of its own (RUN-16), so its `localhost:5173` is not the
 * runner's. The browser proxy (`browser.ts`) gives every request for `localhost`, `127.0.0.1` or `[::1]`, on any
 * port, to the port router (server-core `dev-servers/port-router.ts`), which reaches the port through the dev
 * servers' inbound sockets, never through an address: the runner's own ports (RPC, health, the browser proxy)
 * cannot be reached this way. Other loopback names (`*.localhost`, `127.0.0.2`, `0.0.0.0`) stay refused.
 *
 * - **Whose dev server:** each chat's browser context gives the proxy a user name of its own (`s-<token>`, with
 *   the proxy's one password), so the router tries that chat's dev servers first, then the workspace's others.
 * - **Nothing listens:** the page gets `nothingListensPage` (en.json `cloud.devServers.nothingListens`).
 * - **Other origins:** a request a page on another origin started (an `Origin` or `Referer` that is not a loopback
 *   address, `null` included) gets the same page and never reaches a dev server, so a public page can neither use
 *   nor probe them. The browser host looks at every request it routes (https too); the proxy at plain HTTP; a
 *   WebSocket is refused unless the browser's page is itself on a loopback address.
 * - **Telemetry:** each router attempt is logged at debug level as `port_router.connect` (port, result, time),
 *   counted as `runner_port_router_connects_total{result}` and `runner_port_router_connect_seconds`, and so is each
 *   refusal for another origin (result `origin`, no time); a refusal is `port_router.refused` (port, reason, session),
 *   once a minute for the same three.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import type { BrowserLocalAnswer, BrowserRequestScreen } from '@nexgile/browser-host'
import { tryOutBrowsingOf } from '@nexgile/server-core/browser/try-out-sessions'
import { connectThroughInbound, createPortRouter, type InboundSocketSource, type PortRouter, type PortRouterOptions, type PortRouterWithOutcome } from '@nexgile/server-core/dev-servers/port-router'
import type { EgressPortRoute, EgressPortRouteAnswer } from '@nexgile/shared/sandbox/egress-proxy'
import { logEvent } from './log.ts'

/** The en.json key of the page a port where nothing listens gives (C18: the English below equals it). */
export const NOTHING_LISTENS_KEY = 'cloud.devServers.nothingListens'
export const NOTHING_LISTENS_ENGLISH = 'Nothing in this workspace\'s dev servers listens on port {{port}}.'

/** The names the browser reaches dev servers by. */
export const DEV_SERVER_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '::1']

/** How long the same refusal (port, reason, session) stays out of the log. */
export const REFUSAL_LOG_EVERY_MS = 60_000
const REFUSALS_REMEMBERED = 512
/** At most this many chats' proxy users are kept; the oldest goes first (its browser gets a new one). */
const PROXY_USERS_KEPT = 4096

export type PortRefusalReason = 'no_listener' | 'origin'

export function nothingListensText(port: number): string {
  return NOTHING_LISTENS_ENGLISH.replace('{{port}}', String(port))
}

/** The page a port where nothing listens gives, and a request from another origin gets too. */
export function nothingListensPage(port: number): EgressPortRouteAnswer & BrowserLocalAnswer {
  const text = nothingListensText(port)
  return {
    status: 502,
    reason: 'no_listener',
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html><head><meta charset="utf-8"><title>Port ${port}</title></head><body><p>${text.replace(/'/g, '&#39;')}</p></body></html>\n`,
  }
}

function bareHost(host: string): string {
  return host.replace(/^\[|\]$/g, '').toLowerCase()
}

export function isDevServerHost(host: string): boolean {
  return DEV_SERVER_HOSTS.includes(bareHost(host))
}

/** An `http:` or `https:` address on a dev-server name (any port). */
export function isLoopbackAddress(value: string | null | undefined): boolean {
  if (!value) return false
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && isDevServerHost(url.hostname)
  } catch {
    return false
  }
}

/** A request another origin started: an `Origin` or `Referer` that is not a loopback address (`null` too). */
export function fromAnotherOrigin(headers: IncomingHttpHeaders | Record<string, string>): boolean {
  const origin = headers.origin
  const referer = headers.referer
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)
  const originValue = one(origin)
  const refererValue = one(referer)
  if (originValue !== undefined && !isLoopbackAddress(originValue)) return true
  if (refererValue !== undefined && refererValue !== '' && !isLoopbackAddress(refererValue)) return true
  return false
}

/**
 * `port_router.refused`, once a minute for the same port, reason and session. A refusal for another origin, which
 * never asks the router, is also counted at once (`port_router.connect` with result `origin`, no time).
 */
export function refusalLog(now: () => number = Date.now): (port: number, reason: PortRefusalReason, sessionId: string | null) => void {
  const seen = new Map<string, number>()
  return (port, reason, sessionId) => {
    if (reason === 'origin') logEvent('port_router.connect', { port, result: 'origin' }, 'debug')
    const key = `${port}|${reason}|${sessionId ?? ''}`
    const at = now()
    const last = seen.get(key)
    if (last !== undefined && at - last < REFUSAL_LOG_EVERY_MS) return
    seen.delete(key)
    seen.set(key, at)
    if (seen.size > REFUSALS_REMEMBERED) seen.delete(seen.keys().next().value!)
    logEvent('port_router.refused', { port, reason, ...(sessionId ? { sessionId } : {}) }, reason === 'origin' ? 'warn' : 'info')
  }
}

/**
 * The browser proxy's users: `chromium` (the browser's own, for anything without a context of a chat) and one
 * `s-<token>` per chat, all with the one password made at start. The token stands for the session id, which never
 * reaches Chromium's command line or the proxy's logs.
 */
export class BrowserProxyUsers {
  static readonly BROWSER_USER = 'chromium'
  private readonly bySession = new Map<string, string>()
  private readonly byUser = new Map<string, string>()

  constructor(private readonly password: string) {}

  userFor(sessionId: string): string {
    const known = this.bySession.get(sessionId)
    if (known) return known
    const user = `s-${randomBytes(9).toString('hex')}`
    this.bySession.set(sessionId, user)
    this.byUser.set(user, sessionId)
    if (this.bySession.size > PROXY_USERS_KEPT) {
      const [oldSession, oldUser] = this.bySession.entries().next().value!
      this.bySession.delete(oldSession)
      this.byUser.delete(oldUser)
    }
    return user
  }

  /**
   * Checks a `Proxy-Authorization` header: the browser's own user or a chat's, with the password. `sessionId` is the
   * chat's, null for the browser's own user.
   */
  check(header: string | string[] | undefined): { ok: boolean; sessionId: string | null } {
    const value = Array.isArray(header) ? header[0] : header
    const match = /^Basic ([A-Za-z0-9+/=]+)$/.exec(value ?? '')
    if (!match) return { ok: false, sessionId: null }
    const decoded = Buffer.from(match[1]!, 'base64').toString('utf8')
    const colon = decoded.indexOf(':')
    if (colon <= 0) return { ok: false, sessionId: null }
    const user = decoded.slice(0, colon)
    const given = Buffer.from(decoded.slice(colon + 1))
    const expected = Buffer.from(this.password)
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, sessionId: null }
    if (user === BrowserProxyUsers.BROWSER_USER) return { ok: true, sessionId: null }
    const sessionId = this.byUser.get(user)
    return sessionId ? { ok: true, sessionId } : { ok: false, sessionId: null }
  }
}

/** The port router of the runner's dev servers, with each attempt logged and counted (`port_router.connect`). */
export function createRunnerPortRouter(source: InboundSocketSource, options: Omit<PortRouterOptions, 'onAttempt'> = {}): PortRouterWithOutcome {
  return createPortRouter(source, {
    ...options,
    onAttempt: attempt => logEvent('port_router.connect', { port: attempt.port, result: attempt.result, ms: attempt.ms, asked: attempt.asked }, 'debug'),
  })
}

export interface DevServerRouteOptions {
  ports: PortRouter
  users: BrowserProxyUsers
  refused: (port: number, reason: PortRefusalReason, sessionId: string | null) => void
}

/** The browser proxy's route to the dev servers (`EgressProxyOptions.route`). */
export function devServerRoute(options: DevServerRouteOptions): EgressPortRoute {
  return {
    matches: host => isDevServerHost(host),
    open: async ({ port, kind, req }) => {
      const { sessionId } = options.users.check(req.headers['proxy-authorization'])
      // A CONNECT carries no page headers: the browser host's screen looked at it (https), or it is a WebSocket
      if (kind === 'http' && fromAnotherOrigin(req.headers)) {
        options.refused(port, 'origin', sessionId)
        return { ...nothingListensPage(port), reason: 'origin' }
      }
      // CWK-4: a change is tried out in the application that was started for it, and in no other on that port
      const tried = tryOutBrowsingOf(sessionId)
      const stream = await options.ports.connect(port, tried ? { onlyOwner: tried.appOwner } : { preferOwner: sessionId })
      if (!stream) {
        options.refused(port, 'no_listener', sessionId)
        return nothingListensPage(port)
      }
      return stream
    },
  }
}

/**
 * The route of a command that asked for the dev servers (`LaunchRequest.devServers`: a rerun of recorded tests). As the
 * browser's: the same names, and nothing for a request of a page on another origin. Its own sandbox is asked first.
 */
export function commandDevServerRoute(options: { ports: PortRouter; sessionId: string | null; ownSockets: () => readonly string[]; refused: DevServerRouteOptions['refused'] }): EgressPortRoute {
  return {
    matches: host => isDevServerHost(host),
    open: async ({ port, kind, req }) => {
      if (kind === 'http' && fromAnotherOrigin(req.headers)) {
        options.refused(port, 'origin', options.sessionId)
        return { ...nothingListensPage(port), reason: 'origin' }
      }
      for (const socket of options.ownSockets()) {
        const own = await connectThroughInbound(socket, port).catch(() => null)
        if (own) return own
      }
      const stream = await options.ports.connect(port, { preferOwner: options.sessionId })
      if (stream) return stream
      options.refused(port, 'no_listener', options.sessionId)
      return nothingListensPage(port)
    },
  }
}

/** The browser host's second look at loopback requests (`BrowserNetwork.screen`): the same rule, with what only it sees. */
export function devServerScreen(refused: DevServerRouteOptions['refused']): BrowserRequestScreen {
  return {
    applies: url => isDevServerHost(url.hostname),
    answer: (facts) => {
      const port = Number(facts.url.port) || (facts.url.protocol === 'https:' ? 443 : 80)
      const another = facts.kind === 'websocket'
        ? !isLoopbackAddress(facts.pageUrl)
        : fromAnotherOrigin(facts.headers)
      if (!another) return null
      refused(port, 'origin', facts.ownerSessionId)
      return nothingListensPage(port)
    },
  }
}
