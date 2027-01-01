/** A server that is away, answers that never arrive (#1587), and answers that take their time (#1618). */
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

/**
 * The line breaks in the moment in which the service does what `path` asks for: neither this answer nor anything else arrives until `back()`. So the page
 * cannot find out by itself that it was done, and the person presses again. `asked()` counts how often the page sent it, by itself too.
 */
export async function lineBreaks(page: Page, path: RegExp): Promise<{ done(): number; asked(): number; back(): Promise<void> }> {
  let done = 0
  let asked = 0
  const match = ofService(path)
  const every = (url: URL) => url.pathname.startsWith('/api/')
  await page.route(every, async (route) => {
    const isIt = route.request().method() !== 'GET' && match(new URL(route.request().url()))
    if (isIt) asked += 1
    if (done > 0) return route.abort('failed')
    if (!isIt) return route.fallback()
    done += 1
    await route.fetch()
    await route.abort('failed')
  })
  return { done: () => done, asked: () => asked, back: () => page.unroute(every) }
}

/**
 * What stands before the service answers with its own page of HTML while the service starts again, until `back()`. With a status of its own it is something
 * in the network of the person, such as a filter (403) or a sign-in (200).
 */
export async function serverAway(page: Page, path: RegExp, status = 502): Promise<{ back(): Promise<void> }> {
  const match = ofService(path)
  await page.route(match, (route) => route.fulfill({ status, contentType: 'text/html', body: `<html><body><h1>${status} says something in between</h1></body></html>` }))
  return { back: () => page.unroute(match) }
}

/**
 * The next request to `path` takes its time, so that the test can go on working like a person who does not wait. The service has done it when
 * `reached` is there, and the page hears of it with `arrive()`. `isWaiting`: the request itself waits, so that somebody else can be faster.
 */
export async function slowAnswer(page: Page, path: RegExp, { method = 'POST', isWaiting = false } = {}): Promise<{ reached: Promise<void>; arrive(): Promise<void> }> {
  const [reached, gate, given] = [Promise.withResolvers<void>(), Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let isTaken = false
  await page.route(ofService(path), async (route) => {
    if (route.request().method() !== method || isTaken) return route.fallback()
    isTaken = true
    const early = isWaiting ? null : await route.fetch()
    reached.resolve()
    await gate.promise
    await route.fulfill({ response: early ?? await route.fetch() })
    given.resolve()
  })
  return {
    reached: reached.promise,
    async arrive() {
      const answer = page.waitForResponse((response) => ofService(path)(new URL(response.url())) && response.request().method() === method)
      gate.resolve()
      await given.promise
      await (await answer).finished()
      // what the page does with it: twice drawn
      await page.evaluate(() => new Promise<void>((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())) }))
    },
  }
}
