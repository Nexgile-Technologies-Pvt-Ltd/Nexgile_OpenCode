/**
 * useArtifacts (ART-08)
 *
 * Loads the workspace's artifacts into `artifactsAtom` and keeps them current with the
 * `artifacts:changed` push (every write, by the person in any window or by an agent). The atom
 * is the only state, so every surface shows the same records.
 */

import { useCallback, useEffect } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import type { ArtifactConfig } from '@nexgile/core/types'
import { applyArtifactChange, artifactsAtom } from '@/atoms/artifacts'

export interface UseArtifactsResult {
  artifacts: ArtifactConfig[]
  refresh: () => Promise<void>
}

export function useArtifacts(activeWorkspaceId: string | null | undefined): UseArtifactsResult {
  const artifacts = useAtomValue(artifactsAtom)
  const setArtifacts = useSetAtom(artifactsAtom)

  const refresh = useCallback(async () => {
    if (!activeWorkspaceId) {
      setArtifacts([])
      return
    }
    try {
      const result = await window.electronAPI.listArtifacts(activeWorkspaceId)
      setArtifacts(Array.isArray(result) ? result : [])
    } catch (err) {
      console.error('[useArtifacts] Failed to load artifacts:', err)
      setArtifacts([])
    }
  }, [activeWorkspaceId, setArtifacts])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!activeWorkspaceId) return
    const off = window.electronAPI.onArtifactsChanged((workspaceId, event) => {
      // The push names the workspace by its config id; the web UI knows it by slug. Pushes reach
      // only this workspace's windows, so on a mismatch read the list again instead of dropping it.
      if (workspaceId === activeWorkspaceId) setArtifacts(list => applyArtifactChange(list, event))
      else void refresh()
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [activeWorkspaceId, setArtifacts, refresh])

  return { artifacts, refresh }
}
