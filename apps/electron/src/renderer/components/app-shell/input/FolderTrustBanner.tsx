import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert } from 'lucide-react'

export interface FolderTrustBannerProps {
  /** The session's working folder, which is not trusted. */
  folder: string
  /** Trust the folder (adds it to Settings → Permissions → Trusted folders). */
  onTrust: () => void
}

/**
 * Shown above the chat input while the session's folder is not trusted (issue #15,
 * KR-130): project skills, context files, agents, steering and hooks from it are
 * off, and shell commands ask first, also in Guarded and Execute mode.
 */
export function FolderTrustBanner({ folder, onTrust }: FolderTrustBannerProps) {
  const { t } = useTranslation()
  const name = folder.split(/[\\/]/).filter(Boolean).pop() ?? folder
  return (
    <div className="mx-1.5 mt-1.5 flex items-center gap-2 rounded-lg bg-info-tint px-3 py-2 text-label-sm text-secondary" data-testid="folder-trust-banner" title={folder}>
      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-info" />
      <span className="flex-1 min-w-0">{t('chat.folderTrust.title', { folder: name })}</span>
      <button
        type="button"
        onClick={onTrust}
        className="min-h-control-sm shrink-0 font-medium text-foreground underline underline-offset-2"
      >
        {t('chat.folderTrust.action')}
      </button>
    </div>
  )
}
