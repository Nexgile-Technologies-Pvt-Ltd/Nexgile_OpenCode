/**
 * TaskUpdateStatusBar — a slim strip at the top of the task with the app's
 * update status (#87, CW-22): "Setting up workspace" on the first launch after
 * an update, download progress, "ready, restart", installing, and a
 * dismissible "Updated to …" notice with What's New.
 *
 * Listens to the same main-process broadcasts as useUpdateChecker but shows
 * no toasts (App.tsx owns those).
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, Loader2, RefreshCw, Sparkles, X } from 'lucide-react'
import type { UpdateInfo } from '../../../../shared/types'
import { Button } from '@/components/ui/button'
import * as storage from '@/lib/local-storage'
import { getTaskUpdateStatus, OPEN_WHATS_NEW_EVENT } from './task-update-status'

export function TaskUpdateStatusBar() {
  const { t } = useTranslation()
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(() => storage.get<string | null>(storage.KEYS.updateNoticeDismissedVersion, null))

  useEffect(() => {
    if (!window.electronAPI?.getUpdateInfo) return
    let cancelled = false
    window.electronAPI.getUpdateInfo().then(next => { if (!cancelled) setInfo(next) }).catch(() => {})
    const offAvailable = window.electronAPI.onUpdateAvailable(next => setInfo(next))
    const offProgress = window.electronAPI.onUpdateDownloadProgress(progress =>
      setInfo(prev => (prev ? { ...prev, downloadProgress: progress } : prev)),
    )
    return () => {
      cancelled = true
      offAvailable()
      offProgress()
    }
  }, [])

  const downloadingId = useId()
  const status = getTaskUpdateStatus(info, dismissed)

  const dismiss = useCallback((version: string) => {
    storage.set(storage.KEYS.updateNoticeDismissedVersion, version)
    setDismissed(version)
  }, [])

  if (!status) return null

  return (
    <div
      role="status"
      aria-label={t('updateStatus.label')}
      className="mx-3 mt-1 mb-1 flex min-h-8 items-center gap-2 rounded-md bg-fill-hover px-3 py-1 text-label-sm text-secondary"
    >
      {status.kind === 'setting-up' && (
        <>
          <Loader2 className="size-3.5 animate-spin" />
          <span className="flex-1">{t('updateStatus.settingUp', { version: status.version })}</span>
        </>
      )}
      {status.kind === 'installing' && (
        <>
          <Loader2 className="size-3.5 animate-spin" />
          <span className="flex-1">{t('updateStatus.installing')}</span>
        </>
      )}
      {status.kind === 'downloading' && (
        <>
          <Download className="size-3.5" />
          <span id={downloadingId} className="flex-1">
            {t('updateStatus.downloading', { version: status.version ?? '', percent: status.progress })}
          </span>
          <span
            className="h-1 w-24 overflow-hidden rounded-full bg-fill-pressed"
            role="progressbar"
            aria-labelledby={downloadingId}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={status.progress}
          >
            <span className="block h-full bg-accent-solid" style={{ width: `${status.progress}%` }} />
          </span>
        </>
      )}
      {status.kind === 'ready' && (
        <>
          <RefreshCw className="size-3.5" />
          <span className="flex-1">{t('updateStatus.ready', { version: status.version })}</span>
          <Button variant="secondary" size="sm" onClick={() => window.electronAPI.installUpdate()}>
            {t('updateStatus.restart')}
          </Button>
        </>
      )}
      {status.kind === 'updated' && (
        <>
          <Sparkles className="size-3.5 text-accent" />
          <span className="flex-1">{t('updateStatus.updated', { version: status.version })}</span>
          <Button variant="ghost" size="sm" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_WHATS_NEW_EVENT))}>
            {t('sidebar.whatsNew')}
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={t('updateStatus.dismiss')} onClick={() => dismiss(status.version)}>
            <X />
          </Button>
        </>
      )}
    </div>
  )
}
