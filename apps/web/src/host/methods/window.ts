/**
 * The window and its workspace (WEB-01, WEB-02). A browser tab is one main window showing one
 * runner workspace:
 *
 * - `switchWorkspace` tells the runner (server-core `window:switchWorkspace` moves this client's
 *   pushes to that workspace), then remembers it for `getWindowWorkspace`;
 * - `openWorkspace` loads that workspace's page in this tab (`?ws=<id>`), or focuses the tab when
 *   it already shows it;
 * - `openSessionInNewWindow` and `menuNewWindow` open a new tab (no opener) on the same page, the
 *   session's route in `?route=` as the shared app's navigation reads it;
 * - `showInMainWindow` focuses the tab; closing and the close question are the browser's own, and a
 *   tab has no window buttons, so those calls do nothing.
 * - WEB-09: `openArtifactInBrowser` opens the creation's own tab (`<workspace page>/creation`, no
 *   opener, in the click's call stack: `creation-tab.ts`). In that tab, `showInMainWindow` (Open in
 *   chat, the gallery) loads the workspace page on that route in the tab, and `closeWindow` closes it.
 */
import { routes } from '@nexgile/app-ui/shared/routes'
import { RPC_CHANNELS } from '@nexgile/app-ui/shared/types'
import { creationPageUrl, isCreationPage, workspacePageOfCreation } from './creation-tab'
import type { WebHostMethods } from './types'

/** This page's address for another workspace (and a route in it), without the current route. */
export function workspacePageUrl(href: string, workspaceId: string, route?: string): string {
  const url = new URL(href)
  url.search = ''
  url.hash = ''
  url.searchParams.set('ws', workspaceId)
  if (route) url.searchParams.set('route', route)
  return url.toString()
}

export const windowMethods: WebHostMethods = ({ client, workspace, page }) => ({
  getWindowMode: async () => 'main',
  getWindowWorkspace: async () => workspace.id,
  switchWorkspace: async (workspaceId: string) => {
    await client.invoke(RPC_CHANNELS.window.SWITCH_WORKSPACE, workspaceId)
    workspace.id = workspaceId
  },
  openWorkspace: async (workspaceId: string) => {
    if (workspaceId === workspace.id) page.focus()
    else page.assign(workspacePageUrl(page.href(), workspaceId))
  },
  openSessionInNewWindow: async (workspaceId: string, sessionId: string) => {
    page.openTab(workspacePageUrl(page.href(), workspaceId, routes.view.allSessions(sessionId)))
  },
  openArtifactInBrowser: async (workspaceId: string, artifactId: string, options?: { version?: number }) => {
    // Opened before anything is awaited, so the browser counts it as the click's
    const url = creationPageUrl(page.href(), workspaceId, artifactId, options?.version)
    if (!url) throw new Error(`Not a creation of a workspace: ${String(artifactId)}`)
    page.openTab(url)
  },
  showInMainWindow: async (route: string) => {
    if (isCreationPage(page.href())) page.assign(workspacePageOfCreation(page.href(), workspace.id, route))
    else page.focus()
  },
  // A creation's tab was opened by the app, so it may close itself; the workspace page is the person's
  closeWindow: async () => {
    if (isCreationPage(page.href())) page.closeTab()
  },
  confirmCloseWindow: async () => {},
  cancelCloseWindow: async () => {},
  setTrafficLightsVisible: async () => {},
  menuNewWindow: async () => {
    page.openTab(page.href())
  },
  menuGetWindowState: async () => ({ maximized: false, fullscreen: page.isFullscreen() }),
})
