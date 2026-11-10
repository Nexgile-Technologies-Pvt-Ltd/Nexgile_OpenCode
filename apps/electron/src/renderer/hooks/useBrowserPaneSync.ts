/**
 * Desktop: keeps the browser instance atoms in sync with the main process (in compact mode the
 * top bar's BrowserTabStrip does it; on desktop there is no top bar). The composer's browser
 * status reads them. When a session's agent takes control of its browser, the session's browser
 * pane opens on that browser's tab, so the user sees what the agent does. Closing the pane keeps
 * it closed until the agent takes control again (its next turn that uses the browser).
 *
 * Mounted once, in AppShell; `enabled` while the shell isn't compact.
 */

import * as React from 'react'
import { useStore } from 'jotai'
import { removeBrowserInstanceAtom, setBrowserInstancesAtom, updateBrowserInstanceAtom } from '@/atoms/browser-pane'
import { browserDockTabsAtom, EMPTY_DOCK_TABS, toggleBrowserDockAtom } from '@/atoms/browser-dock'
import type { BrowserInstanceInfo } from '../../shared/types'

export function useBrowserPaneSync(enabled: boolean): void {
  const store = useStore()
  React.useEffect(() => {
    const api = typeof window !== 'undefined' ? window.electronAPI?.browserPane : undefined
    if (!enabled || !api || !window.electronAPI.isChannelAvailable('browser-pane:list')) return
    let cancelled = false
    // Instances under agent control, as last seen: the pane opens when control starts, not on every update
    const controlled = new Set<string>()

    const showAgentBrowser = (info: BrowserInstanceInfo) => {
      const sessionId = info.boundSessionId
      if (!sessionId) return
      store.set(browserDockTabsAtom, (prev) => {
        const dock = prev[sessionId] ?? EMPTY_DOCK_TABS
        const tabs = dock.tabs.includes(info.id) ? dock.tabs : [info.id, ...dock.tabs]
        return { ...prev, [sessionId]: { ...dock, tabs, active: info.id } }
      })
      store.set(toggleBrowserDockAtom, { sessionId, open: true })
    }

    const offState = api.onStateChanged((info) => {
      store.set(updateBrowserInstanceAtom, info)
      const started = info.agentControlActive && !controlled.has(info.id)
      if (info.agentControlActive) controlled.add(info.id)
      else controlled.delete(info.id)
      if (started) showAgentBrowser(info)
    })
    const offRemoved = api.onRemoved((id) => {
      controlled.delete(id)
      store.set(removeBrowserInstanceAtom, id)
    })
    // Under control already when this window opens (reopened mid-turn): their panes are left as they are
    void api.list()
      .then((items) => {
        if (cancelled) return
        store.set(setBrowserInstancesAtom, items)
        for (const item of items) {
          if (item.agentControlActive) controlled.add(item.id)
        }
      })
      .catch((error: unknown) => {
        console.warn('[useBrowserPaneSync] Failed to list browser panes:', error)
      })

    return () => {
      cancelled = true
      offState()
      offRemoved()
    }
  }, [enabled, store])
}
