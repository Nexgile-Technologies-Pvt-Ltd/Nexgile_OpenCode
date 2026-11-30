/**
 * Waits on a condition, never a fixed time (WEB-11's flake policy, apps/web/e2e/README.md): the
 * suites do not call `page.waitForTimeout` (ESLint refuses it in apps/web/e2e). For something that
 * must happen, use Playwright's own waits (`expect(locator).toBeVisible()`, `expect.poll`,
 * `page.waitForFunction`, `page.waitForResponse`). These cover the two cases those do not:
 *
 * - `holds`: something must NOT happen (no second notification, no page opened, the address kept).
 *   It reads the value over the window and fails at the first different one, so the failure names
 *   what changed and when.
 * - `steady`: the value is not known in advance but must have settled (a count that is still
 *   growing, a theme that follows either the app or the browser). It returns the value once it has
 *   stayed the same for the window.
 *
 * `stableScreenshot` takes a screenshot once two in a row are the same (the frame has finished
 * drawing), for pixel comparisons. Plain module: no Playwright import, so `bun test` checks it.
 */
import { isDeepStrictEqual } from 'node:util'

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const show = (value: unknown) => {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/** How often `holds` and `steady` read the value. */
export const READ_EVERY_MS = 50

/**
 * Checks that `read()` gives `expected` (deep equality) from now until `ms` have passed: at least
 * twice, the last read at or after the end of the window. Throws at the first other value.
 */
export async function holds<T>(read: () => T | Promise<T>, expected: T, ms: number, what = 'the value'): Promise<void> {
  const start = Date.now()
  const until = start + ms
  for (;;) {
    const value = await read()
    if (!isDeepStrictEqual(value, expected)) throw new Error(`${what} became ${show(value)} after ${Date.now() - start} ms; it had to stay ${show(expected)} for ${ms} ms`)
    const now = Date.now()
    if (now >= until) return
    await sleep(Math.min(READ_EVERY_MS, until - now))
  }
}

/**
 * Waits until `read()` has given the same value (deep equality) for `ms` and returns it. Throws
 * when it has not settled within `timeout`, naming the last value.
 */
export async function steady<T>(read: () => T | Promise<T>, ms: number, options: { timeout?: number; what?: string } = {}): Promise<T> {
  const timeout = options.timeout ?? 15_000
  const start = Date.now()
  let value = await read()
  let since = Date.now()
  for (;;) {
    const now = Date.now()
    if (now - since >= ms) return value
    if (now - start >= timeout) throw new Error(`${options.what ?? 'the value'} did not stay the same for ${ms} ms within ${timeout} ms (last ${show(value)})`)
    await sleep(READ_EVERY_MS)
    const next = await read()
    if (!isDeepStrictEqual(next, value)) {
      value = next
      since = Date.now()
    }
  }
}

/** A screenshot of `target` once two taken one after the other are the same. */
export async function stableScreenshot(target: { screenshot(): Promise<Buffer> }, options: { timeout?: number; what?: string } = {}): Promise<Buffer> {
  const timeout = options.timeout ?? 10_000
  const start = Date.now()
  let last = await target.screenshot()
  for (;;) {
    const next = await target.screenshot()
    if (next.equals(last)) return next
    if (Date.now() - start >= timeout) throw new Error(`${options.what ?? 'the screenshot'} kept changing for ${timeout} ms`)
    last = next
  }
}

/** A page or frame, as far as `animationsDone` needs it (Playwright's `Page` and `Frame` fit). */
export interface Evaluates {
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>
}

/**
 * Waits until the CSS transitions and animations running now have finished (not the endless
 * ones, such as a spinner), at most `timeout`: an accessibility scan or a screenshot taken during
 * a toast's fade reads colours halfway. Returns how many it waited for.
 */
export async function animationsDone(page: Evaluates, timeout = 5_000): Promise<number> {
  return page.evaluate(async (limit: number) => {
    const running = document.getAnimations().filter(a => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity)
    if (running.length === 0) return 0
    await Promise.race([Promise.all(running.map(a => a.finished.catch(() => undefined))), new Promise(resolve => setTimeout(resolve, limit))])
    return running.length
  }, timeout)
}
