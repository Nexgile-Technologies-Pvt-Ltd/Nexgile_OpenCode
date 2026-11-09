/**
 * Load the active project's specs (`.nexgile/specs/`) and keep them live (`specs:changed`).
 * AppShell mounts it once; the result also lands in `specsAtom` for the composer's `#` menu.
 */

import { useCallback, useEffect } from 'react'
import { useAtom } from 'jotai'
import { specsAtom, type SpecsState } from '@/atoms/specs'

export function useSpecs(workspaceId: string | null | undefined, workingDirectory?: string): SpecsState & { reload: () => void } {
  const [state, setState] = useAtom(specsAtom)

  const reload = useCallback(() => {
    if (!workspaceId) {
      setState({ projectRoot: null, specs: [], loaded: false })
      return
    }
    window.electronAPI.listSpecs(workspaceId, workingDirectory).then((result) => {
      setState({ projectRoot: result?.projectRoot ?? null, specs: result?.specs ?? [], loaded: true })
    }).catch((err) => {
      console.error('[Specs] Failed to load specs:', err)
      setState(prev => ({ ...prev, loaded: true }))
    })
  }, [workspaceId, workingDirectory, setState])

  useEffect(() => {
    reload()
  }, [reload])

  useEffect(() => {
    if (!workspaceId) return
    return window.electronAPI.onSpecsChanged((changedWorkspaceId) => {
      if (changedWorkspaceId === workspaceId) reload()
    })
  }, [workspaceId, reload])

  return { ...state, reload }
}
