/**
 * The Specs agent's web reader (AGT-8, ADR 0017): opens one page for platform-api's `search_web` and `read_web_page`
 * (the runner channel `specs:agentWebOpen`, `@nexgile/server-core/handlers/rpc/spec-agent-web`) and answers its title,
 * visible text and links. Only a Specs agent workspace has one (`NEXGILE_SPECS_WEB_SEARCH=on`); coding workspaces
 * never do, and the agent's own browser (browser.ts) keeps its mode and allow-list.
 *
 * Network. A Chromium of its own sends every request, loopback included, to a proxy of its own in the runner process
 * (127.0.0.1, a random port, a password made at start that only this Chromium is given). Below it:
 *
 * - With the gateway (`HTTPS_PROXY`): the gateway's `browse` listener with `NEXGILE_EGRESS_BROWSE_SECRET`, which takes
 *   any public host on 80 and 443 and checks the address after DNS (private, link-local and metadata addresses are
 *   refused there, with its reason).
 * - No gateway, dev mode: the proxy connects itself to any public host, resolving each name and refusing a private,
 *   link-local or metadata address (`addressRefusal`).
 * - No gateway, platform mode: no reader (`null`), so every call answers `failed` / `no_browser`.
 *
 * Before anything opens, the runner refuses what never needs the gateway (`runnerSideRefusal`): ports other than 80
 * and 443, `localhost`, and private, link-local or metadata addresses typed in. A redirect or a sub-request passes the
 * proxy's same check. A refusal of the proxy or the gateway is kept for a minute by host, so the page's answer says
 * `refused` with the reason (`private_address`, `metadata`, `port`, `not_allowed`) instead of a network error.
 *
 * Each page opens in a context of its own that is closed after it: no downloads (`download`), no service workers,
 * no images, media or fonts, nothing kept between pages (no cookies, no storage). A page that is not read within
 * SPEC_AGENT_WEB_OPEN_TIMEOUT_MS (its first answer within all but 3 s of it) ends with `timeout`. At most WEB_READER_MAX_OPEN pages are open at once (`busy`
 * beyond). Chromium closes when the reader was idle for WEB_READER_IDLE_CLOSE_MS.
 *
 * The reader never decides whether a page blocks it (a captcha, 403, 429): the channel's handler does
 * (`judgeSpecAgentWebPage`), and the agent is told to stop, never to get around it.
 *
 * Kill switch: while RUN-08's heartbeat lists `cloud.browser_tool`, every call answers `failed` / `switched_off` and
 * Chromium closes.
 *
 * Logs: `runner.web_reader` once at start (how it reaches the web), `runner.web_read` per page with its kind, host,
 * outcome, reason, status and milliseconds; never a path, a query or a page's text.
 */
import { randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import type { Browser, BrowserContext, Page, Response } from 'playwright-core'
import { ChromiumHost, type BrowserHostLog, type ChromiumLauncher } from '@nexgile/browser-host'
import { startEgressProxy, type EgressProxy } from '@nexgile/shared/sandbox/egress-proxy'
import {
  SPEC_AGENT_WEB_LINK_CONTEXT_MAX,
  SPEC_AGENT_WEB_LINK_TEXT_MAX,
  SPEC_AGENT_WEB_LINKS_MAX,
  SPEC_AGENT_WEB_OPEN_TIMEOUT_MS,
  SPEC_AGENT_WEB_TEXT_MAX,
  SPEC_AGENT_WEB_TITLE_MAX,
  SPEC_AGENT_WEB_URL_MAX,
  unopenedWebPage,
  type SpecAgentWebLink,
  type SpecAgentWebOpenRequest,
  type SpecAgentWebPage,
} from '@nexgile/shared/specs/agent-web'
import type { SpecAgentWebReader } from '@nexgile/server-core/handlers/rpc/spec-agent-web'
import { BROWSER_TOOL_FEATURE, chromiumExecutable, RUNNER_BROWSER_LOG, runnerSideRefusal } from './browser.ts'
import type { RunnerBrowserConfig } from './config.ts'
import { isFeatureDisabled } from './disabled-features.ts'
import { addressRefusal } from './egress-allow-list.ts'
import { logEvent, registerSecretValue } from './log.ts'

/** Pages open at once; one more answers `busy`. */
export const WEB_READER_MAX_OPEN = 3
/** Chromium closes when no page was opened for this long. */
export const WEB_READER_IDLE_CLOSE_MS = 5 * 60_000
/** How long a refusal of the proxy or the gateway is kept, by host, for the page's answer. */
const REFUSAL_KEPT_MS = 60_000
const REFUSALS_KEPT = 256
/** After `domcontentloaded`, how long the page may take to finish loading before it is read as it is. */
const LOAD_GRACE_MS = 1_500
/** Of the whole limit, what the page's first answer may take: the rest is for loading and reading it. */
const READ_RESERVE_MS = 3_000
/** The answers the reader reads: HTML, XML and plain text. Anything else (a PDF, an image, a file) is `unsupported`. */
const READABLE_TYPE = /^(text\/|application\/(xhtml\+xml|xml|json|ld\+json|rss\+xml|atom\+xml)\b)/i
/** Requests a reader never needs. */
const SKIPPED_RESOURCES = new Set(['image', 'media', 'font'])
const PROXY_USER = 'web-reader'

export interface RunnerWebReaderOptions {
  runnerMode: 'platform' | 'dev'
  browser: RunnerBrowserConfig
  /** The gateway's `browse` listener secret (required with a gateway). */
  browseSecret?: string
  /** Default: RUN-08's `isFeatureDisabled('cloud.browser_tool')`. */
  isSwitchedOff?: () => boolean
  /** Default: RUNNER_BROWSER_LOG. */
  log?: BrowserHostLog
  /** Name resolution of the direct mode (tests). */
  lookup?(host: string): Promise<Array<{ address: string; family: number }>>
  /** Tests: how Chromium starts, and which executable (default: the image's wrapper when installed). */
  launch?: ChromiumLauncher
  executablePath?: string
  /** Tests: the per-page limit (default SPEC_AGENT_WEB_OPEN_TIMEOUT_MS) and the idle close. */
  timeoutMs?: number
  idleCloseMs?: number
}

export interface RunnerWebReader extends SpecAgentWebReader {
  /** In words, for the start log. */
  readonly describe: string
  /** Closes Chromium and the proxy (the runner's shutdown). */
  close(): Promise<void>
}

interface Kept { reason: string; at: number }

/** The reason of a refusal as the page's answer names it. */
function refusalReason(reason: string | null | undefined): string {
  switch (reason) {
    case 'private_address':
    case 'metadata':
    case 'port':
    case 'scheme':
    case 'unresolved':
      return reason
    case 'not_allowed':
    case 'unauthorized':
    case 'machine_list':
      return 'not_allowed'
    case 'check_failed':
      return 'private_address'
    case 'limit':
      return 'busy'
    default:
      return 'gateway'
  }
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase()
  } catch {
    return null
  }
}

/**
 * What a page shows, read in the page (a script Playwright runs there, so it names nothing outside itself): the title,
 * the visible text one character past the limit (so the cut is seen), and the links with the text around each (a
 * search result's box, a list item or a row, else the nearest parent with more text than the link).
 */
const READ_PAGE_SCRIPT = `(limits) => {
  const flat = (value) => String(value || '').replace(/\\s+/g, ' ').trim()
  const body = document.body
  const text = body ? body.innerText : ''
  const links = []
  for (const anchor of Array.from(document.querySelectorAll('a[href]'))) {
    if (links.length >= limits.links) break
    const href = anchor.href
    if (typeof href !== 'string' || !/^https?:\\/\\//i.test(href) || href.length > limits.url) continue
    const label = flat(anchor.innerText || anchor.textContent)
    if (!label) continue
    let box = anchor.closest('.result, article, li, tr')
    if (!box) {
      let at = anchor.parentElement
      while (at && at !== body && flat(at.innerText).length <= label.length + 20) at = at.parentElement
      box = at && at !== body ? at : null
    }
    links.push({ url: href, text: label.slice(0, limits.linkText), context: box ? flat(box.innerText).slice(0, limits.context) : '' })
  }
  return { title: flat(document.title).slice(0, limits.title), text: String(text).slice(0, limits.text + 1), links }
}`

interface ReadPage { title: string; text: string; links: SpecAgentWebLink[] }

/** The reader for this runner, or null when it has none (see the file comment). */
export async function createRunnerWebReader(options: RunnerWebReaderOptions): Promise<RunnerWebReader | null> {
  const { browser } = options
  if (browser.specsWeb !== true) return null
  const gateway = browser.gateway
  if (!gateway && options.runnerMode === 'platform') {
    logEvent('runner.web_reader', { network: 'none (platform mode without a gateway)' }, 'error')
    return null
  }
  if (gateway && !options.browseSecret) {
    // config.ts refuses to start like this; a reader without the listener's secret would only meet 407s
    logEvent('runner.web_reader', { network: 'none (no browse secret)' }, 'error')
    return null
  }
  const direct = !gateway
  const password = randomBytes(24).toString('hex')
  registerSecretValue(password)
  if (options.browseSecret) registerSecretValue(options.browseSecret)
  const log = options.log ?? RUNNER_BROWSER_LOG
  const isSwitchedOff = options.isSwitchedOff ?? (() => isFeatureDisabled(BROWSER_TOOL_FEATURE))
  const timeoutMs = options.timeoutMs ?? SPEC_AGENT_WEB_OPEN_TIMEOUT_MS
  const idleCloseMs = options.idleCloseMs ?? WEB_READER_IDLE_CLOSE_MS

  const refusals = new Map<string, Kept>()
  const keep = (host: string, reason: string) => {
    const key = host.replace(/^\[|\]$/g, '').toLowerCase()
    refusals.delete(key)
    refusals.set(key, { reason: refusalReason(reason), at: Date.now() })
    if (refusals.size > REFUSALS_KEPT) refusals.delete(refusals.keys().next().value!)
  }
  /** A refusal of the proxy or the gateway for one of these hosts since `since`, as the page's answer. */
  const refusedPage = (url: string, hosts: Iterable<string>, since: number): SpecAgentWebPage | null => {
    for (const host of hosts) {
      const kept = refusals.get(host)
      if (!kept || kept.at < since || Date.now() - kept.at >= REFUSAL_KEPT_MS) continue
      if (kept.reason === 'unresolved' || kept.reason === 'busy' || kept.reason === 'gateway') return unopenedWebPage(url, 'failed', kept.reason)
      return unopenedWebPage(url, 'refused', kept.reason)
    }
    return null
  }

  const authorization = `Basic ${Buffer.from(`${PROXY_USER}:${password}`).toString('base64')}`
  const upstream = gateway
    ? `http://browse:${encodeURIComponent(options.browseSecret!)}@${gateway.host.includes(':') ? `[${gateway.host}]` : gateway.host}:${browser.browsePort}`
    : null
  const proxy: EgressProxy = await startEgressProxy({ port: 0, host: '127.0.0.1' }, {
    authorize: (req: IncomingMessage) => req.headers['proxy-authorization'] === authorization,
    isAllowed: (host, port) => {
      const refusal = runnerSideRefusal(new URL(`${port === 443 ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${port}/`))
      if (refusal && !refusal.allowed) keep(host, refusal.reason ?? 'private_address')
      return !refusal
    },
    ...(direct ? { checkAddress: (address: string) => addressRefusal(address) } : {}),
    ...(options.lookup ? { lookup: options.lookup } : {}),
    upstream,
    noProxy: '',
    limits: { maxOpen: 64, idleTimeoutMs: 60_000 },
    onDecision: (decision) => {
      if (decision.allowed) return
      if (decision.reason === 'unauthorized') {
        logEvent('runner.browser_proxy_refused', { reason: 'unauthorized', kind: decision.kind, by: 'web_reader' }, 'warn')
        return
      }
      if (decision.reason && decision.reason !== 'not_allowed') keep(decision.host, decision.reason)
    },
    onUpstreamRefused: (refusal) => {
      keep(refusal.host, refusal.status === null ? 'gateway' : refusal.reason ?? 'gateway')
    },
  })
  const proxySettings = { server: `http://127.0.0.1:${proxy.port}`, bypass: '<-loopback>', username: PROXY_USER, password }
  const executablePath = options.executablePath ?? chromiumExecutable()
  const chromium = new ChromiumHost({
    log,
    ...(options.launch ? { launch: options.launch } : {}),
    ...(executablePath ? { executablePath } : {}),
    proxy: proxySettings,
  })
  const describe = direct
    ? 'public hosts, direct (development, no gateway)'
    : 'public hosts through the gateway\'s browse listener'
  logEvent('runner.web_reader', { network: describe, chromium: executablePath ? 'custom' : 'playwright' })

  let open = 0
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let closed = false
  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      idleTimer = null
      if (open === 0) void chromium.close('idle')
    }, idleCloseMs)
    idleTimer.unref?.()
  }

  async function read(request: SpecAgentWebOpenRequest, hosts: Set<string>, since: number, deadline: AbortSignal): Promise<SpecAgentWebPage> {
    const started: Browser = await chromium.get()
    let context: BrowserContext | null = null
    try {
      context = await started.newContext({
        acceptDownloads: false,
        serviceWorkers: 'block',
        ignoreHTTPSErrors: false,
        javaScriptEnabled: true,
        locale: 'en-US',
        viewport: { width: 1280, height: 900 },
      })
      deadline.addEventListener('abort', () => { void context?.close().catch(() => {}) }, { once: true })
      await context.route('**/*', async (route) => {
        const req = route.request()
        if (SKIPPED_RESOURCES.has(req.resourceType())) return route.abort('blockedbyclient')
        return route.continue()
      })
      const page: Page = await context.newPage()
      let downloaded = false
      page.on('download', () => { downloaded = true })
      page.on('request', (req) => {
        if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
          const host = hostOf(req.url())
          if (host) hosts.add(host)
        }
      })
      let response: Response | null
      try {
        response = await page.goto(request.url, { waitUntil: 'domcontentloaded', timeout: Math.max(1_000, timeoutMs - READ_RESERVE_MS) })
      } catch (error) {
        // A file instead of a page: Chromium starts a download (refused: `acceptDownloads: false`) and the goto fails
        if (downloaded || /Download is starting/.test(error instanceof Error ? error.message : String(error))) {
          return unopenedWebPage(request.url, 'failed', 'download')
        }
        throw error
      }
      if (downloaded) return unopenedWebPage(request.url, 'failed', 'download')
      // A plain-HTTP refusal is an answer (the proxy's or the gateway's 403), not an error: the kept reason says so
      const refused = refusedPage(request.url, hosts, since)
      if (refused) return refused
      const status = response?.status() ?? null
      const finalUrl = page.url()
      if (!/^https?:\/\//i.test(finalUrl)) return unopenedWebPage(request.url, 'failed', 'network', status)
      const type = response ? (await response.headerValue('content-type').catch(() => null)) ?? '' : 'text/html'
      if (type && !READABLE_TYPE.test(type)) return unopenedWebPage(finalUrl, 'failed', 'unsupported', status)
      await page.waitForLoadState('load', { timeout: LOAD_GRACE_MS }).catch(() => {})
      const limits = {
        text: SPEC_AGENT_WEB_TEXT_MAX,
        title: SPEC_AGENT_WEB_TITLE_MAX,
        links: SPEC_AGENT_WEB_LINKS_MAX,
        linkText: SPEC_AGENT_WEB_LINK_TEXT_MAX,
        context: SPEC_AGENT_WEB_LINK_CONTEXT_MAX,
        url: SPEC_AGENT_WEB_URL_MAX,
      }
      const read = await page.evaluate(`(${READ_PAGE_SCRIPT})(${JSON.stringify(limits)})`) as ReadPage
      const links = Array.isArray(read.links) ? read.links : []
      return {
        outcome: 'ok',
        url: finalUrl,
        status,
        title: String(read.title ?? ''),
        text: String(read.text ?? '').slice(0, SPEC_AGENT_WEB_TEXT_MAX),
        truncated: String(read.text ?? '').length > SPEC_AGENT_WEB_TEXT_MAX,
        links,
        reason: null,
      }
    } finally {
      await context?.close().catch(() => {})
    }
  }

  async function openPage(request: SpecAgentWebOpenRequest): Promise<SpecAgentWebPage> {
    if (closed) return unopenedWebPage(request.url, 'failed', 'no_browser')
    if (isSwitchedOff()) {
      await chromium.close('switched_off')
      return unopenedWebPage(request.url, 'failed', 'switched_off')
    }
    let target: URL
    try {
      target = new URL(request.url)
    } catch {
      return unopenedWebPage(request.url, 'refused', 'scheme')
    }
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return unopenedWebPage(request.url, 'refused', 'scheme')
    const before = runnerSideRefusal(target)
    if (before && !before.allowed) {
      // An address typed in says which kind it is (a cloud's metadata address is `metadata`)
      const bare = target.hostname.replace(/^\[|\]$/g, '')
      const literal = before.reason === 'private_address' && isIP(bare) ? addressRefusal(bare) : null
      return unopenedWebPage(request.url, 'refused', refusalReason(literal ?? before.reason))
    }
    if (open >= WEB_READER_MAX_OPEN) return unopenedWebPage(request.url, 'failed', 'busy')
    open += 1
    if (idleTimer) {
      clearTimeout(idleTimer)
      idleTimer = null
    }
    const hosts = new Set<string>([target.hostname.replace(/^\[|\]$/g, '').toLowerCase()])
    const deadline = new AbortController()
    const since = Date.now()
    let timer: ReturnType<typeof setTimeout> | null = null
    try {
      // The whole read has the one limit (platform-api's call waits a little longer): a page that loads, then hangs in
      // its scripts, ends too
      const timedOut = new Promise<SpecAgentWebPage>((resolve) => {
        timer = setTimeout(() => {
          deadline.abort()
          resolve(unopenedWebPage(request.url, 'failed', 'timeout'))
        }, timeoutMs)
      })
      return await Promise.race([read(request, hosts, since, deadline.signal), timedOut])
    } catch (error) {
      const refused = refusedPage(request.url, hosts, since)
      if (refused) return refused
      const message = error instanceof Error ? `${error.name} ${error.message}` : String(error)
      if (/Timeout/i.test(message)) return unopenedWebPage(request.url, 'failed', 'timeout')
      if (/crash|closed|disconnected/i.test(message)) return unopenedWebPage(request.url, 'failed', 'no_browser')
      return unopenedWebPage(request.url, 'failed', 'network')
    } finally {
      if (timer) clearTimeout(timer)
      open -= 1
      if (open === 0 && !closed) armIdle()
    }
  }

  return {
    describe,
    async open(request) {
      const started = Date.now()
      const page = await openPage(request)
      logEvent('runner.web_read', {
        kind: request.kind,
        host: hostOf(request.url),
        outcome: page.outcome,
        reason: page.reason,
        status: page.status,
        ms: Date.now() - started,
      }, page.outcome === 'ok' ? 'info' : 'warn')
      return page
    },
    async close() {
      closed = true
      if (idleTimer) clearTimeout(idleTimer)
      await chromium.close('shutdown').catch(() => {})
      await proxy.close().catch(() => {})
    },
  }
}
