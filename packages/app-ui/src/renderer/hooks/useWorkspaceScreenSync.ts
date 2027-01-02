/**
 * Keeps `workspaceScreenAtom` and `workspacePhonesAtom` as the workspace's runner says them (MCH-7, MCH-8), and shows the screen or the phone in the chat's
 * panel when that chat's agent starts to use it, as `useBrowserPaneSync` does for its browser. Nothing where the host has no such thing (the desktop) or its
 * switch is off. Mounted once, in AppShell.
 *
 * A thread on a machine of its own (MCH-2) has the screen of that machine: `useScreenBeside` says which one stands beside a chat.
 */
import * as React from 'react'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import type { ScreenState } from '@nexgile/shared/protocol'
import { browserDockSessionsAtom, browserDockTabsAtom, showDockViewAtom, toggleBrowserDockAtom, type DockView } from '@/atoms/browser-dock'
import { workspacePhonesAtom } from '@/atoms/workspace-phones'
import { keepThreadScreenAtom, threadScreensAtom, workspaceScreenAtom } from '@/atoms/workspace-screen'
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

/** The screens of threads' machines, as far as the runner tells of them: the panel opens when such a thread's agent begins. */
function followThreads(keep: (state: ScreenState, sessionIds: readonly string[]) => void, show: (sessionId: string, view: DockView) => void): () => void {
  const agents = new Map<string, string | undefined>()
  return window.electronAPI.screen.onThreadStateChanged((state, sessionIds) => {
    // A workspace from before it hands on what the machine says, without the chats
    if (!state.threadId || !Array.isArray(sessionIds)) return
    keep(state, sessionIds)
    const agent = state.agentSessionId
    if (agent && agent !== agents.get(state.threadId)) show(agent, 'screen')
    agents.set(state.threadId, agent)
  })
}

/** The screen that stands beside this chat: its thread's machine's, else the workspace's. Undefined as the second while that is being asked. */
export function useScreenBeside(sessionId: string | undefined): readonly [ScreenState | null, isKnown: boolean] {
  const workspace = useAtomValue(workspaceScreenAtom)
  const threads = useAtomValue(threadScreensAtom)
  const keep = useSetAtom(keepThreadScreenAtom)
  const [askedFor, setAskedFor] = React.useState<string>()
  const offered = workspace !== null
  React.useEffect(() => {
    if (!sessionId || !offered) return
    let over = false
    let pushed = 0
    const { screen } = window.electronAPI
    const ask = () => {
      const before = pushed
      void screen.state(sessionId).then((state) => {
        if (!over && before === pushed) keep(state, [sessionId])
      }, () => {}).finally(() => { if (!over) setAskedFor(sessionId) })
    }
    const offState = screen.onThreadStateChanged((_, sessionIds) => { if (Array.isArray(sessionIds) && sessionIds.includes(sessionId)) pushed++ })
    const offReconnected = window.electronAPI.onReconnected?.(ask)
    ask()
    return () => {
      over = true
      offState()
      offReconnected?.()
    }
  }, [sessionId, offered, keep])
  const own = sessionId === undefined ? undefined : threads.get(sessionId)
  return [own === undefined ? workspace : own, !offered || !sessionId || own !== undefined || askedFor === sessionId]
}

/** The screen of the machine that this thread's chat has of its own, to be shown beside that chat by hand: for whoever came after its agent began, or closed it. */
export function useThreadScreen(sessionId: string | undefined): { isShown: boolean; toggle(): void } | undefined {
  const [screen] = useScreenBeside(sessionId)
  const isOpen = useAtomValue(browserDockSessionsAtom).has(sessionId ?? '')
  const view = useAtomValue(browserDockTabsAtom)[sessionId ?? '']?.view
  const show = useSetAtom(showDockViewAtom)
  const toggleDock = useSetAtom(toggleBrowserDockAtom)
  if (!sessionId || !screen?.threadId || screen.gone) return undefined
  const isShown = isOpen && view === 'screen'
  return { isShown, toggle: () => (isShown ? toggleDock({ sessionId, open: false }) : show({ dockId: sessionId, view: 'screen', open: true })) }
}

export function useWorkspaceScreenSync(): void {
  const store = useStore()
  React.useEffect(() => {
    const show = (dockId: string, view: DockView) => { store.set(showDockViewAtom, { dockId, view, open: true }) }
    const { screen, phone } = window.electronAPI
    const ends = [
      hostOffersMethod('screen.state') && followThreads((state, sessionIds) => store.set(keepThreadScreenAtom, state, sessionIds), show),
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
