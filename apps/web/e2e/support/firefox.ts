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
