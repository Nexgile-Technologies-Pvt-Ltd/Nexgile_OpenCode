/** Small pieces of the attack tests page (SCN-6): the status mark, why something was refused, and what could not be read. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AttackTestStatus } from '@nexgile/platform-client'
import { busyWords, codeOf, detailString, invalidPaths, isHandledBySession, lastWords, retryAfterOf, statusOf } from '../../shell/errors'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'

export interface AttackRefusal {
  key: string
  values?: Record<string, string | number>
  silent?: boolean
  /** The switch that was turned off meanwhile. */
  off?: 'cloud.attack_tests' | 'cloud.findings'
  /** Somebody else changed it, or it is gone: what stands on the page is old. */
  isOld?: boolean
  /** The amount that somebody typed. */
  isMoney?: boolean
}

/** Why something somebody pressed, or the page tried to read, was refused — in words. */
export function attackRefusal(error: unknown): AttackRefusal {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  const [code, status] = [codeOf(error), statusOf(error)]
  if (code === 'feature_disabled') return { key: 'web.flags.disabled', off: detailString(error, 'flag') === 'cloud.findings' ? 'cloud.findings' : 'cloud.attack_tests' }
  if (code === 'validation_failed') {
    if (detailString(error, 'reason') === 'ending') return { key: detailString(error, 'field') === 'accounts' ? 'web.attackTests.agreement.accountWrong' : 'web.attackTests.addr.wrong' }
    const field = invalidPaths(error).map((path) => path.replace(/^body\./, ''))[0] ?? ''
    if (field === 'limitUsd') return { key: 'web.attackTests.limit.wrong', isMoney: true }
    if (field === 'checks') return { key: 'web.attackTests.start.pickOne' }
    return { key: 'web.attackTests.refused.invalid' }
  }
  const reason = detailString(error, 'reason')
  if (reason === 'address_taken') return { key: 'web.attackTests.refused.addressTaken' }
  if (reason === 'run_open') return { key: 'web.attackTests.refused.runOpen' }
  if (code === 'precondition_failed') return { key: 'web.attackTests.refused.notReady', isOld: true }
  if (code === 'conflict' || status === 409) return { key: 'web.attackTests.refused.changed', isOld: true }
  if (code === 'forbidden' || status === 403) return { key: 'web.attackTests.refused.notAllowed' }
  if (code === 'not_found' || status === 404) return { key: 'web.attackTests.refused.gone', isOld: true }
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  if (code === 'network' || code === 'timeout') return { key: 'cloud.common.offline' }
  const busy = busyWords(error)
  if (busy) return busy
  return lastWords(error)
}

const LOOK: Readonly<Record<AttackTestStatus, string>> = {
  queued: 'bg-sunken text-secondary', running: 'bg-info-tint text-info', stopping: 'bg-sunken text-secondary', stopped: 'bg-sunken text-secondary', completed: 'bg-success-tint text-success', failed: 'bg-destructive-tint text-destructive',
}
export const StatusMark = ({ status, children }: { status: AttackTestStatus; children: ReactNode }) => <span className={`inline-flex max-w-full items-center rounded-full px-2.5 py-0.5 text-label-sm font-medium ${LOOK[status]}`} data-status={status}>{children}</span>

/** What could not be read, and a way to try again. */
export function NotRead({ error, reading, onRetry }: { error: unknown; reading: boolean; onRetry(): void }) {
  const { t } = useTranslation()
  const { key, values, silent } = attackRefusal(error)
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
export const Refused = ({ error }: { error: unknown }): ReactNode => (error === null ? null : <div data-refused=""><RequestError problem={attackRefusal(error)} /></div>)
