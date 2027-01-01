/**
 * For browser tests: a person whose computer has a wrong clock. With `NEXGILE_E2E_WRONG_CLOCK=<minutes>` every page of the
 * web app and of the Console reads a time that is so far ahead of the real one, or behind it with a minus
 * (`apps/web/e2e/README.md`, "With a wrong clock"). The server keeps its own time, and the page takes it from there
 * (`server-clock.ts`).
 */

/** What is needed of Playwright's `Browser`, which this package does not depend on. */
interface OpensContexts {
  newContext(...options: never[]): Promise<{ addInitScript(script: (ms: number) => void, ms: number): Promise<unknown> }>
}

const MOST_MINUTES = 400 * 24 * 60

/** How far the clock of the pages is ahead in this run, in milliseconds; 0: it is right. */
export function wrongClock(value: string | undefined = process.env.NEXGILE_E2E_WRONG_CLOCK): number {
  if (!value) return 0
  const minutes = Number(value)
  if (!Number.isInteger(minutes) || Math.abs(minutes) > MOST_MINUTES) throw new Error(`NEXGILE_E2E_WRONG_CLOCK is ${JSON.stringify(value)}: a whole number of minutes, at most ${MOST_MINUTES} ahead or behind`)
  return minutes * 60_000
}

/** Runs in the page before its own scripts. A test that sets the page's clock itself (`page.clock`) has its own. */
export function setClockWrong(ms: number): void {
  const Right = Date
  const now = (): number => Right.now() + ms
  const Wrong: DateConstructor = new Proxy(Right, {
    get: (of, name) => (name === 'now' ? now : Reflect.get(of, name)),
    construct: (of, given, made) => Reflect.construct(of, given.length === 0 ? [now()] : given, made === Wrong ? of : made),
    apply: () => new Right(now()).toString(),
  })
  Right.prototype.constructor = Wrong
  window.Date = Wrong
}

/** The same browser; the pages of each context that it opens from now on have a wrong clock. */
export function withWrongClock<Browser extends OpensContexts>(browser: Browser, ms: number): Browser {
  if (ms === 0) return browser
  const { newContext } = browser
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    await context.addInitScript(setClockWrong, ms)
    return context
  }
  return browser
}
