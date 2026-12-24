/**
 * Where a clicked web address opens: in the Browser panel of the page it was clicked on, or outside the app (a new tab
 * of the web app, the desktop's browser).
 */
import { isLoopbackUrl } from '@nexgile/shared/config/browser-site-policy'
import type { HostKind } from '../host/types'

export interface LinkClick {
  url: string
  /** Asked for outside the app (Ctrl or Command and a click). */
  external: boolean
  host: HostKind
  /** The Browser panel the page can show: a chat's id, or a workstream's panel. */
  panelId: string | null | undefined
  /** Whether the workspace has a Browser panel at all. */
  panelAvailable: boolean
}

/**
 * On the desktop a web address opens in the panel. In the web app it opens in a new tab, since the runner's browser
 * reaches only the workspace's allowed sites (D12), but an address inside the workspace (a dev server, a workstream's
 * Run) opens in the panel however it was clicked: the person's own browser cannot reach it.
 */
export function opensInBrowserPanel({ url, external, host, panelId, panelAvailable }: LinkClick): boolean {
  if (!panelId || !panelAvailable || !/^https?:\/\//i.test(url)) return false
  return host === 'web' ? isLoopbackUrl(url) : !external
}
