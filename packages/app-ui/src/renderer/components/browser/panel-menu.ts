/**
 * The Browser panel's More menu where the host has no native menu (WEB-08: the web app, where `showBrowserPanelMenu`
 * is not offered). The panel draws its own React menu with the native menu's items, less what the cloud does not
 * have:
 *
 * - Reload the active tab (not for a workspace viewer, whom RUN-14 lets only watch);
 * - Copy link;
 * - Open in a new tab of the person's own browser, for a public address only: a loopback one (`localhost`,
 *   `*.localhost`, `127.x.x.x`, `[::1]`, `0.0.0.0`) is a server inside the workspace, which the person's browser cannot
 *   reach, so the item says so instead;
 * - no Import cookies: the cookies of browsers on the person's computer are not in the cloud.
 *
 * Plain TypeScript (BrowserDock draws the items; panel-menu.test.ts checks them).
 */
import { isLoopbackHost } from '@nexgile/shared/config/browser-site-policy'
import type { BrowserPanelMenuAction } from '../../../shared/types'

export interface PanelMenuItem {
  action: Exclude<BrowserPanelMenuAction, 'importCookies'>
  enabled: boolean
  /** Why it is off: the address is inside the workspace (only for `openExternal`) */
  insideWorkspace?: true
}

/** Whether `url` is an `http:` or `https:` address of a server inside the workspace (a loopback host). */
export function isInsideWorkspaceAddress(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  return host === '0.0.0.0' || isLoopbackHost(host)
}

/** The items of the panel's own menu: `url` is the active tab's address (null for none or a blank page). */
export function panelMenuItems(options: { hasTab: boolean; url: string | null; mayReload: boolean }): PanelMenuItem[] {
  const { hasTab, url, mayReload } = options
  const inside = url !== null && isInsideWorkspaceAddress(url)
  return [
    ...(mayReload ? [{ action: 'reload' as const, enabled: hasTab }] : []),
    { action: 'copyLink', enabled: url !== null },
    { action: 'openExternal', enabled: url !== null && !inside, ...(inside ? { insideWorkspace: true as const } : {}) },
  ]
}
