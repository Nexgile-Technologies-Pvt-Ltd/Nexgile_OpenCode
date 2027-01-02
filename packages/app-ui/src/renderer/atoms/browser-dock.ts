/**
 * The browser pane (desktop): the title bar's globe toggles the focused session's pane; ChatPage
 * shows it beside the transcript.
 */

import { atom } from 'jotai'
import { atomWithStorage, createJSONStorage } from 'jotai/utils'

/** Sessions whose browser pane is open */
export const browserDockSessionsAtom = atom<ReadonlySet<string>>(new Set<string>())

/** Open / close one session's browser pane */
export const toggleBrowserDockAtom = atom(null, (get, set, update: { sessionId: string; open?: boolean }) => {
  const current = get(browserDockSessionsAtom)
  const open = update.open ?? !current.has(update.sessionId)
  if (open === current.has(update.sessionId)) return
  const next = new Set(current)
  if (open) next.add(update.sessionId)
  else next.delete(update.sessionId)
  set(browserDockSessionsAtom, next)
})

/**
 * A session pane's tabs: browser instance ids in tab order (the first is the session's own
 * browser, the one its agent drives), the one showing, and whether the pane fills the panel.
 * Kept while the app runs, so closing and reopening the pane brings the tabs back, and in this window's
 * `sessionStorage`, so a reload does too: the browsers of the person's own tabs go on without the page, and a tab
 * nobody could see any more would still count toward the most one person can have open. The pane drops a tab whose
 * browser is gone.
 */
export interface BrowserDockTabs {
  tabs: string[]
  active: string | null
  expanded: boolean
  /** Sessions this panel moved to their own window with Open window (BRW-13), until Bring back. */
  windowed?: string[]
  /** What the panel shows: the browser, the workspace's screen (MCH-7), its phones (MCH-8), or the databases that the chat asks (WIS-4). */
  view?: DockView
}

export type DockView = 'browser' | 'screen' | 'phone' | 'data'

export const BROWSER_DOCK_TABS_KEY = 'nexgile-browser-dock-tabs'

export const browserDockTabsAtom = atomWithStorage<Readonly<Record<string, BrowserDockTabs>>>(BROWSER_DOCK_TABS_KEY, {}, createJSONStorage(() => globalThis.sessionStorage), { getOnInit: true })

export const EMPTY_DOCK_TABS: BrowserDockTabs = { tabs: [], active: null, expanded: false }

/**
 * Open window (BRW-13): the session leaves the panel's tabs for its own window, and the panel
 * keeps it as "In a browser window" (`windowed`) with Show window and Bring back.
 */
export function moveTabToWindow(dock: BrowserDockTabs, id: string): BrowserDockTabs {
  const index = dock.tabs.indexOf(id)
  const tabs = dock.tabs.filter(t => t !== id)
  const active = dock.active === id ? (tabs[index] ?? tabs[index - 1] ?? null) : dock.active
  const windowed = (dock.windowed ?? []).includes(id) ? dock.windowed! : [...(dock.windowed ?? []), id]
  return { ...dock, tabs, active, windowed }
}

/** Bring back (BRW-13): the session is a tab of the panel again, and the one showing. */
export function bringTabBack(dock: BrowserDockTabs, id: string): BrowserDockTabs {
  const windowed = (dock.windowed ?? []).filter(w => w !== id)
  const tabs = dock.tabs.includes(id) ? dock.tabs : [...dock.tabs, id]
  return { ...dock, tabs, active: id, windowed }
}

/** Whether this panel sent `id` to its own window (and has not brought it back). */
export function isTabInWindow(dock: BrowserDockTabs | undefined, id: string): boolean {
  return !!dock?.windowed?.includes(id)
}

/** Shows one of the views in a session's panel, and opens the panel with `open`. */
export const showDockViewAtom = atom(null, (get, set, { dockId, view, open = false }: { dockId: string; view: DockView; open?: boolean }) => {
  set(browserDockTabsAtom, docks => ({ ...docks, [dockId]: { ...(docks[dockId] ?? EMPTY_DOCK_TABS), view } }))
  if (open) set(toggleBrowserDockAtom, { sessionId: dockId, open: true })
})
