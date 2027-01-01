/**
 * Keeps `workspaceScreenAtom` and `workspacePhonesAtom` as the workspace's runner says them (MCH-7, MCH-8), and shows the screen or the phone in the chat's
 * panel when that chat's agent starts to use it, as `useBrowserPaneSync` does for its browser. Nothing where the host has no such thing (the desktop) or its
 * switch is off. Mounted once, in AppShell.
 */
import * as React from 'react'
import { useStore } from 'jotai'
import { showDockViewAtom, type DockView } from '@/atoms/browser-dock'
import { workspacePhonesAtom } from '@/atoms/workspace-phones'
import { workspaceScreenAtom } from '@/atoms/workspace-screen'
import { hostOffersMethod } from '@/host'

interface Place<State> {
  view: DockView
  read(): Promise<State>
  onChanged(callback: (state: State) => void): () => void
  keep(state: State | null): void
  /** The chats whose agents use it now. */
  agentsOf(state: State): readonly string[]
}

function follow<State extends { status: string }>({ view, read, onChanged, keep, agentsOf }: Place<State>, show: (sessionId: string, view: DockView) => void): () => void {
  let over = false
  let pushed = 0
  /** As last heard: a panel opens when a chat's agent begins, not with every state. */
  let agents: readonly string[] = []
  const take = (state: State, mayShow: boolean) => {
    if (over) return
    keep(state.status === 'off' ? null : state)
    const now = agentsOf(state)
    if (mayShow) for (const sessionId of now) if (!agents.includes(sessionId)) show(sessionId, view)
    agents = now
  }
  // A runner from before it answers no such call: there is none then
  const ask = () => {
    const before = pushed
    void read().then((state) => { if (before === pushed) take(state, false) }, () => {})
  }
  const offState = onChanged((state) => { pushed++; take(state, true) })
  const offReconnected = window.electronAPI.onReconnected?.(ask)
  ask()
  return () => {
    over = true
    offState()
    offReconnected?.()
    keep(null)
  }
}

export function useWorkspaceScreenSync(): void {
  const store = useStore()
  React.useEffect(() => {
    const show = (dockId: string, view: DockView) => { store.set(showDockViewAtom, { dockId, view, open: true }) }
    const { screen, phone } = window.electronAPI
    const ends = [
      hostOffersMethod('screen.state') && follow({
        view: 'screen', read: () => screen.state(), onChanged: callback => screen.onStateChanged(callback),
        keep: state => store.set(workspaceScreenAtom, state), agentsOf: ({ agentSessionId }) => (agentSessionId ? [agentSessionId] : []),
      }, show),
      hostOffersMethod('phone.state') && follow({
        view: 'phone', read: () => phone.state(), onChanged: callback => phone.onStateChanged(callback),
        keep: state => store.set(workspacePhonesAtom, state), agentsOf: ({ phones }) => phones.flatMap(({ agentSessionId }) => agentSessionId ?? []),
      }, show),
    ]
    return () => { for (const end of ends) if (end) end() }
  }, [store])
}
