/**
 * useLabels Hook
 *
 * React hook to load and manage workspace labels.
 * Returns the label tree (nested structure with children) from config.
 * Also exposes a flattened version for components that need flat lookups.
 * Auto-refreshes when workspace changes or label config changes.
 */

import { useState, useEffect, useCallback, useMemo } from 'react'
import type { LabelConfig } from '@nexgile/shared/labels'
import { flattenLabels } from '@nexgile/shared/labels'
import { useKeptRead } from './useKeptRead'
import { useTranslation } from 'react-i18next'

export interface UseLabelsResult {
  /** Label tree (root-level nodes with nested children) */
  labels: LabelConfig[]
  /** Flattened label list for lookups and non-hierarchical display */
  flatLabels: LabelConfig[]
  isLoading: boolean
  error: string | null
  refresh: () => Promise<void>
}

/**
 * Load labels for a workspace via IPC.
 * Returns the tree structure (labels with nested children).
 * Auto-refreshes when workspaceId changes.
 * Subscribes to live label config changes via LABELS_CHANGED event.
 */
export function useLabels(workspaceId: string | null): UseLabelsResult {
  const { t } = useTranslation()
  const [labels, setLabels] = useState<LabelConfig[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Memoized flat version of the tree for lookups
  const flatLabels = useMemo(() => flattenLabels(labels), [labels])

  // Load labels when workspace changes
  useEffect(() => {
    if (!workspaceId) setLabels([])
    setIsLoading(!!workspaceId)
  }, [workspaceId])
  const read = useCallback(async (id: string, isCurrent: () => boolean) => {
    const configs = await window.electronAPI.listLabels(id)
    if (!isCurrent()) return
    setLabels(configs)
    setError(null)
    setIsLoading(false)
  }, [])
  const showFailure = useCallback((err: unknown, willRetry: boolean) => {
    console.error('[useLabels] Failed to load labels:', err)
    setError(err instanceof Error ? err.message : t('appNotices.failedToLoadLabels'))
    setIsLoading(willRetry)
  }, [])
  const refresh = useKeptRead(workspaceId, read, showFailure)

  // Subscribe to live label changes (config file changes)
  useEffect(() => {
    if (!workspaceId) return

    const cleanup = window.electronAPI.onLabelsChanged((changedWorkspaceId) => {
      // Only refresh if this is our workspace
      if (changedWorkspaceId === workspaceId) {
        refresh()
      }
    })

    return cleanup
  }, [workspaceId, refresh])

  return {
    labels,
    flatLabels,
    isLoading,
    error,
    refresh,
  }
}
