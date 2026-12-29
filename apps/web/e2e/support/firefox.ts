import type { Browser } from '@playwright/test'

/**
 * Firefox's launch options for both web suites (`playwright.config.ts`, `dev-runner/playwright.config.ts`).
 *
 * The app's `Cross-Origin-Opener-Policy` (WEB-10) moves a tab to a new browsing context group, and
 * Playwright's Firefox driver then often loses the navigation: `page.goto` waits for a `load` the
 * page has already fired (`readyState` complete, the page's own `load` event seen). Measured against
 * the built app's sign-in page with a fresh context each time: 25 to 28 of 100 navigations never
 * resolved with the header, 0 of 200 with it removed by a proxy, and 0 of 160 with the header kept
 * and this preference set. The preference turns off only Firefox's handling of that header, in
 * test browsers; Chromium and WebKit still run every test with it, and the header tests
 * (`build/__tests__/security-headers.test.ts`, `scripts/__tests__/serve-dist.test.ts`) check that it is sent.
 */
export const FIREFOX_LAUNCH_OPTIONS = {
  firefoxUserPrefs: { 'browser.tabs.remote.useCrossOriginOpenerPolicy': false },
}

/** Runs in the page before its own scripts. */
function logErrorsInWords(): void {
  const { error } = console
  console.error = (...said: unknown[]) => error.apply(console, said.map(one => (one instanceof Error ? `${one.name}: ${one.message}` : one)))
}

/**
 * The same browser. Of an `Error` that a page logs, Playwright gets only the word "Error" from Firefox (or
 * "JSHandle@object"), so the console guard could not tell a part of the app that a navigation cut off, which React logs
 * and `DEFAULT_CONSOLE_ALLOW` (`guards.ts`) lets through, from one that broke. Its pages write the words themselves.
 */
export function withErrorsInWords(browser: Browser): Browser {
  if (browser.browserType().name() !== 'firefox') return browser
  const { newContext } = browser
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options)
    await context.addInitScript(logErrorsInWords)
    return context
  }
  return browser
}

/**
 * The same browser. A phone in Firefox is its size and a finger: Playwright's Firefox has no `isMobile` and refuses a context that asks for
 * it. A page finds the finger with `pointer: coarse` there as in the other two.
 */
export function withPhones(browser: Browser): Browser {
  if (browser.browserType().name() !== 'firefox') return browser
  const { newContext } = browser
  browser.newContext = (options) => newContext.call(browser, options && { ...options, isMobile: undefined })
  return browser
}
