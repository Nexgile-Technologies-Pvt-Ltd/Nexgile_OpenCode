/**
 * For browser tests: a page of React on a slow computer. With `NEXGILE_E2E_LATE_DRAWING=<ms>` every page of the web app
 * and of the Console draws that much later what did not come from a press or a key, such as the answer of the server
 * (`apps/web/e2e/README.md`, "On a slow computer").
 *
 * React draws such a change in a task of its own, for which it sends itself a message (its scheduler's `MessagePort`).
 * Here the message is sent later. What the page does on its own clock (`requestAnimationFrame`, `setTimeout(0)`) then
 * comes before the drawing, as on a computer that is busy: a button that is still locked takes no focus, and what is
 * not there yet cannot be scrolled to. A drawing in several parts is late once, not at each part.
 */

/** What is needed of Playwright's `Browser`, which this package does not depend on. */
interface OpensContexts {
  newContext(...options: never[]): Promise<{ addInitScript(script: (ms: number) => void, ms: number): Promise<unknown> }>
}

/** How late the pages draw in this run, in milliseconds; 0: at once. */
export function lateDrawing(value: string | undefined = process.env.NEXGILE_E2E_LATE_DRAWING): number {
  if (!value) return 0
  const ms = Number(value)
  if (!Number.isInteger(ms) || ms < 0 || ms > 5_000) throw new Error(`NEXGILE_E2E_LATE_DRAWING is ${JSON.stringify(value)}: a whole number of milliseconds up to 5000`)
  return ms
}

/** Runs in the page before its own scripts. */
export function drawLate(ms: number): void {
  const port = MessagePort.prototype
  const { postMessage } = port
  // kept now: a test may stop the page's clock later (`page.clock`)
  const later = window.setTimeout
  const onmessage = Object.getOwnPropertyDescriptor(port, 'onmessage')!
  let working = false
  Object.defineProperty(port, 'onmessage', {
    ...onmessage,
    set(this: MessagePort, handler: ((event: MessageEvent) => void) | null) {
      onmessage.set!.call(this, handler && function (this: MessagePort, event: MessageEvent) {
        working = true
        try {
          handler.call(this, event)
        } finally {
          working = false
        }
      })
    },
  })
  port.postMessage = function (this: MessagePort, ...message: unknown[]) {
    const send = () => Reflect.apply(postMessage, this, message)
    if (working) send()
    else later(send, ms)
  } as MessagePort['postMessage']
}

/** The same browser; the pages of each context that it opens from now on draw late. */
export function withLateDrawing<Browser extends OpensContexts>(browser: Browser, ms: number): Browser {
  if (ms === 0) return browser
  const { newContext } = browser
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    await context.addInitScript(drawLate, ms)
    return context
  }
  return browser
}
