/** The network of an open page is gone. Playwright breaks off only the requests that begin from then on, and a stream that is open would still tell the page what happens. */
import type { BrowserContext, Page } from '@playwright/test'

/** For each page that is opened from now on: `cutStreams` can end what it has open. */
export async function withStreamsToCut(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const cuts = new Set<AbortController>()
    const plain = globalThis.fetch
    const fetch = (url: string, init?: RequestInit): Promise<Response> => {
      if (new Headers(init?.headers).get('accept') !== 'text/event-stream') return plain(url, init)
      const cut = new AbortController()
      cuts.add(cut)
      return plain(url, { ...init, signal: AbortSignal.any([cut.signal, ...(init?.signal ? [init.signal] : [])]) })
    }
    Object.assign(globalThis, { fetch, cutStreams: () => cuts.forEach((cut) => cut.abort(new TypeError('network error'))) })
  })
}

export const cutStreams = (page: Page): Promise<void> => page.evaluate(() => (globalThis as unknown as { cutStreams(): void }).cutStreams())
