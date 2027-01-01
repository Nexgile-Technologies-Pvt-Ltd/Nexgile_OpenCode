/**
 * THR-11: **Apply to my folder** and **Move back to my folder**, from a thread's Overview menu and
 * its pane's More actions. A refusal names the files and shows as a red line until the next try:
 * trying again takes the line down, and a refusal of the retry shows its own reason.
 */

import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { APPLY_REFUSAL_KEYS, type ApplyResult } from '@nexgile/shared/threads/review'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { unsavedEditorPaths } from '@/lib/workbench-bridge'
import { navigateFromHere, type GoFromHere } from '@/lib/navigate'

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export type ThreadFolderAction = 'apply' | 'move_back'

/** The words of a refusal: its reason, with the files it names. */
export function applyRefusalText(t: (key: string, options?: Record<string, unknown>) => string, result: Extract<ApplyResult, { outcome: 'refused' }>): string {
  return t(APPLY_REFUSAL_KEYS[result.reason], { files: (result.files ?? []).join(', '), detail: result.detail ?? '' })
}

export function useThreadFolderActions(workspaceId: string, projectSlug: string, thread: ThreadRecord, onMovedBack?: (sessionId: string, goFromHere: GoFromHere) => void) {
  const { t } = useTranslation()
  const [refusal, setRefusal] = useState<string | null>(null)
  const [busy, setBusy] = useState<ThreadFolderAction | null>(null)
  const run = useCallback(async (action: ThreadFolderAction) => {
    if (busy) return
    setRefusal(null)
    setBusy(action)
    const goFromHere = navigateFromHere()
    // A large change takes some seconds: the page says that it goes on
    const progress = toast.loading(t(action === 'apply' ? 'threads.apply.applying' : 'threads.moveBack.moving'))
    try {
      const unsaved = unsavedEditorPaths()
      const result = action === 'apply'
        ? await window.electronAPI.threads.applyToFolder(workspaceId, projectSlug, thread.id, unsaved)
        : await window.electronAPI.threads.moveBackToFolder(workspaceId, projectSlug, thread.id, unsaved)
      if (result.outcome === 'refused') {
        setRefusal(applyRefusalText(t, result))
        return
      }
      if (action === 'apply') {
        toast.success(t('threads.apply.applied', { count: result.files.length }))
      } else {
        toast.success(t('threads.moveBack.done', { count: result.files.length }))
        if (thread.sessionId) onMovedBack?.(thread.sessionId, goFromHere)
      }
    } catch (err) {
      setRefusal(errorText(err))
    } finally {
      toast.dismiss(progress)
      setBusy(null)
    }
  }, [busy, workspaceId, projectSlug, thread.id, thread.sessionId, onMovedBack, t])
  return { run, refusal, busy, clearRefusal: () => setRefusal(null) }
}
