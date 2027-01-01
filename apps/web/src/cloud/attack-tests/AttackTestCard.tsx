/** "Attack tests" on the page Searches (SCN-6): the run at work, or else the newest one, with Stop now, and the way to the page that has the rest. */
import { useCallback, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, type AttackTestRow } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { DangerButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, GUIDE_LINK } from '../looks'
import { useStep } from '../use-step'
import { attackTestsPath } from './address'
import { NotRead, Refused, StatusMark } from './parts'
import { Counts } from './RunCard'
import { firstOf, isAtWork, useRunRows, type AttackTestsClient } from './use-attack-tests'
import { reasonWords, statusWords } from './words'

const REFRESH_MS = 60_000
const REFRESH_WORKS_MS = 5_000

/** `run`: null when there is none, undefined as long as nobody knows. */
export function CardOf({ run, href, mayStop, busy = false, onStop, children }: { run: AttackTestRow | null | undefined; href: string; mayStop: boolean; busy?: boolean; onStop(): void; children?: ReactNode }) {
  const { t } = useTranslation()
  const reason = run ? reasonWords(t, run.reason) : null
  return (
    <section aria-labelledby="attack-tests" className={`${CARD} flex min-w-0 flex-col items-start gap-2.5 p-4`} data-attack-tests={run?.id ?? ''}>
      <div className="flex min-h-9 w-full flex-wrap items-center justify-between gap-2">
        <h2 id="attack-tests" className="text-label-lg font-semibold">{t('web.attackTests.title')}</h2>
        {run && (
          <span className="flex flex-wrap items-center gap-2">
            <StatusMark status={run.status}>{statusWords(t, run.status)}</StatusMark>
            {mayStop && isAtWork(run) && run.status !== 'stopping' && <DangerButton className="min-h-9" disabled={busy} onClick={onStop} data-stop="">{t('web.attackTests.stopNow')}</DangerButton>}
          </span>
        )}
      </div>
      {children}
      {run === null && <p className="text-label text-secondary" data-no-run="">{t('web.attackTests.noRuns')}</p>}
      {run && (
        <>
          <p className="max-w-full min-w-0 wrap-anywhere text-label font-medium" data-address="">{run.address}</p>
          {reason && <p className="text-label-sm text-secondary" data-reason="">{reason}</p>}
          <Counts counts={run.counts} />
          <p className="text-label-sm text-secondary">{t('web.attackTests.startedAt', { at: formatDateTime(run.startedAt ?? run.createdAt) })}</p>
        </>
      )}
      <ShellLink href={href} className={GUIDE_LINK} data-open-attack-tests="">{t('web.attackTests.open')}</ShellLink>
    </section>
  )
}

export function AttackTestCard({ client }: { client: AttackTestsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const { items, again, error, reading } = useRunRows(client, orgId, null)
  const run = items === null ? undefined : firstOf(items)
  const step = useStep()
  const refresh = useCallback(() => again(), [again])
  usePeriodicRefresh(refresh, run && isAtWork(run) ? REFRESH_WORKS_MS : REFRESH_MS)
  return (
    <CardOf
      run={run} href={attackTestsPath(slug, { runId: run?.id ?? null })} mayStop={memberAllows(org, 'security.write')} busy={step.busy}
      onStop={() => step.run(() => client.call('attackTests.stop', { params: { orgId, runId: run!.id } }).finally(refresh))}
    >
      <Refused error={step.error} />
      {error !== null && <NotRead error={error} reading={reading} onRetry={again} />}
      {items === null && error === null && <LoadingRows label={t('web.attackTests.title')} />}
    </CardOf>
  )
}
