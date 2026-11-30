/**
 * useSessionMenuActions
 *
 * Single source of truth for session-menu side effects (export / refresh title /
 * copy path / show in finder / open in new panel / label toggle). Consumed by both `SessionMenu` (desktop dropdown / context menu) and
 * `CompactSessionMenu` (compact-mode drawer) so a new session action only has
 * to be wired through one place.
 *
 * Also owns **optimistic label state**: the parent's labels-changed pipeline
 * (`onLabelsChange` → IPC → server → `labels_changed` event → atom → re-render)
 * is asynchronous, so a fast second tap that derived from the prop's stale
 * `item.labels` would compute against an out-of-date snapshot and could
 * overwrite the first tap's update. The hook keeps a local optimistic copy
 * mirrored in a `useRef` so toggles read the latest value synchronously
 * (without going through React's update queue, which would be impure under
 * Strict Mode and could double-fire `onLabelsChange`). Prop sync only runs
 * when the server has acknowledged our latest local change (tracked via
 * `lastSentKeyRef`) — avoids a brief checkmark-flash without needing a full
 * request-tracking layer. State is hard-reset when `item.id` changes so
 * pending optimistic state from a previous session can't leak into a new one.
 *
 * Pure label-mutation logic lives in `@nexgile/shared/labels`
 * (`toggleLabelInList`) and is unit-tested there.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { navigate, routes } from '@/lib/navigate'
import { extractLabelId, toggleLabelInList } from '@nexgile/shared/labels'
import type { SessionMeta } from '@/atoms/sessions'
import { getFileManagerName } from '@/lib/platform'
import { hostShowsSavedFiles } from '@/host'

export interface UseSessionMenuActionsOptions {
  item: SessionMeta
  onLabelsChange?: (labels: string[]) => void
}

export interface SessionMenuActions {
  /** Set of base label IDs currently applied (optimistic). */
  appliedLabelIds: Set<string>
  /** Toggle a label (add if absent, remove all entries with this base ID if present). */
  toggleLabel: (labelId: string) => void
  showInFinder: () => void
  copyPath: () => Promise<void>
  /** Save the chat as a Markdown file where the user picks (issue #86). */
  exportMarkdown: () => Promise<void>
  /** Save the chat as an offline HTML file where the user picks (issue #4). */
  exportHtml: () => Promise<void>
  /** Save the chat as a PDF where the user picks (issue #4). */
  exportPdf: () => Promise<void>
  refreshTitle: () => Promise<void>
  openInNewPanel: () => void
  /** Memory is on for this session (optimistic). */
  memoryEnabled: boolean
  /** Turn memory on or off for this session (CW-44). */
  toggleMemory: () => Promise<void>
}

// SOH (U+0001) — non-printable so it can't collide with label IDs (which
// validate to [a-z0-9-]) or values (which may themselves contain '::').
const LABEL_KEY_SEPARATOR = String.fromCharCode(1)

function joinLabelKey(labels: readonly string[] | undefined): string {
  return (labels ?? []).join(LABEL_KEY_SEPARATOR)
}

export function useSessionMenuActions({
  item,
  onLabelsChange,
}: UseSessionMenuActionsOptions): SessionMenuActions {
  const { t } = useTranslation()
  const sessionId = item.id
  const propLabels = item.labels

  const [optimisticLabels, setOptimisticLabels] = React.useState<string[]>(() => propLabels ?? [])
  // Mirror of `optimisticLabels` so toggles can read the latest value
  // synchronously without going through React's update queue. Reading from
  // a state-updater callback would be impure (Strict Mode can invoke updaters
  // twice in dev), which would double-fire onLabelsChange.
  const optimisticLabelsRef = React.useRef<string[]>(propLabels ?? [])
  const propKey = React.useMemo(() => joinLabelKey(propLabels), [propLabels])
  const lastSentKeyRef = React.useRef<string | null>(null)

  // Hard-reset on session change so optimistic state from a previous session
  // cannot leak into a new one (e.g. user toggles `bug` on session A, navigates
  // to B before the IPC ACK — without this reset, lastSentKeyRef would block
  // the prop sync and B would briefly render A's labels).
  React.useEffect(() => {
    const next = propLabels ?? []
    optimisticLabelsRef.current = next
    lastSentKeyRef.current = null
    setOptimisticLabels(next)
    // Intentionally only depending on sessionId — propLabels changes within
    // the same session are handled by the prop-sync effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId])

  React.useEffect(() => {
    // Sync from prop only when the server has caught up to (or surpassed)
    // our last sent value — otherwise an in-flight prop update would briefly
    // erase a queued local toggle. lastSentKeyRef === null means we have
    // no pending local changes, so the prop is authoritative.
    if (lastSentKeyRef.current === null || lastSentKeyRef.current === propKey) {
      const next = propLabels ?? []
      optimisticLabelsRef.current = next
      setOptimisticLabels(next)
      lastSentKeyRef.current = null
    }
  }, [propKey, propLabels])

  const appliedLabelIds = React.useMemo(
    () => new Set(optimisticLabels.map(extractLabelId)),
    [optimisticLabels],
  )

  const toggleLabel = React.useCallback((labelId: string) => {
    if (!onLabelsChange) return
    // Read the canonical latest value from the ref, mutate refs, fire the
    // callback, and only THEN call setState. All side effects happen outside
    // any state-updater callback so they fire exactly once per user tap
    // even under Strict Mode's double-render checks.
    const next = toggleLabelInList(optimisticLabelsRef.current, labelId)
    optimisticLabelsRef.current = next
    lastSentKeyRef.current = joinLabelKey(next)
    setOptimisticLabels(next)
    onLabelsChange(next)
  }, [onLabelsChange])

  const showInFinder = React.useCallback(() => {
    window.electronAPI.sessionCommand(sessionId, { type: 'showInFinder' })
  }, [sessionId])

  const copyPath = React.useCallback(async () => {
    const result = await window.electronAPI.sessionCommand(sessionId, { type: 'copyPath' }) as { success: boolean; path?: string } | undefined
    if (result?.success && result.path) {
      await navigator.clipboard.writeText(result.path)
      toast.success(t('toast.pathCopied'))
    }
  }, [sessionId, t])

  const exportMarkdown = React.useCallback(async () => {
    try {
      const result = await window.electronAPI.sessionCommand(sessionId, { type: 'exportMarkdown' }) as
        { success: true; markdown: string; fileName: string } | { success: false; error?: string } | undefined
      if (!result?.success) {
        toast.error(t('toast.exportFailed'), { description: (result && 'error' in result && result.error) || t('toast.unknownError') })
        return
      }
      const saved = await window.electronAPI.saveTextFile({
        defaultFileName: result.fileName,
        content: result.markdown,
        title: t('sessionMenu.exportMarkdownTitle'),
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      })
      if (!saved) return // cancelled
      toast.success(t('toast.chatExported'), {
        description: saved.filePath,
        action: hostShowsSavedFiles() ? {
          label: t('sessionMenu.showInFileManager', { fileManager: getFileManagerName() }),
          onClick: () => { void window.electronAPI.showInFolder(saved.filePath) },
        } : undefined,
      })
    } catch (error) {
      toast.error(t('toast.exportFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [sessionId, t])

  const exportedToast = React.useCallback((filePath: string) => {
    toast.success(t('toast.chatExported'), {
      description: filePath,
      action: hostShowsSavedFiles() ? {
        label: t('sessionMenu.showInFileManager', { fileManager: getFileManagerName() }),
        onClick: () => { void window.electronAPI.showInFolder(filePath) },
      } : undefined,
    })
  }, [t])

  /** The chat as an offline HTML document (shared by the HTML and PDF exports). */
  const chatHtml = React.useCallback(async (): Promise<{ html: string; baseName: string } | null> => {
    const result = await window.electronAPI.sessionCommand(sessionId, { type: 'exportHtml' }) as
      { success: true; html: string; baseName: string } | { success: false; error?: string } | undefined
    if (!result?.success) {
      toast.error(t('toast.exportFailed'), { description: (result && 'error' in result && result.error) || t('toast.unknownError') })
      return null
    }
    return result
  }, [sessionId, t])

  const exportHtml = React.useCallback(async () => {
    try {
      const doc = await chatHtml()
      if (!doc) return
      const saved = await window.electronAPI.saveTextFile({
        defaultFileName: `${doc.baseName}.html`,
        content: doc.html,
        title: t('sessionMenu.exportHtmlTitle'),
        filters: [{ name: 'HTML', extensions: ['html'] }],
      })
      if (saved) exportedToast(saved.filePath)
    } catch (error) {
      toast.error(t('toast.exportFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [chatHtml, exportedToast, t])

  const exportPdf = React.useCallback(async () => {
    try {
      const doc = await chatHtml()
      if (!doc) return
      const saved = await window.electronAPI.savePdfFile({
        defaultFileName: `${doc.baseName}.pdf`,
        html: doc.html,
        title: t('sessionMenu.exportPdfTitle'),
      })
      if (saved) exportedToast(saved.filePath)
    } catch (error) {
      toast.error(t('toast.exportFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [chatHtml, exportedToast, t])

  const refreshTitle = React.useCallback(async () => {
    const result = await window.electronAPI.sessionCommand(sessionId, { type: 'refreshTitle' }) as { success: boolean; title?: string; error?: string } | undefined
    if (result?.success) {
      toast.success(t('toast.titleRefreshed'), { description: result.title })
    } else {
      toast.error(t('toast.failedToRefreshTitle'), { description: result?.error || t('toast.unknownError') })
    }
  }, [sessionId, t])

  const openInNewPanel = React.useCallback(() => {
    navigate(routes.view.allSessions(sessionId), { newPanel: true })
  }, [sessionId])

  // Memory switch (CW-44): optimistic, re-synced when the server confirms or the session changes.
  const propMemoryEnabled = item.memoryEnabled !== false
  const [memoryEnabled, setMemoryEnabled] = React.useState(propMemoryEnabled)
  React.useEffect(() => {
    setMemoryEnabled(propMemoryEnabled)
  }, [sessionId, propMemoryEnabled])

  const toggleMemory = React.useCallback(async () => {
    const next = !memoryEnabled
    setMemoryEnabled(next)
    try {
      await window.electronAPI.sessionCommand(sessionId, { type: 'setMemoryEnabled', enabled: next })
      toast.success(next ? t('sessionMenu.memoryTurnedOn') : t('sessionMenu.memoryTurnedOff'))
    } catch (error) {
      setMemoryEnabled(!next)
      toast.error(t('sessionMenu.memoryToggleFailed'), { description: error instanceof Error ? error.message : undefined })
    }
  }, [memoryEnabled, sessionId, t])

  return {
    appliedLabelIds,
    toggleLabel,
    memoryEnabled,
    toggleMemory,
    showInFinder,
    copyPath,
    exportMarkdown,
    exportHtml,
    exportPdf,
    refreshTitle,
    openInNewPanel,
  }
}
