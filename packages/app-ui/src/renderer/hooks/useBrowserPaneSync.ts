/**
 * Desktop: keeps the browser instance atoms in sync with the main process (in compact mode the
 * top bar's BrowserTabStrip does it; on desktop there is no top bar). The composer's browser
 * status reads them. When a session's agent takes control of its browser, the session's browser
 * pane opens on that browser's tab, so the user sees what the agent does. Closing the pane keeps
 * it closed until the agent takes control again (its next turn that uses the browser).
 * Settings > Browser can send the agent's sessions to their own window instead ("Use the inline
 * Browser panel" off): then the pane opens only when the main process asks (`panelRequest`), and
 * a session the agent takes control of the first time shows in its own window, with its row in
 * the chat's panel ("In a browser window", BRW13-016). The web app's browsers run on the workspace's runner, which
 * has no window to open (WEB-08): there the agent's sessions always open in the panel.
 *
 * Mounted once, in AppShell; `enabled` while the shell isn't compact.
 */

import * as React from 'react'
import { useStore } from 'jotai'
import { removeBrowserInstanceAtom, setBrowserInstancesAtom, updateBrowserInstanceAtom } from '@/atoms/browser-pane'
import { bringTabBack, browserDockTabsAtom, EMPTY_DOCK_TABS, isTabInWindow, moveTabToWindow, toggleBrowserDockAtom } from '@/atoms/browser-dock'
import { agentSessionsOpenInWindow } from '@nexgile/shared/config/browser-settings'
import { useBrowserPageView } from '@/host'
import { useReconnectCount } from '@/hooks/useReconnectCount'
import type { BrowserInstanceInfo, BrowserSettingsState } from '../../shared/types'

export function useBrowserPaneSync(enabled: boolean): void {
  const store = useStore()
  const stream = useBrowserPageView() === 'stream'
  const reconnects = useReconnectCount()
  React.useEffect(() => {
    const api = typeof window !== 'undefined' ? window.electronAPI?.browserPane : undefined
    if (!enabled || !api || !window.electronAPI.isChannelAvailable('browser-pane:list')) return
    let cancelled = false
    // Instances under agent control, as last seen: the pane opens when control starts, not on every update
    const controlled = new Set<string>()
    // Each instance's last `panelRequest`: the main process asks for the pane when the agent opens it
    const panelRequests = new Map<string, number>()
    // Each instance's last `bringBackRequest` (BRW-13): Bring back picked in its own window
    const bringBackRequests = new Map<string, number>()
    // Settings > Browser: off, the agent's sessions open in their own window, not this pane
    let openInWindow = false
    const settingsApi = window.electronAPI.browserSettings
    const applySettings = (state: BrowserSettingsState) => { openInWindow = !stream && agentSessionsOpenInWindow(state.settings) }
    const offSettings = settingsApi?.onChanged?.(applySettings)
    void settingsApi?.get?.().then((state) => { if (!cancelled) applySettings(state) }).catch(() => {})

    const showAgentBrowser = (info: BrowserInstanceInfo) => {
      const sessionId = info.boundSessionId
      if (!sessionId) return
      store.set(browserDockTabsAtom, (prev) => {
        const dock = prev[sessionId] ?? EMPTY_DOCK_TABS
        // Moved to its own window (BRW-13): the agent works on there; the panel keeps its row
        if (isTabInWindow(dock, info.id)) return prev
        const tabs = dock.tabs.includes(info.id) ? dock.tabs : [info.id, ...dock.tabs]
        return { ...prev, [sessionId]: { ...dock, tabs, active: info.id, view: 'browser' } }
      })
      store.set(toggleBrowserDockAtom, { sessionId, open: true })
    }

    // Inline panel off: the session shows in its own window, once; the panel keeps its row.
    // Later turns leave the window as the user left it (hidden or behind the chat).
    const showAgentWindow = (info: BrowserInstanceInfo) => {
      const sessionId = info.boundSessionId
      if (!sessionId) return
      const dock = store.get(browserDockTabsAtom)[sessionId] ?? EMPTY_DOCK_TABS
      if (isTabInWindow(dock, info.id)) return
      store.set(browserDockTabsAtom, (prev) => {
        const current = prev[sessionId] ?? EMPTY_DOCK_TABS
        const tabs = current.tabs.includes(info.id) ? current.tabs : [info.id, ...current.tabs]
        return { ...prev, [sessionId]: moveTabToWindow({ ...current, tabs }, info.id) }
      })
      void api.focus(info.id).catch(() => {})
    }

    // Bring back (BRW-13): into the panel that sent it to its window, else its chat's
    const bringBack = (info: BrowserInstanceInfo) => {
      const docks = store.get(browserDockTabsAtom)
      const sessionId = Object.keys(docks).find(id => isTabInWindow(docks[id], info.id)) ?? info.boundSessionId ?? info.ownerSessionId
      if (!sessionId) return
      store.set(browserDockTabsAtom, (prev) => ({ ...prev, [sessionId]: bringTabBack(prev[sessionId] ?? EMPTY_DOCK_TABS, info.id) }))
      store.set(toggleBrowserDockAtom, { sessionId, open: true })
    }

    const offState = api.onStateChanged((info) => {
      store.set(updateBrowserInstanceAtom, info)
      const started = info.agentControlActive && !controlled.has(info.id)
      if (info.agentControlActive) controlled.add(info.id)
      else controlled.delete(info.id)
      const request = info.panelRequest ?? 0
      const requested = request > (panelRequests.get(info.id) ?? 0)
      panelRequests.set(info.id, request)
      if (requested || (started && !openInWindow)) showAgentBrowser(info)
      else if (started && openInWindow) showAgentWindow(info)
      const bringBackRequest = info.bringBackRequest ?? 0
      const bringBackAsked = bringBackRequest > (bringBackRequests.get(info.id) ?? 0)
      bringBackRequests.set(info.id, bringBackRequest)
      if (bringBackAsked) bringBack(info)
    })
    const offRemoved = api.onRemoved((id) => {
      controlled.delete(id)
      panelRequests.delete(id)
      bringBackRequests.delete(id)
      store.set(removeBrowserInstanceAtom, id)
    })
    // Under control already when this window opens (reopened mid-turn): their panes are left as they are
    void api.list()
      .then((items) => {
        if (cancelled) return
        store.set(setBrowserInstancesAtom, items)
        for (const item of items) {
          if (item.agentControlActive) controlled.add(item.id)
          panelRequests.set(item.id, item.panelRequest ?? 0)
          bringBackRequests.set(item.id, item.bringBackRequest ?? 0)
        }
      })
      .catch((error: unknown) => {
        console.warn('[useBrowserPaneSync] Failed to list browser panes:', error)
      })

    return () => {
      cancelled = true
      offState()
      offRemoved()
      offSettings?.()
    }
  }, [enabled, store, stream, reconnects])
}
