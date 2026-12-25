/** A server that is away, and answers that never arrive (#1587). */
import type { Page } from '@playwright/test'

/** The addresses of the service whose end is `path`. The page of the browser may have the same end. */
const ofService = (path: RegExp) => (url: URL) => url.pathname.startsWith('/api/') && path.test(url.pathname)

/** Every request that changes `path` is done by the service, and the browser never hears of it: `times` of them, or until `arrive()`. */
export async function loseAnswers(page: Page, path: RegExp, times = Number.POSITIVE_INFINITY): Promise<{ lost(): number; arrive(): Promise<void> }> {
  let lost = 0
  const match = ofService(path)
  await page.route(match, async (route) => {
    if (route.request().method() === 'GET' || lost >= times) return route.fallback()
    lost += 1
    await route.fetch()
    await route.abort('failed')
  })
  return { lost: () => lost, arrive: () => page.unroute(match) }
}

/** What stands before the service answers with its own page of HTML while the service starts again, until `back()`. */
export async function serverAway(page: Page, path: RegExp): Promise<{ back(): Promise<void> }> {
  const match = ofService(path)
  await page.route(match, (route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body><h1>502 Bad Gateway</h1></body></html>' }))
  return { back: () => page.unroute(match) }
}
