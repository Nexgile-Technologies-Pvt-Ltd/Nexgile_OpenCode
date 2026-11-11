import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldQuestion } from 'lucide-react'
import { HookReviewDialog } from '../../hooks-panel/HookReviewDialog'
import { pendingHookCount, useHookTrust } from '../../hooks-panel/useHookTrust'

export interface HookReviewBannerProps {
  workspaceId: string
  workingDirectory?: string
}

/**
 * Shown above the chat input while the session's folder has project hooks the
 * user has not approved as they are now (MSH-15). "Review hooks" lists each
 * hook's id, event and exact command; until it is approved, none of them runs.
 * Hidden while the folder is not trusted (the folder trust banner comes first)
 * and after Never.
 */
export function HookReviewBanner({ workspaceId, workingDirectory }: HookReviewBannerProps) {
  const { t } = useTranslation()
  const { data, setData } = useHookTrust(workspaceId, workingDirectory)
  const [open, setOpen] = useState(false)
  const count = pendingHookCount(data)
  if (count === 0 && !open) return null
  return (
    <>
      {count > 0 && (
        <div className="mx-1.5 mt-1.5 flex items-center gap-2 rounded-lg bg-info-tint px-3 py-2 text-label-sm text-secondary" data-testid="hook-review-banner">
          <ShieldQuestion className="h-3.5 w-3.5 shrink-0 text-info" />
          <span className="flex-1 min-w-0">{t('chat.hookReview.title', { count })}</span>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="min-h-control-sm shrink-0 font-medium text-foreground underline underline-offset-2"
          >
            {t('chat.hookReview.action')}
          </button>
        </div>
      )}
      <HookReviewDialog open={open} onOpenChange={setOpen} workspaceId={workspaceId} workingDirectory={workingDirectory} onDecided={setData} />
    </>
  )
}
