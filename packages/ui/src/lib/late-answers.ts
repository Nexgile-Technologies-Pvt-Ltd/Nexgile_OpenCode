/**
 * For browser tests: a page whose answers come late and one after the other, as over a slow line. With
 * `NEXGILE_E2E_LATE_ANSWERS=<ms>` every page of the web app and of the Console gets the answer to each question up to that
 * much later (`apps/web/e2e/README.md`, "Over a slow line").
 *
 * How much later hangs on the address alone: so the answers of one page come in another order than on a fast computer, and in
 * the same one in each run. What changes something (`POST`, `PUT` and so on), a stream and the files of the page come as ever.
 */

/** What is needed of Playwright's `Browser`, which this package does not depend on. */
interface OpensContexts {
  newContext(...options: never[]): Promise<{ addInitScript(script: (ms: number) => void, ms: number): Promise<unknown> }>
}

/** How late an answer comes at the most in this run, in milliseconds; 0: at once. */
export function lateAnswers(value: string | undefined = process.env.NEXGILE_E2E_LATE_ANSWERS): number {
  if (!value) return 0
  const ms = Number(value)
  if (!Number.isInteger(ms) || ms < 0 || ms > 5_000) throw new Error(`NEXGILE_E2E_LATE_ANSWERS is ${JSON.stringify(value)}: a whole number of milliseconds up to 5000`)
  return ms
}

/** Runs in the page before its own scripts. */
export function answerLate(ms: number): void {
  const { fetch } = window
  // kept now: a test may stop the page's clock later (`page.clock`)
  const later = window.setTimeout
  const late = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const asked = input instanceof Request ? input : null
    const address = new URL(asked?.url ?? String(input), location.href)
    const headers = new Headers(init?.headers ?? asked?.headers)
    const isQuestion = (init?.method ?? asked?.method ?? 'GET').toUpperCase() === 'GET' && address.pathname.includes('/api/') && !headers.get('accept')?.includes('text/event-stream')
    const answer = await fetch(input, init)
    if (!isQuestion) return answer
    // the same for each question with this address, whatever port the service of the tests has; and far apart for two that differ in one letter
    let share = 7
    for (const letter of address.pathname + address.search) share = (share * 31 + letter.codePointAt(0)!) % 1009
    const signal = init?.signal ?? asked?.signal
    await new Promise<void>((done, broken) => {
      later(done, (ms * ((share * 389) % 1009)) / 1008)
      signal?.addEventListener('abort', () => broken(signal.reason), { once: true })
    })
    signal?.throwIfAborted()
    return answer
  }
  window.fetch = late as typeof window.fetch
}

/** The same browser; the pages of each context that it opens from now on get their answers late. */
export function withLateAnswers<Browser extends OpensContexts>(browser: Browser, ms: number): Browser {
  if (ms === 0) return browser
  const { newContext } = browser
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    await context.addInitScript(answerLate, ms)
    return context
  }
  return browser
}
