/**
 * useArtifacts (ART-08 #241, ART-16 #249)
 *
 * Loads the workspace's artifacts into `artifactsAtom` and keeps them current from the
 * `artifacts:changed` push: an event that carries the record replaces it in place, a delete
 * removes it, anything else re-reads the list. Mounted once by the app shell; every surface
 * reads the atom.
 */

import { useCallback, useEffect } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import type { ArtifactChangedEvent, ArtifactConfig } from '@nexgile/core/types'
import { artifactsAtom, artifactsLoadedAtom } from '@/atoms/artifacts'
import { useKeptRead } from './useKeptRead'

export interface UseArtifactsResult {
  artifacts: ArtifactConfig[]
  refresh: () => Promise<void>
}

/** The list after `event`, or null when the event does not carry enough to patch it (re-read). */
export function applyArtifactChange(list: ArtifactConfig[], event: ArtifactChangedEvent): ArtifactConfig[] | null {
  if (event.change === 'deleted') return list.filter(a => a.id !== event.id)
  // A version's check was recorded: the record is as it was (cards and the viewer read the version)
  if (event.change === 'checked') return list
  const next = event.artifact
  if (!next) return null
  const index = list.findIndex(a => a.id === next.id)
  if (index < 0) return [next, ...list]
  const copy = list.slice()
  copy[index] = next
  return copy
}

export function useArtifacts(activeWorkspaceId: string | null | undefined): UseArtifactsResult {
  const artifacts = useAtomValue(artifactsAtom)
  const setArtifacts = useSetAtom(artifactsAtom)
  const setLoaded = useSetAtom(artifactsLoadedAtom)

  const read = useCallback(async (workspaceId: string, isCurrent: () => boolean) => {
    const result = await window.electronAPI.listArtifacts(workspaceId)
    if (!isCurrent()) return
    setArtifacts(Array.isArray(result) ? result : [])
    setLoaded(true)
  }, [setArtifacts, setLoaded])
  // Until the server answered, a card says that its creation loads, not that it is gone
  const showNone = useCallback((err: unknown, willRetry: boolean) => {
    console.error('[useArtifacts] Failed to load artifacts:', err)
    setArtifacts([])
    setLoaded(!willRetry)
  }, [setArtifacts, setLoaded])
  const refresh = useKeptRead(activeWorkspaceId, read, showNone)

  useEffect(() => {
    if (activeWorkspaceId) return
    setArtifacts([])
    setLoaded(false)
  }, [activeWorkspaceId, setArtifacts, setLoaded])

  useEffect(() => {
    if (!activeWorkspaceId) return
    const off = window.electronAPI.onArtifactsChanged((wsId, event) => {
      if (wsId !== activeWorkspaceId) {
        // The push may name the workspace by another id form; re-read rather than drop it.
        void refresh()
        return
      }
      let reread = false
      setArtifacts(list => {
        const next = applyArtifactChange(list, event)
        if (next) return next
        reread = true
        return list
      })
      if (reread) void refresh()
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [activeWorkspaceId, setArtifacts, refresh])

  return { artifacts, refresh }
}
