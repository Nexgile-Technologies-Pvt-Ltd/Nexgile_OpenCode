/**
 * Spec actions shared by the Specs list and the spec page: open in editor, reveal, delete.
 */

import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { confirmDelete } from '@/lib/confirm-delete'
import { getFileManagerName } from '@/lib/platform'
import type { SpecDocKind } from '@nexgile/shared/specs/types'

export function useSpecActions(workspaceId: string | null | undefined, workingDirectory?: string) {
  const { t } = useTranslation()

  const openInEditor = useCallback(async (name: string, kind?: SpecDocKind) => {
    if (!workspaceId) return
    try {
      await window.electronAPI.openSpecInEditor(workspaceId, name, kind, workingDirectory)
    } catch (err) {
      toast.error(t('specs.openFailed'), { description: err instanceof Error ? err.message : undefined })
    }
  }, [workspaceId, workingDirectory, t])

  const showInFolder = useCallback(async (name: string) => {
    if (!workspaceId) return
    try {
      await window.electronAPI.openSpecInFinder(workspaceId, name, workingDirectory)
    } catch (err) {
      toast.error(t('toast.failedToReveal', { fileManager: getFileManagerName() }), {
        description: err instanceof Error ? err.message : undefined,
      })
    }
  }, [workspaceId, workingDirectory, t])

  const deleteSpec = useCallback(async (name: string): Promise<boolean> => {
    if (!workspaceId || !await confirmDelete('spec', name)) return false
    try {
      await window.electronAPI.deleteSpec(workspaceId, name, workingDirectory)
      toast.success(t('specs.deleted', { name }))
      return true
    } catch (err) {
      toast.error(t('specs.deleteFailed'), { description: err instanceof Error ? err.message : undefined })
      return false
    }
  }, [workspaceId, workingDirectory, t])

  return { openInEditor, showInFolder, deleteSpec }
}
