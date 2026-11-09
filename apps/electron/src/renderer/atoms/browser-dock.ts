/**
 * The browser pane (desktop): the title bar's globe toggles the focused session's pane; ChatPage
 * shows it beside the transcript.
 */

import { atom } from 'jotai'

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
 * Kept while the app runs, so closing and reopening the pane brings the tabs back.
 */
export interface BrowserDockTabs {
  tabs: string[]
  active: string | null
  expanded: boolean
}

export const browserDockTabsAtom = atom<Readonly<Record<string, BrowserDockTabs>>>({})

export const EMPTY_DOCK_TABS: BrowserDockTabs = { tabs: [], active: null, expanded: false }
