/**
 * Opening a page of the app while the machine's networks change.
 *
 * Chromium fails the requests in flight whenever a network on the machine is added or taken off
 * (`net::ERR_NETWORK_CHANGED`), and the e2e stack does that all the time: each runner container starts and stops
 * behind RUN-09's egress gateway with Docker networks of its own, in this test's organisation or in another worker's
 * (support/workspace.ts). The stack jobs serve the app from Vite's development server, which sends each module on its
 * own, so a first load is hundreds of requests, and one cut short leaves the app unstarted. The console guard allows
 * the browser's note (support/guards.ts); `gotoReady` loads the page again when that is what happened.
 * `loadUntilShown` does the same for a load that is not a `goto` (a click that opens a lazily loaded page, a reload),
 * sooner, and lets the console guard through the lazily loaded module the cut left failed.
 *
 * Plain module (Playwright's types only), so `bun test` checks it with a stand-in page.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ConsoleMessage, Frame, Locator, Page, Request, Response } from '@playwright/test'

const words = JSON.parse(readFileSync(join(import.meta.dirname, '../../../../packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>

export const NETWORK_CHANGED = 'net::ERR_NETWORK_CHANGED'
/** The same moment, for a request that had just been given one of the open connections that the change closed. */
const CONNECTION_GONE = 'net::ERR_SOCKET_NOT_CONNECTED'
const wasCut = (request: Request): boolean => {
  const text = request.failure()?.errorText
  return text === NETWORK_CHANGED || text === CONNECTION_GONE
}

/** A file of the app without which a part of it does not open: a module, or the style sheet that a built app loads before a module. */
const isPart = (request: Request): boolean => ['script', 'stylesheet'].includes(request.resourceType())

/** A question of the app to the platform that changes nothing. */
const isRead = (request: Request): boolean => ['fetch', 'xhr'].includes(request.resourceType()) && request.method() === 'GET' && new URL(request.url()).pathname.startsWith('/api/')

/** Pages a helper of this file is loading now (`gotoReady`, `loadUntilShown`): `rescueCutLoads` leaves their cuts to it. */
const held = new WeakMap<Page, number>()

/** Holds `rescueCutLoads` off `page` until the returned function is called (`gotoReady` and `loadUntilShown` do). */
export function holdRescue(page: Page): () => void {
  held.set(page, (held.get(page) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const left = (held.get(page) ?? 1) - 1
    if (left > 0) held.set(page, left)
    else held.delete(page)
  }
}

type CutImportGuard = { allow(pattern: RegExp): void }

/** The console guard of each page that `rescueCutLoads` watches, for a `loadUntilShown` that was given none. */
const guards = new WeakMap<Page, CutImportGuard>()

/** What stops `rescueCutLoads` for each page that it watches now. */
const watched = new WeakMap<Page, () => void>()

/** How often `rescueCutLoads` loaded each page again. */
const rescues = new WeakMap<Page, number>()

/**
 * Does `act`, then `check`, and both again when `rescueCutLoads` loaded the page anew meanwhile: what a press takes along to the next page
 * (the focus) does not outlive a load that the machine's networks caused. When nothing was loaded again, what `check` throws is thrown.
 */
export async function againWhenRescued(page: Page, act: () => Promise<unknown>, check: () => Promise<unknown>): Promise<void> {
  for (let left = 3; ; left--) {
    const before = rescues.get(page) ?? 0
    try {
      await act()
      return void await check()
    } catch (error) {
      if (left <= 0 || (rescues.get(page) ?? 0) === before) throw error
    }
  }
}

/**
 * Whether a load failed as a whole because the network changed: its error names `net::ERR_NETWORK_CHANGED`, or it was
 * the next load, which Chromium's own error page for the load cut short interrupted ("… is interrupted by another
 * navigation to \"chrome-error://chromewebdata/\"", seen in a Specs journey's sign-in while Docker networks came and
 * went).
 */
export function loadCut(error: unknown): boolean {
  return error instanceof Error && (error.message.includes(NETWORK_CHANGED) || error.message.includes(CONNECTION_GONE) || error.message.includes('interrupted by another navigation to "chrome-error://'))
}

/**
 * Whether a load was interrupted by one of the same address. After a load that was cut short Chromium loads the page
 * again by itself, as soon as the network is still, and that load may come into ours: it says nothing about the app.
 */
function interruptedByItself(error: unknown): boolean {
  const [, ours, other] = (error instanceof Error && /Navigation to "([^"]+)" is interrupted by another navigation to "([^"]+)"/.exec(error.message)) || []
  return ours !== undefined && ours === other
}

/** The same while `page.reload()` waits: the load that Chromium began by itself ends ours. The page has its time to show, and then loads once more. */
const endedByAnother = (error: unknown): boolean => error instanceof Error && /net::ERR_ABORTED|Not attached to an active page/.test(error.message)

/** At most so long a test waits in Safari's engine until the files of the page that it leaves are there. */
const FILES_MS = 5_000
/** So long no file was on its way: the app reads ahead in several turns. */
const QUIET_MS = 300

/**
 * In Safari's engine for Linux `page.goto` waits until the files of the page that it leaves are there. Whoever leaves while the app reads ahead, and
 * many of them are on their way, loses the engine's network process in about one of three tries; the cookies of the test go with it, and the
 * person is signed out ("WebKit encountered an internal error", or a 401 that nobody expects). Safari keeps its cookies on the disk.
 */
export function leaveWhenLoaded(page: Page): void {
  if (page.context().browser()?.browserType().name() !== 'webkit') return
  const onTheirWay = new Set<Request>()
  let lastAt = -Infinity
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/assets/')) onTheirWay.add(request) })
  const onEnd = (request: Request) => { if (onTheirWay.delete(request)) lastAt = performance.now() }
  page.on('requestfinished', onEnd)
  page.on('requestfailed', onEnd)
  const goto = page.goto.bind(page)
  page.goto = async (...to) => {
    const until = performance.now() + FILES_MS
    while (performance.now() < until && (onTheirWay.size > 0 || performance.now() - lastAt < QUIET_MS)) await new Promise((resolve) => setTimeout(resolve, 50))
    return goto(...to)
  }
}

/** How long Safari's engine has until the server's answer for the page itself is there. */
const UNANSWERED_MS = 30_000
class Unanswered extends Error {}

/**
 * `page.goto(url)`. Safari's engine sometimes leaves the request for the first page of a new window open for ever, while the same server
 * answers the other windows (seen twice on GitHub's machines): then this throws `Unanswered`. A page that was answered has all the
 * time of the test.
 */
async function gotoAnswered(page: Page, url: string, ms: number): Promise<void> {
  if (page.context?.().browser()?.browserType().name() !== 'webkit') return void await page.goto(url)
  let isAnswered = false
  const onResponse = (response: Response) => {
    if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) isAnswered = true
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  page.on('response', onResponse)
  try {
    const goes = page.goto(url)
    // the next load ends this one, and nobody waits for it any more
    goes.catch(() => {})
    await Promise.race([goes, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => isAnswered || reject(new Unanswered(`${url} had no answer after ${ms / 1000} s`)), ms)
    })])
  } finally {
    clearTimeout(timer)
    page.off('response', onResponse)
  }
}

export interface GotoReadyOptions {
  /** Further loads after the first, when a load was cut short (default 2). */
  reloads?: number
  /** How long Safari's engine has for the answer to the page itself (default 30 s). */
  unansweredMs?: number
  /** Comes before each load after the first: what the page is still asking would meet what the next load changes. */
  beforeAgain?: () => Promise<unknown>
  /** Where a new load is announced (default `console.log`). */
  log?: (line: string) => void
}

/**
 * `page.goto(url)`, then `ready()`: the test's own check that the page shows, which throws when it does not. When the
 * load fails, or `ready()` throws, and a request of the page failed with `net::ERR_NETWORK_CHANGED` since that load
 * began, the page is loaded again, at most `reloads` times; each new load is logged with the first address cut short.
 * The same when `ready()` passes although a module of the page was cut short, and when Safari's engine never had an answer for the page
 * itself (`gotoAnswered`). Any other failure throws at once, as does the last one.
 */
export async function gotoReady(page: Page, url: string, ready: () => Promise<unknown>, options: GotoReadyOptions = {}): Promise<void> {
  const reloads = options.reloads ?? 2
  const log = options.log ?? ((line: string) => console.log(line))
  const cut: string[] = []
  let moduleCut = false
  /** Loads that Chromium's own one took the place of: they do not count, and are few. */
  let itself = 0
  const onFailed = (request: Request) => {
    if (!wasCut(request)) return
    cut.push(request.url())
    if (isPart(request)) moduleCut = true
  }
  page.on('requestfailed', onFailed)
  const release = holdRescue(page)
  try {
    for (let load = 0; ; load++) {
      cut.length = 0
      moduleCut = false
      let documentCut = false
      try {
        if (load > 0) await options.beforeAgain?.()
        await gotoAnswered(page, url, options.unansweredMs ?? UNANSWERED_MS)
        await ready()
        // Without one of its modules the page may show the shell's "This page could not be loaded", which has a heading too
        if (!moduleCut || load >= reloads) return
      } catch (error) {
        if (load > 0 && itself < 2 && interruptedByItself(error)) {
          itself++
          load--
          continue
        }
        if (error instanceof Unanswered && load < reloads) {
          log(`[web-e2e] ${error.message}, so it loads again`)
          continue
        }
        documentCut = loadCut(error)
        if ((!documentCut && cut.length === 0) || load >= reloads) throw error
      }
      if (moduleCut) guards.get(page)?.allow(CUT_IMPORT)
      log(`[web-e2e] ${url}: ${documentCut ? 'the page' : `${cut.length} request(s)`} failed with ${NETWORK_CHANGED} (${cut[0] ?? url}), so it loads again`)
    }
  } finally {
    page.off('requestfailed', onFailed)
    release()
  }
}

/**
 * A lazily loaded module of the app's own origin that Chromium cut short: "Failed to fetch dynamically imported
 * module" (React's error boundary note beside it goes with it). `loadUntilShown` allows it only once a load was cut.
 */
export const CUT_IMPORT = /^(?:TypeError: Failed to fetch dynamically imported module: https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\S+$|Error: Unable to preload CSS for https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\S+\.css(?:\s|$))/

export interface LoadUntilShownOptions {
  /** The test's console guard: it allows `CUT_IMPORT` once a load was cut short (default: the page's own, `rescueCutLoads`). */
  guard?: CutImportGuard
  /** How long a load may take to show `ready` (default 15 s). */
  timeout?: number
  /** Further loads after the first, when a load was cut short (default 4). */
  reloads?: number
  /** How long after a module of the app was cut short the page loads again, unless `ready` showed (default 2 s). */
  settleMs?: number
  /** How often `ready` is read (default 250 ms). */
  pollMs?: number
  /** Where a new load is announced (default `console.log`). */
  log?: (line: string) => void
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Runs `load` (a `goto`, a click that opens a lazily loaded page, a reload) and waits until `ready` is visible. When a
 * module of the app was cut short with `net::ERR_NETWORK_CHANGED`, the page never shows by itself: a static import cut
 * short stops the app from starting (the Agents home in CI), and a lazily loaded page cut short throws "Failed to fetch
 * dynamically imported module" into the shell's error boundary (the workspace page after Create, the shared app after
 * Trust). So the page loads again (`page.reload()`, at most `reloads` times) `settleMs` after a module was cut, or at
 * `timeout` when only another request was; `guard` then lets `CUT_IMPORT` through, and each new load is logged with
 * the first address cut short. A load cut short as a whole (its error names the network change) counts the same.
 * Without a cut the page has `timeout` to show, and then this throws, as does the last load.
 */
export async function loadUntilShown(page: Page, load: () => Promise<unknown>, ready: Pick<Locator, 'isVisible'>, options: LoadUntilShownOptions = {}): Promise<void> {
  const timeout = options.timeout ?? 15_000
  const reloads = options.reloads ?? 4
  const settleMs = options.settleMs ?? 2_000
  const pollMs = options.pollMs ?? 250
  const log = options.log ?? ((line: string) => console.log(line))
  const cut: Array<{ url: string; module: boolean; at: number }> = []
  const onFailed = (request: Request) => {
    if (wasCut(request)) cut.push({ url: request.url(), module: isPart(request), at: Date.now() })
  }
  let lookedAt = ''
  const run = (step: () => Promise<unknown>, isAgain = false) => step().catch((error: unknown) => {
    if (!loadCut(error) && !(isAgain && endedByAnother(error))) throw error
    cut.push({ url: page.url(), module: true, at: Date.now() })
  })
  page.on('requestfailed', onFailed)
  const release = holdRescue(page)
  try {
    await run(load)
    for (let loads = 1; ; loads++) {
      const until = Date.now() + timeout
      for (;;) {
        if (await ready.isVisible().catch((error: unknown) => {
          // the place is there twice, for one: without these words it seems that nothing came
          lookedAt = /strict mode violation[^\n]*/.exec(String(error))?.[0] ?? ''
          return false
        })) return
        const module = cut.findLast(c => c.module)
        if ((module && Date.now() - module.at >= settleMs) || Date.now() >= until) break
        await sleep(pollMs)
      }
      if (cut.length === 0 || loads > reloads) {
        const why = cut.length === 0 ? `within ${timeout} ms` : `after ${loads} loads, the last with ${cut.length} request(s) failed with ${NETWORK_CHANGED} (${cut[0]!.url})`
        throw new Error(`${page.url()}: ${String(ready)} did not show ${why}${lookedAt && `: ${lookedAt}`}`)
      }
      log(`[web-e2e] ${page.url()}: ${cut.length} request(s) failed with ${NETWORK_CHANGED} (${cut[0]!.url}), so it loads again`)
      ;(options.guard ?? guards.get(page))?.allow(CUT_IMPORT)
      cut.length = 0
      await run(() => page.reload(), true)
    }
  } finally {
    page.off('requestfailed', onFailed)
    release()
  }
}

export interface RescueOptions {
  /** The page's console guard: it allows `CUT_IMPORT` once the page loads again, here or in `loadUntilShown`. */
  guard?: CutImportGuard
  /** How long after the last module cut short the page is looked at (default 2 s). */
  settleMs?: number
  /** Loads again at most this many times in a row: a load of the test's own (a `goto`, a click to another page) starts the count again (default 4). */
  reloads?: number
  /** Where a new load is announced (default `console.log`). */
  log?: (line: string) => void
}

/** Whether the app did not start: index.html's start-up loader is still in the page (main.tsx replaces it). */
export const NOT_STARTED = "document.getElementById('_loader') !== null"

/**
 * Whether the page says that nothing came: "Can't reach the server. Check your connection and try again." of a list or a card, or
 * "The cloud service did not answer. …" with Retry in place of the whole page, when it asked who is signed in or what the organisation has.
 */
export const SAYS_OFFLINE = `${JSON.stringify(['cloud.common.offline', 'web.shell.sessionFailed'].map(key => words[key]))}.some(text => document.body.innerText.includes(text))`
/** So many times the app asks for the same before it says so (`DEFAULT_RETRY_DELAYS_MS` of @nexgile/platform-client, and the first time). */
const TRIES = 3

/**
 * Every page of the suite (`consoleGuard`'s page, each `specsTeam` member's): a load the machine's network change cut
 * short loads again, wherever the test loaded it from. Most tests open a page with a plain `page.goto`, and when a
 * runner container's Docker network came or went during it, a module of the app failed with `net::ERR_NETWORK_CHANGED`:
 * the app never started ("Nexgile Code is taking a long time to start", BRN-1.2's chat in CI on 20 Dec), or a lazily
 * loaded page threw "Failed to fetch dynamically imported module" into the shell's error boundary ("Something went
 * wrong", BRN-7's document). The test then waited out its timeout. So `settleMs` after the last module of the page's
 * own frame was cut short, if the app has not started (`NOT_STARTED`) or a cut import threw, the page is loaded again
 * (`page.reload()`, at most `reloads` times in a row), `guard` lets `CUT_IMPORT` through, and the new load is logged with the
 * first address cut short. The same when what a page opens with was cut so often that the page says it: the app asks three
 * times in about a second, and the four containers of a workspace take longer to get their networks. Only for a read that
 * nothing ever answered in this page, so no page in which somebody works is loaded again. Nothing happens while `gotoReady` or `loadUntilShown` loads the page (they reload it
 * themselves), when the page went elsewhere since (a navigation of its main frame forgets the cuts before it), or
 * for any other failure. Returns the function that stops it. A page is watched once: a second call takes the place of the first.
 */
export function rescueCutLoads(page: Page, options: RescueOptions = {}): () => void {
  watched.get(page)?.()
  const settleMs = options.settleMs ?? 2_000
  const log = options.log ?? ((line: string) => console.log(line))
  const most = options.reloads ?? 4
  let left = most
  if (options.guard) guards.set(page, options.guard)
  /** The rescue's own reload is under way: its navigation does not start the count again. */
  let reloading = false
  let cut: string[] = []
  /** How often each read of the page was cut; null: it was answered once. */
  let reads = new Map<string, number | null>()
  /** When a cut import last threw: the page's error may come just before or after the request's failure. */
  let importThrewAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const mainFrameOf = (request: Request): boolean => {
    try {
      return request.frame() === page.mainFrame()
    } catch {
      return false // a service worker's request has no frame
    }
  }
  const look = async () => {
    timer = undefined
    const first = cut[0]
    const count = cut.length
    const asked = cut
    const threw = importThrewAt > 0 && Date.now() - importThrewAt <= settleMs + 5_000
    cut = []
    importThrewAt = 0
    if (stopped || held.has(page) || left <= 0 || first === undefined) return
    const url = page.url()
    const shows = (what: string) => page.evaluate(what).then(Boolean, () => false)
    const unread = [...reads].find(([, n]) => n !== null && n >= TRIES)?.[0]
    // the same of a file of the app that says how to ask (`moreRoutes` of @nexgile/platform-client): then nothing was asked at all
    const lost = unread ?? asked.find((url, at) => asked.slice(at).filter(other => other === url).length >= TRIES)
    const isOffline = !threw && lost !== undefined && await shows(SAYS_OFFLINE)
    const stalled = threw || isOffline || await shows(NOT_STARTED)
    if (!stalled || stopped || held.has(page) || page.url() !== url) return
    left--
    options.guard?.allow(CUT_IMPORT)
    log(isOffline ? `[web-e2e] ${url}: the app got no answer, ${lost} failed ${TRIES} times with ${NETWORK_CHANGED}, so it loads again`
      : `[web-e2e] ${url}: the app did not ${threw ? 'load a page' : 'start'} after ${count} module request(s) failed with ${NETWORK_CHANGED} (${first}), so it loads again`)
    reloading = true
    rescues.set(page, (rescues.get(page) ?? 0) + 1)
    await page.reload().catch(() => {})
    reloading = false
  }
  const onFailed = (request: Request) => {
    if (stopped || held.has(page) || !wasCut(request) || !mainFrameOf(request)) return
    if (isRead(request)) {
      const n = reads.get(request.url())
      if (n === null) return
      reads.set(request.url(), (n ?? 0) + 1)
      if ((n ?? 0) + 1 < TRIES) return
    } else if (!isPart(request)) return
    cut.push(request.url())
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { void look() }, settleMs)
  }
  const onRequest = (request: Request) => {
    // a new document, not only another address of this one
    if (request.isNavigationRequest() && mainFrameOf(request)) reads = new Map()
  }
  const onResponse = (response: Response) => {
    if (isRead(response.request())) reads.set(response.url(), null)
  }
  const onError = (error: Error) => {
    if (CUT_IMPORT.test(`${error.name}: ${error.message}`)) importThrewAt = Date.now()
  }
  // A built app: React tells the console what an error boundary caught, and the page has no error of its own
  const onConsole = (message: ConsoleMessage) => {
    if (message.type() === 'error' && CUT_IMPORT.test(message.text())) importThrewAt = Date.now()
  }
  // A new document of the page (the test went elsewhere): what was cut belonged to the one before
  const onNavigated = (frame: Frame) => {
    if (frame !== page.mainFrame()) return
    if (reloading) reloading = false
    else left = most
    if (cut.length === 0) return
    // The page that the cut import threw into is gone, so nothing is loaded again; its error is still in the console
    if (importThrewAt > 0) options.guard?.allow(CUT_IMPORT)
    importThrewAt = 0
    cut = []
    if (timer) clearTimeout(timer)
    timer = undefined
  }
  page.on('requestfailed', onFailed)
  page.on('request', onRequest)
  page.on('response', onResponse)
  page.on('pageerror', onError)
  page.on('console', onConsole)
  page.on('framenavigated', onNavigated)
  const stop = () => {
    if (watched.get(page) === stop) watched.delete(page)
    stopped = true
    if (timer) clearTimeout(timer)
    page.off('requestfailed', onFailed)
    page.off('request', onRequest)
    page.off('response', onResponse)
    page.off('pageerror', onError)
    page.off('console', onConsole)
    page.off('framenavigated', onNavigated)
  }
  watched.set(page, stop)
  return stop
}

/** The same for a page in a window that a test has opened itself, unless it is watched already (`signInAs` calls this for each page). */
export function rescueOwnWindow(page: Page, options: RescueOptions = {}): void {
  if (!watched.has(page)) rescueCutLoads(page, options)
}

/**
 * Has Chromium let go of the files of the pages before this one. It holds one open file, a piece of shared memory, for
 * each answer that a page has loaded, until it collects the page's garbage, and the development server sends a page's
 * modules one by one: about a thousand files for each page. A test that opened dozens of pages in a row came to the
 * machine's limit on GitHub: every request of the page ended at once with `net::ERR_ABORTED`, the web server's socket
 * was lost, and no page opened any more in that browser. Such a test calls this before each page.
 */
export async function letGoOfLoadedPages(page: Page): Promise<void> {
  if (page.context().browser()?.browserType().name() === 'chromium') await page.requestGC()
}
