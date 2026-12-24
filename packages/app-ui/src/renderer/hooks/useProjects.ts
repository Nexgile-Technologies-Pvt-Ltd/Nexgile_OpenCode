/**
 * useProjects
 *
 * Loads workspace-scoped projects and keeps them in sync via the
 * `projects:changed` broadcast. Mirrors the lightweight half of `useAutomations`.
 */

import { useState, useEffect, useCallback } from 'react'
import { useSetAtom } from 'jotai'
import { projectsAtom } from '@/atoms/projects'
import { useKeptRead } from './useKeptRead'
import type { LoadedProject } from '@nexgile/shared/projects/types'

export interface UseProjectsResult {
  projects: LoadedProject[]
  refresh: () => Promise<void>
}

export function useProjects(activeWorkspaceId: string | null | undefined): UseProjectsResult {
  const [projects, setProjects] = useState<LoadedProject[]>([])
  const setProjectsAtom = useSetAtom(projectsAtom)

  const show = useCallback((list: LoadedProject[]) => {
    setProjects(list)
    setProjectsAtom(list)
  }, [setProjectsAtom])
  const read = useCallback(async (workspaceId: string, isCurrent: () => boolean) => {
    const result = await window.electronAPI.getProjects(workspaceId)
    if (isCurrent()) show(Array.isArray(result) ? (result as LoadedProject[]) : [])
  }, [show])
  const showNone = useCallback((err: unknown) => {
    console.error('[useProjects] Failed to load projects:', err)
    show([])
  }, [show])
  const refresh = useKeptRead(activeWorkspaceId, read, showNone)

  useEffect(() => {
    if (!activeWorkspaceId) show([])
  }, [activeWorkspaceId, show])

  useEffect(() => {
    if (!activeWorkspaceId) return
    const off = window.electronAPI.onProjectsChanged((wsId: string, list: unknown) => {
      if (wsId !== activeWorkspaceId) return
      show(Array.isArray(list) ? (list as LoadedProject[]) : [])
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [activeWorkspaceId, show])

  return { projects, refresh }
}
