/**
 * useStatuses Hook
 *
 * React hook to load and manage workspace statuses.
 * Auto-refreshes when workspace changes.
 */

import { useState, useEffect, useCallback } from 'react'
import type { StatusConfig } from '@nexgile/shared/statuses'
import { clearIconCache } from '@/config/session-status-config'
import { useKeptRead } from './useKeptRead'
import { useTranslation } from 'react-i18next'

export interface UseStatusesResult {
  statuses: StatusConfig[]
  isLoading: boolean
  error: string | null
  refresh: () => Promise<void>
}

/**
 * Load statuses for a workspace via IPC
 * Auto-refreshes when workspaceId changes
 *
 * To detect agent edits to status config files, you could:
 * - Poll periodically (simple)
 * - Use file watcher in main process (more complex but real-time)
 */
export function useStatuses(workspaceId: string | null): UseStatusesResult {
  const { t } = useTranslation()
  const [statuses, setStatuses] = useState<StatusConfig[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Load statuses when workspace changes
  useEffect(() => {
    if (!workspaceId) setStatuses([])
    setIsLoading(!!workspaceId)
  }, [workspaceId])
  const read = useCallback(async (id: string, isCurrent: () => boolean) => {
    const configs = await window.electronAPI.listStatuses(id)
    if (!isCurrent()) return
    setStatuses(configs)
    setError(null)
    setIsLoading(false)
  }, [])
  const showFailure = useCallback((err: unknown, willRetry: boolean) => {
    console.error('[useStatuses] Failed to load statuses:', err)
    setError(err instanceof Error ? err.message : t('appNotices.failedToLoadStatuses'))
    setIsLoading(willRetry)
  }, [])
  const refresh = useKeptRead(workspaceId, read, showFailure)

  // Subscribe to live status changes (config or icon file changes)
  useEffect(() => {
    if (!workspaceId) return

    const cleanup = window.electronAPI.onStatusesChanged((changedWorkspaceId) => {
      // Only refresh if this is our workspace
      if (changedWorkspaceId === workspaceId) {
        clearIconCache()  // Clear cached icon files before refreshing
        refresh()
      }
    })

    return cleanup
  }, [workspaceId, refresh])

  return {
    statuses,
    isLoading,
    error,
    refresh,
  }
}
