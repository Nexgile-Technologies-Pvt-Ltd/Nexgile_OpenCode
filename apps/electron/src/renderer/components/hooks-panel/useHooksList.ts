/**
 * Loads what the Hooks panel lists (project + global hook files, their load
 * issues, automations.json agent-event entries) and reloads it when hook files
 * or automations.json change.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { HooksListResult } from '../../../shared/types'

export function useHooksList(workspaceId: string | null | undefined, workingDirectory?: string) {
  const [data, setData] = useState<HooksListResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const requestRef = useRef(0)

  const reload = useCallback(async () => {
    if (!workspaceId) return
    const request = ++requestRef.current
    try {
      const result = await window.electronAPI.listHooks(workspaceId, workingDirectory)
      if (request !== requestRef.current) return
      setData(result)
      setError(null)
    } catch (err) {
      if (request !== requestRef.current) return
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [workspaceId, workingDirectory])

  useEffect(() => {
    setLoading(true)
    void reload()
    // Hook ids in events are the server's workspace ids (remote workspaces differ), so any change reloads.
    const offHooks = window.electronAPI.onHooksChanged(() => { void reload() })
    const offAutomations = window.electronAPI.onAutomationsChanged(() => { void reload() })
    return () => {
      offHooks()
      offAutomations()
    }
  }, [reload])

  return { data, error, loading, reload }
}
