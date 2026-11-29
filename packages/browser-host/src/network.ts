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

/** Why a request was refused (`runner_browser_refused_total{reason}`). */
export type BrowserRefusalReason = 'private_address' | 'not_allowed' | 'site_policy' | 'port' | 'no_gateway' | 'scheme'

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
  /** In words, for the README and logs: "allowlist through the gateway", "none". */
  describe(): string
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
