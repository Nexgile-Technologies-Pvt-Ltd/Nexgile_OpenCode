import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldQuestion } from 'lucide-react'
import { HookReviewDialog } from '../../hooks-panel/HookReviewDialog'
import { pendingHookCount, useHookTrust } from '../../hooks-panel/useHookTrust'
import { ComposerNotice } from './ComposerNotice'

export interface HookReviewBannerProps {
  workspaceId: string
  workingDirectory?: string
  /** Spacing from where it is placed (it sits just above the message box) */
  className?: string
}

/**
 * Shown just above the message box while the session's folder has project hooks the
 * user has not approved as they are now (MSH-15). "Review hooks" lists each
 * hook's id, event and exact command; until it is approved, none of them runs.
 * Hidden while the folder is not trusted (the folder trust banner comes first)
 * and after Never.
 */
export function HookReviewBanner({ workspaceId, workingDirectory, className }: HookReviewBannerProps) {
  const { t } = useTranslation()
  const { data, setData } = useHookTrust(workspaceId, workingDirectory)
  const [open, setOpen] = useState(false)
  const count = pendingHookCount(data)
  if (count === 0 && !open) return null
  return (
    <>
      {count > 0 && (
        <ComposerNotice
          icon={<ShieldQuestion />}
          actionLabel={t('chat.hookReview.action')}
          onAction={() => setOpen(true)}
          className={className}
          data-testid="hook-review-banner"
        >
          {t('chat.hookReview.title', { count })}
        </ComposerNotice>
      )}
      <HookReviewDialog open={open} onOpenChange={setOpen} workspaceId={workspaceId} workingDirectory={workingDirectory} onDecided={setData} />
    </>
  )
}
