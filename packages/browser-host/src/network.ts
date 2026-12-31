/**
 * Where the cloud browser may go (RUN-06 step 6).
 *
 * A `BrowserNetwork` says how Chromium reaches the network (a proxy, or none) and checks each
 * request before it leaves (`check`). Every page, frame and sub-resource request of a browser
 * context passes `check` through `context.route('**')`, so a page cannot reach what the network
 * refuses whatever starts the request: the agent, a link, a script, a redirect.
 *
 * Without a network nothing is reached: the browser has no gateway (`no_gateway`).
 */

import type { LaunchOptions } from 'playwright-core'

/**
 * Why a request was refused (`runner_browser_refused_total{reason}`): RUN-06's five reasons, plus
 * `scheme` (not a web page), `unresolved` (the gateway found no address), `limit` (the gateway's
 * connection limits) and `gateway` (the gateway did not answer).
 */
export type BrowserRefusalReason = 'private_address' | 'not_allowed' | 'site_policy' | 'port' | 'no_gateway' | 'scheme' | 'unresolved' | 'limit' | 'gateway'

export type BrowserNetworkDecision =
  | { allowed: true }
  | { allowed: false; reason: BrowserRefusalReason; message: string }

export interface BrowserNetwork {
  /** How Chromium reaches the network; unset: directly (only for the checked loopback test mode). */
  proxy?: LaunchOptions['proxy']
  /**
   * Chromium flags that hold the same rule below the page (redirects, which Playwright's request
   * handler never sees, WebSockets, WebRTC): the gateway's proxy, or name rules in test mode.
   */
  chromiumArgs?: string[]
  /** Whether a request to `url` may leave the browser. */
  check(url: URL): BrowserNetworkDecision
  /**
   * What the network gateway said when it lately refused `host` (a request `check` let through), so a
   * navigation that failed there names the host and the reason; null when it refused nothing for it.
   */
  upstreamRefusal?(host: string): BrowserNetworkDecision | null
  /** In words, for the README and logs: "allowlist through the gateway", "none". */
  describe(): string
  /**
   * RUN-17: the proxy one browser context uses, so the proxy knows whose page asks (the cloud runner gives each
   * chat's browser a user name of its own); unset or undefined: the browser's own proxy.
   */
  contextProxy?(ownerSessionId: string): LaunchOptions['proxy'] | undefined
  /** RUN-17: requests looked at once more, with their headers, before they leave (see `BrowserRequestScreen`). */
  screen?: BrowserRequestScreen
}

/** RUN-17: what `BrowserRequestScreen.answer` is told about a request `check` let through. */
export interface BrowserRequestFacts {
  url: URL
  /** `request`: a page, frame or sub-resource request; `websocket`: a WebSocket (no headers are shown for one). */
  kind: 'request' | 'websocket'
  /** The request's headers (`origin`, `referer`, lower case); empty for a WebSocket. */
  headers: Record<string, string>
  /** The address of the page the browser shows now (its main frame); null before the first page. */
  pageUrl: string | null
  /** The chat the browser is for. */
  ownerSessionId: string
}

/** RUN-17: what the page gets in a request's place. */
export interface BrowserLocalAnswer {
  status: number
  contentType: string
  body: string
}

/**
 * RUN-17: a second look at requests `check` let through, with what only the browser sees (the cloud runner refuses
 * a loopback request that a page on another origin started, with the same "nothing listens" page a free port
 * gives). `applies` is asked first and synchronously, so other requests never wait for their headers.
 */
export interface BrowserRequestScreen {
  applies(url: URL): boolean
  /** An answer to give in the request's place (a WebSocket is closed instead), or null to let it go. */
  answer(facts: BrowserRequestFacts): BrowserLocalAnswer | null
}

/** What the agent is told when a browser call has no network to use. */
export const NO_GATEWAY_MESSAGE = 'The browser has no network gateway in this workspace.'

/** Schemes the agent may open: the web, and the empty page. */
export function schemeRefusal(url: URL): BrowserNetworkDecision | null {
  if (url.protocol === 'http:' || url.protocol === 'https:') return null
  if (url.href === 'about:blank') return null
  return { allowed: false, reason: 'scheme', message: `${url.protocol}// pages cannot be opened in the cloud browser: only http and https pages can.` }
}

/** No network: every request is refused (a runner whose gateway is not set up). */
export function noNetwork(): BrowserNetwork {
  return {
    check: (url) => schemeRefusal(url) ?? { allowed: false, reason: 'no_gateway', message: NO_GATEWAY_MESSAGE },
    describe: () => 'none',
  }
}

/**
 * Chromium resolves no name but 127.0.0.1 and uses no proxy: whatever reaches the network stack
 * without passing `check` (a redirect) finds no host.
 */
export const LOOPBACK_ONLY_CHROMIUM_ARGS = ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] as const

/**
 * Direct, to `127.0.0.1` only: the integration test's fixture site (RUN-06 milestone 2). Every other
 * host is refused, so a test page cannot reach anything else. Not for runners.
 */
export function loopbackOnlyNetwork(): BrowserNetwork {
  return {
    chromiumArgs: [...LOOPBACK_ONLY_CHROMIUM_ARGS],
    check: (url) => {
      const scheme = schemeRefusal(url)
      if (scheme || url.href === 'about:blank') return scheme ?? { allowed: true }
      if (url.hostname === '127.0.0.1') return { allowed: true }
      return { allowed: false, reason: 'not_allowed', message: `${url.hostname} is not on this browser's allow-list (only 127.0.0.1 is).` }
    },
    describe: () => 'loopback only (tests)',
  }
}

export interface ProxiedNetworkOptions {
  /** The proxy Chromium sends every request to: `http://127.0.0.1:<port>`. */
  server: string
  /** Its credentials, when it serves only Chromium (the runner's browser proxy). */
  username?: string
  password?: string
  /** The rules `check` applies (the proxy applies the same ones below the page). */
  check(url: URL): BrowserNetworkDecision
  upstreamRefusal?(host: string): BrowserNetworkDecision | null
  describe(): string
  /** RUN-17: the user name a chat's browser context gives the same proxy (with the same password). */
  contextUser?(ownerSessionId: string): string
  screen?: BrowserRequestScreen
}

/**
 * Through a proxy, for everything: `<-loopback>` takes away Chromium's own exception for loopback
 * addresses, so `localhost` and `127.0.0.1` reach the proxy (which refuses them) like any other host.
 * Playwright adds the same rule unless told not to; it is set here so that never depends on it.
 */
export function proxiedNetwork(options: ProxiedNetworkOptions): BrowserNetwork {
  return {
    proxy: {
      server: options.server,
      bypass: '<-loopback>',
      ...(options.username !== undefined ? { username: options.username } : {}),
      ...(options.password !== undefined ? { password: options.password } : {}),
    },
    check: url => schemeRefusal(url) ?? (url.href === 'about:blank' ? { allowed: true } : options.check(url)),
    ...(options.upstreamRefusal ? { upstreamRefusal: (host: string) => options.upstreamRefusal!(host) } : {}),
    describe: () => options.describe(),
    ...(options.contextUser
      ? {
          contextProxy: (ownerSessionId: string) => ({
            server: options.server,
            bypass: '<-loopback>',
            username: options.contextUser!(ownerSessionId),
            ...(options.password !== undefined ? { password: options.password } : {}),
          }),
        }
      : {}),
    ...(options.screen ? { screen: options.screen } : {}),
  }
}

/** The words for a refusal the network gateway gave (its `X-Nexgile-Egress-Reason`). */
export function gatewayRefusal(host: string, reason: string | null, status: number | null, by = 'the network gateway'): BrowserNetworkDecision {
  const By = by.charAt(0).toUpperCase() + by.slice(1)
  if (status === null) {
    return { allowed: false, reason: 'gateway', message: `The browser could not reach ${host}: ${by} did not answer. Try again in a moment.` }
  }
  switch (reason) {
    case 'not_allowed':
    case 'unauthorized':
      return { allowed: false, reason: 'not_allowed', message: `${host} is not on this workspace's allow-list, so ${by} refused it (${status} ${reason}). Ask an organisation admin to allow it in Settings > Network access, or open a site that is on the list.` }
    case 'machine_list':
      return { allowed: false, reason: 'not_allowed', message: `The machine that this workspace runs on has a network list of its own, which does not allow ${host}. The administrator of that machine can add it.` }
    case 'port':
      return { allowed: false, reason: 'port', message: `${host} is on the allow-list on other ports only: ${by} refused this port (${status} port).` }
    case 'private_address':
    case 'metadata':
      return { allowed: false, reason: 'private_address', message: `${host} resolves to a private or internal address, which the cloud browser may not reach (${by} refused it: ${status} ${reason}).` }
    case 'unresolved':
      return { allowed: false, reason: 'unresolved', message: `${host} could not be found: ${by} found no address for it.` }
    case 'limit':
      return { allowed: false, reason: 'limit', message: `${By} has too many connections open for this workspace right now, so ${host} was not opened. Try again shortly.` }
    default:
      return { allowed: false, reason: 'gateway', message: `${By} refused ${host} (${status}${reason ? ` ${reason}` : ''}).` }
  }
}
