/**
 * Loads the approval state of a folder's project hooks (MSH-15) and reloads it
 * whenever hooks or their approvals change (also from another window).
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { HookTrustResult } from '../../../shared/types'

const POLL_MS = 10_000

export function useHookTrust(workspaceId: string | null | undefined, workingDirectory?: string) {
  const [data, setData] = useState<HookTrustResult | null>(null)
  const requestRef = useRef(0)

  const reload = useCallback(async () => {
    if (!workspaceId || !window.electronAPI?.getHookTrust) {
      setData(null)
      return
    }
    const request = ++requestRef.current
    try {
      const result = await window.electronAPI.getHookTrust(workspaceId, workingDirectory)
      // Keep the same object when nothing changed (the periodic check must not re-render)
      if (request === requestRef.current) setData(prev => (prev && JSON.stringify(prev) === JSON.stringify(result) ? prev : result))
    } catch {
      if (request === requestRef.current) setData(null)
    }
  }, [workspaceId, workingDirectory])

  useEffect(() => {
    void reload()
    const off = window.electronAPI?.onHooksChanged?.(() => { void reload() })
    // A script a hook runs can change without any hook file changing: check again now and then
    // and when the window comes back, so the notice shows that the approval lapsed.
    const onFocus = () => { void reload() }
    window.addEventListener('focus', onFocus)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void reload()
    }, POLL_MS)
    return () => {
      off?.()
      window.removeEventListener('focus', onFocus)
      window.clearInterval(timer)
    }
  }, [reload])

  return { data, reload, setData }
}

/** Project hooks waiting for a decision: the folder is trusted, not set to Never, and a hook is not approved as it is now. */
export function pendingHookCount(data: HookTrustResult | null): number {
  if (!data || !data.folderTrusted || data.never) return 0
  return data.hooks.filter(h => h.state === 'pending').length
}
