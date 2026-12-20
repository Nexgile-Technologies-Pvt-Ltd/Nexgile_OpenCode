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
import type { Locator, Page, Request } from '@playwright/test'

export const NETWORK_CHANGED = 'net::ERR_NETWORK_CHANGED'

/**
 * Whether a load failed as a whole because the network changed: its error names `net::ERR_NETWORK_CHANGED`, or it was
 * the next load, which Chromium's own error page for the load cut short interrupted ("… is interrupted by another
 * navigation to \"chrome-error://chromewebdata/\"", seen in a Specs journey's sign-in while Docker networks came and
 * went).
 */
export function loadCut(error: unknown): boolean {
  return error instanceof Error && (error.message.includes(NETWORK_CHANGED) || error.message.includes('interrupted by another navigation to "chrome-error://'))
}

export interface GotoReadyOptions {
  /** Further loads after the first, when a load was cut short (default 2). */
  reloads?: number
  /** Where a new load is announced (default `console.log`). */
  log?: (line: string) => void
}

/**
 * `page.goto(url)`, then `ready()`: the test's own check that the page shows, which throws when it does not. When the
 * load fails, or `ready()` throws, and a request of the page failed with `net::ERR_NETWORK_CHANGED` since that load
 * began, the page is loaded again, at most `reloads` times; each new load is logged with the first address cut short.
 * Any other failure throws at once, as does the last one.
 */
export async function gotoReady(page: Page, url: string, ready: () => Promise<unknown>, options: GotoReadyOptions = {}): Promise<void> {
  const reloads = options.reloads ?? 2
  const log = options.log ?? ((line: string) => console.log(line))
  const cut: string[] = []
  const onFailed = (request: Request) => {
    if (request.failure()?.errorText === NETWORK_CHANGED) cut.push(request.url())
  }
  page.on('requestfailed', onFailed)
  try {
    for (let load = 0; ; load++) {
      cut.length = 0
      try {
        await page.goto(url)
        await ready()
        return
      } catch (error) {
        const documentCut = loadCut(error)
        if ((!documentCut && cut.length === 0) || load >= reloads) throw error
        log(`[web-e2e] ${url}: ${documentCut ? 'the page' : `${cut.length} request(s)`} failed with ${NETWORK_CHANGED} (${cut[0] ?? url}), so it loads again`)
      }
    }
  } finally {
    page.off('requestfailed', onFailed)
  }
}

/**
 * A lazily loaded module of the app's own origin that Chromium cut short: "Failed to fetch dynamically imported
 * module" (React's error boundary note beside it goes with it). `loadUntilShown` allows it only once a load was cut.
 */
export const CUT_IMPORT = /^TypeError: Failed to fetch dynamically imported module: https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\S+$/

export interface LoadUntilShownOptions {
  /** The test's console guard: it allows `CUT_IMPORT` once a load was cut short. */
  guard?: { allow(pattern: RegExp): void }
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
    if (request.failure()?.errorText === NETWORK_CHANGED) cut.push({ url: request.url(), module: request.resourceType() === 'script', at: Date.now() })
  }
  const run = (step: () => Promise<unknown>) => step().catch((error: unknown) => {
    if (!loadCut(error)) throw error
    cut.push({ url: page.url(), module: true, at: Date.now() })
  })
  page.on('requestfailed', onFailed)
  try {
    await run(load)
    for (let loads = 1; ; loads++) {
      const until = Date.now() + timeout
      for (;;) {
        if (await ready.isVisible().catch(() => false)) return
        const module = cut.findLast(c => c.module)
        if ((module && Date.now() - module.at >= settleMs) || Date.now() >= until) break
        await sleep(pollMs)
      }
      if (cut.length === 0 || loads > reloads) {
        const why = cut.length === 0 ? `within ${timeout} ms` : `after ${loads} loads, the last with ${cut.length} request(s) failed with ${NETWORK_CHANGED} (${cut[0]!.url})`
        throw new Error(`${page.url()}: ${String(ready)} did not show ${why}`)
      }
      log(`[web-e2e] ${page.url()}: ${cut.length} request(s) failed with ${NETWORK_CHANGED} (${cut[0]!.url}), so it loads again`)
      options.guard?.allow(CUT_IMPORT)
      cut.length = 0
      await run(() => page.reload())
    }
  } finally {
    page.off('requestfailed', onFailed)
  }
}
