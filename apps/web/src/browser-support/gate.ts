/**
 * What the tab shows after the feature check (WEB-12 step 2): the shell, or the unsupported-browser page while a
 * required feature is missing and the person has not chosen "Continue anyway" in this tab (kept in `sessionStorage`,
 * so a new tab asks again).
 *
 * Two breadcrumbs go to the web crash reporter (WEB-01 step 8; kept for the next event, sent only with consent):
 * `browser_unsupported` when the page shows and `browser_continue_anyway` when the person continues. Each carries the
 * missing feature ids and the browser family read from `navigator.userAgent` ("Firefox"), and nothing else.
 */
import type { CrashBreadcrumb } from '../host/crash'
import { summariseUserAgent } from '../pages/user-agent'

export const CONTINUE_ANYWAY_KEY = 'nexgile.browser.continueAnyway'

type TabStorage = Pick<Storage, 'getItem' | 'setItem'>

function tabStorage(): TabStorage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    // Storage off for the site: the choice lasts until the page reloads
    return null
  }
}

/** Whether the person chose "Continue anyway" earlier in this tab. */
export function continuedAnyway(storage: TabStorage | null = tabStorage()): boolean {
  try {
    return storage?.getItem(CONTINUE_ANYWAY_KEY) === '1'
  } catch {
    return false
  }
}

/** Keeps "Continue anyway" for this tab. */
export function rememberContinueAnyway(storage: TabStorage | null = tabStorage()): void {
  try {
    storage?.setItem(CONTINUE_ANYWAY_KEY, '1')
  } catch {
    // Not kept: the page asks again after a reload
  }
}

/** Whether the tab shows the unsupported page. */
export function showsUnsupportedPage(missingRequired: readonly string[], continued: boolean): boolean {
  return missingRequired.length > 0 && !continued
}

/** The browser's family from its user agent ("Chrome", "Firefox", "Safari", …), "Other" when unknown. */
export function browserFamily(userAgent: string | null | undefined): string {
  return summariseUserAgent(userAgent).browser ?? 'Other'
}

export function browserBreadcrumb(message: 'browser_unsupported' | 'browser_continue_anyway', missingRequired: readonly string[], userAgent: string | null | undefined): CrashBreadcrumb {
  return { category: 'browser', message, data: { missing: missingRequired.join(','), family: browserFamily(userAgent) } }
}
