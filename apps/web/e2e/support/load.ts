/**
 * Opening a page of the app while the machine's networks change.
 *
 * Chromium fails the requests in flight whenever a network on the machine is added or taken off
 * (`net::ERR_NETWORK_CHANGED`), and the e2e stack does that all the time: each runner container starts and stops
 * behind RUN-09's egress gateway with Docker networks of its own, in this test's organisation or in another worker's
 * (support/workspace.ts). The stack jobs serve the app from Vite's development server, which sends each module on its
 * own, so a first load is hundreds of requests, and one cut short leaves the app unstarted. The console guard allows
 * the browser's note (support/guards.ts); `gotoReady` loads the page again when that is what happened.
 *
 * Plain module (Playwright's types only), so `bun test` checks it with a stand-in page.
 */
import type { Page, Request } from '@playwright/test'

export const NETWORK_CHANGED = 'net::ERR_NETWORK_CHANGED'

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
        const documentCut = error instanceof Error && error.message.includes(NETWORK_CHANGED)
        if ((!documentCut && cut.length === 0) || load >= reloads) throw error
        log(`[web-e2e] ${url}: ${documentCut ? 'the page' : `${cut.length} request(s)`} failed with ${NETWORK_CHANGED} (${cut[0] ?? url}), so it loads again`)
      }
    }
  } finally {
    page.off('requestfailed', onFailed)
  }
}
