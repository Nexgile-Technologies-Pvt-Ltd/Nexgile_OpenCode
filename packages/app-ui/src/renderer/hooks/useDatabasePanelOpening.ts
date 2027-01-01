/**
 * Shows the databases beside a chat when its agent asks one for the first time (WIS-4), as `useWorkspaceScreenSync` does for the screen. Once for each chat:
 * whoever closes the panel or chooses another view is not interrupted again. Nothing where the host has no databases (the desktop), or this person has none
 * to ask. Mounted once, in AppShell.
 */
import * as React from 'react'
import { useStore } from 'jotai'
import { showDockViewAtom } from '@/atoms/browser-dock'
import { databasesOfHost } from '@/host'

/** `mcp__session__database_ask`, or `data_ask` with the company map, however the agent's kind writes it. */
export const isDatabaseQuestion = (toolName: string): boolean => /(?:^|__)(?:database|data)_ask$/.test(toolName)

export function useDatabasePanelOpening(): void {
  const store = useStore()
  React.useEffect(() => {
    const databases = databasesOfHost()
    if (!databases) return
    let over = false
    const shown = new Set<string>()
    const off = window.electronAPI.onSessionEvent((event) => {
      if (event.type !== 'tool_start' || !isDatabaseQuestion(event.toolName) || shown.has(event.sessionId)) return
      const dockId = event.sessionId
      shown.add(dockId)
      // one that was connected while this page is open is not known yet
      void databases.look().then((isThere) => {
        if (isThere && !over) store.set(showDockViewAtom, { dockId, view: 'data', open: true })
      }, () => { shown.delete(dockId) })
    })
    return () => {
      over = true
      off()
    }
  }, [store])
}
