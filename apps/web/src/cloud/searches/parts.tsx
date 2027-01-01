/** Small pieces of the page Searches. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeSearchStatus } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { searchRefusal } from './problems'

const LOOK: Readonly<Record<CodeSearchStatus, string>> = {
  queued: 'bg-sunken text-secondary', running: 'bg-info-tint text-info', stopping: 'bg-sunken text-secondary', stopped: 'bg-sunken text-secondary', completed: 'bg-success-tint text-success', failed: 'bg-destructive-tint text-destructive',
}
export const StatusMark = ({ status, children }: { status: CodeSearchStatus; children: ReactNode }) => <span className={`inline-flex max-w-full items-center rounded-full px-2.5 py-0.5 text-label-sm font-medium ${LOOK[status]}`} data-status={status}>{children}</span>

/** What could not be read, and a way to try again. */
export function NotRead({ error, reading, onRetry }: { error: unknown; reading: boolean; onRetry(): void }) {
  const { t } = useTranslation()
  const { key, values, silent } = searchRefusal(error)
  if (silent) return null
  return (
    <Notice>
      <span className="flex flex-wrap items-center justify-between gap-2" data-not-read="">
        <span className="min-w-0 wrap-anywhere">{t(key, values)}</span>
        <SecondaryButton onClick={onRetry} disabled={reading} className="min-h-9" data-try-again="">{t('cloud.common.tryAgain')}</SecondaryButton>
      </span>
    </Notice>
  )
}

/** Why something that somebody pressed did not happen. */
export const Refused = ({ error }: { error: unknown }): ReactNode => (error === null ? null : <div data-refused=""><RequestError problem={searchRefusal(error)} /></div>)
