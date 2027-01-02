/**
 * The agent's browser on the runner (RUN-06 steps 6, 7 and 9): headless Chromium from
 * `@nexgile/browser-host`, installed with `sm.setBrowserPaneManager`, and the network it reaches.
 *
 * Network (README, "The agent's browser"). Chromium sends every request, loopback included, to a browser
 * proxy in the runner process (`startEgressProxy` on 127.0.0.1, a random port). That proxy serves only
 * Chromium: it asks for a credential made at start that only Chromium is given (407 otherwise), so a
 * Bash command that finds the port gets nothing even before RUN-16 puts commands in their own network.
 * Below it:
 *
 * - `allowlist` (the default) with the gateway (`HTTPS_PROXY`): every request goes on through RUN-09's
 *   gateway, which lets out exactly the workspace allow-list, the hosts agent commands reach, and logs
 *   each decision. The runner side refuses first what never needs the gateway: other schemes, ports
 *   other than 80 and 443, `localhost`, and private, link-local or metadata IP addresses typed in.
 * - `public` (decision D12 approved: `NEXGILE_EGRESS_BROWSE_APPROVED=D12`, else config.ts exits 78): the
 *   same, through the gateway's `browse` listener (`NEXGILE_EGRESS_BROWSE_PORT` on the gateway's host),
 *   with `NEXGILE_EGRESS_BROWSE_SECRET`, which takes any public host on 80 and 443.
 * - No gateway, dev mode: the browser proxy connects itself, to the allow-list in
 *   `NEXGILE_EGRESS_ALLOWED_DOMAINS` (RUN-09's starting list when unset; any public host in `public`
 *   mode), resolving each name and refusing a private, link-local or metadata address.
 * - No gateway, platform mode: no network. Every browser call is refused with "The browser has no
 *   network gateway in this workspace." and the first one logs `runner.browser_no_gateway`.
 *
 * When the gateway refuses a host, its reason (`X-Nexgile-Egress-Reason`) is kept for a minute so the
 * navigation's error names the host and why; the refusal is counted (`runner_browser_refused_total`) and
 * logged with the host only, never a path or a query.
 *
 * Dev servers (RUN-17, `dev-server-ports.ts`): with a port router, `localhost`, `127.0.0.1` and `[::1]` on any port
 * go to the workspace's dev servers in their sandboxes, never to the runner itself; each chat's browser context
 * gives the proxy a user name of its own, so its own dev servers are tried first.
 *
 * Kill switch (RUN-08): while the heartbeat's `disabledFeatures` holds `cloud.browser_tool`, every browser
 * call is refused with "The browser is switched off for this workspace right now.", open pages end and
 * Chromium closes as soon as the answer arrives; when the key goes, the next call starts Chromium again.
 */
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { format } from 'node:util'
import type { IncomingMessage } from 'node:http'
import { tryOutMayReach } from '@nexgile/server-core/browser/try-out-sessions'
import type { PortRouter } from '@nexgile/server-core/dev-servers/port-router'
import { addressRuledOut, hostAllowedByRules, rulesInForce } from '@nexgile/shared/rule-sets/in-force'
import { noteRefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { startEgressProxy, type EgressProxy } from '@nexgile/shared/sandbox/egress-proxy'
import {
  BrowserMetrics,
  gatewayRefusal,
  HeadlessBrowserPaneManager,
  instrumentBrowserManager,
  noNetwork,
  NO_GATEWAY_MESSAGE,
  proxiedNetwork,
  storedSitePolicySource,
  type BrowserHostLog,
  type BrowserNetwork,
  type BrowserNetworkDecision,
  type ChromiumLauncher,
  type SharedSignInsPlatform,
} from '@nexgile/browser-host'
import { BrowserProxyUsers, devServerRoute, devServerScreen, isDevServerHost, refusalLog } from './dev-server-ports.ts'
import { addressRefusal, allowListAnswer, DEV_HOST, DEV_HOST_PORTS, GATEWAY_START_ALLOW_LIST, normalizeHostName, parseAllowEntry, type AllowEntry } from './egress-allow-list.ts'
import type { RunnerBrowserConfig, RunnerEnvironment } from './config.ts'
import { isFeatureDisabled, onDisabledFeaturesChanged, PAGE_EDITS_FEATURE } from './disabled-features.ts'
import { logEvent, redact, registerSecretValue } from './log.ts'

/** OPS-16's key that switches the agent's browser and the Browser panel off for a workspace (RUN-08's heartbeat). */
export const BROWSER_TOOL_FEATURE = 'cloud.browser_tool'
/** The ports the browser reaches, in every mode. */
export const BROWSER_PORTS: readonly number[] = [80, 443]
/** How long a gateway refusal is kept for the navigation's error. */
export const REFUSAL_KEPT_MS = 60_000
/** At most this many hosts' refusals are kept. */
const REFUSALS_KEPT = 256
/** RUN-09's process controls for Chromium (`apps/cloud-runner/bin/chromium`, installed here by the image). */
export const CHROMIUM_WRAPPER = '/opt/nexgile/libexec/chromium'
/** The browser proxy's own user name (the password is made at start); each chat's context has one of its own (RUN-17). */
const BROWSER_PROXY_USER = BrowserProxyUsers.BROWSER_USER

export interface RunnerBrowserNetwork {
  network: BrowserNetwork
  /** The browser proxy's port on 127.0.0.1; null without one (no network). */
  readonly proxyPort: number | null
  /** In words, for the start log. */
  readonly describe: string
  close(): Promise<void>
}

export interface RunnerBrowserNetworkOptions {
  runnerMode: 'platform' | 'dev'
  /** NEXGILE_ENV: in development the stack's own ports of `host.docker.internal` pass the port rule (`runnerSideRefusal`). */
  environment?: RunnerEnvironment
  browser: RunnerBrowserConfig
  /** `NEXGILE_EGRESS_ALLOWED_DOMAINS` (dev mode without a gateway). */
  allowedDomains?: string
  /** The browse listener's secret (public mode with a gateway). */
  browseSecret?: string
  metrics: BrowserMetrics
  /** Name resolution for the direct mode (tests). */
  lookup?(host: string): Promise<Array<{ address: string; family: number }>>
  /** RUN-17: the workspace's dev servers, reached at `localhost`, `127.0.0.1` and `[::1]` (absent: those are refused). */
  ports?: PortRouter
}

function webPort(url: URL): number {
  return Number(url.port) || (url.protocol === 'https:' ? 443 : 80)
}

function bareHost(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
}

/**
 * The part of the rules the runner applies before any gateway: ports, local names, literal private addresses.
 * `development` (NEXGILE_ENV): RUN-09's development exception, as the gateway applies it, also passes here: the local
 * stack's own ports of `host.docker.internal` (DEV_HOST_PORTS; TST-4.3's test agent opens a fixture web app the fake
 * model's front serves on 4120). The gateway still lets one through only when the workspace's list names its
 * `host:port`, and refuses `host.docker.internal` in every other environment.
 */
export function runnerSideRefusal(url: URL, options: { development?: boolean } = {}): BrowserNetworkDecision | null {
  const host = bareHost(url)
  const port = webPort(url)
  // The address first, so the runner's own ports (`127.0.0.1:9100`) are refused as what they are
  if (host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0') {
    return { allowed: false, reason: 'private_address', message: `${host} is this runner itself, which the cloud browser may not reach.` }
  }
  // An IP address typed in: checked here (a name is checked after DNS, by the gateway or the proxy)
  if (normalizeHostName(host) === null && addressRefusal(host) !== null && /^[\d.]+$|:/.test(host)) {
    return { allowed: false, reason: 'private_address', message: `${host} is a local, private or internal address, which the cloud browser may not reach.` }
  }
  if (!BROWSER_PORTS.includes(port) && !(options.development === true && host === DEV_HOST && DEV_HOST_PORTS.includes(port))) {
    return { allowed: false, reason: 'port', message: `${host}:${port} cannot be opened: the cloud browser reaches web ports 80 and 443 only.` }
  }
  return null
}

/** The allow-list of the direct mode: `NEXGILE_EGRESS_ALLOWED_DOMAINS`, else RUN-09's starting list. */
export function directAllowList(allowedDomains: string | undefined): AllowEntry[] {
  const entries = (allowedDomains ?? '').split(',').map(entry => entry.trim()).filter(Boolean)
  const list = entries.length > 0 ? entries : [...GATEWAY_START_ALLOW_LIST]
  return list.map(text => parseAllowEntry(text)).filter((entry): entry is AllowEntry => !('problem' in entry))
}

/** Starts the browser's network for the runner's mode (see the file comment). */
export async function startRunnerBrowserNetwork(options: RunnerBrowserNetworkOptions): Promise<RunnerBrowserNetwork> {
  const { browser, metrics } = options
  const gateway = browser.gateway
  if (!gateway && options.runnerMode === 'platform') {
    let told = false
    const none = noNetwork()
    return {
      network: {
        ...none,
        check: (url) => {
          if (!told) {
            told = true
            logEvent('runner.browser_no_gateway', { message: NO_GATEWAY_MESSAGE }, 'error')
          }
          return none.check(url)
        },
      },
      proxyPort: null,
      describe: 'none (platform mode without a gateway)',
      close: async () => {},
    }
  }

  const direct = !gateway
  const allow = direct && browser.mode === 'allowlist' ? directAllowList(options.allowedDomains) : null
  const password = randomBytes(24).toString('hex')
  registerSecretValue(password)
  if (options.browseSecret) registerSecretValue(options.browseSecret)
  const users = new BrowserProxyUsers(password)
  const ports = options.ports ?? null
  const refused = refusalLog()
  const refusals = new Map<string, { decision: BrowserNetworkDecision; at: number }>()
  const keepRefusal = (host: string, decision: BrowserNetworkDecision) => {
    refusals.delete(host)
    refusals.set(host, { decision, at: Date.now() })
    if (refusals.size > REFUSALS_KEPT) refusals.delete(refusals.keys().next().value!)
    if (!decision.allowed) {
      metrics.refused(decision.reason)
      logEvent('runner.browser_refused', { host, reason: decision.reason, by: direct ? 'browser_proxy' : browser.mode === 'public' ? 'gateway_browse' : 'gateway' }, 'warn')
    }
  }

  const listed = (host: string, port: number): boolean => !allow || allowListAnswer(allow, host, port) === 'allowed'
  const check = (url: URL): BrowserNetworkDecision => {
    // RUN-17: the dev servers' names, on any port, go to the port router (never to the runner itself)
    if (ports && isDevServerHost(url.hostname)) return { allowed: true }
    const refusal = runnerSideRefusal(url, { development: options.environment === 'development' })
    if (refusal) return refusal
    const host = bareHost(url)
    if (!listed(host, webPort(url))) {
      return { allowed: false, reason: 'not_allowed', message: `${host} is not on this workspace's allow-list, so the cloud browser cannot open it.` }
    }
    return { allowed: true }
  }

  /** CTL-6 */
  const allowedByRules = (sessionId: string | null | undefined, host: string, port: number): true | { note: string } => {
    const held = rulesInForce(sessionId)
    if (hostAllowedByRules(held.rules, host, port)) return true
    noteRefusedWork({ by: 'rules', what: 'network', sessionId: sessionId ?? undefined, host })
    return { note: addressRuledOut(host, port, held) }
  }

  const upstream = !gateway
    ? null
    : browser.mode === 'public'
      ? `http://browse:${encodeURIComponent(options.browseSecret ?? '')}@${gateway.host.includes(':') ? `[${gateway.host}]` : gateway.host}:${browser.browsePort}`
      : gateway.url
  const proxy: EgressProxy = await startEgressProxy({ port: 0, host: '127.0.0.1' }, {
    authorize: (req: IncomingMessage) => users.check(req.headers['proxy-authorization']).ok,
    // The same rules below the page: a redirect, a WebSocket or a preconnect passes here too
    // (CWK-4: and where a change is tried out, only what that session may reach; CTL-6: and only what the rules of the chat name)
    isAllowed: (host, port, req) => {
      const { sessionId } = users.check(req.headers['proxy-authorization'])
      return check(new URL(`${port === 443 ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${port}/`)).allowed && tryOutMayReach(sessionId, host, port) && allowedByRules(sessionId, host, port)
    },
    ...(direct ? { checkAddress: (address: string) => addressRefusal(address) } : {}),
    ...(options.lookup ? { lookup: options.lookup } : {}),
    upstream,
    noProxy: '',
    limits: { maxOpen: 256, idleTimeoutMs: 600_000 },
    onDecision: (decision) => {
      if (decision.allowed) return
      if (decision.reason === 'unauthorized') {
        logEvent('runner.browser_proxy_refused', { reason: 'unauthorized', kind: decision.kind }, 'warn')
        return
      }
      if (decision.note) keepRefusal(decision.host, { allowed: false, reason: 'not_allowed', message: decision.note })
      // In the direct mode the proxy's own address check stands for the gateway's
      if (direct && decision.reason && ['private_address', 'metadata', 'unresolved', 'check_failed'].includes(decision.reason)) {
        keepRefusal(decision.host, gatewayRefusal(decision.host, decision.reason, 403, 'the browser\'s network rules'))
      }
    },
    onUpstreamRefused: (refusal) => {
      keepRefusal(refusal.host, gatewayRefusal(refusal.host, refusal.reason, refusal.status))
    },
    ...(ports ? { route: devServerRoute({ ports, users, refused }) } : {}),
  })
  const describe = `${direct
    ? `${browser.mode === 'public' ? 'public hosts' : 'the allow-list'}, direct (development, no gateway)`
    : browser.mode === 'public' ? 'public hosts through the gateway\'s browse listener' : 'the allow-list through the gateway'}${ports ? '; dev servers through the port router' : ''}`
  return {
    network: proxiedNetwork({
      server: `http://127.0.0.1:${proxy.port}`,
      username: BROWSER_PROXY_USER,
      password,
      check,
      upstreamRefusal: (host) => {
        const kept = refusals.get(host.toLowerCase())
        return kept && Date.now() - kept.at < REFUSAL_KEPT_MS ? kept.decision : null
      },
      describe: () => describe,
      ...(ports ? { contextUser: (sessionId: string) => users.userFor(sessionId), screen: devServerScreen(refused) } : {}),
    }),
    proxyPort: proxy.port,
    describe,
    close: () => proxy.close(),
  }
}

/** The browser host's own lines, with the runner's redaction (a secret never reaches the log). */
export const RUNNER_BROWSER_LOG: BrowserHostLog = {
  info: (message, ...rest) => console.log(redact(format(message, ...rest))),
  warn: (message, ...rest) => console.warn(redact(format(message, ...rest))),
  error: (message, ...rest) => console.error(redact(format(message, ...rest))),
}

export interface RunnerBrowserHostOptions {
  configDir: string
  runnerMode: 'platform' | 'dev'
  /** NEXGILE_ENV (see `RunnerBrowserNetworkOptions.environment`). */
  environment?: RunnerEnvironment
  browser: RunnerBrowserConfig
  allowedDomains?: string
  browseSecret?: string
  /** The member a session was started by (`startedBy`), or null (scheduled tasks: the workspace's profile). */
  memberOf: (sessionId: string) => string | null
  /** CTL-3: why whoever the browser works for has none of its saved sign-ins. */
  signInsRefusal?: (of: { sessionId: string | null; member: string | null }) => string | undefined
  /** SHW-9: the platform that keeps sign-ins for the whole organisation; none in dev mode. */
  sharedSignIns?: SharedSignInsPlatform
  /** The project folder whose `.nexgile/browser.json` applies (RUN-10's `setProjectFolderResolver` row). */
  projectFolderOf: (sessionId: string, workspaceId: string | null) => string | null
  /**
   * The kill switch. Default: RUN-08's, `isFeatureDisabled('cloud.browser_tool')`, applied again as soon as
   * the heartbeat's list changes (the manager also checks it every 10 s).
   */
  isSwitchedOff?: () => boolean
  /** Default: RUNNER_BROWSER_LOG. */
  log?: BrowserHostLog
  /** Name resolution of the direct mode (tests). */
  lookup?(host: string): Promise<Array<{ address: string; family: number }>>
  /** RUN-17: the workspace's dev servers (the port router over the dev-server host's inbound sockets). */
  ports?: PortRouter
  /** Tests: how Chromium starts, and which executable (default: CHROMIUM_WRAPPER when installed). */
  launch?: ChromiumLauncher
  executablePath?: string
}

export interface RunnerBrowserHost {
  /** What `sm.setBrowserPaneManager` gets: the manager with every call counted. */
  manager: HeadlessBrowserPaneManager
  metrics: BrowserMetrics
  network: RunnerBrowserNetwork
  /** Saves every profile and closes Chromium and the browser proxy (the runner's shutdown, before sessions flush). */
  shutdown(): Promise<void>
}

/** The Chromium to start: the image's wrapper under RUN-09's process controls, else Playwright's own. */
export function chromiumExecutable(exists: (path: string) => boolean = existsSync): string | undefined {
  return exists(CHROMIUM_WRAPPER) ? CHROMIUM_WRAPPER : undefined
}

/** The runner's browser host (RUN-06 step 7). */
export async function createHeadlessBrowserHost(options: RunnerBrowserHostOptions): Promise<RunnerBrowserHost> {
  const metrics = new BrowserMetrics()
  const network = await startRunnerBrowserNetwork({
    runnerMode: options.runnerMode,
    ...(options.environment ? { environment: options.environment } : {}),
    browser: options.browser,
    ...(options.allowedDomains !== undefined ? { allowedDomains: options.allowedDomains } : {}),
    ...(options.browseSecret !== undefined ? { browseSecret: options.browseSecret } : {}),
    ...(options.lookup ? { lookup: options.lookup } : {}),
    ...(options.ports ? { ports: options.ports } : {}),
    metrics,
  })
  const executablePath = options.executablePath ?? chromiumExecutable()
  const isSwitchedOff = options.isSwitchedOff ?? (() => isFeatureDisabled(BROWSER_TOOL_FEATURE))
  const manager = new HeadlessBrowserPaneManager({
    configDir: options.configDir,
    network: network.network,
    log: options.log ?? RUNNER_BROWSER_LOG,
    ...(options.launch ? { launch: options.launch } : {}),
    ...(executablePath ? { executablePath } : {}),
    memberOf: options.memberOf,
    ...(options.signInsRefusal ? { signInsRefusal: options.signInsRefusal } : {}),
    ...(options.sharedSignIns ? { sharedSignIns: options.sharedSignIns } : {}),
    projectFolderOf: options.projectFolderOf,
    isPageEditsOff: () => isFeatureDisabled(PAGE_EDITS_FEATURE),
    sitePolicy: await storedSitePolicySource(options.configDir),
    isSwitchedOff,
    metrics,
    // RUN-18: test accounts come from RUN-04's credential store (the manager's default); each typing by name is a
    // log event with names and the result, never a value
    onSecretTyped: (event) => {
      logEvent('browser.secret_typed', { ...event }, event.result === 'typed' ? 'info' : 'warn')
    },
    // RUN-18: each recording that ends, with its format, who stopped it, the result, its length and size
    onRecording: (event) => {
      logEvent('browser.recording', { ...event }, event.result === 'failed' ? 'warn' : 'info')
    },
  })
  // RUN-08: the heartbeat's answer switches the browser off at once, not at the manager's next check
  const stopListening = options.isSwitchedOff ? () => {} : onDisabledFeaturesChanged(() => {
    if (!isSwitchedOff()) return
    manager.applySwitch().catch((error: unknown) => {
      logEvent('runner.browser', { result: 'switch_failed', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    })
  })
  logEvent('runner.browser', { network: network.describe, mode: options.browser.mode, chromium: executablePath === CHROMIUM_WRAPPER ? 'wrapper' : executablePath ? 'custom' : 'playwright', profiles: join(options.configDir, 'browser', 'profiles') })
  return {
    manager: instrumentBrowserManager(manager, metrics),
    metrics,
    network,
    shutdown: async () => {
      stopListening()
      // The counters at shutdown (RUN-12 also exports them as metrics): methods, reasons and numbers, never a host or a URL
      logEvent('runner.browser_counters', { ...metrics.snapshot() })
      await manager.shutdown().catch((error: unknown) => {
        logEvent('runner.browser_shutdown', { error: error instanceof Error ? error.message : String(error) }, 'warn')
      })
      await network.close()
    },
  }
}
