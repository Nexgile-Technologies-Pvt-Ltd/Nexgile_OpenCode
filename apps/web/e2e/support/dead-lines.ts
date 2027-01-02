/**
 * A way to the web app on which a connection can die without a word, as on a train or behind a router that forgot it: the far side goes on believing in it, and
 * so the service counts it as open (#2563).
 */
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { expect, type Browser, type BrowserContext, type Page, type Request } from '@playwright/test'
import { stack } from './stack.ts'
import { steady } from './waits.ts'

type Kept = Awaited<ReturnType<BrowserContext['storageState']>>

export interface DeadLines {
  page: Page
  /** The browser says that it is offline, and a moment later that it is not. */
  comesBack(): Promise<void>
  /**
   * Waits until the page, whose clock the test holds, has loaded ahead the code that it may need later. The browser waits without an end for a file whose line
   * died, and has six lines to one address here: four such files and the two streams of a page take all of them, and nothing else gets through.
   */
  hasLoadedAhead(): Promise<void>
  /** `isHeard`: the browser hears that the line is down; the service never does. */
  breaks(isHeard: boolean): void
  close(): Promise<void>
}

/** A page of whoever `storageState` is, over such a way. */
export async function pageOverWay(browser: Browser, storageState: Kept): Promise<DeadLines> {
  const web = new URL(stack.web)
  const pairs = new Set<{ from: Socket; to: Socket; isDead: boolean }>()
  const relay = createServer((from) => {
    const to = connect(Number(web.port), web.hostname)
    const pair = { from, to, isDead: false }
    pairs.add(pair)
    const pass = (one: Socket, other: Socket) => {
      one.on('data', (data) => void (pair.isDead || other.write(data)))
      one.on('close', () => void (pair.isDead || other.destroy()))
      one.on('error', () => undefined)
    }
    pass(from, to)
    pass(to, from)
  })
  await new Promise<void>((done) => relay.listen(0, web.hostname, done))
  const origin = `${web.protocol}//${web.hostname}:${(relay.address() as AddressInfo).port}`
  const context = await browser.newContext({ baseURL: origin, storageState, viewport: { width: 1440, height: 900 } })
  // the platform takes what somebody writes from its own address only, which is not the one of this way
  await context.route(
    (url) => url.origin === origin,
    async (route) => {
      const asked = route.request()
      if (asked.method() === 'GET') return route.continue()
      return route.fulfill({ response: await route.fetch({ url: asked.url().replace(origin, web.origin), headers: { ...asked.headers(), origin: web.origin } }) })
    },
  )
  const page = await context.newPage()
  const isFile = (asked: Request) => ['script', 'stylesheet'].includes(asked.resourceType())
  const loading = new Set<Request>()
  let files = 0
  page.on('request', (asked) => void (isFile(asked) && (files++, loading.add(asked))))
  const isOver = (asked: Request) => void loading.delete(asked)
  page.on('requestfinished', isOver)
  page.on('requestfailed', isOver)
  return {
    page,
    async hasLoadedAhead() {
      // it loads one part after the other, each when the browser has time, and two seconds later at the latest
      for (let before = -1; files !== before; ) {
        before = files
        await page.clock.fastForward(2_500)
        await steady(() => files, 1_000, { timeout: 30_000, what: 'the number of files that the page loads' })
        await expect.poll(() => loading.size, { timeout: 30_000 }).toBe(0)
      }
    },
    async comesBack() {
      await context.setOffline(true)
      await context.setOffline(false)
    },
    breaks(isHeard) {
      for (const pair of pairs) {
        pair.isDead = true
        if (isHeard) pair.from.destroy()
      }
    },
    async close() {
      await context.close()
      relay.close()
      for (const { from, to } of pairs) for (const one of [from, to]) one.destroy()
    },
  }
}
