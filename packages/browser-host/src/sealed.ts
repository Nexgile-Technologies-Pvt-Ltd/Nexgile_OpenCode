/**
 * Sealed pages (RUN-15 step 1): where the runner draws an artifact, a poster or a printed document,
 * all of them code someone else wrote. A sealed page loads nothing, opens nothing, shows no dialog
 * and goes nowhere, and it lives only as long as its job.
 *
 * The browser. Sealed pages run in a Chromium of their own, started by RUN-06's `ChromiumHost` with
 * the same executable (the image's wrapper under RUN-09's process controls), the same sandbox and the
 * same crash loop, but never the agent's browser: an artifact page never shares a process with the
 * agent's signed-in profiles, the agent's kill switch and idle close never stop a render check, and a
 * page that crashes Chromium takes no agent page with it. It starts on the first job and closes
 * after `SEALED_LIMITS.idleCloseMs` without one. Its network goes to a proxy nobody can serve
 * (`SEALED_DEAD_PROXY`: a port below 1024 on loopback, which no unprivileged process can listen on),
 * loopback included, and WebRTC may send nothing that does not go through that proxy, so no UDP.
 *
 * Each page is a new browser context, separate from every other:
 * - `offline: true`, no permissions, no downloads, no service worker (an opaque origin may register
 *   none; Playwright's `serviceWorkers: 'block'` is left off, since its script reads
 *   `navigator.serviceWorker`, which throws there, and every page showed that error);
 * - `context.route('**\/*')` serves the job's own page once, at its own address
 *   (`https://sealed.invalid/<id>`, from memory), and aborts every other request; each one it aborts
 *   is a blocked load, except a navigation of the page to its own address (a form without an action,
 *   a reload), which only stays where it is. Navigations are aborted as `aborted`, so the page stays;
 * - `context.routeWebSocket('**\/*')` closes every WebSocket (`route` does not see them), each a
 *   blocked load;
 * - the page is served with `Content-Security-Policy: sandbox allow-scripts allow-forms` and the
 *   check's policy (`CHECK_CSP`): an opaque origin, as the desktop's `data:` pages have, no pop-ups
 *   (`window.open` answers null), no modal dialogs, and nothing loaded from outside the page; a
 *   `file:` address is refused by Chromium itself (an opaque origin may load no local resource),
 *   and that refusal is a blocked load too;
 * - `NO_DIALOGS_SCRIPT` runs first in every frame, any dialog left is dismissed, any other page of
 *   the context is closed at once;
 * - a main-frame navigation after the load that Chromium makes without a request (`about:blank`, a
 *   `blob:` page) ends the page's step: the page is gone, and the step says where it went.
 * Pages are never loaded from a `file:` address: one loaded from there could show the runner's files
 * in a frame and so in a picture or a PDF.
 *
 * Limits (Proposed in the issue): at most `SEALED_LIMITS.pages` sealed pages at once, one per job;
 * jobs start in arrival order; at most `SEALED_LIMITS.queued` render checks and exports in the queue,
 * those running included (`SealedBusyError` beyond). Posters have their own queue (one at a time,
 * at most 100 waiting) and only take a page here. A page's context is closed when its job ends,
 * whatever the outcome, so a page that loops or allocates without end cannot outlive its step;
 * a page that crashes, or a browser that goes away, fails the job (`SealedPageLost`).
 */

import { randomUUID } from 'node:crypto'
import type { Browser, BrowserContext, Page, Route } from 'playwright-core'
import { NO_DIALOGS_SCRIPT } from '@nexgile/server-core/artifacts/hidden-page-guards'
import { CHECK_CSP, errorText, withStepTimeout } from '@nexgile/server-core/artifacts/render-check-page'
import { ChromiumHost, CrashLoopError, type ChromiumLauncher } from './chromium'
import type { BrowserHostLog } from './log'

/** The limits of sealed pages (Proposed in RUN-15). */
export const SEALED_LIMITS = {
  /** Sealed pages open at once (they do not count against RUN-06's four browsers). */
  pages: 2,
  /** Render checks and exports in the queue, those running included. */
  queued: 20,
  /** Chromium closes after this long without a job. */
  idleCloseMs: 60_000,
} as const

export type SealedLimits = { pages: number; queued: number; idleCloseMs: number }

/** The address a sealed page is served at: a name that never resolves (RFC 6761), only ever answered by the route. */
export const SEALED_ORIGIN = 'https://sealed.invalid'

/** The proxy every sealed request would go through: nothing may listen on a port below 1024 unprivileged. */
export const SEALED_DEAD_PROXY = 'http://127.0.0.1:9'

/** The Chromium switches of sealed pages: WebRTC only through the (dead) proxy, no DNS prefetch, no pings, a heap limit. */
export const SEALED_CHROMIUM_ARGS: readonly string[] = [
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--dns-prefetch-disable',
  '--no-pings',
  // A page that allocates without end crashes its own renderer at this size, well before the runner's memory
  '--js-flags=--max-old-space-size=512',
]

/** The policy a sealed page is served with: an opaque origin with scripts, and nothing from outside the page. */
export const SEALED_PAGE_POLICY = `sandbox allow-scripts allow-forms; ${CHECK_CSP}`

export type SealedJobKind = 'render_check' | 'export' | 'thumbnail'

/** A load the seal refused: the address and what it was (`request`, or the policy's directive). */
export interface SealedLoad {
  url: string
  directive: string
}

/** The queue is full: a render check says it did not run, an export asks to try again. */
export class SealedBusyError extends Error {
  constructor(readonly kind: SealedJobKind) {
    super(kind === 'render_check' ? 'The render check is busy and did not run.' : 'Too many exports are running. Try again in a minute.')
    this.name = 'SealedBusyError'
  }
}

/** The page crashed or the browser went away: the job fails (a timeout is only a step that did not finish). */
export class SealedPageLost extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SealedPageLost'
  }
}

export interface SealedPageOptions {
  width: number
  height: number
  dark?: boolean
  /** Each load the seal refused, as it is refused. */
  onBlocked?: (load: SealedLoad) => void
  /** Each console line at level error (a local resource Chromium refused is a blocked load instead). */
  onConsoleError?: (text: string) => void
  /** Each uncaught error: `name: message`, with ` (line n)` when the page's own code threw it. */
  onPageError?: (text: string) => void
}

/** Opening a page (a context, its routes and its tab), and closing one, may take this long. */
export const SEALED_OPEN_TIMEOUT_MS = 10_000
/** How a job's error starts when the sealed Chromium could not be started at all (a missing executable, a sandbox that cannot start). */
export const SEALED_BROWSER_DID_NOT_START = 'The browser did not start'
const SEALED_CLOSE_TIMEOUT_MS = 5_000
/** How long a call that failed on a closed target waits for the browser's disconnect to be known. */
const LOSS_GRACE_MS = 500

/** Playwright's words for a call on a page, context or browser that went away. */
const CLOSED_TARGET = /Target page, context or browser has been closed|Target closed|Browser has been closed|browser has disconnected|Target crashed|Page crashed/i

/** Whether `error` is Playwright's answer for a target that went away. */
export function isClosedTargetError(error: unknown): boolean {
  return CLOSED_TARGET.test(error instanceof Error ? error.message : String(error))
}

/** Resolves when `browser` disconnects, or after `ms`. */
function disconnectedWithin(browser: Browser, ms: number): Promise<void> {
  if (!browser.isConnected()) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      browser.off('disconnected', done)
      resolve()
    }
    browser.once('disconnected', done)
  })
}

/** "Loading the artifact" → "loading the artifact". */
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** Chromium's console line for a `file:` (or other local) address an opaque page may not load. */
const LOCAL_RESOURCE = /^Not allowed to load local resource: (\S+)/

/** An address for a message: at most 200 characters, never a `data:` URL's content. */
export function shortAddress(url: string): string {
  if (/^data:/i.test(url)) return `${url.slice(0, url.indexOf(',') + 1 || 30)}…`
  return url.length > 200 ? `${url.slice(0, 199)}…` : url
}

/** The line of the page's own code an error was thrown at (its first frame at the page's address). */
function pageLine(error: Error, address: string | null): number | undefined {
  if (!address) return undefined
  for (const frame of (error.stack ?? '').split('\n').slice(1)) {
    const at = frame.indexOf(`${address}:`)
    if (at < 0) continue
    const line = Number(/^(\d+)/.exec(frame.slice(at + address.length + 1))?.[1])
    return Number.isInteger(line) && line > 0 ? line : undefined
  }
  return undefined
}

/** How often the document's readiness is read while a navigation the page started is pending. */
const READY_POLL_MS = 50

/**
 * Goes to `url` and resolves once its document has loaded: the browser's load event, or the document
 * itself complete. A navigation the page starts while it loads (`location = …` in an inline script) is
 * refused by the route, but while Chromium holds it pending neither goto's `load`, `waitForLoadState`
 * nor the page's `load` event comes, though the document is complete (RUN-15, found in M3).
 */
async function loadedAt(page: Page, url: string, timeout: number): Promise<void> {
  let done = false
  let onLoad = () => {}
  const loadEvent = new Promise<void>((resolve) => {
    onLoad = () => resolve()
    page.once('load', onLoad)
  })
  try {
    await page.goto(url, { waitUntil: 'commit', timeout })
    const complete = (async () => {
      while (!done) {
        const ready = await page.evaluate("document.readyState === 'complete'").catch(() => false)
        if (ready === true) return
        await new Promise(resolve => setTimeout(resolve, READY_POLL_MS))
      }
    })()
    await Promise.race([loadEvent, complete])
  } finally {
    done = true
    page.off('load', onLoad)
  }
}

/** One sealed page: its context, the page, and the steps run in it. */
export class SealedPage {
  private serving: { url: string; html: string } | null = null
  /** The address the page was last loaded at (null before the first load). */
  private address: string | null = null
  private crashed = false
  /** Where the page went without a request, after its load. */
  private left: string | null = null
  private readonly gone: Promise<never>
  private readonly blockedLoads: SealedLoad[] = []
  private closed = false

  private constructor(
    readonly context: BrowserContext,
    readonly page: Page,
    private readonly browser: Browser,
    private readonly options: SealedPageOptions,
    private readonly onClosed: () => void,
  ) {
    this.gone = new Promise<never>((_, reject) => {
      page.once('crash', () => {
        this.crashed = true
        reject(new SealedPageLost('The page crashed'))
      })
      browser.once('disconnected', () => reject(new SealedPageLost('The browser stopped')))
    })
    this.gone.catch(() => {})
  }

  /** A new sealed page on `browser`, within `SEALED_OPEN_TIMEOUT_MS`; a context made after that is closed at once. */
  static async open(browser: Browser, options: SealedPageOptions, onClosed: () => void): Promise<SealedPage> {
    let late = false
    const opening = SealedPage.openNow(browser, options, onClosed)
    opening.then((page) => { if (late) void page.close() }, () => {})
    // Playwright may never answer a call made as its browser went away: the disconnect ends the wait
    let stopListening = () => {}
    const disconnected = new Promise<never>((_, reject) => {
      const lost = () => reject(new Error('Target page, context or browser has been closed'))
      if (!browser.isConnected()) return lost()
      browser.once('disconnected', lost)
      stopListening = () => browser.off('disconnected', lost)
    })
    disconnected.catch(() => {})
    try {
      return await withStepTimeout(Promise.race([opening, disconnected]), SEALED_OPEN_TIMEOUT_MS, 'Opening the page')
    } catch (error) {
      late = true
      throw error
    } finally {
      stopListening()
    }
  }

  private static async openNow(browser: Browser, options: SealedPageOptions, onClosed: () => void): Promise<SealedPage> {
    const context = await browser.newContext({
      viewport: { width: options.width, height: options.height },
      deviceScaleFactor: 1,
      colorScheme: options.dark ? 'dark' : 'light',
      offline: true,
      acceptDownloads: false,
      permissions: [],
      javaScriptEnabled: true,
      locale: 'en-US',
    })
    let sealed: SealedPage | undefined
    try {
      await context.addInitScript(NO_DIALOGS_SCRIPT)
      await context.route('**/*', (route) => sealed!.answer(route))
      await context.routeWebSocket('**/*', (ws) => {
        sealed?.block({ url: ws.url(), directive: 'connect-src' })
        ws.close()
      })
      const page = await context.newPage()
      sealed = new SealedPage(context, page, browser, options, onClosed)
      sealed.watch()
      return sealed
    } catch (error) {
      await withStepTimeout(context.close(), SEALED_CLOSE_TIMEOUT_MS, 'Closing the page').catch(() => {})
      onClosed()
      throw error
    }
  }

  /** The loads refused so far. */
  get blocked(): readonly SealedLoad[] {
    return this.blockedLoads
  }

  private block(load: SealedLoad): void {
    const entry = { url: shortAddress(load.url), directive: load.directive }
    this.blockedLoads.push(entry)
    this.options.onBlocked?.(entry)
  }

  private watch(): void {
    const { page } = this
    page.on('dialog', (dialog) => { void dialog.dismiss().catch(() => {}) })
    this.context.on('page', (other) => { if (other !== page) void other.close().catch(() => {}) })
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame() || !this.address) return
      const url = frame.url()
      // A same-document change of address stays at the sealed origin; anything else left the page
      if (!url.startsWith(`${SEALED_ORIGIN}/`)) this.left = url
    })
    page.on('console', (message) => {
      if (message.type() !== 'error') return
      const text = message.text()
      const local = LOCAL_RESOURCE.exec(text)
      if (local) this.block({ url: local[1]!, directive: 'request' })
      else this.options.onConsoleError?.(text)
    })
    page.on('pageerror', (error) => {
      const line = pageLine(error, this.address)
      this.options.onPageError?.(`${error.name}: ${error.message}${line ? ` (line ${line})` : ''}`)
    })
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request()
    const url = request.url()
    let navigation = false
    let mainFrame = false
    try {
      navigation = request.isNavigationRequest()
      mainFrame = request.frame() === this.page.mainFrame()
    } catch {
      // A request of no frame (a worker's): never the page
    }
    const serving = this.serving
    if (serving && url === serving.url && navigation && mainFrame) {
      this.serving = null
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        headers: { 'Content-Security-Policy': SEALED_PAGE_POLICY, 'Cache-Control': 'no-store' },
        body: serving.html,
      }).catch(() => {})
      return
    }
    // The page's own address again (a form with no action, a reload): it stays where it is, nothing loads
    if (!(navigation && url.startsWith(`${SEALED_ORIGIN}/`))) this.block({ url, directive: 'request' })
    await route.abort(navigation ? 'aborted' : 'blockedbyclient').catch(() => {})
  }

  /** Throws when the page cannot go on: crashed, its browser gone (the job fails), or it left its page. */
  private assertHere(what: string): void {
    if (this.crashed) throw new SealedPageLost(`The page crashed while ${lowerFirst(what)}; it may have used too much memory.`)
    if (!this.browser.isConnected()) throw new SealedPageLost(`The browser stopped while ${lowerFirst(what)}. It starts again for the next one.`)
    if (this.left) throw new Error(`The artifact navigated away from its page (to ${shortAddress(this.left)})`)
  }

  /** One step: `work` within `ms` (an error naming `what` after it), failing at once if the page crashes or the browser goes. */
  async step<T>(what: string, ms: number, work: (page: Page) => Promise<T>): Promise<T> {
    this.assertHere(what)
    try {
      return await withStepTimeout(Promise.race([work(this.page), this.gone]), ms, what)
    } catch (error) {
      // A call can fail on the closed target before the browser's disconnect is known
      if (isClosedTargetError(error)) await disconnectedWithin(this.browser, LOSS_GRACE_MS)
      this.assertHere(what)
      throw error
    }
  }

  /** Loads `html` as the page, served once from memory at an address of its own; resolves on its load event. */
  async load(html: string, ms: number, what = 'Loading the artifact'): Promise<void> {
    const url = `${SEALED_ORIGIN}/${randomUUID()}`
    this.serving = { url, html }
    this.address = url
    this.left = null
    try {
      // Playwright's own limits after ours, so the step's words are the check's. The document's own load
      // event, not goto's: a navigation the page starts while it loads (`location = …` in an inline
      // script) is refused by the route, but goto's `load` would wait on that navigation for good
      await this.step(what, ms, (page) => loadedAt(page, url, ms + 2_000))
    } finally {
      this.serving = null
    }
  }

  /** `script` (an expression) evaluated in the page. */
  evaluate<T>(script: string, ms: number, what: string): Promise<T> {
    return this.step(what, ms, (page) => page.evaluate(script) as Promise<T>)
  }

  /** Closes the context: its renderer ends, even one stuck in a script. */
  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    // A context of a browser that went away may never answer its close
    if (this.browser.isConnected()) await withStepTimeout(this.context.close(), SEALED_CLOSE_TIMEOUT_MS, 'Closing the page').catch(() => {})
    this.onClosed()
  }
}

/** What a job gets: sealed pages, one at a time (opening one closes the job's last). */
export interface SealedJob {
  open(options: SealedPageOptions): Promise<SealedPage>
}

export interface SealedPagesOptions {
  log: BrowserHostLog
  /** Tests: how Chromium starts. */
  launch?: ChromiumLauncher
  /** The runner's Chromium wrapper (RUN-09's process controls); Playwright's own when unset. */
  executablePath?: string
  limits?: Partial<SealedLimits>
  /** Tests: RUN-06's crash loop (more than `crashes` in `windowMs` pauses jobs for `pauseMs`). */
  crashLoop?: { crashes: number; windowMs: number; pauseMs: number }
  /** The queue's length for `kind` changed (RUN-12's `runner_artifact_queue_length`). */
  onQueue?: (kind: SealedJobKind, length: number) => void
  /** A load the seal refused (RUN-12's `runner_artifact_blocked_loads_total`). */
  onBlocked?: (load: SealedLoad) => void
}

export interface SealedPagesStats {
  /** Jobs running (each holds a page's place). */
  running: number
  /** Jobs waiting for a place, by kind, and those in the queue (running included). */
  queued: Record<SealedJobKind, number>
  /** Sealed pages open now, and the most there have been at once. */
  openPages: number
  peakOpenPages: number
  browserRunning: boolean
}

/** The pool of sealed pages: one Chromium, at most `limits.pages` pages, jobs in arrival order. */
export class SealedPages {
  readonly limits: SealedLimits
  private readonly host: ChromiumHost
  private running = 0
  private readonly waiting: Array<() => void> = []
  private readonly queued: Record<SealedJobKind, number> = { render_check: 0, export: 0, thumbnail: 0 }
  private openPages = 0
  private peakOpenPages = 0
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private shutDown = false

  constructor(private readonly options: SealedPagesOptions) {
    this.limits = { ...SEALED_LIMITS, ...options.limits }
    this.host = new ChromiumHost({
      log: options.log,
      ...(options.launch ? { launch: options.launch } : {}),
      ...(options.executablePath ? { executablePath: options.executablePath } : {}),
      ...(options.crashLoop ? { crashLoop: options.crashLoop } : {}),
      args: [...SEALED_CHROMIUM_ARGS],
      // Loopback through it too: Playwright adds `<-loopback>` to the bypass list
      proxy: { server: SEALED_DEAD_PROXY },
    })
  }

  /** The Chromium host (tests read its launch options). */
  get chromium(): ChromiumHost {
    return this.host
  }

  stats(): SealedPagesStats {
    return { running: this.running, queued: { ...this.queued }, openPages: this.openPages, peakOpenPages: this.peakOpenPages, browserRunning: this.host.isRunning() }
  }

  /** Render checks and exports in the queue, those running included. */
  private checksAndExports(): number {
    return this.queued.render_check + this.queued.export
  }

  private count(kind: SealedJobKind, by: number): void {
    this.queued[kind] += by
    this.options.onQueue?.(kind, this.queued[kind])
  }

  /** Runs `job` once a page's place is free, in arrival order; `SealedBusyError` when the queue is full. */
  async run<T>(kind: SealedJobKind, job: (session: SealedJob) => Promise<T>): Promise<T> {
    if (this.shutDown) throw new Error('The runner is shutting down.')
    if (kind !== 'thumbnail' && this.checksAndExports() >= this.limits.queued) throw new SealedBusyError(kind)
    this.count(kind, 1)
    try {
      await this.place()
      try {
        return await this.runJob(job)
      } finally {
        this.release()
      }
    } finally {
      this.count(kind, -1)
    }
  }

  private place(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
    if (this.running < this.limits.pages && this.waiting.length === 0) {
      this.running++
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => this.waiting.push(() => {
      this.running++
      resolve()
    }))
  }

  private release(): void {
    this.running--
    const next = this.waiting.shift()
    if (next) {
      next()
      return
    }
    if (this.running === 0 && !this.shutDown) {
      this.idleTimer = setTimeout(() => {
        this.idleTimer = null
        if (this.running === 0) void this.host.close('idle')
      }, this.limits.idleCloseMs)
      this.idleTimer.unref?.()
    }
  }

  private async runJob<T>(job: (session: SealedJob) => Promise<T>): Promise<T> {
    let current: SealedPage | null = null
    const session: SealedJob = {
      open: async (pageOptions) => {
        if (current) await current.close()
        current = null
        let browser: Browser
        try {
          browser = await this.host.get()
        } catch (error) {
          // A crash loop's pause, or a Chromium that does not start: the job cannot draw at all
          throw new SealedPageLost(error instanceof CrashLoopError ? error.message : `${SEALED_BROWSER_DID_NOT_START}: ${errorText(error)}`)
        }
        this.openPages++
        this.peakOpenPages = Math.max(this.peakOpenPages, this.openPages)
        // Counted down once: when the page closes, or when opening it fails (an open that a killed
        // Chromium never answers would otherwise keep its count for good)
        let counted = true
        const uncount = () => {
          if (!counted) return
          counted = false
          this.openPages--
        }
        const onBlocked = this.options.onBlocked
        try {
          current = await SealedPage.open(
            browser,
            onBlocked ? { ...pageOptions, onBlocked: (load) => { onBlocked(load); pageOptions.onBlocked?.(load) } } : pageOptions,
            uncount,
          )
        } catch (error) {
          uncount()
          if (isClosedTargetError(error)) await disconnectedWithin(browser, LOSS_GRACE_MS)
          if (!browser.isConnected()) throw new SealedPageLost('The browser stopped while opening the page. It starts again for the next one.')
          throw error
        }
        return current
      },
    }
    try {
      return await job(session)
    } finally {
      const last = current as SealedPage | null
      if (last) await last.close()
    }
  }

  /** Closes Chromium (the runner's shutdown); jobs waiting are refused. */
  async close(reason: string): Promise<void> {
    this.shutDown = reason === 'shutdown' || this.shutDown
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    await this.host.close(reason)
  }
}
