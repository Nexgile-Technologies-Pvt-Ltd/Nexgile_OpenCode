/**
 * Load a project's specs (`.nexgile/specs/`) and keep them live (`specs:changed`).
 *
 * - useSpecs: the focused chat's project; AppShell mounts it once and the result lands in
 *   `specsAtom` for the composer's `#` menu (a mention resolves against the chat's own folder).
 * - useSpecsList: any folder, local state; the Specs navigator uses it for its own folder
 *   (hooks/useSpecsFolder.ts), which can differ from the focused chat's.
 */

import { useCallback, useEffect, useState } from 'react'
import { useAtom } from 'jotai'
import { specsAtom, type SpecsState } from '@/atoms/specs'
import { useKeptRead } from './useKeptRead'

const EMPTY: SpecsState = { projectRoot: null, specs: [], loaded: false }

function useSpecsLoader(
  workspaceId: string | null | undefined,
  workingDirectory: string | undefined,
  state: SpecsState,
  setState: (update: SpecsState | ((prev: SpecsState) => SpecsState)) => void,
): SpecsState & { reload: () => void } {
  const read = useCallback(async (id: string, isCurrent: () => boolean) => {
    const result = await window.electronAPI.listSpecs(id, workingDirectory)
    if (!isCurrent()) return
    setState({
      projectRoot: result?.projectRoot ?? null,
      specsDir: result?.specsDir ?? null,
      isWorkspaceFolder: result?.isWorkspaceFolder ?? false,
      specs: result?.specs ?? [],
      loaded: true,
      ...(result?.folderMissing && workingDirectory ? { missingFolder: workingDirectory } : {}),
    })
  }, [workingDirectory, setState])
  const showFailure = useCallback((err: unknown, willRetry: boolean) => {
    console.error('[Specs] Failed to load specs:', err)
    setState({ ...EMPTY, loaded: !willRetry })
  }, [setState])
  const reload = useKeptRead(workspaceId, read, showFailure)

  useEffect(() => {
    if (!workspaceId) setState(EMPTY)
  }, [workspaceId, setState])

  useEffect(() => {
    if (!workspaceId) return
    return window.electronAPI.onSpecsChanged((changedWorkspaceId) => {
      if (changedWorkspaceId === workspaceId) void reload()
    })
  }, [workspaceId, reload])

  return { ...state, reload }
}

export function useSpecs(workspaceId: string | null | undefined, workingDirectory?: string): SpecsState & { reload: () => void } {
  const [state, setState] = useAtom(specsAtom)
  return useSpecsLoader(workspaceId, workingDirectory, state, setState)
}

export function useSpecsList(workspaceId: string | null | undefined, workingDirectory?: string): SpecsState & { reload: () => void } {
  const [state, setState] = useState<SpecsState>(EMPTY)
  return useSpecsLoader(workspaceId, workingDirectory, state, setState)
}
