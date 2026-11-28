import { useTranslation } from 'react-i18next'
import { Eye, FileDiff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PermissionRequest as PermissionRequestType } from '../../../../../shared/types'
import type { PermissionResponse } from './types'
import {
  DECISION_ACTION,
  DecisionActions,
  DecisionBody,
  DecisionCard,
  DecisionDetails,
  DecisionFoot,
  DecisionHeader,
  DecisionSpacer,
} from './DecisionCard'

/** Asks the chat to open the review of these edits (ChatDisplay listens). */
export const OPEN_SUPERVISED_REVIEW_EVENT = 'nexgile:open-supervised-review'

export interface OpenSupervisedReviewDetail {
  sessionId: string
  toolCallIds: string[]
}

export function openSupervisedReview(detail: OpenSupervisedReviewDetail): void {
  window.dispatchEvent(new CustomEvent<OpenSupervisedReviewDetail>(OPEN_SUPERVISED_REVIEW_EVENT, { detail }))
}

interface SupervisedReviewRequestProps {
  request: PermissionRequestType
  onResponse: (response: PermissionResponse) => void
  unstyled?: boolean
}

/**
 * Supervised mode (#35): the agent paused after a step that edited files. The user opens the
 * per-file / per-hunk review, then lets the agent continue (what is left undecided is accepted)
 * or stops the task.
 */
export function SupervisedReviewRequest({ request, onResponse, unstyled = false }: SupervisedReviewRequestProps) {
  const { t } = useTranslation()
  const files = request.reviewFiles ?? []
  const toolCallIds = request.reviewToolCallIds ?? []
  const shownFiles = files.slice(0, 4)

  const handleReview = () => {
    if (toolCallIds.length > 0) openSupervisedReview({ sessionId: request.sessionId, toolCallIds })
  }
  const handleContinue = () => onResponse({ type: 'permission', allowed: true, alwaysAllow: false })
  const handleStop = () => {
    onResponse({ type: 'permission', allowed: false, alwaysAllow: false })
    window.electronAPI.cancelProcessing(request.sessionId).catch(() => {})
  }

  return (
    <DecisionCard tone="info" standalone={!unstyled} data-testid="supervised-review-request">
      <DecisionBody>
        <DecisionHeader tone="info" icon={<Eye />} title={t('supervised.reviewTitle')} />
        <DecisionDetails>
          <p className="text-label text-secondary">{t('supervised.reviewBody', { count: files.length })}</p>
          {shownFiles.length > 0 && (
            <ul className="mt-2 flex flex-col gap-0.5" aria-label={t('supervised.filesLabel')}>
              {shownFiles.map((file) => (
                <li key={file} className="flex min-w-0 items-center gap-1.5 text-label">
                  <FileDiff className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate font-mono text-mono-ui text-foreground" title={file}>
                    {file.split(/[\\/]/).pop()}
                  </span>
                </li>
              ))}
              {files.length > shownFiles.length && (
                <li className="text-label-sm text-muted-foreground">
                  {t('supervised.moreFiles', { count: files.length - shownFiles.length })}
                </li>
              )}
            </ul>
          )}
        </DecisionDetails>
      </DecisionBody>

      <DecisionActions>
        <Button variant="primary" size="lg" className={DECISION_ACTION} onClick={handleReview} disabled={toolCallIds.length === 0}>
          {t('supervised.reviewChanges')}
        </Button>
        <Button variant="secondary" size="lg" className={DECISION_ACTION} onClick={handleContinue}>
          {t('supervised.continue')}
        </Button>
        <DecisionSpacer />
        <Button variant="ghost" size="lg" className={DECISION_ACTION} onClick={handleStop}>
          {t('supervised.stop')}
        </Button>
      </DecisionActions>

      <DecisionFoot>{t('supervised.reviewTip')}</DecisionFoot>
    </DecisionCard>
  )
}
