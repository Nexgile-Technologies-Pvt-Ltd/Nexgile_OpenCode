/**
 * State of the Source Control pane for one folder: the repository status (refreshed while the
 * pane is visible, as the agent and the user change files), and a runner for git operations that
 * shows one operation at a time, reports git's error, and refreshes afterwards.
 */

import * as React from 'react'
import { toast } from 'sonner'
import type { SourceControlStatusResult } from '@nexgile/shared/protocol'

/** How often the status refreshes while the pane is visible and the window focused */
export const STATUS_POLL_MS = 3_000

export type SourceControlOperation =
  | 'init' | 'stage' | 'unstage' | 'discard' | 'commit' | 'generate'
  | 'branch' | 'fetch' | 'pull' | 'push' | 'sync'

export interface UseSourceControl {
  /** null until the first status arrives */
  result: SourceControlStatusResult | null
  /** The operation running now, if any */
  busy: SourceControlOperation | null
  refresh: () => Promise<void>
  /** Runs `task` as `operation`; resolves to its value, or undefined after showing its error */
  run: <T>(operation: SourceControlOperation, task: () => Promise<T>) => Promise<T | undefined>
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  // RPC errors arrive as "Error invoking remote method '…': Error: <git's message>"
  return message.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '')
}

export function useSourceControl(dir: string | undefined): UseSourceControl {
  const [result, setResult] = React.useState<SourceControlStatusResult | null>(null)
  const [busy, setBusy] = React.useState<SourceControlOperation | null>(null)
  const dirRef = React.useRef(dir)
  dirRef.current = dir
  const inFlight = React.useRef(false)

  const refresh = React.useCallback(async () => {
    const current = dirRef.current
    if (!current || inFlight.current) return
    inFlight.current = true
    try {
      const next = await window.electronAPI.sourceControlStatus(current)
      if (dirRef.current === current) setResult(next)
    } catch (error) {
      if (dirRef.current === current) setResult({ kind: 'unavailable', reason: errorMessage(error) })
    } finally {
      inFlight.current = false
    }
  }, [])

  // New folder: forget the old status and load the new one
  React.useEffect(() => {
    setResult(null)
    void refresh()
  }, [dir, refresh])

  // Keep up with changes made outside the pane (the agent, an editor, a terminal)
  React.useEffect(() => {
    if (!dir) return
    const tick = () => {
      if (document.visibilityState === 'visible' && document.hasFocus()) void refresh()
    }
    const timer = window.setInterval(tick, STATUS_POLL_MS)
    window.addEventListener('focus', tick)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', tick)
    }
  }, [dir, refresh])

  const busyRef = React.useRef(busy)
  busyRef.current = busy

  const run = React.useCallback(async <T,>(operation: SourceControlOperation, task: () => Promise<T>): Promise<T | undefined> => {
    if (busyRef.current) return undefined
    busyRef.current = operation
    setBusy(operation)
    try {
      return await task()
    } catch (error) {
      toast.error(errorMessage(error))
      return undefined
    } finally {
      busyRef.current = null
      setBusy(null)
      await refresh()
    }
  }, [refresh])

  return { result, busy, refresh, run }
}
