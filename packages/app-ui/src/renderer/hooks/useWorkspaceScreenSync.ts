/**
 * Keeps `workspaceScreenAtom` as the workspace's runner says it (MCH-7), and shows the screen in the chat's panel when
 * that chat's agent starts to use it, as `useBrowserPaneSync` does for its browser. Nothing where the host has no such
 * screen (the desktop) or its switch is off. Mounted once, in AppShell.
 */
import * as React from 'react'
import { useStore } from 'jotai'
import type { ScreenState } from '@nexgile/shared/protocol'
import { showDockViewAtom } from '@/atoms/browser-dock'
import { workspaceScreenAtom } from '@/atoms/workspace-screen'
import { hostOffersMethod } from '@/host'

export function useWorkspaceScreenSync(): void {
  const store = useStore()
  React.useEffect(() => {
    if (!hostOffersMethod('screen.state')) return
    const { screen, onReconnected } = window.electronAPI
    let over = false
    let pushed = 0
    /** The chat whose agent used the screen, as last heard: its panel opens when that begins, not with every state. */
    let agent: string | undefined
    const take = (state: ScreenState, show: boolean) => {
      if (over) return
      store.set(workspaceScreenAtom, state.status === 'off' ? null : state)
      if (show && state.agentSessionId && state.agentSessionId !== agent) store.set(showDockViewAtom, { dockId: state.agentSessionId, view: 'screen', open: true })
      agent = state.agentSessionId
    }
    // A runner from before the screen answers no such call: there is none then
    const read = () => {
      const before = pushed
      void screen.state().then((state) => { if (before === pushed) take(state, false) }, () => {})
    }
    const offState = screen.onStateChanged((state) => { pushed++; take(state, true) })
    const offReconnected = onReconnected?.(read)
    read()
    return () => {
      over = true
      offState()
      offReconnected?.()
      store.set(workspaceScreenAtom, null)
    }
  }, [store])
}
