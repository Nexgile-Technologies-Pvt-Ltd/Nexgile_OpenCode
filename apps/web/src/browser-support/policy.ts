/**
 * The browsers the web app supports (WEB-12 step 1). Proposed until the repository owner confirms it in #482; a later
 * change is an edit of this list and of `docs/cloud/supported-browsers.md`, nothing else.
 *
 * The unsupported-browser page lists these rows (`UnsupportedBrowserPage.tsx`), and the docs page has the same table
 * (`__tests__/policy.test.ts` compares the two). How each row is tested is in the docs page only: Playwright's
 * Chromium, Firefox and WebKit on every pull request (WEB-11), `mobile-webkit` for iOS, a nightly Edge project, and
 * the manual check on real Safari and a real iPhone before each release, since Playwright's WebKit is not Safari.
 */

export type SupportedBrowserId = 'chrome' | 'edge' | 'firefox' | 'safari-macos' | 'safari-ios'

export interface SupportedBrowser {
  id: SupportedBrowserId
  /** The browser and where it runs */
  nameKey: 'web.browser.policy.chrome' | 'web.browser.policy.edge' | 'web.browser.policy.firefox' | 'web.browser.policy.safariMac' | 'web.browser.policy.safariIos'
  /** The versions supported */
  versionsKey: 'web.browser.policy.latestTwoStable' | 'web.browser.policy.latestTwo' | 'web.browser.policy.firefoxVersions'
}

export const SUPPORTED_BROWSERS: readonly SupportedBrowser[] = [
  { id: 'chrome', nameKey: 'web.browser.policy.chrome', versionsKey: 'web.browser.policy.latestTwoStable' },
  { id: 'edge', nameKey: 'web.browser.policy.edge', versionsKey: 'web.browser.policy.latestTwo' },
  { id: 'firefox', nameKey: 'web.browser.policy.firefox', versionsKey: 'web.browser.policy.firefoxVersions' },
  { id: 'safari-macos', nameKey: 'web.browser.policy.safariMac', versionsKey: 'web.browser.policy.latestTwo' },
  { id: 'safari-ios', nameKey: 'web.browser.policy.safariIos', versionsKey: 'web.browser.policy.latestTwo' },
]
