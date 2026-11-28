/**
 * Keeps each session's terminal list (its shell and dev servers, issue #30) in sync with the main
 * process. When the agent starts a dev server, the session's terminal panel opens on its
 * "Nexgile: <command>" tab, so the user sees the server come up (without taking the keyboard).
 *
 * Mounted once, in AppShell.
 */

import * as React from 'react'
import { useStore } from 'jotai'
import {
  newlyStartedTasks,
  selectTerminalAtom,
  sessionTerminalsAtom,
  setSessionTerminalsAtom,
  toggleTerminalDockAtom,
} from '@/atoms/terminal-dock'

export function useTerminalListSync(): void {
  const store = useStore()
  React.useEffect(() => {
    const api = typeof window !== 'undefined' ? window.electronAPI?.terminal : undefined
    if (!api?.onListChanged) return
    return api.onListChanged((sessionId, terminals) => {
      const previous = store.get(sessionTerminalsAtom)[sessionId]
      const started = newlyStartedTasks(previous, terminals)
      store.set(setSessionTerminalsAtom, { sessionId, terminals })
      const latest = started[started.length - 1]
      if (latest) {
        // Quiet first: the tab it switches to must not take the keyboard from where the person types
        store.set(toggleTerminalDockAtom, { sessionId, open: true, quiet: true })
        store.set(selectTerminalAtom, { sessionId, terminalId: latest.terminalId })
      }
    })
  }, [store])
}
